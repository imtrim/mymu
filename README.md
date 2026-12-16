# mymu

Self-hosted музыкальный сервер: веб-плеер, Subsonic API, загрузка с докачкой, автоимпорт, редактор тегов и обложек, транскодинг, S3.

## Структура

| Путь | Что это |
| --- | --- |
| `crates/` | общие Rust-библиотеки: домен, авторизация, БД и миграции, очередь заданий, теги, хранилища, сканер, телеметрия |
| `services/api` | `mc-api`: HTTP API, Subsonic `/rest`, загрузки `/tus`, стриминг |
| `services/worker` | `mc-worker`: автоскан, inotify, импорт загрузок, запись тегов и обложек |
| `services/transcoder` | `mc-transcoder`: берёт задания перекодирования из очереди и готовит версии треков на ffmpeg |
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

## CI/CD

Всё выполняет self-hosted раннер GitHub Actions на сервере с Docker (`.github/workflows/ci.yml`):

- на PR и в `main`: `cargo fmt`, `clippy`, тесты, сборка веба и проверка compose; Rust и Node работают в контейнерах, кэш cargo и npm лежит в Docker-томах `mymu-*`;
- после зелёных проверок в `main`: `scripts/deploy.sh` собирает образы и поднимает стек (`docker compose up -d --build --wait`), неизменившиеся слои берутся из кэша.

`deploy.sh` хранит состояние в `MYMU_DIR` (по умолчанию `~/mymu` пользователя раннера): `.env`, `secrets.env` со сгенерированными `POSTGRES_PASSWORD` и `MC_MASTER_KEY`, `library/`. Если задан домен, сертификат Let's Encrypt выпускается автоматически, когда A-запись указывает на сервер; до этого стек работает по HTTP.

Настройки репозитория:

| Что | Где | Зачем |
| --- | --- | --- |
| `MC_ADMIN_PASSWORD` | Secrets | пароль администратора `admin`, обязателен |
| `MC_DOMAIN` | Variables | домен, по умолчанию `mymu.imtrim.dev` |
| `MC_EMAIL` | Variables | почта для Let's Encrypt, необязательна |
| `MC_TRANSCODE_MODE` | Variables | `on_demand` или `on_upload` |
| `MYMU_DIR` | Variables | каталог состояния на сервере |

## Режимы доступа

- **За reverse proxy на хосте**: `MC_TLS=off`, `HTTP_PORT=127.0.0.1:8082`, `MC_COOKIE_SECURE=true`, `MC_TRUSTED_PROXIES=172.16.0.0/12`. Прокси передаёт `X-Forwarded-For` и `X-Forwarded-Proto`.
- **Свой TLS**: `MC_DOMAIN`, `MC_EMAIL`, сертификат через certbot (`COMPOSE_PROFILES=tls`), затем `MC_TLS=on` и запуск с `-f compose.yml -f compose.tls.yml`.
- **Cloudflare Tunnel**: `COMPOSE_PROFILES=home`, `CLOUDFLARE_TUNNEL_TOKEN`, `MC_COOKIE_SECURE=true`.

## Очередь и перекодирование

Фоновые задания (импорт загрузок, запись тегов, сканы, перекодирование) идут через NATS JetStream. Postgres хранит только данные: в `track_renditions` записано, какие версии трека готовы.

Версии MP3 320/192/128 готовит `mc-transcoder` по одной, складывает в том `renditions`, а nginx отдаёт их как обычные файлы. Режим задаётся `MC_TRANSCODE_MODE`:

- `on_demand` — версия ставится в очередь при первом запросе в этом качестве; пока её нет, отдаётся оригинал, и плеер это показывает.
- `on_upload` — после каждого скана и импорта в очередь встают все качества для новых и изменённых треков.

Упавшие задания видны в «Админка → Задания», их можно перезапустить.

## S3

1. `MC_MASTER_KEY` в `.env` (`openssl rand -hex 32`).
2. «Админка → Хранилища» → добавить S3.
3. Создать библиотеку на этом хранилище и запустить скан.

Секреты S3 шифруются XChaCha20-Poly1305 и из API не возвращаются.

## Subsonic

URL `https://<домен>/rest`, логин пользователя mymu, пароль основной или Subsonic-секрет из профиля.

## Метрики

С `MC_METRICS=true` сервисы отдают Prometheus-метрики: `mc-api:8080/metrics`, `mc-worker:8081/metrics`, `mc-transcoder:8090/metrics`.

## Бэкап

```bash
COMPOSE_ENV=/opt/mymu/.env MC_LIBRARY_PATH=/srv/music ./scripts/backup.sh /srv/backups
./scripts/restore.sh /srv/backups/db-....sql.gz
```

Секреты (`POSTGRES_PASSWORD`, `MC_MASTER_KEY`) лежат только в `.env`, храните его отдельно.
