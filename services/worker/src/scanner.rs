use std::collections::HashSet;
use std::path::Path;
use std::sync::Arc;

use futures_util::StreamExt;
use mc_core::CoreError;
use mc_core::Result;
use mc_db::repos::libraries::LibraryRecord;
use mc_db::repos::media_files::{MediaFileState, NewMediaFile};
use mc_db::repos::tracks::{NewTrack, TrackArtist};
use mc_db::repos::{albums, artists, artworks, credits, genres, media_files, scan_runs, tracks};
use mc_db::PgPool;
use mc_storage::{Entry, Key, Meta, Storage};
use serde::Serialize;
use sqlx::pool::PoolConnection;
use sqlx::{PgConnection, Postgres};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tracing::{info, warn};

use crate::media::{ArtworkData, MediaMetadata, MediaParser};

const GLOBAL_SCAN_LOCK: i64 = 42424243;

const UNKNOWN_ARTIST: &str = "Unknown Artist";
const UNKNOWN_ALBUM: &str = "Unknown Album";

const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "flac", "ogg", "oga", "opus", "m4a", "mp4", "aac", "wav", "aiff", "aif", "wv", "ape",
    "mpc", "wma",
];

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ScanMode {
    Full,
    Paths(Vec<Key>),
}

impl ScanMode {
    #[must_use]
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::Paths(_) => "paths",
        }
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct ScanStats {
    pub files_seen: u64,
    pub added: u64,
    pub updated: u64,
    pub unchanged: u64,
    pub removed: u64,
    pub tags_read: u64,
    pub duplicates: u64,
    pub errors: u64,
}

pub struct Scanner {
    pool: PgPool,
    parser: Arc<dyn MediaParser>,
}

impl Scanner {
    #[must_use]
    pub fn new(pool: PgPool, parser: Arc<dyn MediaParser>) -> Self {
        Self { pool, parser }
    }

    pub async fn scan_library(
        &self,
        library: &LibraryRecord,
        storage: Arc<dyn Storage>,
        mode: ScanMode,
    ) -> Result<ScanStats> {
        let lock_key = i64::from_be_bytes(
            library.id.as_bytes()[..8]
                .try_into()
                .expect("uuid prefix is eight bytes"),
        );
        let mut lock =
            ScanLock::acquire(&self.pool, lock_key, matches!(mode, ScanMode::Full)).await?;

        let run_id = match scan_runs::start(&self.pool, library.id, mode.as_str()).await {
            Ok(run_id) => run_id,
            Err(error) => {
                lock.release().await;
                return Err(error);
            }
        };
        let mut run = ScanRunGuard {
            pool: self.pool.clone(),
            run_id,
            finished: false,
        };

        let result = self.scan(library, storage, &mode).await;
        lock.release().await;

        let finished = match &result {
            Ok(stats) => {
                let counters = serde_json::to_value(stats).unwrap_or_default();
                scan_runs::finish(&self.pool, run_id, "completed", &counters, None).await
            }
            Err(error) => {
                let counters = serde_json::json!({});
                scan_runs::finish(
                    &self.pool,
                    run_id,
                    "failed",
                    &counters,
                    Some(&error.to_string()),
                )
                .await
            }
        };
        run.finished = finished.is_ok();
        finished?;

        result
    }

