#!/bin/sh
set -eu

MYMU_DIR="${MYMU_DIR:-$HOME/mymu}"
MC_DOMAIN="${MC_DOMAIN:-}"
MC_EMAIL="${MC_EMAIL:-}"
MC_TRANSCODE_MODE="${MC_TRANSCODE_MODE:-on_demand}"
MC_ADMIN_PASSWORD="${MC_ADMIN_PASSWORD:-}"
MYMU_TLS="${MYMU_TLS:-auto}"
MC_HTTP_PORT="${MC_HTTP_PORT:-80}"
MC_TRUSTED_PROXIES="${MC_TRUSTED_PROXIES:-}"
MC_GENIUS_TOKEN="${MC_GENIUS_TOKEN:-}"

if [ -z "$MC_ADMIN_PASSWORD" ]; then
    echo "::error::secret MC_ADMIN_PASSWORD is not set" >&2
    exit 1
fi
if [ "${#MC_ADMIN_PASSWORD}" -lt 12 ]; then
    echo "::error::secret MC_ADMIN_PASSWORD must be at least 12 characters" >&2
    exit 1
fi
case "$MC_ADMIN_PASSWORD$MC_GENIUS_TOKEN" in
    *"'"*)
        echo "::error::MC_ADMIN_PASSWORD and MC_GENIUS_TOKEN must not contain single quotes" >&2
        exit 1
        ;;
esac

random_hex() {
    head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'
}

mkdir -p "$MYMU_DIR"

library="${MC_LIBRARY_PATH:-$MYMU_DIR/library}"
mkdir -p "$library"
docker run --rm -v "$library:/library" alpine:3.21 \
    sh -c 'chown 65534:65534 /library && chmod 755 /library'

umask 077
secrets="$MYMU_DIR/secrets.env"
if [ ! -f "$secrets" ]; then
    {
        echo "POSTGRES_PASSWORD=$(random_hex 24)"
        echo "MC_MASTER_KEY=$(random_hex 32)"
    } > "$secrets"
    echo "generated $secrets"
fi

env_file="$MYMU_DIR/.env"

set_env() {
    grep -v "^$1=" "$env_file" > "$env_file.tmp" || true
    printf "%s='%s'\n" "$1" "$2" >> "$env_file.tmp"
    mv "$env_file.tmp" "$env_file"
}

write_env() {
    cp .env.example "$env_file"
    while IFS='=' read -r key value; do
        [ -n "$key" ] && set_env "$key" "$value"
    done < "$secrets"
    set_env MC_ADMIN_PASSWORD "$MC_ADMIN_PASSWORD"
    set_env MC_LIBRARY_PATH "$library"
    set_env MC_TRANSCODE_MODE "$MC_TRANSCODE_MODE"
    set_env MC_DOMAIN "${MC_DOMAIN:-_}"
    set_env MC_EMAIL "$MC_EMAIL"
    set_env MC_TLS "$1"
    set_env HTTP_PORT "$MC_HTTP_PORT"
    set_env MC_TRUSTED_PROXIES "$MC_TRUSTED_PROXIES"
    set_env MC_GENIUS_TOKEN "$MC_GENIUS_TOKEN"
    if [ "$1" = "on" ]; then
        set_env MC_COOKIE_SECURE true
        set_env COMPOSE_PROFILES tls
    elif [ "$MYMU_TLS" = "off" ]; then
        set_env MC_COOKIE_SECURE true
        set_env COMPOSE_PROFILES ""
    else
        set_env MC_COOKIE_SECURE false
        set_env COMPOSE_PROFILES ""
    fi
}

compose() {
    if [ "$tls" = "on" ]; then
        docker compose --env-file "$env_file" -f compose.yml -f compose.tls.yml "$@"
    else
        docker compose --env-file "$env_file" -f compose.yml "$@"
    fi
}

tls=off
write_env off
if [ "$MYMU_TLS" = "auto" ] && [ -n "$MC_DOMAIN" ] && compose run --rm --no-deps --entrypoint test certbot \
    -f "/etc/letsencrypt/live/$MC_DOMAIN/fullchain.pem" >/dev/null 2>&1; then
    tls=on
    write_env on
fi

compose up -d --build --remove-orphans --wait --wait-timeout 300

if [ "$MYMU_TLS" = "auto" ] && [ -n "$MC_DOMAIN" ] && [ "$tls" = "off" ]; then
    if [ -n "$MC_EMAIL" ]; then
        account="--email $MC_EMAIL"
    else
        account="--register-unsafely-without-email"
    fi
    # shellcheck disable=SC2086
    if compose run --rm --no-deps --entrypoint certbot certbot certonly --webroot \
        -w /var/www/certbot -d "$MC_DOMAIN" $account --agree-tos --no-eff-email \
        --non-interactive; then
        tls=on
        write_env on
        compose up -d --remove-orphans --wait --wait-timeout 300
    else
        echo "::warning::certificate for $MC_DOMAIN was not issued, serving plain HTTP; check the DNS record"
    fi
fi

if [ "$tls" = "off" ]; then
    compose --profile tls rm -sf certbot >/dev/null 2>&1 || true
fi

docker image prune -f >/dev/null
echo "deployed: tls=$tls domain=${MC_DOMAIN:-none}"
