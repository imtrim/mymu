mod config;
mod probe;
mod transcoder;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use anyhow::Context;
use config::Config;
use mc_crypto::MasterKey;
use mc_db::PgPool;
use mc_queue::{Queue, Role};
use mc_runtime::StorageRegistry;
use mc_telemetry::{check_fn, Health, TelemetryConfig};
use tokio::net::TcpListener;
use tokio::sync::RwLock;
use tracing::{error, info, warn};
use transcoder::Transcoder;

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

    let registry = StorageRegistry::load(&pool, master_key.as_ref())
        .await
        .context("load storage registry")?;

    let queue = Queue::connect(&config.nats_url, "mc-transcoder")
        .await
        .context("connect to nats")?;

    let transcoder = Arc::new(Transcoder::new(
        pool.clone(),
        RwLock::new(registry),
        master_key,
        PathBuf::from(&config.renditions_dir),
        Duration::from_secs(config.timeout_seconds),
    ));
    transcoder
        .prepare()
        .await
        .context("prepare renditions directory")?;

    let health = health_router(pool, queue.clone(), metrics_handle);
    let listener = TcpListener::bind(&config.health_addr)
        .await
        .with_context(|| format!("bind health server {}", config.health_addr))?;
    tokio::spawn(async move {
        if let Err(error) = axum::serve(listener, health).await {
            error!(%error, "health server failed");
        }
    });

    let heartbeat_queue = queue.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(10));
        loop {
            tick.tick().await;
            if let Err(error) = heartbeat_queue.heartbeat(Role::Transcoder).await {
                warn!(%error, "failed to send heartbeat");
            }
        }
    });

    let cleanup = transcoder.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(3600));
        loop {
            tick.tick().await;
            cleanup.remove_orphans().await;
        }
    });

    info!(renditions = %config.renditions_dir, "mc-transcoder started");

    let consumer = transcoder.clone();
    let consume = async move {
        loop {
            let handler = consumer.clone();
            let result = queue
                .consume(Role::Transcoder, move |job, delivery| {
                    let transcoder = handler.clone();
                    async move { transcoder.handle(job, delivery).await }
                })
                .await;
            if let Err(error) = result {
                error!(%error, "job consumer stopped, restarting");
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
    };

    tokio::select! {
        () = consume => {}
        () = shutdown_signal() => info!("shutdown signal received"),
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
