use std::path::Path as FsPath;

use axum::body::Body;
use base64::Engine;

use axum::extract::{Path, Query, RawQuery, State};
use axum::http::header::{
    ACCEPT_RANGES, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE,
    ETAG, IF_NONE_MATCH, RANGE,
};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Redirect, Response};
use axum::Json;
use mc_core::Preset;
use mc_db::repos::annotations;
use mc_db::repos::catalog;
use mc_db::repos::history;
use mc_db::repos::libraries::{self, LibraryRecord};
use mc_db::repos::{artists, artworks, settings, tracks};
use mc_storage::{Delivery, Key};
use serde::Deserialize;
use tokio::io::{AsyncReadExt, AsyncSeekExt, SeekFrom};
use tokio_util::io::ReaderStream;
use uuid::Uuid;

use crate::access::Permissions;
use crate::auth::{self, AuthUser};
use crate::error::ApiError;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct AlbumsQuery {
    pub artist_id: Option<Uuid>,
    #[serde(default)]
    pub library_id: Option<Uuid>,
    #[serde(default)]
    pub limit: Option<i64>,
    #[serde(default)]
    pub offset: Option<i64>,
    #[serde(default)]
    pub sort: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
pub struct ArtistsQuery {
    #[serde(default)]
    pub library_id: Option<Uuid>,
    #[serde(default)]
    pub limit: Option<i64>,
    #[serde(default)]
    pub offset: Option<i64>,
}

#[derive(Debug, Default, Deserialize)]
pub struct TracksQuery {
    #[serde(default)]
    pub library_id: Option<Uuid>,
    #[serde(default)]
    pub genre_id: Option<Uuid>,
    #[serde(default)]
    pub missing_artwork: bool,
    #[serde(default)]
    pub missing_year: bool,
    #[serde(default)]
    pub mine: bool,
    #[serde(default)]
    pub limit: Option<i64>,
    #[serde(default)]
    pub offset: Option<i64>,
}

#[derive(Debug, Default, Deserialize)]
pub struct GenresQuery {
    #[serde(default)]
    pub library_id: Option<Uuid>,
}

#[derive(Debug, Default, Deserialize)]
pub struct ArtworkQuery {
    #[serde(default)]
    pub size: Option<u32>,
}

#[derive(Debug, serde::Serialize)]
pub struct LyricsResponse {
    pub source: &'static str,
    /// `lyrics` is LRC with line timestamps.
    pub synced: bool,
    pub instrumental: bool,
    pub lyrics: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ArtworkUploadRequest {
    pub artwork_base64: String,
    pub artwork_mime: String,
}

#[derive(Debug, Default, Deserialize)]
pub struct HistoryQuery {
    #[serde(default)]
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct TrackLookupRequest {
    pub ids: Vec<Uuid>,
}

#[derive(Debug, serde::Serialize)]
pub struct TrackLookupResponse {
    pub tracks: Vec<catalog::TrackDetail>,
}

const MAX_LOOKUP_IDS: usize = 1000;

#[derive(Debug, Default, Deserialize)]
pub struct ArtistTracksQuery {
    #[serde(default)]
    pub limit: Option<i64>,
    #[serde(default)]
    pub offset: Option<i64>,
}

pub async fn libraries(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<LibraryRecord>>, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    let libraries = libraries::list(&state.pool)
        .await?
        .into_iter()
        .filter(|library| visible.contains(&library.id))
        .collect::<Vec<_>>();

    Ok(Json(libraries))
}

pub async fn artists(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ArtistsQuery>,
) -> Result<Response, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    let limit = query.limit.map(|value| value.clamp(1, 500));
    let offset = query.offset.unwrap_or(0).max(0);
    let total = catalog::count_artists(&state.pool, &visible, query.library_id).await?;
    let artists =
        catalog::list_artists_page(&state.pool, &visible, query.library_id, limit, offset).await?;

    Ok(paginated(artists, total, limit, offset))
}

pub async fn albums(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<AlbumsQuery>,
) -> Result<Response, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    let limit = query.limit.map(|value| value.clamp(1, 500));
    let offset = query.offset.unwrap_or(0).max(0);
    let sort = match query.sort.as_deref().unwrap_or("artist") {
        sort @ ("name" | "artist" | "year" | "recent") => sort,
        _ => {
            return Err(ApiError::new(
                StatusCode::BAD_REQUEST,
                "sort must be name, artist, year or recent",
            ))
        }
    };
    let total =
        catalog::count_albums(&state.pool, query.artist_id, &visible, query.library_id).await?;
    let albums = catalog::list_albums_page(
        &state.pool,
        query.artist_id,
        query.library_id,
        &visible,
        limit,
        offset,
        sort,
    )
    .await?;

    Ok(paginated(albums, total, limit, offset))
}

pub async fn tracks(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<TracksQuery>,
) -> Result<Response, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    let limit = query.limit.map(|value| value.clamp(1, 500));
    let offset = query.offset.unwrap_or(0).max(0);
    let filters = catalog::TrackFilters {
        library_id: query.library_id,
        genre_id: query.genre_id,
        missing_artwork: query.missing_artwork,
        missing_year: query.missing_year,
        uploaded_by: query.mine.then_some(user.id),
    };
    let total = catalog::count_tracks(&state.pool, &visible, filters).await?;
    let tracks = catalog::list_tracks_page(&state.pool, &visible, filters, limit, offset).await?;

    Ok(paginated(tracks, total, limit, offset))
}