    async fn scan(
        &self,
        library: &LibraryRecord,
        storage: Arc<dyn Storage>,
        mode: &ScanMode,
    ) -> Result<ScanStats> {
        let existing = media_files::load_indexed(&self.pool, library.id).await?;
        let mut stats = ScanStats::default();

        if let ScanMode::Paths(keys) = mode {
            for key in keys {
                stats.files_seen += 1;
                if !is_audio_key(key.as_str()) {
                    continue;
                }

                let entry = match storage.stat(key).await {
                    Ok(meta) => Entry {
                        key: key.clone(),
                        meta,
                    },
                    Err(mc_core::CoreError::NotFound { .. }) => {
                        stats.removed += media_files::mark_missing(
                            &self.pool,
                            library.id,
                            &[key.as_str().to_owned()],
                        )
                        .await?;
                        continue;
                    }
                    Err(error) => {
                        stats.errors += 1;
                        warn!(key = %key, %error, "failed to stat changed file");
                        continue;
                    }
                };

                if !needs_index(existing.get(entry.key.as_str()), &entry.meta) {
                    stats.unchanged += 1;
                    continue;
                }

                self.index_or_record(library, &storage, &entry, &existing, &mut stats)
                    .await;
            }

            let removed_albums = albums::delete_empty(&self.pool).await?;
            let removed_artists = artists::delete_empty(&self.pool).await?;
            if removed_albums > 0 || removed_artists > 0 {
                info!(
                    removed_albums,
                    removed_artists, "removed empty catalog entries"
                );
            }

            info!(?stats, "path scan finished");
            return Ok(stats);
        }

        let prefix = Key::new(library.root_prefix.as_str())?;
        let mut stream = storage.list(&prefix);
        let mut seen = HashSet::new();
        let mut pending = Vec::new();
        let mut listing_failed = false;

        while let Some(item) = stream.next().await {
            let entry = match item {
                Ok(entry) => entry,
                Err(error) => {
                    stats.errors += 1;
                    listing_failed = true;
                    warn!(%error, "storage listing failed");
                    continue;
                }
            };

            if !is_audio_key(entry.key.as_str()) {
                continue;
            }

            stats.files_seen += 1;
            seen.insert(entry.key.as_str().to_owned());

            if !needs_index(existing.get(entry.key.as_str()), &entry.meta) {
                stats.unchanged += 1;
                continue;
            }

            let was_known = existing.contains_key(entry.key.as_str());
            pending.push((entry, was_known));
        }

        let mut pending = futures_util::stream::iter(pending)
            .map(|(entry, was_known)| {
                let storage = storage.clone();
                async move {
                    let outcome = self.index_entry(library, &storage, &entry, was_known).await;
                    (entry, was_known, outcome)
                }
            })
            .buffer_unordered(4);
        while let Some((entry, was_known, result)) = pending.next().await {
            stats.tags_read += 1;
            match result {
                Ok(IndexOutcome::Indexed) => {
                    if was_known {
                        stats.updated += 1;
                    } else {
                        stats.added += 1;
                    }
                }
                Ok(IndexOutcome::Duplicate) => {
                    stats.duplicates += 1;
                }
                Err(error) => {
                    stats.errors += 1;
                    warn!(key = %entry.key, %error, "failed to index file");
                    if let Err(mark_error) =
                        media_files::mark_failed(&self.pool, library.id, entry.key.as_str()).await
                    {
                        warn!(key = %entry.key, %mark_error, "failed to mark media file");
                    }
                }
            }
        }

        if listing_failed {
            warn!(
                library = %library.name,
                "storage listing was incomplete, skipping missing file detection"
            );
        } else if seen.is_empty() && !existing.is_empty() {
            warn!(
                library = %library.name,
                indexed = existing.len(),
                "storage listing returned no audio files, skipping missing file detection"
            );
        } else {
            let removed = existing
                .keys()
                .filter(|key| !seen.contains(*key))
                .cloned()
                .collect::<Vec<_>>();
            stats.removed = media_files::mark_missing(&self.pool, library.id, &removed).await?;
        }
        let removed_albums = albums::delete_empty(&self.pool).await?;
        let removed_artists = artists::delete_empty(&self.pool).await?;
        if removed_albums > 0 || removed_artists > 0 {
            info!(
                removed_albums,
                removed_artists, "removed empty catalog entries"
            );
        }

        info!(?stats, "scan finished");
        Ok(stats)
    }

    async fn index_or_record(
        &self,
        library: &LibraryRecord,
        storage: &Arc<dyn Storage>,
        entry: &Entry,
        existing: &std::collections::HashMap<String, MediaFileState>,
        stats: &mut ScanStats,
    ) {
        let was_known = existing.contains_key(entry.key.as_str());
        stats.tags_read += 1;
        match self.index_entry(library, storage, entry, was_known).await {
            Ok(IndexOutcome::Indexed) => {
                if was_known {
                    stats.updated += 1;
                } else {
                    stats.added += 1;
                }
            }
            Ok(IndexOutcome::Duplicate) => {
                stats.duplicates += 1;
            }
            Err(error) => {
                stats.errors += 1;
                warn!(key = %entry.key, %error, "failed to index file");
                if let Err(mark_error) =
                    media_files::mark_failed(&self.pool, library.id, entry.key.as_str()).await
                {
                    warn!(key = %entry.key, %mark_error, "failed to mark media file");
                }
            }
        }
    }

