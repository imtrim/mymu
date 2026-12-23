use mc_core::Result;
use sqlx::PgPool;
use uuid::Uuid;

use super::db_error;

pub async fn upsert(
    pool: &PgPool,
    title: &str,
    album_artist_id: Uuid,
    year: i32,
    artwork_id: Option<Uuid>,
) -> Result<Uuid> {
    let existing = sqlx::query_scalar::<_, Uuid>(
        "UPDATE albums SET
             title = $2,
             year = CASE WHEN albums.year = 0 THEN $3 ELSE albums.year END,
             artwork_id = COALESCE($4, albums.artwork_id),
             updated_at = now()
         WHERE id = (
             SELECT id FROM albums
             WHERE album_artist_id = $1 AND lower(title) = lower($2) AND (year = $3 OR $3 = 0 OR year = 0)
             ORDER BY year = $3 DESC, year DESC
             LIMIT 1
         )
           AND NOT ($3 <> 0 AND albums.year = 0 AND EXISTS (
             SELECT 1 FROM albums other
             WHERE other.album_artist_id = $1 AND lower(other.title) = lower($2) AND other.year = $3
         ))
         RETURNING id",
    )
    .bind(album_artist_id)
    .bind(title)
    .bind(year)
    .bind(artwork_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| db_error("update album", error))?;
    if let Some(id) = existing {
        return Ok(id);
    }

    sqlx::query_scalar::<_, Uuid>(
        "INSERT INTO albums (id, title, album_artist_id, year, artwork_id)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (album_artist_id, lower(title), year) DO UPDATE SET
             title = EXCLUDED.title,
             artwork_id = COALESCE(EXCLUDED.artwork_id, albums.artwork_id),
             updated_at = now()
         RETURNING id",
    )
    .bind(Uuid::now_v7())
    .bind(title)
    .bind(album_artist_id)
    .bind(year)
    .bind(artwork_id)
    .fetch_one(pool)
    .await
    .map_err(|error| db_error("upsert album", error))
}

pub async fn titles_by_artist(pool: &PgPool, artist: &str) -> Result<Vec<String>> {
    sqlx::query_scalar::<_, String>(
        "SELECT al.title FROM albums al
         JOIN artists ar ON ar.id = al.album_artist_id
         WHERE lower(ar.name) = lower($1)
         ORDER BY al.created_at",
    )
    .bind(artist)
    .fetch_all(pool)
    .await
    .map_err(|error| db_error("list artist albums", error))
}

/// Genres on the tracks of an artist's album, most used first.
pub async fn genres_of(pool: &PgPool, artist: &str, album: &str) -> Result<Vec<String>> {
    sqlx::query_scalar::<_, String>(
        "SELECT g.name
         FROM genres g
         JOIN track_genres tg ON tg.genre_id = g.id
         JOIN tracks t ON t.id = tg.track_id
         JOIN albums al ON al.id = t.album_id
         JOIN artists ar ON ar.id = al.album_artist_id
         WHERE lower(ar.name) = lower($1) AND lower(al.title) = lower($2)
         GROUP BY g.name
         ORDER BY count(*) DESC, lower(g.name)
         LIMIT 10",
    )
    .bind(artist)
    .bind(album)
    .fetch_all(pool)
    .await
    .map_err(|error| db_error("list album genres", error))
}

pub async fn delete_empty(pool: &PgPool) -> Result<u64> {
    let result = sqlx::query(
        "DELETE FROM albums al
         WHERE NOT EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = al.id)",
    )
    .execute(pool)
    .await
    .map_err(|error| db_error("delete empty albums", error))?;

    Ok(result.rows_affected())
}