pub async fn genres(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<GenresQuery>,
) -> Result<Json<Vec<catalog::GenreSummary>>, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();

    Ok(Json(
        catalog::list_genres(&state.pool, &visible, query.library_id).await?,
    ))
}

pub async fn artist_tracks(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Query(query): Query<ArtistTracksQuery>,
) -> Result<Json<Vec<catalog::TrackSummary>>, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    let limit = query.limit.unwrap_or(100).clamp(1, 500);
    let offset = query.offset.unwrap_or(0).max(0);

    Ok(Json(
        catalog::list_artist_tracks_page(&state.pool, id, &visible, limit, offset).await?,
    ))
}

fn paginated<T: serde::Serialize>(
    items: T,
    total: i64,
    limit: Option<i64>,
    offset: i64,
) -> Response {
    let mut response = Json(items).into_response();
    response.headers_mut().insert(
        HeaderName::from_static("x-total-count"),
        HeaderValue::from_str(&total.to_string()).unwrap_or_else(|_| HeaderValue::from_static("0")),
    );
    response.headers_mut().insert(
        HeaderName::from_static("x-offset"),
        HeaderValue::from_str(&offset.to_string())
            .unwrap_or_else(|_| HeaderValue::from_static("0")),
    );
    if let Some(limit) = limit {
        response.headers_mut().insert(
            HeaderName::from_static("x-limit"),
            HeaderValue::from_str(&limit.to_string())
                .unwrap_or_else(|_| HeaderValue::from_static("0")),
        );
    }

    response
}

pub async fn history(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<HistoryQuery>,
) -> Result<Json<Vec<history::PlayHistoryEntry>>, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    let limit = query.limit.unwrap_or(100).clamp(1, 200);

    Ok(Json(
        history::recent(&state.pool, user.id, &visible, limit).await?,
    ))
}

pub async fn scrobble(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    let track = catalog::get_track(&state.pool, id, &visible)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "track not found"))?;
    if !user.can_library(track.library_id, Permissions::LIBRARY_VIEW) {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "track not found"));
    }
    annotations::scrobble(&state.pool, user.id, id, true).await?;

    Ok(StatusCode::NO_CONTENT)
}

pub async fn artist(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<catalog::ArtistDetail>, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    catalog::get_artist(&state.pool, id, &visible)
        .await?
        .map(Json)
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "artist not found"))
}

pub async fn artist_artwork(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Query(query): Query<ArtworkQuery>,
) -> Result<Response, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    let size = preview_size(query.size);
    let artwork = catalog::get_artist_artwork(&state.pool, id, &visible, size.map(i32::from))
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "artwork not found"))?;
    artwork_response(&state, &headers, artwork, size).await
}

/// Queues a photo lookup for one artist; the found photo replaces the
/// current one, even one set by hand, since someone asked for it.
pub async fn find_artist_artwork(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let can_edit = user.is_admin()
        || user
            .authz
            .libraries
            .iter()
            .any(|library| library.permissions.contains(Permissions::LIBRARY_EDIT_TAGS));
    if !can_edit {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "permission denied"));
    }
    let visible = user.visible_library_ids();
    if catalog::get_artist(&state.pool, id, &visible)
        .await?
        .is_none()
    {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "artist not found"));
    }
    if !settings::flag(&state.pool, settings::ARTIST_PHOTOS, true).await? {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "artist photo lookup is turned off in settings",
        ));
    }
    state
        .queue
        .publish(&mc_queue::Job::ArtistPhotos {
            artist_id: Some(id),
        })
        .await?;
    Ok(StatusCode::ACCEPTED)
}

pub async fn set_artist_artwork(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(request): Json<ArtworkUploadRequest>,
) -> Result<StatusCode, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let can_edit = user.is_admin()
        || user
            .authz
            .libraries
            .iter()
            .any(|library| library.permissions.contains(Permissions::LIBRARY_EDIT_TAGS));
    if !can_edit {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "permission denied"));
    }
    let visible = user.visible_library_ids();
    if catalog::get_artist(&state.pool, id, &visible)
        .await?
        .is_none()
    {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "artist not found"));
    }
    if !request.artwork_mime.starts_with("image/") {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "artwork_mime must be an image type",
        ));
    }
    let data = base64::engine::general_purpose::STANDARD
        .decode(&request.artwork_base64)
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "invalid artwork_base64"))?;
    if data.len() > 10 * 1024 * 1024 {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "artwork must be smaller than 10 MiB",
        ));
    }
    let hash = blake3::hash(&data).to_hex().to_string();
    let artwork_id = artworks::upsert(
        &state.pool,
        &artworks::NewArtwork {
            hash: &hash,
            source: "artist",
            mime: &request.artwork_mime,
            data: &data,
        },
    )
    .await?;
    if !artists::set_photo(&state.pool, id, artwork_id, "manual", None, true).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "artist not found"));
    }
    if let Ok(mut cache) = state.artwork_cache.lock() {
        cache.clear();
    }
    if let Err(error) = state.queue.publish(&mc_queue::Job::Thumbnails).await {
        tracing::warn!(%error, "failed to queue artwork previews");
    }

    Ok(StatusCode::NO_CONTENT)
}

