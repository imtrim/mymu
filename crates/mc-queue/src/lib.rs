use std::future::Future;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use async_nats::jetstream::consumer::{pull, AckPolicy, PullConsumer};
use async_nats::jetstream::stream::{self, RetentionPolicy, StorageType};
use async_nats::jetstream::{self, kv, AckKind};
use bytes::Bytes;
use futures_util::StreamExt;
use mc_core::{CoreError, Result};
use serde::{Deserialize, Serialize};
use tracing::{info, warn};
use uuid::Uuid;

const JOBS_STREAM: &str = "MC_JOBS";
const FAILED_STREAM: &str = "MC_FAILED";
const HEARTBEATS_BUCKET: &str = "mc_heartbeats";
const MAX_DELIVER: i64 = 3;
const FAILED_LIST_LIMIT: u64 = 100;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Job {
    Scan,
    Import {
        upload_id: Option<Uuid>,
        library_id: Uuid,
        source_key: String,
    },
    Writeback {
        tag_edit_id: Uuid,
    },
    Transcode {
        track_id: Uuid,
        preset: String,
    },
    ArtistPhotos {
        artist_id: Option<Uuid>,
    },
    Thumbnails,
}

impl Job {
    #[must_use]
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Scan => "scan",
            Self::Import { .. } => "import",
            Self::Writeback { .. } => "writeback",
            Self::Transcode { .. } => "transcode",
            Self::ArtistPhotos { .. } => "artist_photos",
            Self::Thumbnails => "thumbnails",
        }
    }

    fn subject(&self) -> String {
        match self {
            Self::Transcode { .. } => "jobs.transcode".to_owned(),
            other => format!("jobs.worker.{}", other.kind()),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Worker,
    Transcoder,
}

impl Role {
    #[must_use]
    pub fn name(self) -> &'static str {
        match self {
            Self::Worker => "worker",
            Self::Transcoder => "transcoder",
        }
    }

    fn filter_subject(self) -> &'static str {
        match self {
            Self::Worker => "jobs.worker.>",
            Self::Transcoder => "jobs.transcode",
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Delivery {
    pub attempt: u64,
    pub last: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FailedJob {
    #[serde(default)]
    pub seq: u64,
    pub kind: String,
    pub job: Option<Job>,
    pub error: String,
    pub attempts: u64,
    pub failed_at: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct QueueStats {
    pub name: &'static str,
    pub pending: u64,
    pub in_progress: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct QueueOverview {
    pub queues: Vec<QueueStats>,
    pub failed: Vec<FailedJob>,
}

#[derive(Clone)]
pub struct Queue {
    client: async_nats::Client,
    jetstream: jetstream::Context,
    heartbeats: kv::Store,
}

impl Queue {
    pub async fn connect(url: &str, name: &str) -> Result<Self> {
        let mut attempt = 0_u32;
        loop {
            attempt += 1;
            match Self::try_connect(url, name).await {
                Ok(queue) => return Ok(queue),
                Err(error) if attempt < 30 => {
                    warn!(%error, attempt, "nats is not ready, retrying");
                    tokio::time::sleep(Duration::from_secs(2)).await;
                }
                Err(error) => return Err(error),
            }
        }
    }

    async fn try_connect(url: &str, name: &str) -> Result<Self> {
        let client = async_nats::ConnectOptions::new()
            .name(name)
            .connect(url)
            .await
            .map_err(nats_error)?;
        let jetstream = jetstream::new(client.clone());

        jetstream
            .get_or_create_stream(stream::Config {
                name: JOBS_STREAM.to_owned(),
                subjects: vec!["jobs.>".to_owned()],
                retention: RetentionPolicy::WorkQueue,
                storage: StorageType::File,
                max_age: Duration::from_secs(14 * 24 * 3600),
                duplicate_window: Duration::from_secs(600),
                ..Default::default()
            })
            .await
            .map_err(nats_error)?;

        jetstream
            .get_or_create_stream(stream::Config {
                name: FAILED_STREAM.to_owned(),
                subjects: vec!["failed.>".to_owned()],
                retention: RetentionPolicy::Limits,
                storage: StorageType::File,
                max_messages: 1000,
                max_age: Duration::from_secs(30 * 24 * 3600),
                ..Default::default()
            })
            .await
            .map_err(nats_error)?;

        let heartbeats = match jetstream.get_key_value(HEARTBEATS_BUCKET).await {
            Ok(store) => store,
            Err(_) => jetstream
                .create_key_value(heartbeats_config())
                .await
                .map_err(nats_error)?,
        };

        let queue = Self {
            client,
            jetstream,
            heartbeats,
        };
        for role in [Role::Worker, Role::Transcoder] {
            queue.consumer(role).await?;
        }

        info!(url, "connected to nats");
        Ok(queue)
    }

    #[must_use]
    pub fn is_connected(&self) -> bool {
        self.client.connection_state() == async_nats::connection::State::Connected
    }

    pub async fn publish(&self, job: &Job) -> Result<()> {
        self.publish_with_id(job, &Uuid::now_v7().to_string()).await
    }

    async fn publish_once(&self, job: &Job, id: &str) -> Result<()> {
        self.publish_with_id(job, id).await
    }

    pub async fn publish_transcode(
        &self,
        track_id: Uuid,
        preset: &str,
        source_etag: &str,
    ) -> Result<()> {
        let job = Job::Transcode {
            track_id,
            preset: preset.to_owned(),
        };
        self.publish_once(
            &job,
            &format!("transcode:{track_id}:{preset}:{source_etag}"),
        )
        .await
    }

    async fn publish_with_id(&self, job: &Job, id: &str) -> Result<()> {
        let payload = serde_json::to_vec(job)
            .map_err(|error| CoreError::Internal(format!("encode job: {error}")))?;
        let mut headers = async_nats::HeaderMap::new();
        headers.insert("Nats-Msg-Id", id);
        self.jetstream
            .publish_with_headers(job.subject(), headers, Bytes::from(payload))
            .await
            .map_err(nats_error)?
            .await
            .map_err(nats_error)?;
        Ok(())
    }

    pub async fn consume<F, Fut>(&self, role: Role, mut handler: F) -> Result<()>
    where
        F: FnMut(Job, Delivery) -> Fut,
        Fut: Future<Output = Result<()>>,
    {
        let consumer = self.consumer(role).await?;
        let mut messages = consumer
            .stream()
            .max_messages_per_batch(1)
            .messages()
            .await
            .map_err(nats_error)?;
        info!(role = role.name(), "consuming jobs");

        while let Some(message) = messages.next().await {
            let message = match message {
                Ok(message) => message,
                Err(error) => {
                    warn!(%error, "failed to receive job");
                    continue;
                }
            };

            let delivered = message.info().map_or(1, |info| info.delivered);
            let attempt = u64::try_from(delivered).unwrap_or(1);
            let last = delivered >= MAX_DELIVER;

            let job = match serde_json::from_slice::<Job>(&message.payload) {
                Ok(job) => job,
                Err(error) => {
                    warn!(%error, subject = %message.subject, "dropping malformed job");
                    self.bury(None, "unknown", &format!("malformed job: {error}"), attempt)
                        .await;
                    let _ = message.ack_with(AckKind::Term).await;
                    continue;
                }
            };

            match handler(job.clone(), Delivery { attempt, last }).await {
                Ok(()) => {
                    if let Err(error) = message.ack().await {
                        warn!(%error, kind = job.kind(), "failed to ack job");
                    }
                }
                Err(error) if last => {
                    warn!(%error, kind = job.kind(), attempt, "job failed permanently");
                    self.bury(Some(&job), job.kind(), &error.to_string(), attempt)
                        .await;
                    let _ = message.ack_with(AckKind::Term).await;
                }
                Err(error) => {
                    warn!(%error, kind = job.kind(), attempt, "job failed, will retry");
                    let delay = Duration::from_secs(30 * attempt);
                    let _ = message.ack_with(AckKind::Nak(Some(delay))).await;
                }
            }
        }

        Err(CoreError::Unavailable("nats job stream ended".to_owned()))
    }

    pub async fn heartbeat(&self, role: Role) -> Result<()> {
        let now = Bytes::from(unix_now().to_string());
        if self.heartbeats.put(role.name(), now.clone()).await.is_ok() {
            return Ok(());
        }
        self.jetstream
            .create_key_value(heartbeats_config())
            .await
            .map_err(nats_error)?;
        self.heartbeats
            .put(role.name(), now)
            .await
            .map_err(nats_error)?;
        Ok(())
    }

    pub async fn is_online(&self, role: Role) -> bool {
        matches!(self.heartbeats.get(role.name()).await, Ok(Some(_)))
    }

    pub async fn overview(&self) -> Result<QueueOverview> {
        let mut queues = Vec::new();
        for role in [Role::Worker, Role::Transcoder] {
            let mut consumer = self.consumer(role).await?;
            let info = consumer.info().await.map_err(nats_error)?;
            queues.push(QueueStats {
                name: role.name(),
                pending: info.num_pending,
                in_progress: u64::try_from(info.num_ack_pending).unwrap_or(0),
            });
        }

        let mut failed = Vec::new();
        let mut stream = self
            .jetstream
            .get_stream(FAILED_STREAM)
            .await
            .map_err(nats_error)?;
        let state = stream.info().await.map_err(nats_error)?.state.clone();
        if state.messages > 0 {
            let mut sequence = state.last_sequence;
            while sequence >= state.first_sequence
                && sequence > 0
                && (failed.len() as u64) < FAILED_LIST_LIMIT
            {
                if let Ok(message) = stream.get_raw_message(sequence).await {
                    if let Ok(mut record) = serde_json::from_slice::<FailedJob>(&message.payload) {
                        record.seq = sequence;
                        failed.push(record);
                    }
                }
                sequence -= 1;
            }
        }

        Ok(QueueOverview { queues, failed })
    }

    pub async fn retry_failed(&self, sequence: u64) -> Result<bool> {
        let stream = self
            .jetstream
            .get_stream(FAILED_STREAM)
            .await
            .map_err(nats_error)?;
        let Ok(message) = stream.get_raw_message(sequence).await else {
            return Ok(false);
        };
        let record: FailedJob = serde_json::from_slice(&message.payload)
            .map_err(|error| CoreError::Internal(format!("decode failed job: {error}")))?;
        let Some(job) = record.job else {
            return Ok(false);
        };

        self.publish(&job).await?;
        stream.delete_message(sequence).await.map_err(nats_error)?;
        Ok(true)
    }

    async fn consumer(&self, role: Role) -> Result<PullConsumer> {
        let stream = self
            .jetstream
            .get_stream(JOBS_STREAM)
            .await
            .map_err(nats_error)?;
        stream
            .get_or_create_consumer(
                role.name(),
                pull::Config {
                    durable_name: Some(role.name().to_owned()),
                    filter_subject: role.filter_subject().to_owned(),
                    ack_policy: AckPolicy::Explicit,
                    ack_wait: Duration::from_secs(30 * 60),
                    max_deliver: MAX_DELIVER,
                    ..Default::default()
                },
            )
            .await
            .map_err(nats_error)
    }

    async fn bury(&self, job: Option<&Job>, kind: &str, error: &str, attempts: u64) {
        let record = FailedJob {
            seq: 0,
            kind: kind.to_owned(),
            job: job.cloned(),
            error: error.to_owned(),
            attempts,
            failed_at: unix_now(),
        };
        let Ok(payload) = serde_json::to_vec(&record) else {
            return;
        };
        let published = self
            .jetstream
            .publish(format!("failed.{kind}"), Bytes::from(payload))
            .await;
        match published {
            Ok(ack) => {
                if let Err(error) = ack.await {
                    warn!(%error, "failed to store failed job");
                }
            }
            Err(error) => warn!(%error, "failed to store failed job"),
        }
    }
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| duration.as_secs())
}

fn nats_error(error: impl std::fmt::Display) -> CoreError {
    CoreError::Unavailable(format!("nats: {error}"))
}

fn heartbeats_config() -> kv::Config {
    kv::Config {
        bucket: HEARTBEATS_BUCKET.to_owned(),
        history: 1,
        max_age: Duration::from_secs(30),
        storage: StorageType::Memory,
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn routes_jobs_to_subjects() {
        assert_eq!(Job::Scan.subject(), "jobs.worker.scan");
        assert_eq!(
            Job::Transcode {
                track_id: Uuid::nil(),
                preset: "mp3-128".to_owned()
            }
            .subject(),
            "jobs.transcode"
        );
        assert!(Role::Worker.filter_subject().starts_with("jobs.worker"));
    }

    #[test]
    fn job_round_trips_as_tagged_json() {
        let job = Job::Writeback {
            tag_edit_id: Uuid::nil(),
        };
        let encoded = serde_json::to_string(&job).unwrap();
        assert!(encoded.contains("\"kind\":\"writeback\""));
        assert_eq!(serde_json::from_str::<Job>(&encoded).unwrap(), job);
        assert_eq!(
            serde_json::from_str::<Job>("{\"kind\":\"scan\"}").unwrap(),
            Job::Scan
        );
    }
}
