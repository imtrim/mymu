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
             (SELECT count(*) FROM tracks) AS tracks,
             (SELECT count(*) FROM albums) AS albums,
             (SELECT count(*) FROM artists) AS artists,
             (SELECT COALESCE(sum(size), 0)::bigint
              FROM media_files WHERE scan_state = 'indexed') AS media_bytes",
    )
    .fetch_one(pool)
    .await
    .map_err(|error| db_error("load admin stats", error))
}
