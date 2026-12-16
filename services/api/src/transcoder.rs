use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use mc_core::{CoreError, Result};
use serde::Serialize;

const AVAILABILITY_TTL: Duration = Duration::from_secs(5);
const CONNECT_TIMEOUT: Duration = Duration::from_millis(750);

#[derive(Clone, Debug)]
pub struct TranscoderClient {
    endpoint: String,
    http: reqwest::Client,
    availability: Arc<Mutex<Option<(Instant, bool)>>>,
}

#[derive(Serialize)]
struct TranscodeRequest<'a> {
    source_key: &'a str,
    format: &'a str,
    bitrate_kbps: u32,
    source_path: &'a str,
    cleanup_source: bool,
}

impl TranscoderClient {
    pub fn new(endpoint: impl Into<String>) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .build()
            .unwrap_or_default();
        Self {
            endpoint: endpoint.into().trim_end_matches('/').to_owned(),
            http,
            availability: Arc::new(Mutex::new(None)),
        }
    }

    pub async fn is_available(&self) -> bool {
        if let Ok(cache) = self.availability.lock() {
            if let Some((checked_at, available)) = *cache {
                if checked_at.elapsed() < AVAILABILITY_TTL {
                    return available;
                }
            }
        }

        let available = self
            .http
            .get(format!("{}/healthz", self.endpoint))
            .timeout(CONNECT_TIMEOUT)
            .send()
            .await
            .is_ok_and(|response| response.status().is_success());

        if let Ok(mut cache) = self.availability.lock() {
            *cache = Some((Instant::now(), available));
        }

        available
    }

    pub async fn transcode(
        &self,
        source_key: &str,
        source_path: Option<&str>,
        format: &str,
        bitrate_kbps: u32,
    ) -> Result<reqwest::Response> {
        let response = self
            .http
            .post(format!("{}/transcode", self.endpoint))
            .json(&TranscodeRequest {
                source_key,
                format,
                bitrate_kbps,
                source_path: source_path.unwrap_or_default(),
                cleanup_source: source_path.is_some(),
            })
            .send()
            .await
            .map_err(|error| CoreError::Unavailable(format!("transcoder: {error}")))?;

        if !response.status().is_success() {
            let status = response.status();
            let message = response.text().await.unwrap_or_default();
            return Err(CoreError::Unavailable(format!(
                "transcoder: {status} {message}"
            )));
        }

        Ok(response)
    }
}
