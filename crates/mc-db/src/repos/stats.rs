use mc_core::Result;
use serde::Serialize;
use sqlx::PgPool;

use super::db_error;

#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct AdminStats {
    pub users: i64,
    pub libraries: i64,
    pub tracks: i64,
    pub albums: i64,
    pub artists: i64,
    pub media_bytes: i64,
}

pub async fn admin(pool: &PgPool) -> Result<AdminStats> {
    sqlx::query_as::<_, AdminStats>(
        "SELECT
             (SELECT count(*) FROM users) AS users,
             (SELECT count(*) FROM libraries) AS libraries,
             (SELECT count(*)
              FROM tracks t
              JOIN media_files mf ON mf.id = t.primary_file_id
              WHERE mf.scan_state = 'indexed') AS tracks,
             (SELECT count(DISTINCT t.album_id)
              FROM tracks t
              JOIN media_files mf ON mf.id = t.primary_file_id
              WHERE mf.scan_state = 'indexed') AS albums,
             (SELECT count(DISTINCT ta.artist_id)
              FROM track_artists ta
              JOIN tracks t ON t.id = ta.track_id
              JOIN media_files mf ON mf.id = t.primary_file_id
              WHERE mf.scan_state = 'indexed') AS artists,
             (SELECT COALESCE(sum(size), 0)::bigint
              FROM media_files WHERE scan_state = 'indexed') AS media_bytes",
    )
    .fetch_one(pool)
    .await
    .map_err(|error| db_error("load admin stats", error))
}
