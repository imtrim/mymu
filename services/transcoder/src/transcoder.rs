use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::UNIX_EPOCH;

use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{stream, StreamExt};
use mc_storage::{Key, LocalStorage, Storage};
use serde::Deserialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::{mpsc, Mutex, Semaphore};
use tracing::{info, warn};
use uuid::Uuid;

const CHUNK_SIZE: usize = 64 * 1024;

type ChunkSender = mpsc::Sender<Result<Bytes, TranscodeError>>;

#[derive(Debug, Deserialize)]
pub struct TranscodeRequest {
    #[serde(default)]
    source_key: String,
    #[serde(default)]
    format: String,
    #[serde(default)]
    bitrate_kbps: u32,
    #[serde(default)]
    source_path: String,
    #[serde(default)]
    cleanup_source: bool,
}

#[derive(Debug)]
pub struct TranscodeError {
    status: StatusCode,
    message: String,
}

impl TranscodeError {
    fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self {
            status,
            message: message.into(),
        }
    }

    fn bad_request(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, message)
    }

    fn not_found(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, message)
    }

    fn forbidden(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, message)
    }

    fn internal(message: impl Into<String>) -> Self {
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, message)
    }

    fn unavailable(message: impl Into<String>) -> Self {
        Self::new(StatusCode::SERVICE_UNAVAILABLE, message)
    }
}

impl std::fmt::Display for TranscodeError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for TranscodeError {}

impl IntoResponse for TranscodeError {
    fn into_response(self) -> Response {
        (self.status, self.message).into_response()
    }
}

#[derive(Clone, Copy, Debug)]
struct FormatSpec {
    extension: &'static str,
    content_type: &'static str,
    codec: &'static str,
    muxer: &'static str,
}

#[derive(Clone)]
pub struct TranscoderService {
    storage: Arc<LocalStorage>,
    staging_dir: PathBuf,
    cache_dir: PathBuf,
    cache_max_bytes: u64,
    locks: Arc<Mutex<HashMap<String, Arc<Mutex<()>>>>>,
    limit: Arc<Semaphore>,
}

impl TranscoderService {
    pub fn new(
        storage: LocalStorage,
        staging_dir: PathBuf,
        cache_dir: PathBuf,
        cache_max_bytes: u64,
    ) -> Self {
        Self {
            storage: Arc::new(storage),
            staging_dir,
            cache_dir,
            cache_max_bytes,
            locks: Arc::new(Mutex::new(HashMap::new())),
            limit: Arc::new(Semaphore::new(
                std::thread::available_parallelism()
                    .map(std::num::NonZeroUsize::get)
                    .unwrap_or(2),
            )),
        }
    }

    pub async fn prepare(&self) -> std::io::Result<()> {
        tokio::fs::create_dir_all(&self.cache_dir).await?;
        self.prune_cache().await;
        Ok(())
    }

    async fn key_lock(&self, key: &str) -> Arc<Mutex<()>> {
        let mut locks = self.locks.lock().await;
        locks
            .entry(key.to_owned())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }

    async fn run_transcode(
        &self,
        request: TranscodeRequest,
        tx: &ChunkSender,
    ) -> Result<(), TranscodeError> {
        let spec = format_spec(&request.format)
            .ok_or_else(|| TranscodeError::bad_request("unsupported transcode format"))?;
        let bitrate = match request.bitrate_kbps {
            0 => 128,
            value => value.clamp(32, 320),
        };
        let (source, source_key) = if request.source_path.is_empty() {
            let key = Key::new(request.source_key.as_str())
                .map_err(|error| TranscodeError::bad_request(error.to_string()))?;
            let source = self
                .storage
                .local_path(&key)
                .ok_or_else(|| TranscodeError::bad_request("invalid source key"))?;
            (source, request.source_key.clone())
        } else {
            let staging = tokio::fs::canonicalize(&self.staging_dir)
                .await
                .map_err(|_| TranscodeError::unavailable("staging directory is unavailable"))?;
            let source = tokio::fs::canonicalize(&request.source_path)
                .await
                .map_err(|_| TranscodeError::not_found("staged source not found"))?;
            if !source.starts_with(&staging) {
                return Err(TranscodeError::forbidden(
                    "staged source is outside the staging directory",
                ));
            }
            (source, request.source_path.clone())
        };
        let metadata = tokio::fs::metadata(&source)
            .await
            .map_err(|_| TranscodeError::not_found("source file not found"))?;

        if !metadata.is_file() {
            return Err(TranscodeError::not_found("source file not found"));
        }

        let cache_key = cache_key(&source, &source_key, spec, bitrate).await?;
        let cache_path = self
            .cache_dir
            .join(format!("{cache_key}.{}", spec.extension));
        let lock = self.key_lock(&cache_key).await;
        let guard = lock.lock().await;

        let result = if let Ok(metadata) = tokio::fs::metadata(&cache_path).await {
            if metadata.is_file() && metadata.len() > 0 {
                metrics::counter!("mc_transcoder_cache_hits_total").increment(1);
                stream_file(&cache_path, tx).await
            } else {
                self.transcode_to_cache(&source, &cache_path, spec, bitrate, tx)
                    .await
            }
        } else {
            self.transcode_to_cache(&source, &cache_path, spec, bitrate, tx)
                .await
        };

        drop(guard);
        let mut locks = self.locks.lock().await;
        if locks
            .get(&cache_key)
            .is_some_and(|existing| Arc::strong_count(existing) <= 2)
        {
            locks.remove(&cache_key);
        }
        drop(locks);

        if request.cleanup_source {
            let _ = tokio::fs::remove_file(&source).await;
        }

        result
    }