pub async fn track_lyrics(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<LyricsResponse>, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    let track = catalog::get_track(&state.pool, id, &visible)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "track not found"))?;

    let stored = track
        .lyrics
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    if let Some(lyrics) = stored.as_ref().filter(|lyrics| is_synced_lyrics(lyrics)) {
        return Ok(Json(LyricsResponse {
            source: "embedded",
            synced: true,
            instrumental: false,
            lyrics: Some(lyrics.clone()),
        }));
    }

    // Plain or missing lyrics: ask LRCLIB for a synced version, unless it
    // recently had nothing better for this track.
    if !lyrics_recently_missed(&state, track.id) {
        match fetch_lrclib(&track).await {
            Some(found) if found.synced || (stored.is_none() && found.lyrics.is_some()) => {
                let lyrics = found.lyrics.unwrap_or_default();
                let _ = tracks::set_lyrics(&state.pool, track.id, &lyrics).await;
                return Ok(Json(LyricsResponse {
                    source: "lrclib",
                    synced: found.synced,
                    instrumental: false,
                    lyrics: Some(lyrics),
                }));
            }
            Some(found) if found.instrumental && stored.is_none() => {
                remember_lyrics_miss(&state, track.id);
                return Ok(Json(LyricsResponse {
                    source: "lrclib",
                    synced: false,
                    instrumental: true,
                    lyrics: None,
                }));
            }
            _ => remember_lyrics_miss(&state, track.id),
        }
    }

    Ok(Json(match stored {
        Some(lyrics) => LyricsResponse {
            source: "embedded",
            synced: false,
            instrumental: false,
            lyrics: Some(lyrics),
        },
        None => LyricsResponse {
            source: "none",
            synced: false,
            instrumental: false,
            lyrics: None,
        },
    }))
}

const LYRICS_MISS_TTL: std::time::Duration = std::time::Duration::from_secs(6 * 60 * 60);
const LYRICS_MISS_LIMIT: usize = 10_000;

fn lyrics_recently_missed(state: &AppState, track_id: Uuid) -> bool {
    state
        .lyrics_misses
        .lock()
        .ok()
        .and_then(|misses| misses.get(&track_id).copied())
        .is_some_and(|at| at.elapsed() < LYRICS_MISS_TTL)
}

fn remember_lyrics_miss(state: &AppState, track_id: Uuid) {
    if let Ok(mut misses) = state.lyrics_misses.lock() {
        if misses.len() >= LYRICS_MISS_LIMIT {
            misses.retain(|_, at| at.elapsed() < LYRICS_MISS_TTL);
            if misses.len() >= LYRICS_MISS_LIMIT {
                misses.clear();
            }
        }
        misses.insert(track_id, std::time::Instant::now());
    }
}

/// True when the text contains LRC line timestamps such as `[01:23.45]`.
fn is_synced_lyrics(text: &str) -> bool {
    text.lines().any(|line| {
        let Some(rest) = line.trim_start().strip_prefix('[') else {
            return false;
        };
        let Some((minutes, rest)) = rest.split_once(':') else {
            return false;
        };
        let seconds: String = rest.chars().take_while(char::is_ascii_digit).collect();
        !minutes.is_empty() && minutes.chars().all(|c| c.is_ascii_digit()) && seconds.len() == 2
    })
}

#[derive(Debug, Default, serde::Deserialize)]
struct LrcLibResult {
    #[serde(default)]
    duration: Option<f64>,
    #[serde(default)]
    instrumental: bool,
    #[serde(rename = "plainLyrics", default)]
    plain_lyrics: Option<String>,
    #[serde(rename = "syncedLyrics", default)]
    synced_lyrics: Option<String>,
}

#[derive(Debug)]
struct FoundLyrics {
    lyrics: Option<String>,
    synced: bool,
    instrumental: bool,
}

fn non_empty(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

/// Picks the best LRCLIB record: synced lyrics only from a record whose
/// duration matches the track (otherwise the timings drift), plain lyrics
/// from any record.
fn pick_lrclib(mut results: Vec<LrcLibResult>, duration: Option<f64>) -> Option<FoundLyrics> {
    let distance = |result: &LrcLibResult| match (duration, result.duration) {
        (Some(expected), Some(actual)) => (expected - actual).abs(),
        _ => 0.0,
    };
    results.sort_by(|a, b| distance(a).total_cmp(&distance(b)));
    let close = |result: &&LrcLibResult| distance(result) <= 3.0;

    if let Some(lyrics) = results
        .iter()
        .filter(close)
        .filter_map(|result| non_empty(result.synced_lyrics.as_deref()))
        .find(|lyrics| is_synced_lyrics(lyrics))
    {
        return Some(FoundLyrics {
            lyrics: Some(lyrics),
            synced: true,
            instrumental: false,
        });
    }
    if let Some(lyrics) = results
        .iter()
        .find_map(|result| non_empty(result.plain_lyrics.as_deref()))
    {
        return Some(FoundLyrics {
            lyrics: Some(lyrics),
            synced: false,
            instrumental: false,
        });
    }
    results
        .iter()
        .filter(close)
        .any(|result| result.instrumental)
        .then_some(FoundLyrics {
            lyrics: None,
            synced: false,
            instrumental: true,
        })
}

async fn fetch_lrclib(track: &catalog::TrackDetail) -> Option<FoundLyrics> {
    let artist = track.artist.as_deref().or(track.album_artist.as_deref())?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(6))
        .user_agent("mymu/0.7 (self-hosted; https://github.com/imtrim/mymu)")
        .build()
        .ok()?;
    let duration = track.duration_ms.map(|ms| ms as f64 / 1000.0);
    let mut query = vec![
        ("artist_name", artist.to_owned()),
        ("track_name", track.title.clone()),
    ];
    if let Some(album) = &track.album {
        query.push(("album_name", album.clone()));
    }

    // Exact signature lookup first: LRCLIB matches it by duration (±2s).
    if let Some(seconds) = duration {
        let mut exact = query.clone();
        exact.push(("duration", (seconds.round() as i64).to_string()));
        let found = lrclib_request::<LrcLibResult>(&client, "get", &exact)
            .await
            .and_then(|result| pick_lrclib(vec![result], duration));
        if let Some(found) = found.filter(|found| found.synced || found.instrumental) {
            return Some(found);
        }
    }

    // Fuzzy search; album names often differ between releases, so drop it.
    query.retain(|(key, _)| *key != "album_name");
    let results = lrclib_request::<Vec<LrcLibResult>>(&client, "search", &query).await?;
    pick_lrclib(results, duration)
}

