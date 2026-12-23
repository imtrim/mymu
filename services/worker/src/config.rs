use anyhow::{bail, Context};
use figment::providers::{Env, Serialized};
use figment::Figment;
use mc_core::TranscodeMode;
use serde::{Deserialize, Serialize};

pub const DEFAULT_PATH_TEMPLATE: &str =
    "{albumartist}/{year} - {album}/{disc}-{track} {title}.{ext}";

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Config {
    pub database_url: String,
    pub database_max_connections: u32,
    pub nats_url: String,
    pub master_key: Option<String>,
    pub health_addr: String,
    pub transcode_mode: TranscodeMode,
    pub scan_interval_seconds: u64,
    pub import_path_template: String,
    pub musicbrainz_url: String,
    pub coverart_url: String,
    pub deezer_url: String,
    pub wikidata_url: String,
    pub commons_url: String,
    pub genius_url: String,
    pub genius_token: Option<String>,
    pub metadata_user_agent: String,
    pub metrics: bool,
    pub log_json: bool,
    pub log_filter: String,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            database_url: String::new(),
            database_max_connections: 5,
            nats_url: "nats://nats:4222".to_owned(),
            master_key: None,
            health_addr: "0.0.0.0:8081".to_owned(),
            transcode_mode: TranscodeMode::default(),
            scan_interval_seconds: 300,
            import_path_template: DEFAULT_PATH_TEMPLATE.to_owned(),
            musicbrainz_url: "https://musicbrainz.org".to_owned(),
            coverart_url: "https://coverartarchive.org".to_owned(),
            deezer_url: "https://api.deezer.com".to_owned(),
            wikidata_url: "https://www.wikidata.org".to_owned(),
            commons_url: "https://commons.wikimedia.org".to_owned(),
            genius_url: "https://api.genius.com".to_owned(),
            genius_token: None,
            metadata_user_agent: concat!(
                "mymu/",
                env!("CARGO_PKG_VERSION"),
                " ( self-hosted music server )"
            )
            .to_owned(),
            metrics: false,
            log_json: true,
            log_filter: "info".to_owned(),
        }
    }
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        let mut config: Self = Figment::from(Serialized::defaults(Self::default()))
            .merge(Env::prefixed("MC_"))
            .extract()
            .context("read configuration from environment")?;

        if config.database_url.trim().is_empty() {
            bail!("MC_DATABASE_URL is required");
        }

        if config.import_path_template.trim().is_empty() {
            config.import_path_template = DEFAULT_PATH_TEMPLATE.to_owned();
        }

        config.scan_interval_seconds = config.scan_interval_seconds.max(10);
        Ok(config)
    }
}
