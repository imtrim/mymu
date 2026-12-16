use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use bytes::Bytes;
use futures_util::StreamExt;
use mc_core::{CoreError, Result, TranscodeMode, PRESETS};
use mc_crypto::MasterKey;
use mc_db::repos::{catalog, libraries, media_files, renditions, tag_edits, uploads};
use mc_db::PgPool;
use mc_media::{write_tags_to_bytes, write_tags_to_path, MediaMetadata, MediaParser, TagChanges};
use mc_queue::{Job, Queue};
use mc_runtime::StorageRegistry;
use mc_scanner::{ScanMode, Scanner};
use mc_storage::{Key, Storage};
use notify::event::ModifyKind;
use notify::{EventKind, RecursiveMode, Watcher};
use tokio::sync::{mpsc, RwLock};
use tracing::{error, info, warn};
use uuid::Uuid;

use crate::config::Config;

pub struct WorkerState {
    pub pool: PgPool,
    pub queue: Queue,
    pub scanner: Arc<Scanner>,
    pub parser: Arc<dyn MediaParser>,
    pub registry: Arc<RwLock<StorageRegistry>>,
    pub master_key: Option<MasterKey>,
    pub config: Config,
}

pub async fn refresh_watchers(
    state: &WorkerState,
    watchers: &mut HashMap<Uuid, notify::RecommendedWatcher>,
    tx: &mpsc::UnboundedSender<Vec<PathBuf>>,
) {
    let registry = state.registry.read().await.clone();
    let active = registry
        .libraries()
        .iter()
        .map(|library| library.id)
        .collect::<HashSet<_>>();
    watchers.retain(|library_id, _| active.contains(library_id));

    for library in registry.libraries() {
        if watchers.contains_key(&library.id) {
            continue;
        }
        let Some(storage) = registry.storage_for_library(library.id) else {
            continue;
        };
        let Some(root) = storage.local_path(&Key::root()) else {
            continue;
        };

        if !root.is_dir() {
            continue;
        }

        let sender = tx.clone();
        let mut watcher =
            match notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
                if let Ok(event) = result {
                    if matches!(
                        event.kind,
                        EventKind::Create(_)
                            | EventKind::Remove(_)
                            | EventKind::Modify(ModifyKind::Data(_))
                            | EventKind::Modify(ModifyKind::Name(_))
                    ) {
                        let _ = sender.send(event.paths);
                    }
                }
            }) {
                Ok(watcher) => watcher,
                Err(error) => {
                    warn!(library = %library.name, %error, "failed to create filesystem watcher");
                    continue;
                }
            };

        match watcher.watch(&root, RecursiveMode::Recursive) {
            Ok(()) => {
                info!(library = %library.name, root = %root.display(), "watching library");
                watchers.insert(library.id, watcher);
            }
            Err(error) => {
                warn!(library = %library.name, %error, "failed to watch library");
            }
        }
    }
}

pub async fn scan_paths(state: &WorkerState, paths: Vec<PathBuf>) {
    let registry = match StorageRegistry::load(&state.pool, state.master_key.as_ref()).await {
        Ok(registry) => registry,
        Err(error) => {
            error!(%error, "failed to reload storage registry");
            return;
        }
    };
    *state.registry.write().await = registry.clone();

    let mut by_library: HashMap<Uuid, HashSet<Key>> = HashMap::new();
    let mut full = false;

    for path in paths {
        let mut matched = false;
        for library in registry.libraries() {
            let Some(storage) = registry.storage_for_library(library.id) else {
                continue;
            };
            let Some(root) = storage.local_path(&Key::root()) else {
                continue;
            };
            let Ok(relative) = path.strip_prefix(&root) else {
                continue;
            };
            matched = true;
            if relative.as_os_str().is_empty() {
                full = true;
                continue;
            }
            let Some(relative) = relative.to_str() else {
                full = true;
                continue;
            };
            let Ok(key) = Key::new(relative.replace('\\', "/")) else {
                full = true;
                continue;
            };

            let mut keys = HashSet::new();
            let mut stream = storage.list(&key);
            while let Some(item) = stream.next().await {
                match item {
                    Ok(entry) => {
                        keys.insert(entry.key);
                    }
                    Err(mc_core::CoreError::NotFound { .. }) => {
                        if key
                            .as_str()
                            .rsplit('/')
                            .next()
                            .is_some_and(|name| name.contains('.'))
                        {
                            keys.insert(key.clone());
                        } else {
                            full = true;
                        }
                        break;
                    }
                    Err(error) => {
                        warn!(%error, key = %key, "failed to expand changed path");
                        full = true;
                        break;
                    }
                }
            }
            by_library.entry(library.id).or_default().extend(keys);
        }
        if !matched {
            full = true;
        }
    }

    if full {
        reload_and_scan(state).await;
        return;
    }

    for (library_id, keys) in by_library {
        let Some(library) = registry
            .libraries()
            .iter()
            .find(|library| library.id == library_id)
        else {
            continue;
        };
        let Some(storage) = registry.storage_for_library(library_id) else {
            continue;
        };
        if keys.is_empty() {
            continue;
        }
        match state
            .scanner
            .scan_library(
                library,
                storage,
                ScanMode::Paths(keys.into_iter().collect()),
            )
            .await
        {
            Ok(stats) => {
                metrics::counter!("mc_worker_scans_total", "mode" => "paths").increment(1);
                info!(library = %library.name, ?stats, "worker path scan finished");
            }
            Err(error) => {
                metrics::counter!("mc_worker_scans_total", "status" => "failed").increment(1);
                error!(library = %library.name, %error, "worker path scan failed");
            }
        }
    }

    plan_renditions(state).await;
}