async fn lrclib_request<T: serde::de::DeserializeOwned>(
    client: &reqwest::Client,
    endpoint: &str,
    query: &[(&str, String)],
) -> Option<T> {
    let response = client
        .get(format!("https://lrclib.net/api/{endpoint}"))
        .query(query)
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    response.json::<T>().await.ok()
}

pub async fn album_zip(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Response, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    let album = catalog::get_album(&state.pool, id, &visible)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "album not found"))?;
    if album.tracks.is_empty() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "album has no tracks"));
    }
    if !album
        .tracks
        .iter()
        .all(|track| user.can_library(track.library_id, Permissions::LIBRARY_DOWNLOAD))
    {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "permission denied"));
    }

    let registry = state.registry.read().await.clone();
    let mut entries = Vec::with_capacity(album.tracks.len());
    for track in &album.tracks {
        let storage = registry
            .storage_for_library(track.library_id)
            .ok_or_else(|| {
                ApiError::new(StatusCode::NOT_FOUND, "library storage is unavailable")
            })?;
        entries.push((track.title.clone(), track.file_key.clone(), storage));
    }

    let directory = state.staging_path.join("zips");
    tokio::fs::create_dir_all(&directory)
        .await
        .map_err(|error| ApiError::internal(error.to_string()))?;
    let path = directory.join(format!("{}-{}.zip", album.album.id, Uuid::now_v7()));
    let zip_path = path.clone();
    let handle = tokio::runtime::Handle::current();
    let written = tokio::task::spawn_blocking(move || -> Result<(), String> {
        use std::io::Write;

        let file = std::fs::File::create(&zip_path).map_err(|error| error.to_string())?;
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        for (index, (title, file_key, storage)) in entries.into_iter().enumerate() {
            let key = Key::new(file_key.as_str()).map_err(|error| error.to_string())?;
            let bytes = handle
                .block_on(storage.read(&key))
                .map_err(|error| error.to_string())?;
            let extension = FsPath::new(&file_key)
                .extension()
                .and_then(|value| value.to_str())
                .unwrap_or("bin");
            let name = format!(
                "{:02} {}.{}",
                index + 1,
                sanitize_zip_name(&title),
                extension
            );
            zip.start_file(name, options)
                .map_err(|error| error.to_string())?;
            zip.write_all(&bytes).map_err(|error| error.to_string())?;
        }
        zip.finish().map_err(|error| error.to_string())?;
        Ok(())
    })
    .await;
    let failure = match written {
        Ok(Ok(())) => None,
        Ok(Err(error)) => Some(error),
        Err(error) => Some(error.to_string()),
    };
    if let Some(error) = failure {
        let _ = tokio::fs::remove_file(&path).await;
        return Err(ApiError::internal(error));
    }

    let metadata = tokio::fs::metadata(&path)
        .await
        .map_err(|error| ApiError::internal(error.to_string()))?;
    let file = tokio::fs::File::open(&path)
        .await
        .map_err(|error| ApiError::internal(error.to_string()))?;
    let cleanup = path.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
        let _ = tokio::fs::remove_file(cleanup).await;
    });

    let mut response = Response::new(Body::from_stream(ReaderStream::new(file)));
    response
        .headers_mut()
        .insert(CONTENT_TYPE, HeaderValue::from_static("application/zip"));
    response.headers_mut().insert(
        CONTENT_LENGTH,
        HeaderValue::from_str(&metadata.len().to_string())
            .map_err(|_| ApiError::internal("invalid zip length"))?,
    );
    response.headers_mut().insert(
        CONTENT_DISPOSITION,
        HeaderValue::from_str(&content_disposition(
            "album.zip",
            &format!("{} - {}", album.album.album_artist, album.album.title),
        ))
        .map_err(|_| ApiError::internal("invalid zip filename"))?,
    );

    Ok(response)
}

fn sanitize_zip_name(value: &str) -> String {
    let cleaned = value
        .chars()
        .map(|character| {
            if character.is_alphanumeric() || matches!(character, ' ' | '-' | '_' | '.' | '(' | ')')
            {
                character
            } else {
                '_'
            }
        })
        .collect::<String>()
        .trim()
        .to_owned();
    if cleaned.is_empty() {
        "track".to_owned()
    } else {
        cleaned
    }
}

pub async fn album(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<catalog::AlbumDetail>, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();

    catalog::get_album(&state.pool, id, &visible)
        .await?
        .map(Json)
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "album not found"))
}

