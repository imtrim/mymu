use mc_core::Result;
use serde::Serialize;
use sqlx::{AssertSqlSafe, PgPool};
use uuid::Uuid;

use super::catalog::{TrackSummary, TRACK_COLUMNS};
use super::db_error;

#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct PlaylistRecord {
    pub id: Uuid,
    pub name: String,
    pub description: String,
    pub owner: String,
    pub owner_id: Uuid,
    pub is_public: bool,
    pub song_count: i64,
    pub duration_ms: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct PlaylistDetail {
    pub playlist: PlaylistRecord,
    pub tracks: Vec<TrackSummary>,
    pub positions: Vec<i32>,
    pub hidden_count: i64,
}

#[derive(sqlx::FromRow)]
struct PlaylistTrackRow {
    #[sqlx(flatten)]
    track: TrackSummary,
    entry_index: i32,
}

const PLAYLIST_COLUMNS: &str = "
    p.id,
    p.name,
    p.description,
    u.username AS owner,
    p.owner_id,
    p.is_public,
    (SELECT count(*)
     FROM playlist_entries pe
     JOIN tracks t ON t.id = pe.track_id
     JOIN media_files mf ON mf.id = t.primary_file_id
     WHERE pe.playlist_id = p.id
       AND mf.library_id = ANY($1)
       AND mf.scan_state = 'indexed') AS song_count,
    (SELECT COALESCE(sum(t.duration_ms), 0)::bigint
     FROM playlist_entries pe
     JOIN tracks t ON t.id = pe.track_id
     JOIN media_files mf ON mf.id = t.primary_file_id
     WHERE pe.playlist_id = p.id
       AND mf.library_id = ANY($1)
       AND mf.scan_state = 'indexed') AS duration_ms
";

pub async fn list_with_counts(pool: &PgPool, visible: &[Uuid]) -> Result<Vec<PlaylistRecord>> {
    let query = format!(
        "SELECT {PLAYLIST_COLUMNS}
         FROM playlists p
         JOIN users u ON u.id = p.owner_id
         ORDER BY lower(p.name)"
    );

    sqlx::query_as::<_, PlaylistRecord>(AssertSqlSafe(query.as_str()))
        .bind(visible)
        .fetch_all(pool)
        .await
        .map_err(|error| db_error("list playlists", error))
}

pub async fn get(
    pool: &PgPool,
    playlist_id: Uuid,
    visible: &[Uuid],
) -> Result<Option<PlaylistDetail>> {
    let query = format!(
        "SELECT {PLAYLIST_COLUMNS}
         FROM playlists p
         JOIN users u ON u.id = p.owner_id
         WHERE p.id = $2"
    );

    let Some(playlist) = sqlx::query_as::<_, PlaylistRecord>(AssertSqlSafe(query.as_str()))
        .bind(visible)
        .bind(playlist_id)
        .fetch_optional(pool)
        .await
        .map_err(|error| db_error("load playlist", error))?
    else {
        return Ok(None);
    };

    let query = format!(
        "SELECT {TRACK_COLUMNS}, pe.entry_index
         FROM (
             SELECT track_id, (row_number() OVER (ORDER BY position) - 1)::int4 AS entry_index
             FROM playlist_entries
             WHERE playlist_id = $2
         ) pe
         JOIN tracks t ON t.id = pe.track_id
         JOIN media_files mf ON mf.id = t.primary_file_id
         LEFT JOIN albums al ON al.id = t.album_id
         LEFT JOIN artists ar ON ar.id = al.album_artist_id
         WHERE mf.library_id = ANY($1)
           AND mf.scan_state = 'indexed'
         ORDER BY pe.entry_index"
    );
    let rows = sqlx::query_as::<_, PlaylistTrackRow>(AssertSqlSafe(query.as_str()))
        .bind(visible)
        .bind(playlist_id)
        .fetch_all(pool)
        .await
        .map_err(|error| db_error("load playlist tracks", error))?;
    let positions = rows.iter().map(|row| row.entry_index).collect();
    let tracks = rows.into_iter().map(|row| row.track).collect();

    let hidden_count = sqlx::query_scalar::<_, i64>(
        "SELECT count(*)
         FROM playlist_entries pe
         JOIN tracks t ON t.id = pe.track_id
         JOIN media_files mf ON mf.id = t.primary_file_id
         WHERE pe.playlist_id = $2
           AND NOT (mf.library_id = ANY($1) AND mf.scan_state = 'indexed')",
    )
    .bind(visible)
    .bind(playlist_id)
    .fetch_one(pool)
    .await
    .map_err(|error| db_error("count hidden playlist tracks", error))?;

    Ok(Some(PlaylistDetail {
        playlist,
        tracks,
        positions,
        hidden_count,
    }))
}