    async fn read_media(
        &self,
        storage: &Arc<dyn Storage>,
        entry: &Entry,
    ) -> Result<(MediaMetadata, String)> {
        if let Some(path) = storage.local_path(&entry.key) {
            let parser = self.parser.clone();
            let parse_path = path.clone();
            let metadata = tokio::task::spawn_blocking(move || parser.parse_path(&parse_path))
                .await
                .map_err(|error| CoreError::Internal(format!("parse audio task: {error}")))??;
            let content_hash = hash_file(&path).await?;
            return Ok((metadata, content_hash));
        }

        let meta = storage.stat(&entry.key).await?;
        let head_size = meta.size.min(1024 * 1024);
        if head_size > 0 {
            if let Ok(head) = storage.read_range(&entry.key, 0..head_size).await {
                if let Ok(metadata) = self.parser.parse(&head) {
                    return Ok((metadata, meta.etag));
                }
            }
        }

        let temporary = tempfile::Builder::new()
            .prefix("mc-scan-")
            .tempfile()
            .map_err(|error| CoreError::Unavailable(format!("create scan temp file: {error}")))?;
        let mut file =
            tokio::fs::File::from_std(temporary.reopen().map_err(|error| {
                CoreError::Unavailable(format!("open scan temp file: {error}"))
            })?);
        let mut hasher = blake3::Hasher::new();
        let mut offset = 0_u64;
        const CHUNK: u64 = 4 * 1024 * 1024;
        while offset < meta.size {
            let end = (offset + CHUNK).min(meta.size);
            let bytes = storage.read_range(&entry.key, offset..end).await?;
            hasher.update(&bytes);
            file.write_all(&bytes).await.map_err(|error| {
                CoreError::Unavailable(format!("write scan temp file: {error}"))
            })?;
            offset = end;
        }
        file.flush()
            .await
            .map_err(|error| CoreError::Unavailable(format!("flush scan temp file: {error}")))?;
        drop(file);

        let parser = self.parser.clone();
        let parse_path = temporary.path().to_path_buf();
        let metadata = tokio::task::spawn_blocking(move || parser.parse_path(&parse_path))
            .await
            .map_err(|error| CoreError::Internal(format!("parse audio task: {error}")))??;

        Ok((metadata, hasher.finalize().to_hex().to_string()))
    }

    async fn index_entry(
        &self,
        library: &LibraryRecord,
        storage: &Arc<dyn Storage>,
        entry: &Entry,
        was_known: bool,
    ) -> Result<IndexOutcome> {
        let (metadata, content_hash) = self.read_media(storage, entry).await?;

        let title = metadata
            .title
            .as_deref()
            .and_then(clean)
            .map(str::to_owned)
            .unwrap_or_else(|| file_stem(entry.key.as_str()));
        let artist_name = metadata
            .artist
            .as_deref()
            .and_then(clean)
            .unwrap_or(UNKNOWN_ARTIST);
        let mut credited = crate::credits::split(artist_name);
        if credited.is_empty() {
            credited.push(artist_name.to_owned());
        }
        let album_artist_name = metadata
            .album_artist
            .as_deref()
            .and_then(clean)
            .map_or_else(|| credited[0].clone(), str::to_owned);
        let album_title = metadata
            .album
            .as_deref()
            .and_then(clean)
            .unwrap_or(UNKNOWN_ALBUM);
        let year = metadata.year.unwrap_or(0);

        let artwork_id = self.store_artwork(metadata.artwork.as_ref()).await?;
        let file_id = self
            .store_media_file(library, entry, &metadata, &content_hash)
            .await?;

        if !was_known {
            let candidate = media_files::find_track_by_content_hash(
                &self.pool,
                library.id,
                &content_hash,
                file_id,
            )
            .await?;
            if let Some(candidate) = candidate {
                if candidate.scan_state == "indexed" && still_present(storage, &candidate.key).await
                {
                    media_files::mark_duplicate(&self.pool, library.id, entry.key.as_str()).await?;
                    tracing::debug!(
                        key = %entry.key,
                        track = %candidate.track_id,
                        "duplicate media file skipped"
                    );
                    return Ok(IndexOutcome::Duplicate);
                }

                let moved = media_files::move_track(
                    &self.pool,
                    candidate.track_id,
                    candidate.file_id,
                    file_id,
                )
                .await?;
                if moved {
                    info!(
                        from = %candidate.key,
                        to = %entry.key,
                        track = %candidate.track_id,
                        "media file moved"
                    );
                }
            }
        }

        let mut main_artist_ids = Vec::with_capacity(credited.len());
        for name in &credited {
            main_artist_ids.push(artists::upsert(&self.pool, name).await?);
        }
        let album_artist_id = artists::upsert(&self.pool, &album_artist_name).await?;
        let album_id =
            albums::upsert(&self.pool, album_title, album_artist_id, year, artwork_id).await?;

        let track_id = tracks::upsert(
            &self.pool,
            &NewTrack {
                title: &title,
                album_id,
                disc_no: i32::try_from(metadata.disc_no.unwrap_or(0)).unwrap_or(0),
                track_no: i32::try_from(metadata.track_no.unwrap_or(0)).unwrap_or(0),
                year,
                duration_ms: metadata.duration_ms,
                lyrics: metadata.lyrics.as_deref(),
                primary_file_id: file_id,
            },
        )
        .await?;

        let mut track_artists = main_artist_ids
            .iter()
            .zip(0..)
            .map(|(artist_id, position)| TrackArtist {
                artist_id: *artist_id,
                role: "main",
                position,
            })
            .collect::<Vec<_>>();
        if !main_artist_ids.contains(&album_artist_id) {
            track_artists.push(TrackArtist {
                artist_id: album_artist_id,
                role: "album",
                position: i32::try_from(track_artists.len()).unwrap_or(i32::MAX),
            });
        }
        tracks::set_artists(&self.pool, track_id, &track_artists).await?;
        genres::set_for_track(&self.pool, track_id, &metadata.genres).await?;
        credits::set_for_track(&self.pool, track_id, &metadata.credits).await?;

        Ok(IndexOutcome::Indexed)
    }

