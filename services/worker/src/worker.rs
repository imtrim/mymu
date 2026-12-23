use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use futures_util::StreamExt;
use mc_core::{CoreError, Result, TagChanges, TranscodeMode, PRESETS};
use mc_crypto::MasterKey;
use mc_db::repos::libraries::LibraryRecord;
use mc_db::repos::{
    albums, artists, artworks, catalog, libraries, media_files, renditions, settings, storages,
    tag_edits, thumbs, uploads,
};
use mc_db::PgPool;
use mc_queue::{Job, Queue};
use mc_runtime::StorageRegistry;
use mc_storage::{Key, Storage};
use notify::event::ModifyKind;
use notify::{EventKind, RecursiveMode, Watcher};
use tokio::sync::{mpsc, RwLock};
use tracing::{error, info, warn};
use uuid::Uuid;

use crate::config::Config;
use crate::media::{write_tags_to_bytes, write_tags_to_path, MediaMetadata, MediaParser};
use crate::musicbrainz::{Choice, Filled, Known, MusicBrainz};
use crate::scanner::{ScanMode, Scanner};

const MISSING_FILE_RETENTION_DAYS: i32 = 30;
const SCAN_RETRY_ATTEMPTS: u32 = 15;
const SCAN_RETRY_DELAY: Duration = Duration::from_secs(2);
const HEAD_READ_BYTES: u64 = 1024 * 1024;

pub struct WorkerState {
    pub pool: PgPool,
    pub queue: Queue,
    pub scanner: Arc<Scanner>,
    pub parser: Arc<dyn MediaParser>,
    pub registry: Arc<RwLock<StorageRegistry>>,
    pub master_key: Option<MasterKey>,
    pub musicbrainz: Arc<MusicBrainz>,
    pub genius: Option<Arc<crate::genius::Genius>>,
    pub photos: Arc<crate::photos::Photos>,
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
    queue_artist_photos(state).await;
}

const PHOTOS_PER_JOB: usize = 200;

async fn queue_artist_photos(state: &WorkerState) {
    if !photos_enabled(state).await {
        return;
    }
    let job = Job::ArtistPhotos { artist_id: None };
    if let Err(error) = state.queue.publish(&job).await {
        warn!(%error, "failed to queue artist photo lookup");
    }
}

/// How many artworks one job makes previews for before queueing the rest.
const THUMBS_PER_JOB: i64 = 20;

/// Lossy WebP quality of the previews: small files that still look clean.
const THUMB_QUALITY: f32 = 78.0;

pub async fn queue_thumbnails(state: &WorkerState) {
    if let Err(error) = state.queue.publish(&Job::Thumbnails).await {
        warn!(%error, "failed to queue artwork previews");
    }
}

async fn process_thumbnails(state: &WorkerState) -> Result<()> {
    let pending = thumbs::missing(&state.pool, &thumbs::SIZES, THUMBS_PER_JOB).await?;
    let full = i64::try_from(pending.len()).unwrap_or(i64::MAX) >= THUMBS_PER_JOB;
    for (artwork_id, data) in pending {
        let previews = tokio::task::spawn_blocking(move || make_thumbnails(&data, &thumbs::SIZES))
            .await
            .map_err(|error| CoreError::Internal(format!("preview task: {error}")))?;
        if previews.is_none() {
            warn!(%artwork_id, "artwork could not be decoded for previews");
        }
        for (index, size) in thumbs::SIZES.iter().enumerate() {
            match previews.as_ref().and_then(|previews| previews.get(index)) {
                Some(bytes) => {
                    thumbs::save(&state.pool, artwork_id, *size, "image/webp", bytes).await?
                }
                None => thumbs::save(&state.pool, artwork_id, *size, "", &[]).await?,
            }
        }
    }
    if full {
        queue_thumbnails(state).await;
    }
    Ok(())
}

/// Square lossy WebP previews cut from the middle of the picture, one per
/// size and never larger than the picture itself: a 96 px one weighs a
/// couple of kilobytes where the cover can be a megabyte.
fn make_thumbnails(source: &[u8], sizes: &[i32]) -> Option<Vec<Vec<u8>>> {
    let decoded = image::load_from_memory(source).ok()?;
    let edge = decoded.width().min(decoded.height()).max(1);
    sizes
        .iter()
        .map(|size| {
            let size = u32::try_from(*size).ok()?.min(edge);
            let square = decoded
                .resize_to_fill(size, size, image::imageops::FilterType::CatmullRom)
                .into_rgb8();
            let encoded =
                webp::Encoder::from_rgb(square.as_raw(), size, size).encode(THUMB_QUALITY);
            Some(encoded.to_vec())
        })
        .collect()
}

