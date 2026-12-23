use mc_core::Result;
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

use super::{artists, db_error};

#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct TrackCredit {
    pub role: String,
    pub artist_id: Uuid,
    pub name: String,
}

/// Replaces a track's credits with these `(role, name)` pairs, in order.
pub async fn set_for_track(
    pool: &PgPool,
    track_id: Uuid,
    credits: &[(String, String)],
) -> Result<()> {
    sqlx::query("DELETE FROM track_credits WHERE track_id = $1")
        .bind(track_id)
        .execute(pool)
        .await
        .map_err(|error| db_error("clear track credits", error))?;
    for ((role, name), position) in credits.iter().zip(0..) {
        let artist_id = artists::upsert(pool, name).await?;
        sqlx::query(
            "INSERT INTO track_credits (track_id, artist_id, role, position)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT DO NOTHING",
        )
        .bind(track_id)
        .bind(artist_id)
        .bind(role)
        .bind(position)
        .execute(pool)
        .await
        .map_err(|error| db_error("insert track credit", error))?;
    }
    Ok(())
}

pub async fn for_track(pool: &PgPool, track_id: Uuid) -> Result<Vec<TrackCredit>> {
    sqlx::query_as::<_, TrackCredit>(
        "SELECT tc.role, tc.artist_id, ar.name
         FROM track_credits tc
         JOIN artists ar ON ar.id = tc.artist_id
         WHERE tc.track_id = $1
         ORDER BY tc.position",
    )
    .bind(track_id)
    .fetch_all(pool)
    .await
    .map_err(|error| db_error("load track credits", error))
}

/// Names credited in a role on visible tracks, for search suggestions.
pub async fn names(
    pool: &PgPool,
    role: &str,
    pattern: Option<&str>,
    visible: &[Uuid],
    limit: i64,
) -> Result<Vec<String>> {
    sqlx::query_scalar::<_, String>(
        "SELECT ar.name
         FROM track_credits tc
         JOIN artists ar ON ar.id = tc.artist_id
         JOIN tracks t ON t.id = tc.track_id
         JOIN media_files mf ON mf.id = t.primary_file_id
         WHERE tc.role = $1
           AND ($2::text IS NULL OR ar.name ILIKE $2)
           AND mf.library_id = ANY($3)
           AND mf.scan_state = 'indexed'
         GROUP BY ar.name
         ORDER BY count(*) DESC, lower(ar.name)
         LIMIT $4",
    )
    .bind(role)
    .bind(pattern)
    .bind(visible)
    .bind(limit)
    .fetch_all(pool)
    .await
    .map_err(|error| db_error("list credited names", error))
}
