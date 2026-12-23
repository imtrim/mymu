use mc_core::Result;
use sqlx::PgPool;
use uuid::Uuid;

use super::db_error;

/// Edges of the square previews the pages ask for: 96 for list rows, the
/// player bar and search suggestions, 300 for cards, 600 for big covers.
pub const SIZES: [i32; 3] = [96, 300, 600];

/// Artworks that miss a preview of one of these sizes, with their image data.
pub async fn missing(pool: &PgPool, sizes: &[i32], limit: i64) -> Result<Vec<(Uuid, Vec<u8>)>> {
    sqlx::query_as::<_, (Uuid, Vec<u8>)>(
        "SELECT aw.id, aw.data
         FROM artworks aw
         WHERE (SELECT count(*) FROM artwork_thumbs th
                WHERE th.artwork_id = aw.id AND th.size = ANY($1)) < cardinality($1)
         ORDER BY aw.created_at
         LIMIT $2",
    )
    .bind(sizes)
    .bind(limit)
    .fetch_all(pool)
    .await
    .map_err(|error| db_error("list artworks without previews", error))
}

pub async fn save(
    pool: &PgPool,
    artwork_id: Uuid,
    size: i32,
    mime: &str,
    data: &[u8],
) -> Result<()> {
    sqlx::query(
        "INSERT INTO artwork_thumbs (artwork_id, size, mime, data)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (artwork_id, size) DO UPDATE
         SET mime = EXCLUDED.mime, data = EXCLUDED.data, created_at = now()",
    )
    .bind(artwork_id)
    .bind(size)
    .bind(mime)
    .bind(data)
    .execute(pool)
    .await
    .map_err(|error| db_error("save artwork preview", error))?;
    Ok(())
}