    async fn transcode_to_cache(
        &self,
        source: &Path,
        cache_path: &Path,
        spec: FormatSpec,
        bitrate: u32,
        tx: &ChunkSender,
    ) -> Result<(), TranscodeError> {
        let temporary = self.cache_dir.join(format!(
            ".{}.{}.tmp",
            cache_path
                .file_stem()
                .and_then(|stem| stem.to_str())
                .unwrap_or("transcode"),
            Uuid::now_v7()
        ));

        let mut command = Command::new("ffmpeg");
        command
            .args(["-hide_banner", "-loglevel", "error", "-i"])
            .arg(source)
            .args(["-vn", "-c:a", spec.codec, "-b:a"])
            .arg(format!("{bitrate}k"))
            .args(["-f", spec.muxer, "-"])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);

        let mut child = command
            .spawn()
            .map_err(|error| TranscodeError::internal(format!("start ffmpeg: {error}")))?;
        let mut stdout = child
            .stdout
            .take()
            .ok_or_else(|| TranscodeError::internal("ffmpeg stdout is unavailable"))?;
        let mut cache_file = tokio::fs::File::create(&temporary).await.ok();
        let mut cache_ok = cache_file.is_some();
        let mut buffer = vec![0_u8; CHUNK_SIZE];
        let mut client_gone = false;
        let mut sent_any = false;

        loop {
            let read = stdout
                .read(&mut buffer)
                .await
                .map_err(|error| TranscodeError::internal(format!("read ffmpeg output: {error}")))?;

            if read == 0 {
                break;
            }

            sent_any = true;

            if let Some(file) = &mut cache_file {
                if let Err(error) = file.write_all(&buffer[..read]).await {
                    warn!(%error, "failed to write transcode cache");
                    cache_ok = false;
                    cache_file = None;
                }
            }

            if tx
                .send(Ok(Bytes::copy_from_slice(&buffer[..read])))
                .await
                .is_err()
            {
                client_gone = true;
                break;
            }
        }

        if let Some(mut file) = cache_file {
            let _ = file.flush().await;
        }

        if client_gone {
            let _ = child.kill().await;
            let _ = child.wait().await;
            let _ = tokio::fs::remove_file(&temporary).await;
            return Ok(());
        }

        let status = child
            .wait()
            .await
            .map_err(|error| TranscodeError::internal(format!("wait for ffmpeg: {error}")))?;

        if !status.success() || !sent_any {
            let _ = tokio::fs::remove_file(&temporary).await;
            return Err(TranscodeError::internal("ffmpeg failed to transcode the file"));
        }

        if !cache_ok {
            let _ = tokio::fs::remove_file(&temporary).await;
        } else if let Err(error) = tokio::fs::rename(&temporary, cache_path).await {
            warn!(%error, "failed to publish transcode cache file");
            let _ = tokio::fs::remove_file(&temporary).await;
        } else {
            info!(cache = %cache_path.display(), "transcode cached");
            self.prune_cache().await;
        }

