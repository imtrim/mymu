use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use mc_core::{CoreError, Preset, Result};
use mc_crypto::MasterKey;
use mc_db::repos::renditions;
use mc_db::PgPool;
use mc_queue::{Delivery, Job};
use mc_runtime::StorageRegistry;
use mc_storage::{Key, Storage};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::sync::RwLock;
use tracing::{info, warn};
use uuid::Uuid;

const INCOMING_DIR: &str = ".incoming";
const READ_CHUNK: u64 = 4 * 1024 * 1024;

pub struct Transcoder {
    pool: PgPool,
    registry: RwLock<StorageRegistry>,
    master_key: Option<MasterKey>,
    renditions_dir: PathBuf,
    timeout: Duration,
}

impl Transcoder {
    pub fn new(
        pool: PgPool,
        registry: RwLock<StorageRegistry>,
        master_key: Option<MasterKey>,
        renditions_dir: PathBuf,
        timeout: Duration,
    ) -> Self {
        Self {
            pool,
            registry,
            master_key,
            renditions_dir,
            timeout,
        }
    }

    pub async fn prepare(&self) -> std::io::Result<()> {
        tokio::fs::create_dir_all(&self.renditions_dir).await?;
        let incoming = self.renditions_dir.join(INCOMING_DIR);
        let _ = tokio::fs::remove_dir_all(&incoming).await;
        tokio::fs::create_dir_all(&incoming).await?;
        Ok(())
    }

    pub async fn handle(&self, job: Job, delivery: Delivery) -> Result<()> {
        let Job::Transcode { track_id, preset } = job else {
            return Err(CoreError::Validation(format!(
                "unexpected job for transcoder: {}",
                job.kind()
            )));
        };

        let started = std::time::Instant::now();
        let result = self.transcode(track_id, &preset).await;
        match &result {
            Ok(()) => {
                metrics::counter!("mc_transcoder_jobs_total", "status" => "done").increment(1);
                metrics::histogram!("mc_transcoder_job_seconds")
                    .record(started.elapsed().as_secs_f64());
            }
            Err(error) => {
                metrics::counter!("mc_transcoder_jobs_total", "status" => "failed").increment(1);
                if delivery.last {
                    if let Err(mark_error) =
                        renditions::mark_failed(&self.pool, track_id, &preset, &error.to_string())
                            .await
                    {
                        warn!(%mark_error, %track_id, "failed to mark rendition failed");
                    }
                }
            }
        }
        result
    }

    async fn transcode(&self, track_id: Uuid, preset_id: &str) -> Result<()> {
        let preset = Preset::find(preset_id)
            .ok_or_else(|| CoreError::Validation(format!("unknown preset {preset_id}")))?;
        let Some(source) = renditions::source(&self.pool, track_id).await? else {
            info!(%track_id, "track is gone, skipping transcode");
            return Ok(());
        };
        if renditions::is_ready(&self.pool, track_id, preset.id).await? {
            return Ok(());
        }

        let storage = self.storage(source.library_id).await?;
        let key = Key::new(source.file_key.clone())?;
        let directory = self.renditions_dir.join(track_id.to_string());
        tokio::fs::create_dir_all(&directory)
            .await
            .map_err(|error| io_error("create rendition directory", &error))?;
        let output = directory.join(preset.file_name());
        let temporary = directory.join(format!(".{}.{}.tmp", preset.id, Uuid::now_v7()));

        let (input, downloaded) = match storage.local_path(&key) {
            Some(path) => (path, None),
            None => {
                let path = self.download(storage.as_ref(), &key).await?;
                (path.clone(), Some(path))
            }
        };

        let result = self.run_ffmpeg(&input, &temporary, preset).await;
        if let Some(path) = downloaded {
            let _ = tokio::fs::remove_file(path).await;
        }
        if let Err(error) = result {
            let _ = tokio::fs::remove_file(&temporary).await;
            return Err(error);
        }

        tokio::fs::rename(&temporary, &output)
            .await
            .map_err(|error| io_error("publish rendition", &error))?;
        let size = tokio::fs::metadata(&output)
            .await
            .map_err(|error| io_error("stat rendition", &error))?
            .len();
        renditions::mark_ready(
            &self.pool,
            track_id,
            preset.id,
            &source.etag,
            i64::try_from(size).unwrap_or(i64::MAX),
        )
        .await?;

        info!(%track_id, preset = preset.id, size, "rendition ready");
        Ok(())
    }

