mod config;
mod credits;
mod genius;
mod media;
mod musicbrainz;
mod photos;
mod probe;
mod scanner;
mod worker;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::Context;
use config::Config;
use mc_crypto::MasterKey;
use mc_db::PgPool;
use mc_queue::{Queue, Role};
use mc_runtime::StorageRegistry;
use mc_telemetry::{check_fn, Health, TelemetryConfig};
use media::LoftyParser;
use musicbrainz::MusicBrainz;
use scanner::Scanner;
use tokio::net::TcpListener;
use tokio::sync::RwLock;
use tracing::{error, info};
use worker::WorkerState;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    if std::env::args().nth(1).as_deref() == Some("healthcheck") {
        return probe::run();
    }

    let config = Config::from_env()?;

    mc_telemetry::init(&TelemetryConfig::new(
        config.log_json,
        config.log_filter.clone(),
    ));

    info!(
        scan_interval_seconds = config.scan_interval_seconds,
        transcode_mode = ?config.transcode_mode,
        "starting mc-worker"
    );

    let metrics_handle = if config.metrics {
        Some(mc_telemetry::install_metrics().map_err(|error| anyhow::anyhow!(error))?)
    } else {
        None
    };

    let pool = mc_db::connect_and_migrate(&config.database_url, config.database_max_connections)
        .await
        .context("connect to postgres")?;

    let master_key = config
        .master_key
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(MasterKey::from_encoded)
        .transpose()
        .context("parse MC_MASTER_KEY")?;

    let queue = Queue::connect(&config.nats_url, "mc-worker")
        .await
        .context("connect to nats")?;

    let registry = StorageRegistry::load(&pool, master_key.as_ref())
        .await
        .context("load storage registry")?;
    let state = Arc::new(WorkerState {
        pool: pool.clone(),
        queue: queue.clone(),
        scanner: Arc::new(Scanner::new(pool.clone(), Arc::new(LoftyParser))),
        parser: Arc::new(LoftyParser),
        registry: Arc::new(RwLock::new(registry)),
        master_key,
        musicbrainz: Arc::new(MusicBrainz::new(
            &config.musicbrainz_url,
            &config.coverart_url,
            &config.metadata_user_agent,
        )?),
        genius: config
            .genius_token
            .as_deref()
            .map(str::trim)
            .filter(|token| !token.is_empty())
            .map(|token| {
                genius::Genius::new(&config.genius_url, token, &config.metadata_user_agent)
            })
            .transpose()?
            .map(Arc::new),
        photos: Arc::new(photos::Photos::new(
            &config.deezer_url,
            &config.wikidata_url,
            &config.commons_url,
            &config.metadata_user_agent,
        )?),
        config: config.clone(),
    });

    let health = health_router(pool.clone(), queue.clone(), metrics_handle);
    let health_listener = TcpListener::bind(&config.health_addr)
        .await
        .with_context(|| format!("bind health server {}", config.health_addr))?;
    tokio::spawn(async move {
        if let Err(error) = axum::serve(health_listener, health).await {
            error!(%error, "health server failed");
        }
    });

    let heartbeat_queue = queue.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(10));
        loop {
            tick.tick().await;
            if let Err(error) = heartbeat_queue.heartbeat(Role::Worker).await {
                error!(%error, "failed to send heartbeat");
            }
        }
    });

    let consumer_state = state.clone();
    tokio::spawn(async move {
        loop {
            let handler_state = consumer_state.clone();
            let result = consumer_state
                .queue
                .consume(Role::Worker, move |job, delivery| {
                    let state = handler_state.clone();
                    async move { worker::process_job(&state, job, delivery.last).await }
                })
                .await;
            if let Err(error) = result {
                error!(%error, "job consumer stopped, restarting");
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
    });

    worker::plan_renditions(&state).await;
    worker::queue_thumbnails(&state).await;

    let (fs_tx, mut fs_rx) = tokio::sync::mpsc::unbounded_channel::<Vec<PathBuf>>();
    let mut watchers = HashMap::new();
    worker::refresh_watchers(&state, &mut watchers, &fs_tx).await;

    let mut scan_tick = tokio::time::interval(Duration::from_secs(config.scan_interval_seconds));
    let mut watch_tick = tokio::time::interval(Duration::from_secs(30));
    let mut maintenance_tick = tokio::time::interval(Duration::from_secs(3600));
    let mut last_fs_scan: Option<Instant> = None;
    let mut shutdown = Box::pin(shutdown_signal());

    loop {
        tokio::select! {
            _ = scan_tick.tick() => {
                worker::reload_and_scan(&state).await;
                worker::refresh_watchers(&state, &mut watchers, &fs_tx).await;
            }
            _ = watch_tick.tick() => {
                worker::refresh_watchers(&state, &mut watchers, &fs_tx).await;
            }
            _ = maintenance_tick.tick() => {
                worker::purge_missing_files(&state).await;
            }
            Some(mut paths) = fs_rx.recv() => {
                tokio::time::sleep(Duration::from_secs(2)).await;
                while let Ok(more) = fs_rx.try_recv() {
                    paths.extend(more);
                }

                if !paths.is_empty()
                    && last_fs_scan.is_none_or(|last| last.elapsed() >= Duration::from_secs(10))
                {
                    worker::scan_paths(&state, paths).await;
                    last_fs_scan = Some(Instant::now());
                }
            }
            _ = &mut shutdown => {
                info!("shutdown signal received");
                break;
            }
        }
    }

    Ok(())
}

fn health_router(
    pool: PgPool,
    queue: Queue,
    metrics: Option<mc_telemetry::PrometheusHandle>,
) -> axum::Router {
    let health = Health::new()
        .with_check(check_fn("postgres", move || {
            let pool = pool.clone();
            async move { mc_db::ping(&pool).await.map_err(|error| error.to_string()) }
        }))
        .with_check(check_fn("nats", move || {
            let connected = queue.is_connected();
            async move {
                if connected {
                    Ok(())
                } else {
                    Err("disconnected".to_owned())
                }
            }
        }));

    let mut router = health.router();
    if let Some(handle) = metrics {
        router = router.merge(mc_telemetry::metrics_router(handle));
    }
    router
}

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c().await.ok();
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut signal) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            signal.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {}
        () = terminate => {}
    }
}