pub async fn process_job(state: &WorkerState, job: Job) -> Result<()> {
    match job {
        Job::Scan => {
            reload_and_scan(state).await;
            Ok(())
        }
        Job::Import {
            upload_id,
            library_id,
            source_key,
        } => process_import(state, upload_id, library_id, source_key).await,
        Job::Writeback { tag_edit_id } => process_writeback(state, tag_edit_id).await,
        Job::Transcode { .. } => Err(CoreError::Validation(
            "transcode jobs are handled by the transcoder".to_owned(),
        )),
    }
}

pub async fn plan_renditions(state: &WorkerState) {
    if state.config.transcode_mode != TranscodeMode::OnUpload {
        return;
    }

    let presets = PRESETS
        .iter()
        .map(|preset| preset.id.to_owned())
        .collect::<Vec<_>>();
    let planned = match renditions::plan_all(&state.pool, &presets).await {
        Ok(planned) => planned,
        Err(error) => {
            warn!(%error, "failed to plan renditions");
            return;
        }
    };

    for item in &planned {
        if let Err(error) = state
            .queue
            .publish_transcode(item.track_id, &item.preset, &item.source_etag)
            .await
        {
            warn!(%error, track = %item.track_id, "failed to queue transcode");
        }
    }

    if !planned.is_empty() {
        info!(count = planned.len(), "queued renditions");
    }
}

pub async fn reload_and_scan(state: &WorkerState) {
    let registry = match StorageRegistry::load(&state.pool, state.master_key.as_ref()).await {
        Ok(registry) => registry,
        Err(error) => {
            error!(%error, "failed to reload storage registry");
            return;
        }
    };
    let libraries = registry.libraries().to_vec();
    *state.registry.write().await = registry.clone();

    for library in &libraries {
        let Some(storage) = registry.storage_for_library(library.id) else {
            warn!(library = %library.name, "library storage is unavailable");
            continue;
        };

        match state
            .scanner
            .scan_library(library, storage, ScanMode::Full)
            .await
        {
            Ok(stats) => {
                metrics::counter!("mc_worker_scans_total").increment(1);
                metrics::gauge!("mc_worker_files_seen").set(stats.files_seen as f64);
                info!(library = %library.name, ?stats, "worker scan finished")
            }
            Err(error) => {
                metrics::counter!("mc_worker_scans_total", "status" => "failed").increment(1);
                error!(library = %library.name, %error, "worker scan failed")
            }
        }
    }

    plan_renditions(state).await;
}