    async fn run_ffmpeg(&self, input: &Path, output: &Path, preset: Preset) -> Result<()> {
        let mut command = Command::new("ffmpeg");
        command
            .args(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i"])
            .arg(input)
            .args(["-vn", "-map_metadata", "0", "-c:a", preset.codec, "-b:a"])
            .arg(format!("{}k", preset.bitrate_kbps))
            .args(["-f", preset.muxer])
            .arg(output)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        let finished = tokio::time::timeout(self.timeout, command.output())
            .await
            .map_err(|_| CoreError::Internal("ffmpeg timed out".to_owned()))?
            .map_err(|error| io_error("start ffmpeg", &error))?;

        if finished.status.success() {
            return Ok(());
        }

        let stderr = String::from_utf8_lossy(&finished.stderr);
        let message = stderr.lines().last().unwrap_or("unknown error").trim();
        Err(CoreError::Internal(format!("ffmpeg failed: {message}")))
    }

    async fn download(&self, storage: &dyn Storage, key: &Key) -> Result<PathBuf> {
        let meta = storage.stat(key).await?;
        let extension = Path::new(key.as_str())
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("bin");
        let path = self
            .renditions_dir
            .join(INCOMING_DIR)
            .join(format!("{}.{extension}", Uuid::now_v7()));
        let mut file = tokio::fs::File::create(&path)
            .await
            .map_err(|error| io_error("create source copy", &error))?;

        let mut offset = 0;
        while offset < meta.size {
            let end = (offset + READ_CHUNK).min(meta.size);
            let bytes = storage.read_range(key, offset..end).await?;
            if let Err(error) = file.write_all(&bytes).await {
                let _ = tokio::fs::remove_file(&path).await;
                return Err(io_error("write source copy", &error));
            }
            offset = end;
        }
        file.flush()
            .await
            .map_err(|error| io_error("flush source copy", &error))?;

        Ok(path)
    }

    async fn storage(&self, library_id: Uuid) -> Result<Arc<dyn Storage>> {
        if let Some(storage) = self.registry.read().await.storage_for_library(library_id) {
            return Ok(storage);
        }

        let registry = StorageRegistry::load(&self.pool, self.master_key.as_ref()).await?;
        let storage = registry.storage_for_library(library_id);
        *self.registry.write().await = registry;
        storage.ok_or_else(|| CoreError::Unavailable("library storage is unavailable".to_owned()))
    }

    pub async fn remove_orphans(&self) {
        let Ok(mut entries) = tokio::fs::read_dir(&self.renditions_dir).await else {
            return;
        };

        let mut directories = Vec::new();
        while let Ok(Some(entry)) = entries.next_entry().await {
            let name = entry.file_name();
            if let Some(track_id) = name.to_str().and_then(|value| Uuid::parse_str(value).ok()) {
                directories.push(track_id);
            }
        }

        for chunk in directories.chunks(500) {
            let existing = match renditions::existing_track_ids(&self.pool, chunk).await {
                Ok(existing) => existing.into_iter().collect::<HashSet<_>>(),
                Err(error) => {
                    warn!(%error, "failed to check renditions for removed tracks");
                    return;
                }
            };

            for track_id in chunk.iter().filter(|id| !existing.contains(id)) {
                let path = self.renditions_dir.join(track_id.to_string());
                if tokio::fs::remove_dir_all(&path).await.is_ok() {
                    info!(%track_id, "removed renditions of deleted track");
                }
            }
        }
    }
}

fn io_error(context: &str, error: &std::io::Error) -> CoreError {
    CoreError::Internal(format!("{context}: {error}"))
}
