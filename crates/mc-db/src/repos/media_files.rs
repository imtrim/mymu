use std::collections::HashMap;

use mc_core::Result;
use sqlx::PgPool;
use uuid::Uuid;

use super::db_error;

#[derive(Clone, Debug, sqlx::FromRow)]
pub struct MediaFileState {
    pub id: Uuid,
    pub key: String,
    pub size: i64,
    pub etag: String,
    pub mtime_ms: i64,
}

#[derive(Clone, Debug)]
pub struct NewMediaFile<'a> {
    pub library_id: Uuid,
    pub key: &'a str,
    pub size: i64,
    pub etag: &'a str,
    pub mtime_ms: i64,
    pub format: Option<&'a str>,
    pub bitrate: Option<i32>,
    pub sample_rate: Option<i32>,
    pub duration_ms: Option<i64>,
    pub content_hash: Option<&'a str>,
}

pub async fn load_indexed(
    pool: &PgPool,
    library_id: Uuid,
) -> Result<HashMap<String, MediaFileState>> {
    let rows = sqlx::query_as::<_, MediaFileState>(
        "SELECT id, key, size, etag, mtime_ms
         FROM media_files
         WHERE library_id = $1 AND scan_state = 'indexed'",
    )
    .bind(library_id)
    .fetch_all(pool)
    .await
    .map_err(|error| db_error("load media files", error))?;

    Ok(rows.into_iter().map(|row| (row.key.clone(), row)).collect())
}

pub async fn upsert(pool: &PgPool, file: &NewMediaFile<'_>) -> Result<Uuid> {
    sqlx::query_scalar::<_, Uuid>(
        "INSERT INTO media_files
             (id, library_id, key, size, etag, mtime_ms, format, bitrate, sample_rate, duration_ms, content_hash, scan_state)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'indexed')
         ON CONFLICT (library_id, key) DO UPDATE SET
             size = EXCLUDED.size,
             etag = EXCLUDED.etag,
             mtime_ms = EXCLUDED.mtime_ms,
             content_hash = EXCLUDED.content_hash,
             format = EXCLUDED.format,
             bitrate = EXCLUDED.bitrate,
             sample_rate = EXCLUDED.sample_rate,
             duration_ms = EXCLUDED.duration_ms,
             scan_state = 'indexed',
             updated_at = now()
         RETURNING id",
    )
    .bind(Uuid::now_v7())
    .bind(file.library_id)
    .bind(file.key)
    .bind(file.size)
    .bind(file.etag)
    .bind(file.mtime_ms)
    .bind(file.format)
    .bind(file.bitrate)
    .bind(file.sample_rate)
    .bind(file.duration_ms)
    .bind(file.content_hash)
    .fetch_one(pool)
    .await
    .map_err(|error| db_error("upsert media file", error))
}

pub async fn mark_duplicate(pool: &PgPool, library_id: Uuid, key: &str) -> Result<()> {
    sqlx::query(
        "UPDATE media_files
         SET scan_state = 'duplicate', updated_at = now()
         WHERE library_id = $1 AND key = $2",
    )
    .bind(library_id)
    .bind(key)
    .execute(pool)
    .await
    .map_err(|error| db_error("mark media file duplicate", error))?;

    Ok(())
}

#[derive(Clone, Debug, sqlx::FromRow)]
pub struct ContentMatch {
    pub track_id: Uuid,
    pub file_id: Uuid,
    pub key: String,
    pub scan_state: String,
}

pub async fn find_track_by_content_hash(
    pool: &PgPool,
    library_id: Uuid,
    content_hash: &str,
    exclude_file_id: Uuid,
) -> Result<Option<ContentMatch>> {
    sqlx::query_as::<_, ContentMatch>(
        "SELECT t.id AS track_id, mf.id AS file_id, mf.key, mf.scan_state
         FROM tracks t
         JOIN media_files mf ON mf.id = t.primary_file_id
         WHERE mf.content_hash = $2
           AND mf.id <> $3
           AND mf.library_id = $1
           AND mf.scan_state IN ('indexed', 'missing')
         ORDER BY (mf.scan_state = 'indexed') DESC, mf.updated_at DESC
         LIMIT 1",
    )
    .bind(library_id)
    .bind(content_hash)
    .bind(exclude_file_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| db_error("find duplicate track", error))
}

