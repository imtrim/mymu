use anyhow::{bail, Context};
use figment::providers::{Env, Serialized};
use figment::Figment;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Config {
    pub database_url: String,
    pub database_max_connections: u32,
    pub nats_url: String,
    pub master_key: Option<String>,
    pub renditions_dir: String,
    pub health_addr: String,
    pub timeout_seconds: u64,
    pub metrics: bool,
    pub log_json: bool,
    pub log_filter: String,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            database_url: String::new(),
            database_max_connections: 2,
            nats_url: "nats://nats:4222".to_owned(),
            master_key: None,
            renditions_dir: "/renditions".to_owned(),
            health_addr: "0.0.0.0:8090".to_owned(),
            timeout_seconds: 1800,
            metrics: false,
            log_json: true,
            log_filter: "info".to_owned(),
        }
    }
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        let config: Self = Figment::from(Serialized::defaults(Self::default()))
            .merge(Env::prefixed("MC_"))
            .extract()
            .context("read configuration from environment")?;

        if config.database_url.trim().is_empty() {
            bail!("MC_DATABASE_URL is required");
        }

        if config.renditions_dir.trim().is_empty() {
            bail!("MC_RENDITIONS_DIR is required");
        }

        Ok(config)
    }
}
