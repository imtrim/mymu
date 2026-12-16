mod config;
mod probe;
mod transcoder;

use std::net::SocketAddr;
use std::path::PathBuf;

use anyhow::Context;
use config::Config;
use mc_core::StorageId;
use mc_storage::LocalStorage;
use mc_telemetry::TelemetryConfig;
use tokio::net::TcpListener;
use tracing::info;
use transcoder::TranscoderService;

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

    let storage =
        LocalStorage::new(StorageId::new(), &config.library_path).context("open local library")?;
    let service = TranscoderService::new(
        storage,
        PathBuf::from(&config.staging_path),
        PathBuf::from(&config.cache_dir),
        config.cache_max_bytes,
    );
    service.prepare().await.context("prepare transcode cache")?;

    if let Some(handle) = metrics_handle {
        let metrics_address: SocketAddr = config
            .metrics_addr
            .parse()
            .context("parse metrics bind address")?;
        let metrics_listener = TcpListener::bind(metrics_address)
            .await
            .with_context(|| format!("bind metrics {metrics_address}"))?;
        tokio::spawn(async move {
            if let Err(error) =
                axum::serve(metrics_listener, mc_telemetry::metrics_router(handle)).await
            {
                tracing::error!(%error, "metrics server failed");
            }
        });
    }

    let address: SocketAddr = config.bind_addr.parse().context("parse bind address")?;
    let listener = TcpListener::bind(address)
        .await
        .with_context(|| format!("bind {address}"))?;
    let local_address = listener.local_addr()?;

    info!(%local_address, "mc-transcoder listening");

    axum::serve(listener, transcoder::router(service))
        .with_graceful_shutdown(shutdown_signal())
        .await
        .context("http server")?;

    Ok(())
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

    info!("shutdown signal received");
}