pub async fn track(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<catalog::TrackDetail>, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();

    let mut track = catalog::get_track(&state.pool, id, &visible)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "track not found"))?;
    track.credits = mc_db::repos::credits::for_track(&state.pool, id).await?;
    Ok(Json(track))
}

#[derive(Debug, Deserialize)]
pub struct CreditQuery {
    role: Option<String>,
    q: Option<String>,
}

/// Names credited in a role (producer by default), for search suggestions.
pub async fn credit_names(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<CreditQuery>,
) -> Result<Json<Vec<String>>, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    let role = query.role.as_deref().unwrap_or("producer");
    if !mc_core::CREDIT_ROLES.contains(&role) {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "unknown credit role",
        ));
    }
    let pattern = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(|text| {
            format!(
                "%{}%",
                text.replace('\\', "\\\\")
                    .replace('%', "\\%")
                    .replace('_', "\\_")
            )
        });
    let names =
        mc_db::repos::credits::names(&state.pool, role, pattern.as_deref(), &visible, 12).await?;
    Ok(Json(names))
}

pub async fn lookup_tracks(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<TrackLookupRequest>,
) -> Result<Json<TrackLookupResponse>, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    if request.ids.len() > MAX_LOOKUP_IDS {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "at most 1000 ids can be looked up at once",
        ));
    }
    let mut seen = std::collections::HashSet::with_capacity(request.ids.len());
    let ids = request
        .ids
        .into_iter()
        .filter(|id| seen.insert(*id))
        .collect::<Vec<_>>();
    let visible = user.visible_library_ids();
    let tracks = catalog::get_track_details_by_ids(&state.pool, &ids, &visible).await?;

    Ok(Json(TrackLookupResponse { tracks }))
}

/// `/api/v1/search?q=…&artist=…&album=…&genre=…&year=2020-2024&format=flac&has=lyrics`;
/// list filters may repeat.
pub async fn search(
    State(state): State<AppState>,
    headers: HeaderMap,
    RawQuery(raw): RawQuery,
) -> Result<Json<catalog::SearchResults>, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    let (query, filters) = parse_search(raw.as_deref().unwrap_or_default(), user.id)?;

    if query.is_empty() && filters.is_empty() {
        return Ok(Json(catalog::SearchResults {
            artists: Vec::new(),
            albums: Vec::new(),
            tracks: Vec::new(),
        }));
    }
    let limit = if filters.is_empty() { 20 } else { 60 };
    Ok(Json(
        catalog::search_filtered(&state.pool, &query, &filters, limit, &visible).await?,
    ))
}

fn parse_search(raw: &str, user_id: Uuid) -> Result<(String, catalog::SearchFilters), ApiError> {
    let invalid = |message: &str| ApiError::new(StatusCode::BAD_REQUEST, message);
    let mut query = String::new();
    let mut filters = catalog::SearchFilters::default();
    for (key, value) in form_urlencoded::parse(raw.as_bytes()) {
        let value = value.trim();
        if value.is_empty() {
            continue;
        }
        match key.as_ref() {
            "q" => query = value.to_owned(),
            "artist" => filters.artists.push(value.to_owned()),
            "album" => filters.albums.push(value.to_owned()),
            "genre" => filters.genres.push(value.to_owned()),
            "producer" => filters.producers.push(value.to_owned()),
            "format" => filters
                .formats
                .extend(format_names(value).iter().map(|name| (*name).to_owned())),
            "year" => {
                let (from, to) = parse_years(value)
                    .ok_or_else(|| invalid("year must look like 2020 or 2010-2019"))?;
                filters.year_from = from;
                filters.year_to = to;
            }
            "has" => match value {
                "lyrics" => filters.lyrics = true,
                "cover" => filters.cover = true,
                "liked" => filters.liked_by = Some(user_id),
                _ => return Err(invalid("has must be lyrics, cover or liked")),
            },
            "in" => match value {
                "artists" => filters.only.artists = true,
                "albums" => filters.only.albums = true,
                "tracks" => filters.only.tracks = true,
                _ => return Err(invalid("in must be artists, albums or tracks")),
            },
            _ => {}
        }
    }
    if filters.artists.len()
        + filters.albums.len()
        + filters.genres.len()
        + filters.formats.len()
        + filters.producers.len()
        > 50
    {
        return Err(invalid("too many search filters"));
    }
    Ok((query, filters))
}

/// The container names the scanner stores for what people call a format.
fn format_names(value: &str) -> &'static [&'static str] {
    match value.to_lowercase().as_str() {
        "flac" => &["flac"],
        "mp3" | "mpeg" => &["mpeg"],
        "m4a" | "aac" | "alac" | "mp4" => &["mp4", "aac"],
        "ogg" | "vorbis" => &["vorbis"],
        "opus" => &["opus"],
        "wav" => &["wav"],
        "aiff" => &["aiff"],
        "ape" => &["ape"],
        "wavpack" | "wv" => &["wavpack"],
        _ => &[],
    }
}

fn parse_years(value: &str) -> Option<(Option<i32>, Option<i32>)> {
    let year = |text: &str| -> Option<Option<i32>> {
        let text = text.trim();
        if text.is_empty() {
            return Some(None);
        }
        let year: i32 = text.parse().ok()?;
        (1000..=9999).contains(&year).then_some(Some(year))
    };
    let (from, to) = match value.split_once(['-', '–', '.']) {
        Some((from, to)) => (
            year(from.trim_end_matches('.'))?,
            year(to.trim_start_matches('.'))?,
        ),
        None => {
            let single = year(value)?;
            (single, single)
        }
    };
    if from.is_none() && to.is_none() {
        return None;
    }
    match (from, to) {
        (Some(from), Some(to)) if from > to => Some((Some(to), Some(from))),
        range => Some(range),
    }
}