async fn process_import(
    state: &WorkerState,
    upload_id: Option<Uuid>,
    library_id: Uuid,
    source_key: String,
) -> Result<()> {
    let library = libraries::get(&state.pool, library_id)
        .await?
        .ok_or_else(|| CoreError::not_found("library", library_id))?;
    let registry = StorageRegistry::load(&state.pool, state.master_key.as_ref()).await?;
    *state.registry.write().await = registry.clone();
    let storage = registry
        .storage_for_library(library.id)
        .ok_or_else(|| CoreError::Unavailable("library storage is unavailable".to_owned()))?;

    let source_key = Key::new(source_key)?;
    let data = storage.read(&source_key).await?;
    let metadata = state.parser.parse(&data)?;
    let target_key = build_target_key(&state.config.import_path_template, &source_key, &metadata)?;

    if target_key != source_key {
        let target_key = unique_key(&storage, target_key, Uuid::now_v7()).await?;
        storage.rename(&source_key, &target_key).await?;
        info!(from = %source_key, to = %target_key, "imported file");

        if let Err(error) =
            media_files::delete_by_key(&state.pool, library.id, source_key.as_str()).await
        {
            warn!(%error, "failed to delete old media file after import");
        }
    }

    if let Err(error) = state
        .scanner
        .scan_library(&library, storage, ScanMode::Full)
        .await
    {
        warn!(library = %library.name, %error, "scan after import failed");
    }
    plan_renditions(state).await;

    if let Some(upload_id) = upload_id {
        if let Err(error) = uploads::finish(&state.pool, upload_id, "imported", None).await {
            warn!(%error, "failed to mark upload imported");
        }
    }

    Ok(())
}

fn build_target_key(template: &str, source: &Key, metadata: &MediaMetadata) -> Result<Key> {
    let ext = Path::new(source.as_str())
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("bin")
        .to_ascii_lowercase();
    let stem = Path::new(source.as_str())
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("track");
    let title = sanitize_component(metadata.title.as_deref().and_then(clean).unwrap_or(stem));
    let artist = sanitize_component(
        metadata
            .artist
            .as_deref()
            .and_then(clean)
            .unwrap_or("Unknown Artist"),
    );
    let album_artist = sanitize_component(
        metadata
            .album_artist
            .as_deref()
            .and_then(clean)
            .unwrap_or(&artist),
    );
    let album = sanitize_component(
        metadata
            .album
            .as_deref()
            .and_then(clean)
            .unwrap_or("Unknown Album"),
    );
    let year = metadata
        .year
        .filter(|year| *year > 0)
        .map_or_else(|| "Unknown Year".to_owned(), |year| year.to_string());
    let disc = format!("{:02}", metadata.disc_no.unwrap_or(0));
    let track = format!("{:02}", metadata.track_no.unwrap_or(0));
    let ext = sanitize_component(&ext);

    let mut rendered = template.to_owned();
    for (key, value) in [
        ("albumartist", album_artist.as_str()),
        ("artist", artist.as_str()),
        ("album", album.as_str()),
        ("year", year.as_str()),
        ("disc", disc.as_str()),
        ("track", track.as_str()),
        ("title", title.as_str()),
        ("ext", ext.as_str()),
    ] {
        rendered = rendered.replace(&format!("{{{key}}}"), value);
    }

    let segments = rendered
        .split('/')
        .map(sanitize_component)
        .filter(|segment| !segment.is_empty())
        .collect::<Vec<_>>();

    let mut path = if segments.is_empty() {
        format!("{album_artist}/{album}/{title}.{ext}")
    } else {
        segments.join("/")
    };

    if !path.to_ascii_lowercase().ends_with(&format!(".{ext}")) {
        path.push('.');
        path.push_str(&ext);
    }

    Key::new(path)
}

async fn unique_key(storage: &Arc<dyn Storage>, key: Key, job_id: Uuid) -> Result<Key> {
    match storage.stat(&key).await {
        Ok(_) => {
            let suffix = job_id.to_string().chars().take(8).collect::<String>();
            let path = key.as_str();
            let ext = Path::new(path)
                .extension()
                .and_then(|extension| extension.to_str())
                .unwrap_or("");

            let new_path = if ext.is_empty() {
                format!("{path}-{suffix}")
            } else {
                let stem = path.strip_suffix(&format!(".{ext}")).unwrap_or(path);
                format!("{stem}-{suffix}.{ext}")
            };

            Key::new(new_path)
        }
        Err(CoreError::NotFound { .. }) => Ok(key),
        Err(error) => Err(error),
    }
}

fn sanitize_component(value: &str) -> String {
    let cleaned = value
        .chars()
        .map(|character| {
            if character.is_control() || character == '/' || character == '\\' {
                '_'
            } else {
                character
            }
        })
        .collect::<String>();

    let trimmed = cleaned.trim().trim_matches('.').to_owned();

    if trimmed.is_empty() {
        "Unknown".to_owned()
    } else {
        trimmed.chars().take(120).collect()
    }
}