        Ok(())
    }

    async fn prune_cache(&self) {
        let Ok(mut directory) = tokio::fs::read_dir(&self.cache_dir).await else {
            return;
        };

        let mut files = Vec::new();
        let mut total = 0_u64;

        while let Ok(Some(entry)) = directory.next_entry().await {
            let path = entry.path();
            let name = entry.file_name();
            let name = name.to_string_lossy();

            if name.starts_with('.') {
                continue;
            }

            let Ok(metadata) = entry.metadata().await else {
                continue;
            };

            if !metadata.is_file() {
                continue;
            }

            total = total.saturating_add(metadata.len());
            let modified = metadata
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |duration| duration.as_millis());

            files.push((modified, path, metadata.len()));
        }

        if total <= self.cache_max_bytes {
            return;
        }

        files.sort_by_key(|(modified, _, _)| *modified);

        for (_, path, size) in files {
            if total <= self.cache_max_bytes {
                break;
            }

            if tokio::fs::remove_file(&path).await.is_ok() {
                total = total.saturating_sub(size);
            }
        }
    }
}

pub fn router(service: TranscoderService) -> Router {
    Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/transcode", post(transcode))
        .with_state(service)
}

async fn transcode(
    State(service): State<TranscoderService>,
    Json(request): Json<TranscodeRequest>,
) -> Result<Response, TranscodeError> {
    let spec = format_spec(&request.format)
        .ok_or_else(|| TranscodeError::bad_request("unsupported transcode format"))?;
    let permit = service
        .limit
        .clone()
        .acquire_owned()
        .await
        .map_err(|_| TranscodeError::unavailable("transcoder is shutting down"))?;
    metrics::counter!(
        "mc_transcoder_requests_total",
        "format" => request.format.clone()
    )
    .increment(1);

    let (tx, mut rx) = mpsc::channel(8);
    tokio::spawn(async move {
        let _permit = permit;
        if let Err(error) = service.run_transcode(request, &tx).await {
            let _ = tx.send(Err(error)).await;
        }
    });

    let first = match rx.recv().await {
        Some(Ok(chunk)) => chunk,
        Some(Err(error)) => return Err(error),
        None => return Err(TranscodeError::internal("transcode produced no output")),
    };

    let rest = stream::unfold(rx, |mut rx| async move {
        rx.recv().await.map(|item| (item, rx))
    });
    let body = Body::from_stream(stream::iter([Ok(first)]).chain(rest));

    Ok(([(header::CONTENT_TYPE, spec.content_type)], body).into_response())
}

async fn stream_file(path: &Path, tx: &ChunkSender) -> Result<(), TranscodeError> {
    let mut file = tokio::fs::File::open(path)
        .await
        .map_err(|error| TranscodeError::internal(format!("open transcode cache: {error}")))?;
    let mut buffer = vec![0_u8; CHUNK_SIZE];

    loop {
        let read = file
            .read(&mut buffer)
            .await
            .map_err(|error| TranscodeError::internal(format!("read transcode cache: {error}")))?;

        if read == 0 {
            return Ok(());
        }

        if tx
            .send(Ok(Bytes::copy_from_slice(&buffer[..read])))
            .await
            .is_err()
        {
            return Ok(());
        }
    }
}

async fn cache_key(
    source: &Path,
    source_key: &str,
    spec: FormatSpec,
    bitrate: u32,
) -> Result<String, TranscodeError> {
    let metadata = tokio::fs::metadata(source)
        .await
        .map_err(|_| TranscodeError::not_found("source file not found"))?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |duration| duration.as_millis());
    let input = format!(
        "{source_key}:{}:{modified}:{}:{bitrate}",
        metadata.len(),
        spec.extension
    );

    Ok(blake3::hash(input.as_bytes()).to_hex().to_string())
}

fn format_spec(format: &str) -> Option<FormatSpec> {
    match format.to_ascii_lowercase().as_str() {
        "" | "mp3" => Some(FormatSpec {
            extension: "mp3",
            content_type: "audio/mpeg",
            codec: "libmp3lame",
            muxer: "mp3",
        }),
        "opus" | "ogg" => Some(FormatSpec {
            extension: "opus",
            content_type: "audio/ogg",
            codec: "libopus",
            muxer: "ogg",
        }),
        "aac" | "m4a" => Some(FormatSpec {
            extension: "aac",
            content_type: "audio/aac",
            codec: "aac",
            muxer: "adts",
        }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::format_spec;

    #[test]
    fn maps_supported_formats() {
        assert_eq!(format_spec("mp3").unwrap().content_type, "audio/mpeg");
        assert_eq!(format_spec("opus").unwrap().muxer, "ogg");
        assert_eq!(format_spec("aac").unwrap().muxer, "adts");
        assert!(format_spec("wav").is_none());
    }
}
