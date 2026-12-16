#!/bin/sh
set -eu

MC_DOMAIN="${MC_DOMAIN:-_}"
export MC_DOMAIN

mkdir -p /etc/nginx/conf.d /etc/nginx/snippets

trusted_proxies=$(printf '%s' "${MC_TRUSTED_PROXIES:-}" | tr ',' ' ')
for cidr in $trusted_proxies; do
    case "$cidr" in
        *[!0-9A-Fa-f:./]*)
            echo "MC_TRUSTED_PROXIES: invalid address '$cidr'" >&2
            exit 1
            ;;
    esac
done

{
    echo 'geo $realip_remote_addr $mc_trusted_proxy {'
    echo '    default 0;'
    for cidr in $trusted_proxies; do
        echo "    $cidr 1;"
    done
    echo '}'
    echo
    echo 'map "$mc_trusted_proxy:$http_x_forwarded_proto" $mc_forwarded_proto {'
    echo '    default $scheme;'
    echo '    "1:https" https;'
    echo '    "1:http" http;'
    echo '}'
    if [ -n "$trusted_proxies" ]; then
        echo
        for cidr in $trusted_proxies; do
            echo "set_real_ip_from $cidr;"
        done
        echo 'real_ip_header X-Forwarded-For;'
        echo 'real_ip_recursive on;'
    fi
} > /etc/nginx/conf.d/00-real-ip.conf

if [ "${MC_TLS:-off}" = "on" ]; then
    envsubst '${MC_DOMAIN}' < /etc/nginx/templates/tls.conf > /etc/nginx/conf.d/default.conf
else
    cp /etc/nginx/templates/default.conf /etc/nginx/conf.d/default.conf
fi

cp /etc/nginx/templates/locations.conf /etc/nginx/snippets/mc-locations.conf

if [ "$#" -gt 0 ]; then
    exec "$@"
fi

(while true; do sleep 21600; nginx -s reload || true; done) &

exec nginx -g 'daemon off;'