pub async fn create(
    pool: &PgPool,
    owner_id: Uuid,
    name: &str,
    description: &str,
    track_ids: &[Uuid],
) -> Result<Uuid> {
    let playlist_id = Uuid::now_v7();
    let mut transaction = pool
        .begin()
        .await
        .map_err(|error| db_error("begin playlist transaction", error))?;

    sqlx::query("INSERT INTO playlists (id, owner_id, name, description) VALUES ($1, $2, $3, $4)")
        .bind(playlist_id)
        .bind(owner_id)
        .bind(name)
        .bind(description)
        .execute(&mut *transaction)
        .await
        .map_err(|error| db_error("create playlist", error))?;

    insert_tracks(&mut transaction, playlist_id, track_ids).await?;

    transaction
        .commit()
        .await
        .map_err(|error| db_error("commit playlist transaction", error))?;

    Ok(playlist_id)
}

pub async fn update(
    pool: &PgPool,
    playlist_id: Uuid,
    name: Option<&str>,
    description: Option<&str>,
    is_public: Option<bool>,
    add: &[Uuid],
    remove: &[usize],
) -> Result<bool> {
    let mut transaction = pool
        .begin()
        .await
        .map_err(|error| db_error("begin playlist update transaction", error))?;

    let exists =
        sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM playlists WHERE id = $1)")
            .bind(playlist_id)
            .fetch_one(&mut *transaction)
            .await
            .map_err(|error| db_error("check playlist", error))?;

    if !exists {
        transaction
            .rollback()
            .await
            .map_err(|error| db_error("rollback playlist update", error))?;
        return Ok(false);
    }

    if let Some(name) = name {
        sqlx::query("UPDATE playlists SET name = $2, updated_at = now() WHERE id = $1")
            .bind(playlist_id)
            .bind(name)
            .execute(&mut *transaction)
            .await
            .map_err(|error| db_error("rename playlist", error))?;
    }

    if let Some(description) = description {
        sqlx::query("UPDATE playlists SET description = $2, updated_at = now() WHERE id = $1")
            .bind(playlist_id)
            .bind(description)
            .execute(&mut *transaction)
            .await
            .map_err(|error| db_error("update playlist description", error))?;
    }

    if let Some(is_public) = is_public {
        sqlx::query("UPDATE playlists SET is_public = $2, updated_at = now() WHERE id = $1")
            .bind(playlist_id)
            .bind(is_public)
            .execute(&mut *transaction)
            .await
            .map_err(|error| db_error("update playlist visibility", error))?;
    }

    let mut track_ids = sqlx::query_scalar::<_, Uuid>(
        "SELECT track_id FROM playlist_entries WHERE playlist_id = $1 ORDER BY position",
    )
    .bind(playlist_id)
    .fetch_all(&mut *transaction)
    .await
    .map_err(|error| db_error("load playlist entries", error))?;

    if !remove.is_empty() {
        let remove = remove
            .iter()
            .copied()
            .collect::<std::collections::HashSet<_>>();
        track_ids = track_ids
            .into_iter()
            .enumerate()
            .filter(|(index, _)| !remove.contains(index))
            .map(|(_, track_id)| track_id)
            .collect();
    }

    track_ids.extend_from_slice(add);

    sqlx::query("DELETE FROM playlist_entries WHERE playlist_id = $1")
        .bind(playlist_id)
        .execute(&mut *transaction)
        .await
        .map_err(|error| db_error("clear playlist entries", error))?;

    insert_tracks(&mut transaction, playlist_id, &track_ids).await?;

    transaction
        .commit()
        .await
        .map_err(|error| db_error("commit playlist update transaction", error))?;

    Ok(true)
}

