use axum::extract::{Path, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use mc_authz::Permissions;
use mc_core::{Preset, PRESETS};
use mc_db::repos::{catalog, renditions};
use serde::Serialize;
use uuid::Uuid;

use crate::auth;
use crate::error::ApiError;
use crate::state::AppState;

#[derive(Serialize)]
pub struct RenditionView {
    id: &'static str,
    label: &'static str,
    status: String,
}

#[derive(Serialize)]
pub struct RenditionList {
    presets: Vec<RenditionView>,
}

#[derive(Serialize)]
pub struct RenditionRequest {
    ready: bool,
}

pub async fn prepare(state: &AppState, track_id: Uuid, preset: Preset) -> mc_core::Result<bool> {
    if renditions::is_ready(&state.pool, track_id, preset.id).await? {
        return Ok(true);
    }

    if let Some(planned) = renditions::request(&state.pool, track_id, preset.id).await? {
        if let Err(error) = state
            .queue
            .publish_transcode(planned.track_id, &planned.preset, &planned.source_etag)
            .await
        {
            tracing::warn!(%error, %track_id, "failed to queue transcode");
        }
    }

    Ok(false)
}

pub fn response(track_id: Uuid, preset: Preset) -> Response {
    let path = format!("/_renditions/{track_id}/{}", preset.file_name());
    let mut response = StatusCode::OK.into_response();
    if let Ok(value) = HeaderValue::from_str(&path) {
        response
            .headers_mut()
            .insert(HeaderName::from_static("x-accel-redirect"), value);
    }
    response
}

pub async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(track_id): Path<Uuid>,
) -> Result<Json<RenditionList>, ApiError> {
    authorize(&state, &headers, track_id).await?;
    let stored = renditions::list_for_track(&state.pool, track_id).await?;
    let presets = PRESETS
        .iter()
        .map(|preset| RenditionView {
            id: preset.id,
            label: preset.label,
            status: stored
                .iter()
                .find(|item| item.preset == preset.id)
                .map_or_else(|| "missing".to_owned(), |item| item.status.clone()),
        })
        .collect();

    Ok(Json(RenditionList { presets }))
}

pub async fn request(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((track_id, preset)): Path<(Uuid, String)>,
) -> Result<Json<RenditionRequest>, ApiError> {
    authorize(&state, &headers, track_id).await?;
    let preset = Preset::find(&preset)
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "unknown quality preset"))?;
    let ready = prepare(&state, track_id, preset).await?;

    Ok(Json(RenditionRequest { ready }))
}

async fn authorize(
    state: &AppState,
    headers: &HeaderMap,
    track_id: Uuid,
) -> Result<(), ApiError> {
    let user = auth::authenticate(state, headers).await?;
    let visible = user.visible_library_ids();
    let track = catalog::get_track(&state.pool, track_id, &visible)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "track not found"))?;
    if !user.can_library(track.library_id, Permissions::LIBRARY_VIEW)
        || !user.can(Permissions::TRANSCODE)
    {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "track not found"));
    }
    Ok(())
}