    async fn store_artwork(&self, artwork: Option<&ArtworkData>) -> Result<Option<uuid::Uuid>> {
        let Some(artwork) = artwork else {
            return Ok(None);
        };

        artworks::upsert(
            &self.pool,
            &artworks::NewArtwork {
                hash: &artwork.hash,
                source: "embedded",
                mime: &artwork.mime,
                data: &artwork.data,
            },
        )
        .await
        .map(Some)
    }

    async fn store_media_file(
        &self,
        library: &LibraryRecord,
        entry: &Entry,
        metadata: &MediaMetadata,
        content_hash: &str,
    ) -> Result<uuid::Uuid> {
        media_files::upsert(
            &self.pool,
            &NewMediaFile {
                library_id: library.id,
                key: entry.key.as_str(),
                size: i64::try_from(entry.meta.size).unwrap_or(i64::MAX),
                etag: &entry.meta.etag,
                mtime_ms: i64::try_from(entry.meta.modified_ms).unwrap_or(i64::MAX),
                format: metadata.format.as_deref(),
                bitrate: metadata.bitrate.and_then(|value| i32::try_from(value).ok()),
                sample_rate: metadata
                    .sample_rate
                    .and_then(|value| i32::try_from(value).ok()),
                duration_ms: metadata.duration_ms,
                content_hash: Some(content_hash),
            },
        )
        .await
    }
}

struct ScanLock {
    connection: Option<PoolConnection<Postgres>>,
    library_key: i64,
    exclusive: bool,
    holds_library: bool,
}

impl ScanLock {
    async fn acquire(pool: &PgPool, library_key: i64, exclusive: bool) -> Result<Self> {
        let connection = pool
            .acquire()
            .await
            .map_err(|error| CoreError::Internal(format!("acquire scan connection: {error}")))?;
        let mut lock = Self {
            connection: Some(connection),
            library_key,
            exclusive,
            holds_library: false,
        };

        let global_lock = if exclusive {
            "SELECT pg_advisory_lock($1)"
        } else {
            "SELECT pg_advisory_lock_shared($1)"
        };
        sqlx::query(global_lock)
            .bind(GLOBAL_SCAN_LOCK)
            .execute(lock.connection()?)
            .await
            .map_err(|error| CoreError::Internal(format!("acquire global scan lock: {error}")))?;

        let locked = sqlx::query_scalar::<_, bool>("SELECT pg_try_advisory_lock($1)")
            .bind(library_key)
            .fetch_one(lock.connection()?)
            .await
            .map_err(|error| CoreError::Internal(format!("acquire scan lock: {error}")))?;
        if !locked {
            lock.release().await;
            return Err(CoreError::Conflict(
                "library scan is already running".to_owned(),
            ));
        }
        lock.holds_library = true;

        Ok(lock)
    }

    fn connection(&mut self) -> Result<&mut PgConnection> {
        self.connection
            .as_deref_mut()
            .ok_or_else(|| CoreError::Internal("scan lock connection is closed".to_owned()))
    }

