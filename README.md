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
| `services/cli` | `mc-cli`: установка, обновление, администраторы, бэкап, диагностика |
| `web/` | SPA на React и nginx-образ со статикой |
| `deploy/` | `compose.yml`, `.env.example`, скрипты бэкапа и offline-бандла |
| `Dockerfile` | образы `api`, `worker`, `transcoder` из одного воркспейса |

Все компоненты входят в стек всегда: worker, транскодер и редактор тегов не отключаются.

## Образы

```
ghcr.io/imtrim/mymu/api:<tag>
ghcr.io/imtrim/mymu/worker:<tag>
ghcr.io/imtrim/mymu/transcoder:<tag>
ghcr.io/imtrim/mymu/web:<tag>
```

Сборка локально:

```bash
docker build --target api -t mymu/api:dev .
docker build --target worker -t mymu/worker:dev .
docker build --target transcoder -t mymu/transcoder:dev .
docker build -t mymu/web:dev web
```

## Установка

```bash
mc-cli --dir /opt/music-cloud install --library /srv/music-cloud/library
```

Или вручную:

```bash
cd deploy
cp .env.example .env
docker compose --env-file .env up -d
```

Минимум в `.env`: `POSTGRES_PASSWORD`, `MC_ADMIN_PASSWORD`, `MC_LIBRARY_PATH`. Библиотека должна быть доступна на запись `MC_UID:MC_GID` (по умолчанию `65534:65534`).

Если администратор не создан, веб-клиент покажет экран первого запуска.

## Режимы доступа

- **За reverse proxy на хосте**: `MC_TLS=off`, `HTTP_PORT=127.0.0.1:8082`, `MC_COOKIE_SECURE=true`, `MC_TRUSTED_PROXIES=172.16.0.0/12`. Прокси передаёт `X-Forwarded-For` и `X-Forwarded-Proto`.
- **Свой TLS (`tls`)**: `MC_DOMAIN`, `MC_EMAIL`, сертификат через certbot, затем `MC_TLS=on`. Порт 443 публикуется из `compose.tls.yml`; `mc-cli` подключает его сам.
- **Домашний (`home`)**: Cloudflare Tunnel, `CLOUDFLARE_TUNNEL_TOKEN` в `.env`.

```bash
mc-cli --dir /opt/music-cloud profiles enable home
```

## Обновление

```bash
mc-cli --dir /opt/music-cloud update --tag v0.7.0
```

`update` переписывает `compose.yml` из бинаря, чистит устаревшие профили в `.env` и удаляет контейнеры, которых больше нет в стеке.

## CLI

```bash
mc-cli --dir /opt/music-cloud admin create --username admin --password '...'
mc-cli --dir /opt/music-cloud admin reset-password --username admin --password '...'
mc-cli --dir /opt/music-cloud migrate
mc-cli --dir /opt/music-cloud export --output backup.sql
mc-cli --dir /opt/music-cloud import --file backup.sql
mc-cli --dir /opt/music-cloud doctor
```

`install --no-docker` пишет `music-cloud.env` и systemd-юниты для api, worker и транскодера.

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

- База: `mc-cli export` или `deploy/scripts/backup.sh`.
- Библиотека: каталог `MC_LIBRARY_PATH`.
- Секреты: `.env` (`POSTGRES_PASSWORD`, `MC_MASTER_KEY`).
