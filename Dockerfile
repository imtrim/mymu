# syntax=docker/dockerfile:1

# Keep in step with the rust job in .github/workflows/ci.yml. A floating
# tag rebuilt every dependency whenever a new Rust came out.
FROM rust:1.100.1-alpine AS builder
RUN apk add --no-cache gcc musl-dev
ARG TARGETARCH
RUN case "$TARGETARCH" in \
        amd64) echo x86_64-unknown-linux-musl > /rust-target ;; \
        arm64) echo aarch64-unknown-linux-musl > /rust-target ;; \
        *) echo "unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates crates
COPY services services
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,target=/usr/local/cargo/git,sharing=locked \
    --mount=type=cache,target=/app/target,id=mymu-target-${TARGETARCH},sharing=locked \
    cargo build --release --locked --target "$(cat /rust-target)" -p mc-api -p mc-worker -p mc-transcoder \
    && mkdir -p /out \
    && for binary in mc-api mc-worker mc-transcoder; do \
        cp "target/$(cat /rust-target)/release/$binary" "/out/$binary"; \
    done \
    && mkdir -p /staging \
    && chmod 0777 /staging

FROM gcr.io/distroless/static-debian12:nonroot AS api
COPY --from=builder /out/mc-api /mc-api
COPY --from=builder --chown=65532:65532 --chmod=0777 /staging /staging
ENV MC_HEALTHCHECK_URL=http://127.0.0.1:8080/readyz
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=5 CMD ["/mc-api", "healthcheck"]
ENTRYPOINT ["/mc-api"]

FROM gcr.io/distroless/static-debian12:nonroot AS worker
COPY --from=builder /out/mc-worker /usr/local/bin/mc-worker
ENV MC_HEALTHCHECK_URL=http://127.0.0.1:8081/readyz
EXPOSE 8081
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=5 CMD ["/usr/local/bin/mc-worker", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/mc-worker"]

FROM alpine:3.21 AS transcoder
RUN apk add --no-cache ffmpeg ca-certificates \
    && adduser -D -u 10001 transcoder \
    && mkdir -p /renditions \
    && chown transcoder:transcoder /renditions
COPY --from=builder /out/mc-transcoder /usr/local/bin/mc-transcoder
ENV MC_HEALTH_ADDR=0.0.0.0:8090 \
    MC_RENDITIONS_DIR=/renditions \
    MC_HEALTHCHECK_URL=http://127.0.0.1:8090/healthz
USER transcoder
EXPOSE 8090
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=5 CMD ["/usr/local/bin/mc-transcoder", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/mc-transcoder"]
