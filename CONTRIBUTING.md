# Contributing to Lala

## Bugs and ideas

Open a [bug report](https://github.com/eeegoloauq/lala/issues/new/choose) with your browser or
the desktop app, whether the room had a password, and the console output. For a feature, open
an issue before writing code. Security issues go to [SECURITY.md](SECURITY.md).

## Run it

| Package | Command |
|---|---|
| [`packages/api`](packages/api) | `npm ci && npm run dev` (port 3001) |
| [`packages/web`](packages/web) | `npm ci && npm run dev` (port 3000) |
| [`packages/desktop`](packages/desktop) | `npm ci && npm start` |

To start Redis, LiveKit, the API and the web client together behind one origin:

```bash
./scripts/dev.sh
```

It uses the pinned binaries downloaded by [`e2e/redis.sh`](e2e/redis.sh) and
[`e2e/livekit.sh`](e2e/livekit.sh) (fetch them once, or run `cd e2e && npm run setup`).
Vite proxies `/api`, `/rtc` and `/settings` on the same port. On `127.0.0.1` browsers treat HTTP
as a secure context, so no certificate is needed. For a phone or another machine on your LAN,
passing `LAN_IP` automatically generates and reuses a self-signed certificate in `.dev-tls/`:

```bash
LAN_IP=<your-lan-ip> ./scripts/dev.sh
```

Accept the warning once in the browser, or pass your own trusted pair (for example from `mkcert`)
with `TLS_CERT` and `TLS_KEY` (set `TLS=0` to disable HTTPS, or `TLS=1` on localhost).

Set `WEB_PORT`, `API_PORT`, `REDIS_PORT`, `LIVEKIT_PORT`, `RTC_TCP_PORT` or `RTC_UDP_PORT` to
avoid port collisions with `e2e`. API response types live in [`packages/shared`](packages/shared/index.d.ts).

## Build the images

From the repo root, so `packages/shared` is included:

```bash
docker build -f packages/api/Dockerfile -t local/lala-api:dev .
docker build -f packages/web/Dockerfile -t local/lala-web:dev .
```

Run them with `LALA_REGISTRY=local` and `LALA_TAG=dev` in `.env`.

## Test

```bash
cd e2e && npm ci && npm run setup && npm test
```

`npm run build` must pass in `packages/api` and `packages/web`. Changes near passwords need a
call in a password room.

## Translations

Copy [`packages/web/src/locales/en.json`](packages/web/src/locales/en.json) to your language code
and translate the values. The file holds all of Lala's text; its `desktop` section is the desktop
app's own. `npm run lint` in `packages/web` checks the keys.

## Pull requests

One topic per pull request. Say how you tested it.

By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).
