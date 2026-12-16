# mymu

Self-hosted музыкальный сервер: веб-плеер, Subsonic API, загрузка с докачкой, автоимпорт, редактор тегов и обложек, транскодинг, S3.

## Структура

| Путь | Что это |
| --- | --- |
| `crates/` | общие Rust-библиотеки: домен, авторизация, БД и миграции, задания, теги, хранилища, сканер, телеметрия |
| `proto/` | gRPC-контракт транскодера |
| `services/api` | `mc-api`: HTTP API, Subsonic `/rest`, загрузки `/tus`, стриминг |
| `services/worker` | `mc-worker`: автоскан, inotify, импорт загрузок, запись тегов и обложек |
| `services/transcoder` | `mc-transcoder`: gRPC-транскодер на ffmpeg с дисковым кэшем |
| `web/` | SPA на React и nginx со статикой |
| `Dockerfile` | образы api, worker и transcoder из одного воркспейса |
| `compose.yml` | весь стек, образы собираются из исходников |
| `scripts/` | бэкап и восстановление |

Все компоненты входят в стек всегда.

## Запуск

```bash
cp .env.example /opt/mymu/.env
docker compose --env-file /opt/mymu/.env up -d --build
```

Минимум в `.env`: `POSTGRES_PASSWORD`, `MC_ADMIN_PASSWORD`, абсолютный `MC_LIBRARY_PATH`. Библиотека должна быть доступна на запись `MC_UID:MC_GID` (по умолчанию `65534:65534`).

`--build` пересобирает только изменившееся: слои и кэш cargo/npm переиспользуются.

Если администратор не создан, веб-клиент покажет экран первого запуска.

## Режимы доступа

- **За reverse proxy на хосте**: `MC_TLS=off`, `HTTP_PORT=127.0.0.1:8082`, `MC_COOKIE_SECURE=true`, `MC_TRUSTED_PROXIES=172.16.0.0/12`. Прокси передаёт `X-Forwarded-For` и `X-Forwarded-Proto`.
- **Свой TLS**: `MC_DOMAIN`, `MC_EMAIL`, сертификат через certbot (`COMPOSE_PROFILES=tls`), затем `MC_TLS=on` и запуск с `-f compose.yml -f compose.tls.yml`.
- **Cloudflare Tunnel**: `COMPOSE_PROFILES=home`, `CLOUDFLARE_TUNNEL_TOKEN`, `MC_COOKIE_SECURE=true`.

## S3

1. `MC_MASTER_KEY` в `.env` (`openssl rand -hex 32`).
2. «Админка → Хранилища» → добавить S3.
3. Создать библиотеку на этом хранилище и запустить скан.

Секреты S3 шифруются XChaCha20-Poly1305 и из API не возвращаются.

## Subsonic

URL `https://<домен>/rest`, логин пользователя mymu, пароль основной или Subsonic-секрет из профиля.

## Метрики

С `MC_METRICS=true` сервисы отдают Prometheus-метрики: `mc-api:8080/metrics`, `mc-worker:8081/metrics`, `mc-transcoder:8082/metrics`.

## Бэкап

```bash
COMPOSE_ENV=/opt/mymu/.env MC_LIBRARY_PATH=/srv/music ./scripts/backup.sh /srv/backups
./scripts/restore.sh /srv/backups/db-....sql.gz
```

Секреты (`POSTGRES_PASSWORD`, `MC_MASTER_KEY`) лежат только в `.env`, храните его отдельно.