pub async fn reorder(pool: &PgPool, playlist_id: Uuid, track_ids: &[Uuid]) -> Result<bool> {
    let mut transaction = pool
        .begin()
        .await
        .map_err(|error| db_error("begin playlist reorder transaction", error))?;
    let exists =
        sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM playlists WHERE id = $1)")
            .bind(playlist_id)
            .fetch_one(&mut *transaction)
            .await
            .map_err(|error| db_error("check playlist", error))?;
    if !exists {
        return Ok(false);
    }

    let mut existing = sqlx::query_scalar::<_, Uuid>(
        "SELECT track_id FROM playlist_entries WHERE playlist_id = $1 ORDER BY position",
    )
    .bind(playlist_id)
    .fetch_all(&mut *transaction)
    .await
    .map_err(|error| db_error("load playlist entries", error))?;
    let mut requested = track_ids.to_vec();
    existing.sort();
    requested.sort();
    if existing != requested {
        transaction
            .rollback()
            .await
            .map_err(|error| db_error("rollback playlist reorder", error))?;
        return Err(mc_core::CoreError::Validation(
            "playlist order must contain exactly the current tracks".to_owned(),
        ));
    }

    sqlx::query("DELETE FROM playlist_entries WHERE playlist_id = $1")
        .bind(playlist_id)
        .execute(&mut *transaction)
        .await
        .map_err(|error| db_error("clear playlist entries", error))?;
    insert_tracks(&mut transaction, playlist_id, track_ids).await?;
    transaction
        .commit()
        .await
        .map_err(|error| db_error("commit playlist reorder", error))?;

    Ok(true)
}

pub async fn reorder_positions(
    pool: &PgPool,
    playlist_id: Uuid,
    visible: &[Uuid],
    positions: &[i32],
) -> Result<bool> {
    let mut transaction = pool
        .begin()
        .await
        .map_err(|error| db_error("begin playlist reorder transaction", error))?;
    let found = sqlx::query_scalar::<_, Uuid>("SELECT id FROM playlists WHERE id = $1 FOR UPDATE")
        .bind(playlist_id)
        .fetch_optional(&mut *transaction)
        .await
        .map_err(|error| db_error("lock playlist", error))?;
    if found.is_none() {
        return Ok(false);
    }

    let entries = sqlx::query_as::<_, (Uuid, bool)>(
        "SELECT pe.track_id, (mf.library_id = ANY($2) AND mf.scan_state = 'indexed') AS visible
         FROM playlist_entries pe
         JOIN tracks t ON t.id = pe.track_id
         JOIN media_files mf ON mf.id = t.primary_file_id
         WHERE pe.playlist_id = $1
         ORDER BY pe.position",
    )
    .bind(playlist_id)
    .bind(visible)
    .fetch_all(&mut *transaction)
    .await
    .map_err(|error| db_error("load playlist entries", error))?;

    let slots = entries
        .iter()
        .enumerate()
        .filter(|(_, (_, visible))| *visible)
        .map(|(index, _)| index)
        .collect::<Vec<_>>();
    let mut requested = positions
        .iter()
        .map(|position| usize::try_from(*position).ok())
        .collect::<Option<Vec<_>>>()
        .unwrap_or_default();
    let order = requested.clone();
    requested.sort_unstable();
    if requested.len() != positions.len() || requested != slots {
        return Err(mc_core::CoreError::Validation(
            "positions must be a permutation of the visible playlist positions".to_owned(),
        ));
    }

    let mut track_ids = entries
        .iter()
        .map(|(track_id, _)| *track_id)
        .collect::<Vec<_>>();
    for (slot, source) in slots.iter().zip(&order) {
        track_ids[*slot] = entries[*source].0;
    }

    sqlx::query("DELETE FROM playlist_entries WHERE playlist_id = $1")
        .bind(playlist_id)
        .execute(&mut *transaction)
        .await
        .map_err(|error| db_error("clear playlist entries", error))?;
    insert_tracks(&mut transaction, playlist_id, &track_ids).await?;
    sqlx::query("UPDATE playlists SET updated_at = now() WHERE id = $1")
        .bind(playlist_id)
        .execute(&mut *transaction)
        .await
        .map_err(|error| db_error("touch playlist", error))?;
    transaction
        .commit()
        .await
        .map_err(|error| db_error("commit playlist reorder", error))?;

    Ok(true)
}

pub async fn delete(pool: &PgPool, playlist_id: Uuid) -> Result<bool> {
    let result = sqlx::query("DELETE FROM playlists WHERE id = $1")
        .bind(playlist_id)
        .execute(pool)
        .await
        .map_err(|error| db_error("delete playlist", error))?;

    Ok(result.rows_affected() > 0)
}

async fn insert_tracks(
    transaction: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    playlist_id: Uuid,
    track_ids: &[Uuid],
) -> Result<()> {
    if track_ids.is_empty() {
        return Ok(());
    }

    sqlx::query(
        "INSERT INTO playlist_entries (playlist_id, track_id, position)
         SELECT $1::uuid, q.track_id, (q.ord - 1)::int4
         FROM unnest($2::uuid[]) WITH ORDINALITY AS q(track_id, ord)",
    )
    .bind(playlist_id)
    .bind(track_ids)
    .execute(&mut **transaction)
    .await
    .map_err(|error| db_error("insert playlist entries", error))?;

    Ok(())
}
