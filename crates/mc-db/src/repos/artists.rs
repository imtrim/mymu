use mc_core::Result;
use sqlx::PgPool;
use uuid::Uuid;

use super::db_error;

pub async fn upsert(pool: &PgPool, name: &str) -> Result<Uuid> {
    sqlx::query_scalar::<_, Uuid>(
        "INSERT INTO artists (id, name)
         VALUES ($1, $2)
         ON CONFLICT (lower(name)) DO UPDATE SET updated_at = now()
         RETURNING id",
    )
    .bind(Uuid::now_v7())
    .bind(name)
    .fetch_one(pool)
    .await
    .map_err(|error| db_error("upsert artist", error))
}

pub async fn delete_empty(pool: &PgPool) -> Result<u64> {
    let result = sqlx::query(
        "DELETE FROM artists ar
         WHERE NOT EXISTS (SELECT 1 FROM albums al WHERE al.album_artist_id = ar.id)
           AND NOT EXISTS (SELECT 1 FROM track_artists ta WHERE ta.artist_id = ar.id)
           AND NOT EXISTS (SELECT 1 FROM track_credits tc WHERE tc.artist_id = ar.id)",
    )
    .execute(pool)
    .await
    .map_err(|error| db_error("delete empty artists", error))?;

    Ok(result.rows_affected())
}

pub async fn set_artwork(pool: &PgPool, artist_id: Uuid, artwork_id: Option<Uuid>) -> Result<bool> {
    let result =
        sqlx::query("UPDATE artists SET artwork_id = $2, updated_at = now() WHERE id = $1")
            .bind(artist_id)
            .bind(artwork_id)
            .execute(pool)
            .await
            .map_err(|error| db_error("update artist artwork", error))?;

    Ok(result.rows_affected() > 0)
}

/// Takes one artist without a photo that nobody has looked up yet, marking
/// it checked so parallel workers and later runs skip it.
pub async fn claim_photo_lookup(pool: &PgPool) -> Result<Option<(Uuid, String)>> {
    sqlx::query_as::<_, (Uuid, String)>(
        "UPDATE artists SET photo_checked_at = now()
         WHERE id = (
             SELECT id FROM artists
             WHERE artwork_id IS NULL AND photo_checked_at IS NULL
             ORDER BY created_at
             LIMIT 1
             FOR UPDATE SKIP LOCKED
         )
         RETURNING id, name",
    )
    .fetch_optional(pool)
    .await
    .map_err(|error| db_error("claim artist photo lookup", error))
}

pub async fn name(pool: &PgPool, artist_id: Uuid) -> Result<Option<String>> {
    sqlx::query_scalar::<_, String>("SELECT name FROM artists WHERE id = $1")
        .bind(artist_id)
        .fetch_optional(pool)
        .await
        .map_err(|error| db_error("read artist name", error))
}

/// Sets the photo and where it came from; a found photo never replaces one
/// set by hand unless `replace_manual` says so.
pub async fn set_photo(
    pool: &PgPool,
    artist_id: Uuid,
    artwork_id: Uuid,
    source: &str,
    mbid: Option<&str>,
    replace_manual: bool,
) -> Result<bool> {
    let result = sqlx::query(
        "UPDATE artists
         SET artwork_id = $2, photo_source = $3, mbid = COALESCE(mbid, $4),
             photo_checked_at = now(), updated_at = now()
         WHERE id = $1 AND ($5 OR photo_source IS DISTINCT FROM 'manual')",
    )
    .bind(artist_id)
    .bind(artwork_id)
    .bind(source)
    .bind(mbid)
    .bind(replace_manual)
    .execute(pool)
    .await
    .map_err(|error| db_error("set artist photo", error))?;
    Ok(result.rows_affected() > 0)
}

pub async fn mark_photo_checked(pool: &PgPool, artist_id: Uuid) -> Result<()> {
    sqlx::query("UPDATE artists SET photo_checked_at = now() WHERE id = $1")
        .bind(artist_id)
        .execute(pool)
        .await
        .map_err(|error| db_error("mark artist photo checked", error))?;
    Ok(())
}

pub async fn forget_photo_check(pool: &PgPool, artist_id: Uuid) -> Result<()> {
    sqlx::query("UPDATE artists SET photo_checked_at = NULL WHERE id = $1 AND artwork_id IS NULL")
        .bind(artist_id)
        .execute(pool)
        .await
        .map_err(|error| db_error("forget artist photo check", error))?;
    Ok(())
}
