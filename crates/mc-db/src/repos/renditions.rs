use mc_core::Result;
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

use super::db_error;

#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct RenditionStatus {
    pub preset: String,
    pub status: String,
    pub size: Option<i64>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, sqlx::FromRow)]
pub struct RenditionSource {
    pub library_id: Uuid,
    pub file_key: String,
    pub etag: String,
}

#[derive(Clone, Debug, sqlx::FromRow)]
pub struct PlannedRendition {
    pub track_id: Uuid,
    pub preset: String,
    pub source_etag: String,
}

pub async fn is_ready(pool: &PgPool, track_id: Uuid, preset: &str) -> Result<bool> {
    sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(
             SELECT 1
             FROM track_renditions r
             JOIN tracks t ON t.id = r.track_id
             JOIN media_files mf ON mf.id = t.primary_file_id
             WHERE r.track_id = $1 AND r.preset = $2
               AND r.status = 'ready' AND r.source_etag = mf.etag
         )",
    )
    .bind(track_id)
    .bind(preset)
    .fetch_one(pool)
    .await
    .map_err(|error| db_error("check rendition", error))
}

pub async fn list_for_track(pool: &PgPool, track_id: Uuid) -> Result<Vec<RenditionStatus>> {
    sqlx::query_as::<_, RenditionStatus>(
        "SELECT r.preset,
                CASE WHEN r.source_etag <> mf.etag THEN 'stale' ELSE r.status END AS status,
                r.size,
                r.error
         FROM track_renditions r
         JOIN tracks t ON t.id = r.track_id
         JOIN media_files mf ON mf.id = t.primary_file_id
         WHERE r.track_id = $1
         ORDER BY r.preset",
    )
    .bind(track_id)
    .fetch_all(pool)
    .await
    .map_err(|error| db_error("list renditions", error))
}

pub async fn request(
    pool: &PgPool,
    track_id: Uuid,
    preset: &str,
) -> Result<Option<PlannedRendition>> {
    sqlx::query_as::<_, PlannedRendition>(
        "INSERT INTO track_renditions (track_id, preset, status, source_etag)
         SELECT t.id, $2, 'queued', mf.etag
         FROM tracks t
         JOIN media_files mf ON mf.id = t.primary_file_id
         WHERE t.id = $1
         ON CONFLICT (track_id, preset) DO UPDATE
         SET status = 'queued', source_etag = EXCLUDED.source_etag, size = NULL,
             error = NULL, updated_at = now()
         WHERE track_renditions.source_etag <> EXCLUDED.source_etag
            OR (track_renditions.status = 'queued'
                AND track_renditions.updated_at < now() - interval '30 minutes')
            OR (track_renditions.status = 'failed'
                AND track_renditions.updated_at < now() - interval '1 day')
         RETURNING track_id, preset, source_etag",
    )
    .bind(track_id)
    .bind(preset)
    .fetch_optional(pool)
    .await
    .map_err(|error| db_error("request rendition", error))
}

pub async fn plan_all(pool: &PgPool, presets: &[String]) -> Result<Vec<PlannedRendition>> {
    sqlx::query_as::<_, PlannedRendition>(
        "INSERT INTO track_renditions (track_id, preset, status, source_etag)
         SELECT t.id, p.preset, 'queued', mf.etag
         FROM tracks t
         JOIN media_files mf ON mf.id = t.primary_file_id
         CROSS JOIN unnest($1::text[]) AS p(preset)
         ON CONFLICT (track_id, preset) DO UPDATE
         SET status = 'queued', source_etag = EXCLUDED.source_etag, size = NULL,
             error = NULL, updated_at = now()
         WHERE track_renditions.source_etag <> EXCLUDED.source_etag
            OR (track_renditions.status = 'queued'
                AND track_renditions.updated_at < now() - interval '30 minutes')
         RETURNING track_id, preset, source_etag",
    )
    .bind(presets)
    .fetch_all(pool)
    .await
    .map_err(|error| db_error("plan renditions", error))
}

pub async fn source(pool: &PgPool, track_id: Uuid) -> Result<Option<RenditionSource>> {
    sqlx::query_as::<_, RenditionSource>(
        "SELECT mf.library_id, mf.key AS file_key, mf.etag
         FROM tracks t
         JOIN media_files mf ON mf.id = t.primary_file_id
         WHERE t.id = $1",
    )
    .bind(track_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| db_error("load rendition source", error))
}

pub async fn mark_ready(
    pool: &PgPool,
    track_id: Uuid,
    preset: &str,
    source_etag: &str,
    size: i64,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO track_renditions (track_id, preset, status, source_etag, size)
         VALUES ($1, $2, 'ready', $3, $4)
         ON CONFLICT (track_id, preset) DO UPDATE
         SET status = 'ready', source_etag = EXCLUDED.source_etag, size = EXCLUDED.size,
             error = NULL, updated_at = now()",
    )
    .bind(track_id)
    .bind(preset)
    .bind(source_etag)
    .bind(size)
    .execute(pool)
    .await
    .map_err(|error| db_error("mark rendition ready", error))?;

    Ok(())
}

pub async fn mark_failed(pool: &PgPool, track_id: Uuid, preset: &str, message: &str) -> Result<()> {
    sqlx::query(
        "UPDATE track_renditions
         SET status = 'failed', error = $3, updated_at = now()
         WHERE track_id = $1 AND preset = $2",
    )
    .bind(track_id)
    .bind(preset)
    .bind(message)
    .execute(pool)
    .await
    .map_err(|error| db_error("mark rendition failed", error))?;

    Ok(())
}

pub async fn existing_track_ids(pool: &PgPool, track_ids: &[Uuid]) -> Result<Vec<Uuid>> {
    sqlx::query_scalar::<_, Uuid>("SELECT id FROM tracks WHERE id = ANY($1)")
        .bind(track_ids)
        .fetch_all(pool)
        .await
        .map_err(|error| db_error("check tracks", error))
}