#[derive(Debug, Deserialize)]
pub struct StreamQuery {
    quality: Option<String>,
}

pub async fn stream(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Query(query): Query<StreamQuery>,
) -> Result<Response, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let preset = query.quality.as_deref().and_then(Preset::find);
    if let Some(preset) = preset {
        if user.can(Permissions::TRANSCODE) {
            let visible = user.visible_library_ids();
            let track = catalog::get_track(&state.pool, id, &visible)
                .await?
                .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "track not found"))?;
            if user.can_library(track.library_id, Permissions::LIBRARY_VIEW)
                && crate::renditions::prepare(&state, id, preset).await?
            {
                return Ok(crate::renditions::response(id, preset));
            }
        }
    }
    file_response(&state, &user, id, false, &headers).await
}

pub async fn download(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Response, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    file_response(&state, &user, id, true, &headers).await
}

pub async fn artwork(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(album_id): Path<Uuid>,
    Query(query): Query<ArtworkQuery>,
) -> Result<Response, ApiError> {
    let user = auth::authenticate(&state, &headers).await?;
    let visible = user.visible_library_ids();
    let size = preview_size(query.size);
    let artwork = catalog::get_album_artwork(&state.pool, album_id, &visible, size.map(i32::from))
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "artwork not found"))?;
    artwork_response(&state, &headers, artwork, size).await
}

/// Sizes a picture can be asked for; anything else gets the original.
fn preview_size(size: Option<u32>) -> Option<u16> {
    size.filter(|size| matches!(size, 96 | 300 | 600))
        .and_then(|size| u16::try_from(size).ok())
}

/// Sends a picture at the asked size: the worker's stored preview when
/// there is one, else a resized copy kept in memory, else the original.
async fn artwork_response(
    state: &AppState,
    headers: &HeaderMap,
    artwork: catalog::ArtworkRecord,
    size: Option<u16>,
) -> Result<Response, ApiError> {
    let (mime, data, etag) = match size {
        Some(size) if artwork.thumb => (
            artwork.mime,
            artwork.data,
            format!("\"{}-{size}t\"", artwork.etag),
        ),
        Some(size) => {
            let size = u32::from(size);
            let etag = format!("\"{}-{size}\"", artwork.etag);
            let cache_key = (artwork.etag, size);
            let cached = state
                .artwork_cache
                .lock()
                .ok()
                .and_then(|cache| cache.get(&cache_key).cloned());
            if let Some((mime, data)) = cached {
                (mime, data, etag)
            } else {
                let source = artwork.data;
                let data = tokio::task::spawn_blocking(move || resize_artwork(&source, size))
                    .await
                    .map_err(|error| ApiError::internal(format!("artwork task: {error}")))??;
                let mime = "image/webp".to_owned();
                if let Ok(mut cache) = state.artwork_cache.lock() {
                    if cache.len() > 256 {
                        cache.clear();
                    }
                    cache.insert(cache_key, (mime.clone(), data.clone()));
                }
                (mime, data, etag)
            }
        }
        None => (artwork.mime, artwork.data, format!("\"{}\"", artwork.etag)),
    };

    if headers
        .get(IF_NONE_MATCH)
        .and_then(|value| value.to_str().ok())
        == Some(etag.as_str())
    {
        let mut response = StatusCode::NOT_MODIFIED.into_response();
        response.headers_mut().insert(
            ETAG,
            HeaderValue::from_str(&etag).map_err(|_| ApiError::internal("invalid artwork etag"))?,
        );
        return Ok(response);
    }

    let mut response = data.into_response();
    response.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_str(&mime).map_err(|_| ApiError::internal("invalid artwork type"))?,
    );
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
    response.headers_mut().insert(
        ETAG,
        HeaderValue::from_str(&etag).map_err(|_| ApiError::internal("invalid artwork etag"))?,
    );
    Ok(response)
}

fn resize_artwork(source: &[u8], size: u32) -> Result<Vec<u8>, ApiError> {
    let Ok(decoded) = image::load_from_memory(source) else {
        return Err(ApiError::internal("invalid artwork image"));
    };
    let resized = decoded.thumbnail(size, size);
    let mut cursor = std::io::Cursor::new(Vec::new());
    let encoded = resized.write_to(&mut cursor, image::ImageFormat::WebP);
    if encoded.is_err() {
        return Err(ApiError::internal("encode artwork preview"));
    }

    Ok(cursor.into_inner())
}

