use mc_core::Result;
use sqlx::PgPool;

use super::db_error;

pub const METADATA_LOOKUP: &str = "metadata_lookup";
pub const ALBUM_CHOICE: &str = "album_choice";
pub const ORGANIZE_FILES: &str = "organize_files";
pub const ARTIST_PHOTOS: &str = "artist_photos";

pub async fn flag(pool: &PgPool, key: &str, default: bool) -> Result<bool> {
    let value = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT value FROM server_settings WHERE key = $1",
    )
    .bind(key)
    .fetch_optional(pool)
    .await
    .map_err(|error| db_error("read server setting", error))?;
    Ok(value.and_then(|value| value.as_bool()).unwrap_or(default))
}

pub async fn set_flag(pool: &PgPool, key: &str, value: bool) -> Result<()> {
    sqlx::query(
        "INSERT INTO server_settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
    )
    .bind(key)
    .bind(serde_json::Value::Bool(value))
    .execute(pool)
    .await
    .map_err(|error| db_error("write server setting", error))?;
    Ok(())
}

pub async fn text(pool: &PgPool, key: &str, default: &str) -> Result<String> {
    let value = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT value FROM server_settings WHERE key = $1",
    )
    .bind(key)
    .fetch_optional(pool)
    .await
    .map_err(|error| db_error("read server setting", error))?;
    Ok(value
        .and_then(|value| value.as_str().map(str::to_owned))
        .unwrap_or_else(|| default.to_owned()))
}

pub async fn set_text(pool: &PgPool, key: &str, value: &str) -> Result<()> {
    sqlx::query(
        "INSERT INTO server_settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
    )
    .bind(key)
    .bind(serde_json::Value::String(value.to_owned()))
    .execute(pool)
    .await
    .map_err(|error| db_error("write server setting", error))?;
    Ok(())
}