async fn photos_enabled(state: &WorkerState) -> bool {
    settings::flag(&state.pool, settings::ARTIST_PHOTOS, true)
        .await
        .unwrap_or_else(|error| {
            warn!(%error, "failed to read the artist photo setting");
            false
        })
}

async fn process_artist_photos(state: &WorkerState, artist_id: Option<Uuid>) -> Result<()> {
    if !photos_enabled(state).await {
        return Ok(());
    }
    if let Some(artist_id) = artist_id {
        let Some(name) = artists::name(&state.pool, artist_id).await? else {
            return Ok(());
        };
        find_artist_photo(state, artist_id, &name, true).await?;
        return Ok(());
    }
    for _ in 0..PHOTOS_PER_JOB {
        let Some((artist_id, name)) = artists::claim_photo_lookup(&state.pool).await? else {
            return Ok(());
        };
        if let Err(error) = find_artist_photo(state, artist_id, &name, false).await {
            artists::forget_photo_check(&state.pool, artist_id).await?;
            return Err(error);
        }
    }
    queue_artist_photos(state).await;
    Ok(())
}

async fn find_artist_photo(
    state: &WorkerState,
    artist_id: Uuid,
    name: &str,
    explicit: bool,
) -> Result<bool> {
    let Some(photo) = state.photos.find(&state.musicbrainz, name).await? else {
        artists::mark_photo_checked(&state.pool, artist_id).await?;
        info!(artist = %name, "no artist photo found");
        return Ok(false);
    };
    let hash = blake3::hash(&photo.data).to_hex().to_string();
    let artwork_id = artworks::upsert(
        &state.pool,
        &artworks::NewArtwork {
            hash: &hash,
            source: "artist",
            mime: &photo.mime,
            data: &photo.data,
        },
    )
    .await?;
    let set = artists::set_photo(
        &state.pool,
        artist_id,
        artwork_id,
        photo.source,
        photo.mbid.as_deref(),
        explicit,
    )
    .await?;
    info!(artist = %name, source = photo.source, set, "found artist photo");
    Ok(set)
}