async fn file_response(
    state: &AppState,
    user: &AuthUser,
    track_id: Uuid,
    download: bool,
    headers: &HeaderMap,
) -> Result<Response, ApiError> {
    let visible = user.visible_library_ids();
    let track = catalog::get_track(&state.pool, track_id, &visible)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "track not found"))?;

    let permission = if download {
        Permissions::LIBRARY_DOWNLOAD
    } else {
        Permissions::LIBRARY_VIEW
    };
    if !user.can_library(track.library_id, permission) {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "track not found"));
    }

    let key = Key::new(track.file_key.as_str())?;
    let storage = state
        .registry
        .read()
        .await
        .storage_for_library(track.library_id)
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "library storage is unavailable"))?;

    match storage.delivery(&key).await? {
        Delivery::NginxInternal(path) => {
            let mut response = StatusCode::OK.into_response();
            response.headers_mut().insert(
                HeaderName::from_static("x-accel-redirect"),
                HeaderValue::from_str(&path).map_err(|_| {
                    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "invalid delivery path")
                })?,
            );

            if download {
                set_download_headers(&mut response, &track.file_key, &track.title)?;
            }

            Ok(response)
        }
        Delivery::Presigned(url) => Ok(Redirect::temporary(&url).into_response()),
        Delivery::Stream => {
            let requested = parse_range(
                headers.get(RANGE).and_then(|value| value.to_str().ok()),
                u64::try_from(track.size.max(0)).unwrap_or(0),
            )?;
            stream_range(storage, key, &track, requested, download).await
        }
    }
}

fn parse_range(header: Option<&str>, size: u64) -> Result<Option<(u64, u64)>, ApiError> {
    let Some(header) = header else {
        return Ok(None);
    };
    let Some(value) = header.strip_prefix("bytes=") else {
        return Err(range_not_satisfiable());
    };
    if value.contains(',') {
        return Err(range_not_satisfiable());
    }
    let Some((start, end)) = value.split_once('-') else {
        return Err(range_not_satisfiable());
    };

    if start.is_empty() {
        let suffix = end.parse::<u64>().map_err(|_| range_not_satisfiable())?;
        if suffix == 0 || size == 0 {
            return Err(range_not_satisfiable());
        }
        let start = size.saturating_sub(suffix);
        return Ok(Some((start, size - 1)));
    }

    let start = start.parse::<u64>().map_err(|_| range_not_satisfiable())?;
    if start >= size {
        return Err(range_not_satisfiable());
    }

    let end = if end.is_empty() {
        size - 1
    } else {
        end.parse::<u64>()
            .map_err(|_| range_not_satisfiable())?
            .min(size - 1)
    };

    if end < start {
        return Err(range_not_satisfiable());
    }

    Ok(Some((start, end)))
}

async fn stream_range(
    storage: std::sync::Arc<dyn mc_storage::Storage>,
    key: Key,
    track: &catalog::TrackDetail,
    requested: Option<(u64, u64)>,
    download: bool,
) -> Result<Response, ApiError> {
    let size = track.size.max(0) as u64;
    let (start, end, status) = match requested {
        Some((start, end)) => (start, end, StatusCode::PARTIAL_CONTENT),
        None if size > 0 => (0, size - 1, StatusCode::OK),
        None => (0, 0, StatusCode::OK),
    };
    let length = if size == 0 { 0 } else { end - start + 1 };

    let body = if size == 0 {
        Body::empty()
    } else if let Some(path) = storage.local_path(&key) {
        let mut file = tokio::fs::File::open(&path)
            .await
            .map_err(|error| ApiError::internal(format!("open media file: {error}")))?;
        if start > 0 {
            file.seek(SeekFrom::Start(start))
                .await
                .map_err(|error| ApiError::internal(format!("seek media file: {error}")))?;
        }
        Body::from_stream(ReaderStream::new(file.take(length)))
    } else {
        let data = storage
            .read_range(&key, start..end + 1)
            .await
            .map_err(ApiError::from)?;
        Body::from(data)
    };

    let mut response = Response::new(body);
    *response.status_mut() = status;
    response
        .headers_mut()
        .insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    response.headers_mut().insert(
        CONTENT_LENGTH,
        HeaderValue::from_str(&length.to_string())
            .map_err(|_| ApiError::internal("invalid content length"))?,
    );
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    if let Some(content_type) = content_type(track.format.as_deref(), &track.file_key) {
        response.headers_mut().insert(
            CONTENT_TYPE,
            HeaderValue::from_str(content_type)
                .map_err(|_| ApiError::internal("invalid content type"))?,
        );
    }
    if status == StatusCode::PARTIAL_CONTENT {
        response.headers_mut().insert(
            CONTENT_RANGE,
            HeaderValue::from_str(&format!("bytes {start}-{end}/{size}"))
                .map_err(|_| ApiError::internal("invalid content range"))?,
        );
    }
    if download {
        set_download_headers(&mut response, &track.file_key, &track.title)?;
    }

    Ok(response)
}

fn content_type(format: Option<&str>, file_key: &str) -> Option<&'static str> {
    match format.map(str::to_ascii_lowercase).as_deref().or_else(|| {
        FsPath::new(file_key)
            .extension()
            .and_then(|value| value.to_str())
    }) {
        Some("mp3" | "mpeg") => Some("audio/mpeg"),
        Some("flac") => Some("audio/flac"),
        Some("ogg" | "oga") => Some("audio/ogg"),
        Some("opus") => Some("audio/opus"),
        Some("m4a" | "mp4" | "aac") => Some("audio/mp4"),
        Some("wav") => Some("audio/wav"),
        Some("aiff" | "aif") => Some("audio/aiff"),
        _ => Some("application/octet-stream"),
    }
}

fn range_not_satisfiable() -> ApiError {
    ApiError::new(StatusCode::RANGE_NOT_SATISFIABLE, "range not satisfiable")
}

fn set_download_headers(
    response: &mut Response,
    file_key: &str,
    title: &str,
) -> Result<(), ApiError> {
    response.headers_mut().insert(
        CONTENT_DISPOSITION,
        HeaderValue::from_str(&content_disposition(file_key, title))
            .map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "invalid filename"))?,
    );

    Ok(())
}