pub async fn move_track(
    pool: &PgPool,
    track_id: Uuid,
    from_file_id: Uuid,
    to_file_id: Uuid,
) -> Result<bool> {
    let mut transaction = pool
        .begin()
        .await
        .map_err(|error| db_error("begin track move transaction", error))?;

    let moved = sqlx::query(
        "UPDATE tracks
         SET primary_file_id = $3, updated_at = now()
         WHERE id = $1
           AND primary_file_id = $2
           AND NOT EXISTS (SELECT 1 FROM tracks WHERE primary_file_id = $3)",
    )
    .bind(track_id)
    .bind(from_file_id)
    .bind(to_file_id)
    .execute(&mut *transaction)
    .await
    .map_err(|error| db_error("move track to new file", error))?
    .rows_affected();
    if moved == 0 {
        return Ok(false);
    }

    sqlx::query(
        "UPDATE media_files
         SET scan_state = 'missing', updated_at = now()
         WHERE id = $1 AND scan_state = 'indexed'",
    )
    .bind(from_file_id)
    .execute(&mut *transaction)
    .await
    .map_err(|error| db_error("mark moved media file missing", error))?;

    sqlx::query(
        "UPDATE media_files new_file
         SET uploaded_by = old_file.uploaded_by
         FROM media_files old_file
         WHERE new_file.id = $2
           AND old_file.id = $1
           AND new_file.uploaded_by IS NULL",
    )
    .bind(from_file_id)
    .bind(to_file_id)
    .execute(&mut *transaction)
    .await
    .map_err(|error| db_error("carry media file uploader", error))?;

    transaction
        .commit()
        .await
        .map_err(|error| db_error("commit track move transaction", error))?;

    Ok(true)
}

pub async fn mark_failed(pool: &PgPool, library_id: Uuid, key: &str) -> Result<()> {
    sqlx::query(
        "UPDATE media_files
         SET scan_state = 'failed', updated_at = now()
         WHERE library_id = $1 AND key = $2",
    )
    .bind(library_id)
    .bind(key)
    .execute(pool)
    .await
    .map_err(|error| db_error("mark media file failed", error))?;

    Ok(())
}

pub async fn mark_missing(pool: &PgPool, library_id: Uuid, keys: &[String]) -> Result<u64> {
    if keys.is_empty() {
        return Ok(0);
    }

    let result = sqlx::query(
        "UPDATE media_files
         SET scan_state = 'missing', updated_at = now()
         WHERE library_id = $1 AND key = ANY($2) AND scan_state = 'indexed'",
    )
    .bind(library_id)
    .bind(keys)
    .execute(pool)
    .await
    .map_err(|error| db_error("mark missing media files", error))?;

    Ok(result.rows_affected())
}

pub async fn rename_key(pool: &PgPool, library_id: Uuid, from: &str, to: &str) -> Result<u64> {
    let mut transaction = pool
        .begin()
        .await
        .map_err(|error| db_error("begin media file rename transaction", error))?;

    sqlx::query(
        "DELETE FROM media_files
         WHERE library_id = $1
           AND key = $2
           AND scan_state <> 'indexed'
           AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.primary_file_id = media_files.id)",
    )
    .bind(library_id)
    .bind(to)
    .execute(&mut *transaction)
    .await
    .map_err(|error| db_error("clear stale media file", error))?;

    let renamed = sqlx::query(
        "UPDATE media_files
         SET key = $3, updated_at = now()
         WHERE library_id = $1
           AND key = $2
           AND NOT EXISTS (SELECT 1 FROM media_files WHERE library_id = $1 AND key = $3)",
    )
    .bind(library_id)
    .bind(from)
    .bind(to)
    .execute(&mut *transaction)
    .await
    .map_err(|error| db_error("rename media file", error))?
    .rows_affected();

    transaction
        .commit()
        .await
        .map_err(|error| db_error("commit media file rename transaction", error))?;

    Ok(renamed)
}

pub async fn track_for_key(pool: &PgPool, library_id: Uuid, key: &str) -> Result<Option<Uuid>> {
    sqlx::query_scalar::<_, Uuid>(
        "SELECT t.id
         FROM tracks t
         JOIN media_files mf ON mf.id = t.primary_file_id
         WHERE mf.library_id = $1 AND mf.key = $2 AND mf.scan_state = 'indexed'",
    )
    .bind(library_id)
    .bind(key)
    .fetch_optional(pool)
    .await
    .map_err(|error| db_error("find track for media file", error))
}

pub async fn purge_missing(pool: &PgPool, older_than_days: i32) -> Result<u64> {
    let result = sqlx::query(
        "DELETE FROM media_files
         WHERE scan_state = 'missing'
           AND updated_at < now() - make_interval(days => $1)",
    )
    .bind(older_than_days)
    .execute(pool)
    .await
    .map_err(|error| db_error("purge missing media files", error))?;

    Ok(result.rows_affected())
}

pub async fn set_uploaded_by(
    pool: &PgPool,
    library_id: Uuid,
    key: &str,
    user_id: Uuid,
) -> Result<u64> {
    let result = sqlx::query(
        "UPDATE media_files
         SET uploaded_by = $3, updated_at = now()
         WHERE library_id = $1 AND key = $2",
    )
    .bind(library_id)
    .bind(key)
    .bind(user_id)
    .execute(pool)
    .await
    .map_err(|error| db_error("set media file uploader", error))?;

    Ok(result.rows_affected())
}