/// `last` is set on the final delivery, when a failure will not be retried.
pub async fn process_job(state: &WorkerState, job: Job, last: bool) -> Result<()> {
    match job {
        Job::Scan => {
            reload_and_scan(state).await;
            queue_thumbnails(state).await;
            Ok(())
        }
        Job::Import {
            upload_id,
            library_id,
            source_key,
        } => {
            let result = process_import(state, upload_id, library_id, source_key).await;
            queue_artist_photos(state).await;
            queue_thumbnails(state).await;
            result
        }
        Job::Writeback { tag_edit_id } => {
            let result = process_writeback(state, tag_edit_id, last).await;
            queue_artist_photos(state).await;
            queue_thumbnails(state).await;
            result
        }
        Job::ArtistPhotos { artist_id } => {
            let result = process_artist_photos(state, artist_id).await;
            queue_thumbnails(state).await;
            result
        }
        Job::Thumbnails => process_thumbnails(state).await,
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

async fn plan_track_renditions(state: &WorkerState, track_id: Uuid) {
    if state.config.transcode_mode != TranscodeMode::OnUpload {
        return;
    }

    for preset in PRESETS {
        match renditions::request(&state.pool, track_id, preset.id).await {
            Ok(Some(item)) => {
                if let Err(error) = state
                    .queue
                    .publish_transcode(item.track_id, &item.preset, &item.source_etag)
                    .await
                {
                    warn!(%error, track = %item.track_id, "failed to queue transcode");
                }
            }
            Ok(None) => {}
            Err(error) => warn!(%error, track = %track_id, "failed to plan renditions"),
        }
    }
}

pub async fn purge_missing_files(state: &WorkerState) {
    let purged = match media_files::purge_missing(&state.pool, MISSING_FILE_RETENTION_DAYS).await {
        Ok(purged) => purged,
        Err(error) => {
            warn!(%error, "failed to purge missing media files");
            return;
        }
    };
    if purged == 0 {
        return;
    }

    let removed_albums = match albums::delete_empty(&state.pool).await {
        Ok(removed) => removed,
        Err(error) => {
            warn!(%error, "failed to remove empty albums");
            0
        }
    };
    let removed_artists = match artists::delete_empty(&state.pool).await {
        Ok(removed) => removed,
        Err(error) => {
            warn!(%error, "failed to remove empty artists");
            0
        }
    };
    info!(
        purged,
        removed_albums, removed_artists, "purged long-missing media files"
    );
}

async fn scan_keys(
    state: &WorkerState,
    library: &LibraryRecord,
    storage: &Arc<dyn Storage>,
    keys: Vec<Key>,
) -> Result<()> {
    let mut attempt = 0;
    loop {
        attempt += 1;
        let mode = ScanMode::Paths(keys.clone());
        match state
            .scanner
            .scan_library(library, storage.clone(), mode)
            .await
        {
            Ok(stats) => {
                info!(library = %library.name, ?stats, "worker path scan finished");
                return Ok(());
            }
            Err(CoreError::Conflict(_)) if attempt < SCAN_RETRY_ATTEMPTS => {
                tokio::time::sleep(SCAN_RETRY_DELAY).await;
            }
            Err(error) => return Err(error),
        }
    }
}

async fn read_metadata(
    state: &WorkerState,
    storage: &Arc<dyn Storage>,
    key: &Key,
) -> Result<MediaMetadata> {
    let parser = state.parser.clone();
    if let Some(path) = storage.local_path(key) {
        let metadata = tokio::task::spawn_blocking(move || parser.parse_path(&path))
            .await
            .map_err(|error| CoreError::Internal(format!("parse audio task: {error}")))??;
        return Ok(metadata);
    }

    let size = storage.stat(key).await?.size;
    if size > HEAD_READ_BYTES {
        let head = storage.read_range(key, 0..HEAD_READ_BYTES).await?;
        let head_parser = parser.clone();
        let parsed = tokio::task::spawn_blocking(move || head_parser.parse(&head))
            .await
            .map_err(|error| CoreError::Internal(format!("parse audio task: {error}")))?;
        if let Ok(metadata) = parsed {
            return Ok(metadata);
        }
    }

    let data = storage.read(key).await?;
    let metadata = tokio::task::spawn_blocking(move || parser.parse(&data))
        .await
        .map_err(|error| CoreError::Internal(format!("parse audio task: {error}")))??;
    Ok(metadata)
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
    queue_artist_photos(state).await;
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
    let upload = match upload_id {
        Some(upload_id) => uploads::get(&state.pool, upload_id).await?,
        None => None,
    };

    let source_key = Key::new(source_key)?;
    let clear = upload
        .as_ref()
        .map(|upload| upload.clear_tags.clone())
        .unwrap_or_default();
    if !clear.is_empty() {
        let changes = TagChanges {
            clear,
            ..TagChanges::default()
        };
        match write_tags(&storage, &source_key, &changes, None).await {
            Ok(()) => {
                info!(key = %source_key, cleared = ?changes.clear, "cleared tags before lookup")
            }
            Err(error) => warn!(%error, "failed to clear tags of an upload"),
        }
    }
    let mut metadata = read_metadata(state, &storage, &source_key).await?;
    if lookup_enabled(state).await {
        match lookup(state, &metadata, &source_key).await {
            Ok(Some(filled)) => {
                let written = write_tags(
                    &storage,
                    &source_key,
                    &filled.changes,
                    filled.artwork.as_deref(),
                )
                .await;
                match written {
                    Ok(()) => {
                        info!(key = %source_key, changes = ?filled.changes, "filled tags from MusicBrainz");
                        metadata = read_metadata(state, &storage, &source_key).await?;
                    }
                    Err(error) => warn!(%error, "failed to write tags found in MusicBrainz"),
                }
            }
            Ok(None) => {}
            Err(error) => warn!(%error, "MusicBrainz lookup failed during import"),
        }
    }
    let target_key = build_target_key(&state.config.import_path_template, &source_key, &metadata)?;

    let imported_key = if target_key == source_key {
        source_key
    } else {
        let target_key = unique_key(&storage, target_key, Uuid::now_v7()).await?;
        storage.rename(&source_key, &target_key).await?;
        info!(from = %source_key, to = %target_key, "imported file");

        let from = source_key.as_str();
        let to = target_key.as_str();
        if let Err(error) = media_files::rename_key(&state.pool, library.id, from, to).await {
            warn!(%error, "failed to move media file record after import");
        }
        target_key
    };

    if let Err(error) = scan_keys(state, &library, &storage, vec![imported_key.clone()]).await {
        warn!(library = %library.name, %error, "scan after import failed");
    }

    let key = imported_key.as_str();
    if let Some(user_id) = upload.map(|upload| upload.user_id) {
        let recorded = media_files::set_uploaded_by(&state.pool, library.id, key, user_id).await;
        if let Err(error) = recorded {
            warn!(%error, "failed to record uploader on imported file");
        }
    }

    match media_files::track_for_key(&state.pool, library.id, key).await {
        Ok(Some(track_id)) => plan_track_renditions(state, track_id).await,
        Ok(None) => {}
        Err(error) => warn!(%error, "failed to find imported track"),
    }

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
        &metadata
            .album_artist
            .as_deref()
            .and_then(clean)
            .map_or_else(|| crate::credits::primary(&artist), str::to_owned),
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
    let disc = format!(
        "{:02}",
        metadata.disc_no.filter(|disc| *disc > 0).unwrap_or(1)
    );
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

async fn process_writeback(state: &WorkerState, tag_edit_id: Uuid, last: bool) -> Result<()> {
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
        Ok(outcome) if outcome.busy && !last => {
            // MusicBrainz was busy for some tracks: the others are written,
            // and the queue runs the edit again later; finished tracks need
            // nothing more, so the retry only looks up the missed ones.
            let note = format!(
                "MusicBrainz is busy, will retry shortly. {}",
                outcome.note.as_deref().unwrap_or_default()
            );
            tag_edits::finish(&state.pool, edit.id, "pending", Some(note.trim())).await?;
            return Err(CoreError::Unavailable("MusicBrainz is busy".to_owned()));
        }
        Ok(outcome) => {
            tag_edits::finish(&state.pool, edit.id, "done", outcome.note.as_deref()).await?;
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

    result.map(|_| ())
}

struct Writeback {
    note: Option<String>,
    busy: bool,
}

async fn apply_writeback(
    state: &WorkerState,
    edit: &tag_edits::TagEditRecord,
    changes: &TagChanges,
) -> Result<Writeback> {
    if changes.lookup && !lookup_enabled(state).await {
        return Err(CoreError::Conflict(
            "MusicBrainz tag lookup is turned off in settings".to_owned(),
        ));
    }
    let registry = StorageRegistry::load(&state.pool, state.master_key.as_ref()).await?;
    *state.registry.write().await = registry.clone();
    let changes = Arc::new(changes.clone());
    let artwork: Option<Arc<[u8]>> = edit.artwork_data.as_deref().map(Arc::from);
    let visible = libraries::list(&state.pool)
        .await?
        .into_iter()
        .map(|library| library.id)
        .collect::<Vec<_>>();

    let mut tracks = Vec::with_capacity(edit.track_ids.len());
    for track_id in &edit.track_ids {
        let Some(track) = catalog::get_track(&state.pool, *track_id, &visible).await? else {
            warn!(%track_id, "track disappeared before tag writeback");
            continue;
        };
        tracks.push(track);
    }

    if tracks.is_empty() {
        return Err(CoreError::not_found("track", "all tracks disappeared"));
    }

    let library_ids = tracks
        .iter()
        .map(|track| track.library_id)
        .collect::<HashSet<_>>();
    for library_id in &library_ids {
        if storages::library_is_read_only(&state.pool, *library_id).await? {
            return Err(CoreError::Conflict(
                "library storage is read-only".to_owned(),
            ));
        }
    }

    let organize = settings::flag(&state.pool, settings::ORGANIZE_FILES, true)
        .await
        .unwrap_or_else(|error| {
            warn!(%error, "failed to read the file organizing setting");
            false
        });
    let mut keys_by_library: HashMap<Uuid, Vec<Key>> = HashMap::new();
    let mut written = Vec::with_capacity(tracks.len());
    let mut missed = Vec::new();
    let mut failure = None;
    for track in &tracks {
        let storage = registry
            .storage_for_library(track.library_id)
            .ok_or_else(|| CoreError::Unavailable("library storage is unavailable".to_owned()))?;
        let key = Key::new(track.file_key.clone())?;
        let mut track_changes = TagChanges {
            lookup: false,
            ..(*changes).clone()
        };
        let mut track_artwork = artwork.clone();

        if changes.lookup {
            let metadata = read_metadata(state, &storage, &key).await?;
            match lookup(state, &metadata, &key).await {
                Ok(Some(filled)) => merge(&mut track_changes, &mut track_artwork, filled),
                Ok(None) => missed.push(track.title.clone()),
                Err(error) => {
                    warn!(%error, track = %track.id, "MusicBrainz lookup failed");
                    missed.push(track.title.clone());
                    failure = Some(error.to_string());
                }
            }
        }

        let unchanged = track_changes.is_empty() && track_artwork.is_none();
        if !unchanged {
            write_tags(&storage, &key, &track_changes, track_artwork.as_deref()).await?;
        }
        let moved = if organize {
            match relocate(state, track.library_id, &storage, &key).await {
                Ok(moved) => moved,
                Err(error) => {
                    warn!(%error, key = %key, "failed to move file after tag writeback");
                    key.clone()
                }
            }
        } else {
            key.clone()
        };
        if unchanged && moved == key {
            continue;
        }
        let key = moved;
        keys_by_library
            .entry(track.library_id)
            .or_default()
            .push(key);
        written.push(track.id);
    }

    for (library_id, keys) in keys_by_library {
        let Some(library) = libraries::get(&state.pool, library_id).await? else {
            continue;
        };
        let Some(storage) = registry.storage_for_library(library.id) else {
            continue;
        };

        scan_keys(state, &library, &storage, keys).await?;
    }

    for track_id in written {
        plan_track_renditions(state, track_id).await;
    }

    let busy = failure.is_some();
    let note = match (missed.is_empty(), failure) {
        (true, _) => None,
        (false, Some(error)) => Some(format!("{error}. Unchanged: {}", missed.join(", "))),
        (false, None) => Some(format!("Not found in MusicBrainz: {}", missed.join(", "))),
    };
    Ok(Writeback { note, busy })
}

/// Moves a file to where the import template puts it after its tags changed,
/// keeping its media file record so the track, favourites and playlists stay.
async fn relocate(
    state: &WorkerState,
    library_id: Uuid,
    storage: &Arc<dyn Storage>,
    key: &Key,
) -> Result<Key> {
    let metadata = read_metadata(state, storage, key).await?;
    let target = build_target_key(&state.config.import_path_template, key, &metadata)?;
    if target == *key {
        return Ok(key.clone());
    }
    let target = unique_key(storage, target, Uuid::now_v7()).await?;
    storage.rename(key, &target).await?;
    let renamed =
        media_files::rename_key(&state.pool, library_id, key.as_str(), target.as_str()).await;
    if !matches!(renamed, Ok(1)) {
        storage.rename(&target, key).await?;
        renamed?;
        return Ok(key.clone());
    }
    info!(from = %key, to = %target, "moved file to match its tags");
    remove_empty_folders(storage, key);
    Ok(target)
}

fn remove_empty_folders(storage: &Arc<dyn Storage>, key: &Key) {
    let mut folder = Path::new(key.as_str()).parent();
    while let Some(path) = folder.filter(|path| !path.as_os_str().is_empty()) {
        let Some(local) = path
            .to_str()
            .and_then(|path| Key::new(path).ok())
            .and_then(|key| storage.local_path(&key))
        else {
            return;
        };
        if std::fs::remove_dir(&local).is_err() {
            return;
        }
        folder = path.parent();
    }
}

async fn write_tags(
    storage: &Arc<dyn Storage>,
    key: &Key,
    changes: &TagChanges,
    artwork: Option<&[u8]>,
) -> Result<()> {
    let changes = changes.clone();
    let artwork: Option<Vec<u8>> = artwork.map(<[u8]>::to_vec);
    if let Some(path) = storage.local_path(key) {
        return tokio::task::spawn_blocking(move || {
            write_tags_to_path(&path, &changes, artwork.as_deref())
        })
        .await
        .map_err(|error| CoreError::Internal(format!("tag writeback task: {error}")))?;
    }
    let data = storage.read(key).await?.to_vec();
    let updated = tokio::task::spawn_blocking(move || {
        write_tags_to_bytes(data, &changes, artwork.as_deref())
    })
    .await
    .map_err(|error| CoreError::Internal(format!("tag writeback task: {error}")))??;
    storage.write(key, Bytes::from(updated)).await?;
    Ok(())
}

fn merge(changes: &mut TagChanges, artwork: &mut Option<Arc<[u8]>>, filled: Filled) {
    let found = filled.changes;
    changes.album = changes.album.take().or(found.album);
    changes.album_artist = changes.album_artist.take().or(found.album_artist);
    changes.year = changes.year.or(found.year);
    changes.track_no = changes.track_no.or(found.track_no);
    changes.disc_no = changes.disc_no.or(found.disc_no);
    changes.genres = changes.genres.take().or(found.genres);
    changes.credits = changes.credits.take().or(found.credits);
    if artwork.is_none() {
        *artwork = filled.artwork.map(Arc::from);
    }
}

async fn lookup_enabled(state: &WorkerState) -> bool {
    settings::flag(&state.pool, settings::METADATA_LOOKUP, true)
        .await
        .unwrap_or_else(|error| {
            warn!(%error, "failed to read the metadata lookup setting");
            false
        })
}

async fn lookup(
    state: &WorkerState,
    metadata: &MediaMetadata,
    key: &Key,
) -> Result<Option<Filled>> {
    let present = |value: &Option<String>| value.as_deref().and_then(clean).map(str::to_owned);
    let artist = present(&metadata.artist).unwrap_or_default();
    let album_artist = present(&metadata.album_artist);
    let owner = album_artist
        .clone()
        .unwrap_or_else(|| crate::credits::primary(&artist));
    let known = Known {
        title: present(&metadata.title).unwrap_or_else(|| {
            Path::new(key.as_str())
                .file_stem()
                .and_then(|stem| stem.to_str())
                .unwrap_or_default()
                .to_owned()
        }),
        artist,
        album: present(&metadata.album),
        album_artist,
        year: metadata.year.filter(|year| *year > 0),
        track_no: metadata.track_no.filter(|number| *number > 0),
        duration_ms: metadata.duration_ms,
        has_artwork: metadata.artwork.is_some(),
        genres: metadata.genres.clone(),
        has_credits: !metadata.credits.is_empty(),
        library_albums: if owner.is_empty() {
            Vec::new()
        } else {
            albums::titles_by_artist(&state.pool, &owner).await?
        },
    };
    let choice = settings::text(&state.pool, settings::ALBUM_CHOICE, "latest")
        .await
        .map(|value| Choice::parse(&value))
        .unwrap_or_default();
    if !crate::musicbrainz::needs_lookup(&known, choice) {
        return Ok(None);
    }
    let filled = state.musicbrainz.fill(&known, choice).await?;
    let mut filled = album_genres(state, &known, owner, filled).await?;
    let credited = known.has_credits
        || filled
            .as_ref()
            .is_some_and(|filled| filled.changes.credits.is_some());
    if let Some(genius) = state.genius.as_ref().filter(|_| !credited) {
        match genius.credits(&known.title, &known.artist).await {
            Ok(found) if !found.is_empty() => {
                filled
                    .get_or_insert_with(|| Filled {
                        changes: TagChanges::default(),
                        artwork: None,
                    })
                    .changes
                    .credits = Some(found);
            }
            Ok(_) => {}
            Err(error) => warn!(%error, "genius credit lookup failed"),
        }
    }
    Ok(filled)
}

/// MusicBrainz search often misses fresh tracks that the album's other
/// tracks were found by; the genres are the album's anyway.
async fn album_genres(
    state: &WorkerState,
    known: &Known,
    owner: String,
    filled: Option<Filled>,
) -> Result<Option<Filled>> {
    if !crate::musicbrainz::genres_missing(known)
        || filled
            .as_ref()
            .is_some_and(|filled| filled.changes.genres.is_some())
    {
        return Ok(filled);
    }
    let changes = filled.as_ref().map(|filled| &filled.changes);
    let album = changes
        .and_then(|changes| changes.album.clone())
        .or_else(|| known.album.clone());
    let owner = changes
        .and_then(|changes| changes.album_artist.clone())
        .unwrap_or(owner);
    let Some(album) = album.filter(|_| !owner.is_empty()) else {
        return Ok(filled);
    };
    let genres: Vec<String> = albums::genres_of(&state.pool, &owner, &album)
        .await?
        .into_iter()
        .filter(|genre| !crate::musicbrainz::junk_genre(genre))
        .take(3)
        .collect();
    if genres.is_empty() {
        return Ok(filled);
    }
    let mut filled = filled.unwrap_or(Filled {
        changes: TagChanges::default(),
        artwork: None,
    });
    filled.changes.genres = Some(genres);
    Ok(Some(filled))
}

#[cfg(test)]
mod tests {
    use super::{build_target_key, sanitize_component, MediaMetadata};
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