pub(crate) fn content_disposition(file_key: &str, title: &str) -> String {
    let fallback = download_filename(file_key, title);
    let extension = FsPath::new(file_key)
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| format!(".{value}"))
        .unwrap_or_default();
    let utf8 = format!("{title}{extension}");
    let encoded = form_urlencoded::byte_serialize(utf8.as_bytes())
        .collect::<String>()
        .replace('+', "%20");

    format!("attachment; filename=\"{fallback}\"; filename*=UTF-8''{encoded}")
}

pub(crate) fn download_filename(file_key: &str, title: &str) -> String {
    let mut name = title
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || " ._-()".contains(character) {
                character
            } else {
                '_'
            }
        })
        .collect::<String>();
    name = name.trim().to_owned();

    if name.is_empty() {
        name = "track".to_owned();
    }

    if let Some(extension) = FsPath::new(file_key)
        .extension()
        .and_then(|extension| extension.to_str())
    {
        name.push('.');
        name.push_str(extension);
    }

    name
}

#[cfg(test)]
mod tests {

    #[test]
    fn parses_search_filters() {
        let user = uuid::Uuid::now_v7();
        let (query, filters) = super::parse_search(
            "q=truth&artist=Ken%20Carson&artist=Young+Thug&genre=Rage&year=2020-2026&format=mp3&has=liked&has=lyrics&album=",
            user,
        )
        .unwrap_or_else(|_| panic!("valid search"));
        assert_eq!(query, "truth");
        assert_eq!(filters.artists, ["Ken Carson", "Young Thug"]);
        assert_eq!(filters.genres, ["Rage"]);
        assert!(filters.albums.is_empty());
        assert_eq!(
            (filters.year_from, filters.year_to),
            (Some(2020), Some(2026))
        );
        assert_eq!(filters.formats, ["mpeg"]);
        assert_eq!(filters.liked_by, Some(user));
        assert!(filters.lyrics && !filters.cover);
        assert_eq!(filters.only, mc_db::repos::catalog::SearchKinds::default());
        let (_, only) = super::parse_search("in=albums&in=tracks", user)
            .unwrap_or_else(|_| panic!("valid search"));
        assert!(only.only.albums && only.only.tracks && !only.only.artists);
        assert!(!only.is_empty());
        assert!(super::parse_search("in=playlists", user).is_err());
        assert!(super::parse_search("has=everything", user).is_err());
        assert!(super::parse_search("year=soon", user).is_err());
    }

    #[test]
    fn parses_year_ranges() {
        assert_eq!(super::parse_years("2026"), Some((Some(2026), Some(2026))));
        assert_eq!(
            super::parse_years("2024-2020"),
            Some((Some(2020), Some(2024)))
        );
        assert_eq!(super::parse_years("2010-"), Some((Some(2010), None)));
        assert_eq!(super::parse_years("..1999"), Some((None, Some(1999))));
        assert_eq!(super::parse_years("-"), None);
        assert_eq!(super::parse_years("99"), None);
    }

    use super::{download_filename, is_synced_lyrics, pick_lrclib, LrcLibResult};

    #[test]
    fn detects_synced_lyrics() {
        assert!(is_synced_lyrics(
            "[ar: Someone]\n[00:12.34] Hello\n[00:15.00] World"
        ));
        assert!(is_synced_lyrics("[1:02.5]line"));
        assert!(!is_synced_lyrics("[Chorus]\nHello world"));
        assert!(!is_synced_lyrics("Plain text only"));
    }

    #[test]
    fn prefers_synced_lyrics_with_matching_duration() {
        let results = vec![
            LrcLibResult {
                duration: Some(260.0),
                synced_lyrics: Some("[00:01.00] wrong version".into()),
                plain_lyrics: Some("wrong version".into()),
                ..Default::default()
            },
            LrcLibResult {
                duration: Some(201.0),
                synced_lyrics: Some("[00:01.00] right".into()),
                plain_lyrics: Some("right".into()),
                ..Default::default()
            },
        ];
        let found = pick_lrclib(results, Some(200.0)).unwrap();
        assert!(found.synced);
        assert_eq!(found.lyrics.as_deref(), Some("[00:01.00] right"));
    }

    #[test]
    fn falls_back_to_plain_lyrics_when_durations_differ() {
        let results = vec![LrcLibResult {
            duration: Some(320.0),
            synced_lyrics: Some("[00:01.00] live".into()),
            plain_lyrics: Some("live".into()),
            ..Default::default()
        }];
        let found = pick_lrclib(results, Some(200.0)).unwrap();
        assert!(!found.synced);
        assert_eq!(found.lyrics.as_deref(), Some("live"));
    }

    #[test]
    fn reports_instrumental_tracks() {
        let results = vec![LrcLibResult {
            duration: Some(200.0),
            instrumental: true,
            ..Default::default()
        }];
        let found = pick_lrclib(results, Some(200.0)).unwrap();
        assert!(found.instrumental);
        assert!(found.lyrics.is_none());
    }

    #[test]
    fn sanitizes_download_names() {
        assert_eq!(
            download_filename("Artist/Album/01 Song.flac", "01 Song / Live"),
            "01 Song _ Live.flac"
        );
        assert_eq!(download_filename("track.mp3", ""), "track.mp3");
    }
}