fn clean(value: &str) -> Option<&str> {
    let value = value.trim();
    if value.is_empty() {
        None
    } else {
        Some(value)
    }
}

#[cfg(test)]
mod tests {
    use mc_media::MediaMetadata;

    use super::{build_target_key, sanitize_component};
    use mc_storage::Key;

    #[test]
    fn renders_path_template() {
        let metadata = MediaMetadata {
            title: Some("Song / One".to_owned()),
            artist: Some("Artist".to_owned()),
            album_artist: Some("Album Artist".to_owned()),
            album: Some("Album".to_owned()),
            year: Some(2024),
            track_no: Some(3),
            disc_no: Some(1),
            ..MediaMetadata::default()
        };
        let source = Key::new("uploads/user/file.mp3").unwrap();
        let key = build_target_key(
            "{albumartist}/{year} - {album}/{disc}-{track} {title}.{ext}",
            &source,
            &metadata,
        )
        .unwrap();

        assert_eq!(
            key.as_str(),
            "Album Artist/2024 - Album/01-03 Song _ One.mp3"
        );
    }

    #[test]
    fn sanitizes_components() {
        assert_eq!(sanitize_component("../evil"), "_evil");
        assert_eq!(sanitize_component(""), "Unknown");
    }
}

async fn process_writeback(state: &WorkerState, tag_edit_id: Uuid) -> Result<()> {
    let edit = tag_edits::get(&state.pool, tag_edit_id)
        .await?
        .ok_or_else(|| CoreError::not_found("tag edit", tag_edit_id))?;

    if edit.status == "done" {
        return Ok(());
    }

    let changes: TagChanges = serde_json::from_value(edit.changes.clone())
        .map_err(|error| CoreError::Validation(format!("invalid tag changes: {error}")))?;
    tag_edits::set_status(&state.pool, edit.id, "processing").await?;

    let result = apply_writeback(state, &edit, &changes).await;

    match &result {
        Ok(()) => {
            tag_edits::finish(&state.pool, edit.id, "done", None).await?;
        }
        Err(error) => {
            let _ = tag_edits::finish(
                &state.pool,
                edit.id,
                "needs_review",
                Some(&error.to_string()),
            )
            .await;
        }
    }

    result
}

async fn apply_writeback(
    state: &WorkerState,
    edit: &tag_edits::TagEditRecord,
    changes: &TagChanges,
) -> Result<()> {
    let registry = StorageRegistry::load(&state.pool, state.master_key.as_ref()).await?;
    *state.registry.write().await = registry.clone();
    let artwork = edit.artwork_data.as_deref();
    let mut libraries_to_scan = HashSet::new();
    let mut applied = 0_u64;
    let visible = libraries::list(&state.pool)
        .await?
        .into_iter()
        .map(|library| library.id)
        .collect::<Vec<_>>();

    for track_id in &edit.track_ids {
        let Some(track) = catalog::get_track(&state.pool, *track_id, &visible).await? else {
            warn!(%track_id, "track disappeared before tag writeback");
            continue;
        };
        let storage = registry
            .storage_for_library(track.library_id)
            .ok_or_else(|| CoreError::Unavailable("library storage is unavailable".to_owned()))?;
        let key = Key::new(track.file_key.clone())?;

        if let Some(path) = storage.local_path(&key) {
            write_tags_to_path(&path, changes, artwork)?;
        } else {
            let data = storage.read(&key).await?.to_vec();
            let updated = write_tags_to_bytes(data, changes, artwork)?;
            storage.write(&key, Bytes::from(updated)).await?;
        }

        libraries_to_scan.insert(track.library_id);
        applied += 1;
    }

    if applied == 0 {
        return Err(CoreError::not_found("track", "all tracks disappeared"));
    }

    for library_id in libraries_to_scan {
        let Some(library) = libraries::get(&state.pool, library_id).await? else {
            continue;
        };
        let Some(storage) = registry.storage_for_library(library.id) else {
            continue;
        };

        state
            .scanner
            .scan_library(&library, storage, ScanMode::Full)
            .await?;
    }
    plan_renditions(state).await;

    Ok(())
}