    async fn release(&mut self) {
        let global_unlock = if self.exclusive {
            "SELECT pg_advisory_unlock($1)"
        } else {
            "SELECT pg_advisory_unlock_shared($1)"
        };
        let library_key = self.library_key;
        let holds_library = self.holds_library;
        let Some(connection) = self.connection.as_deref_mut() else {
            return;
        };

        let mut released = true;
        if holds_library {
            released &= unlock(connection, "SELECT pg_advisory_unlock($1)", library_key).await;
        }
        released &= unlock(connection, global_unlock, GLOBAL_SCAN_LOCK).await;

        if released {
            self.holds_library = false;
            self.connection = None;
        }
    }
}

impl Drop for ScanLock {
    fn drop(&mut self) {
        if let Some(mut connection) = self.connection.take() {
            connection.close_on_drop();
        }
    }
}

async fn unlock(connection: &mut PgConnection, query: &'static str, key: i64) -> bool {
    sqlx::query_scalar::<_, bool>(query)
        .bind(key)
        .fetch_one(connection)
        .await
        .unwrap_or(false)
}

struct ScanRunGuard {
    pool: PgPool,
    run_id: uuid::Uuid,
    finished: bool,
}

impl Drop for ScanRunGuard {
    fn drop(&mut self) {
        if self.finished {
            return;
        }
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            return;
        };
        let pool = self.pool.clone();
        let run_id = self.run_id;
        handle.spawn(async move {
            let counters = serde_json::json!({});
            let message = Some("scan was interrupted");
            let result = scan_runs::finish(&pool, run_id, "failed", &counters, message).await;
            if let Err(error) = result {
                warn!(%error, "failed to mark interrupted scan run");
            }
        });
    }
}

async fn still_present(storage: &Arc<dyn Storage>, key: &str) -> bool {
    let Ok(key) = Key::new(key) else {
        return false;
    };

    !matches!(storage.stat(&key).await, Err(CoreError::NotFound { .. }))
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum IndexOutcome {
    Indexed,
    Duplicate,
}

fn needs_index(existing: Option<&MediaFileState>, meta: &Meta) -> bool {
    let Some(existing) = existing else {
        return true;
    };

    let size = i64::try_from(meta.size).unwrap_or(i64::MAX);
    let mtime_ms = i64::try_from(meta.modified_ms).unwrap_or(i64::MAX);

    existing.size != size || existing.mtime_ms != mtime_ms
}

fn is_audio_key(key: &str) -> bool {
    Path::new(key)
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| {
            let extension = extension.to_ascii_lowercase();
            AUDIO_EXTENSIONS.contains(&extension.as_str())
        })
        .unwrap_or(false)
}

fn file_stem(key: &str) -> String {
    Path::new(key)
        .file_stem()
        .and_then(|stem| stem.to_str())
        .filter(|stem| !stem.is_empty())
        .unwrap_or("Untitled")
        .to_owned()
}

fn clean(value: &str) -> Option<&str> {
    let value = value.trim();
    if value.is_empty() {
        None
    } else {
        Some(value)
    }
}

async fn hash_file(path: &Path) -> Result<String> {
    let mut file = tokio::fs::File::open(path)
        .await
        .map_err(|error| CoreError::Unavailable(format!("open audio file: {error}")))?;
    let mut hasher = blake3::Hasher::new();
    let mut buffer = vec![0_u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .await
            .map_err(|error| CoreError::Unavailable(format!("read audio file: {error}")))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }

    Ok(hasher.finalize().to_hex().to_string())
}

#[cfg(test)]
mod db_tests;

#[cfg(test)]
mod tests {
    use super::{is_audio_key, needs_index, ScanMode};
    use mc_db::repos::media_files::MediaFileState;
    use mc_storage::Meta;

    #[test]
    fn detects_audio_extensions_case_insensitively() {
        assert!(is_audio_key("Artist/Album/Track.FLAC"));
        assert!(is_audio_key("track.mp3"));
        assert!(!is_audio_key("cover.jpg"));
        assert!(!is_audio_key("notes"));
    }

    #[test]
    fn unchanged_metadata_skips_indexing() {
        let state = MediaFileState {
            id: uuid::Uuid::nil(),
            key: "track.mp3".to_owned(),
            size: 10,
            etag: "1-10".to_owned(),
            mtime_ms: 1,
        };
        let same = Meta {
            size: 10,
            etag: "1-10".to_owned(),
            modified_ms: 1,
        };
        let changed = Meta {
            size: 11,
            etag: "1-11".to_owned(),
            modified_ms: 1,
        };

        assert!(!needs_index(Some(&state), &same));
        assert!(needs_index(Some(&state), &changed));
        assert!(needs_index(None, &same));
    }

    #[test]
    fn scan_mode_has_stable_name() {
        assert_eq!(ScanMode::Full.as_str(), "full");
    }
}
