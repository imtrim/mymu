#!/bin/sh
set -eu

TAG="${MC_TAG:-v0.7.0}"
PREFIX="${MC_IMAGE_PREFIX:-ghcr.io/imtrim/mymu}"
OUT="${1:-music-cloud-bundle}"

images="$PREFIX/api:$TAG $PREFIX/worker:$TAG $PREFIX/transcoder:$TAG $PREFIX/web:$TAG postgres:17.12-alpine"

if [ "${INCLUDE_TLS:-0}" = "1" ]; then
    images="$images certbot/certbot:v5.10.0"
fi
if [ "${INCLUDE_HOME:-0}" = "1" ]; then
    images="$images cloudflare/cloudflared:2026.11.0"
fi

mkdir -p "$OUT"
cp compose.yml compose.tls.yml .env.example "$OUT"/

if [ "${SKIP_PULL:-0}" != "1" ]; then
    for image in $images; do
        docker pull "$image"
    done
fi

docker save -o "$OUT/music-cloud-images.tar" $images

echo "Bundle ready: $OUT"
echo "Copy it to the server, then run:"
echo "  cd $OUT"
echo "  docker load -i music-cloud-images.tar"
echo "  cp .env.example .env"
echo "  docker compose -f compose.yml --env-file .env up -d"
