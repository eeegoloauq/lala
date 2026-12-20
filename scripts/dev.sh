#!/bin/sh
# Starts Redis, LiveKit, the API and the Vite web client behind one origin so
# local and LAN testing (including HTTPS with a phone) needs only one port.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"

WEB_PORT=${WEB_PORT:-3000}
API_PORT=${API_PORT:-3001}
REDIS_PORT=${REDIS_PORT:-6380}
LIVEKIT_PORT=${LIVEKIT_PORT:-7880}
RTC_TCP_PORT=${RTC_TCP_PORT:-7881}
RTC_UDP_PORT=${RTC_UDP_PORT:-7882}
PUBLIC_HOST=${LAN_IP:-127.0.0.1}
LALA_CONFIG=${LALA_CONFIG:-$ROOT/e2e/lala-e2e.yaml}

if [ -n "${TLS_CERT:-}" ] && [ -n "${TLS_KEY:-}" ]; then
    SCHEME=https
    WS_SCHEME=wss
else
    SCHEME=http
    WS_SCHEME=ws
fi

LIVEKIT_API_KEY=${LIVEKIT_API_KEY:-e2e-key}
LIVEKIT_API_SECRET=${LIVEKIT_API_SECRET:-e2e-secret-not-used-outside-tests-000}
LIVEKIT_URL=${LIVEKIT_URL:-$WS_SCHEME://$PUBLIC_HOST:$WEB_PORT}

REDIS_BIN=$(ls -1 "$ROOT"/e2e/.bin/redis-server-* 2>/dev/null | head -n 1 || true)
LIVEKIT_BIN=$(ls -1 "$ROOT"/e2e/.bin/livekit-server-* 2>/dev/null | head -n 1 || true)
if [ -z "$REDIS_BIN" ] || [ -z "$LIVEKIT_BIN" ]; then
    echo "Missing local Redis or LiveKit binary in e2e/.bin/." >&2
    echo "Run e2e/redis.sh and e2e/livekit.sh once to fetch them (or cd e2e && npm run setup)." >&2
    exit 1
fi

TMP_DIR=$(mktemp -d)
PIDS=""
cleanup() {
    for pid in $PIDS; do
        kill "$pid" 2>/dev/null || true
    done
    wait 2>/dev/null || true
    rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

cat >"$TMP_DIR/livekit.yaml" <<LKYAML
port: $LIVEKIT_PORT
bind_addresses: [0.0.0.0]
rtc:
  tcp_port: $RTC_TCP_PORT
  udp_port: $RTC_UDP_PORT
  use_external_ip: false
  node_ip: $PUBLIC_HOST
keys:
  $LIVEKIT_API_KEY: $LIVEKIT_API_SECRET
webhook:
  api_key: $LIVEKIT_API_KEY
  urls: [http://127.0.0.1:$API_PORT/api/webhook]
logging:
  level: warn
LKYAML

"$REDIS_BIN" --bind 127.0.0.1 --port "$REDIS_PORT" --save "" --appendonly no --loglevel warning &
PIDS="$PIDS $!"

"$LIVEKIT_BIN" --config "$TMP_DIR/livekit.yaml" &
PIDS="$PIDS $!"

(
    cd "$ROOT/packages/api"
    PORT="$API_PORT" \
    REDIS_URL="redis://127.0.0.1:$REDIS_PORT" \
    LIVEKIT_URL="$LIVEKIT_URL" \
    LIVEKIT_API_KEY="$LIVEKIT_API_KEY" \
    LIVEKIT_API_SECRET="$LIVEKIT_API_SECRET" \
    LALA_CONFIG="$LALA_CONFIG" \
    LALA_FILES_DIR="$TMP_DIR/files" \
    exec npm run dev
) &
PIDS="$PIDS $!"

echo "Lala dev: $SCHEME://$PUBLIC_HOST:$WEB_PORT (LiveKit proxied on the same origin)"
echo "Override WEB_PORT/API_PORT/REDIS_PORT/LIVEKIT_PORT/RTC_TCP_PORT/RTC_UDP_PORT to run alongside e2e."

(
    cd "$ROOT/packages/web"
    VITE_PORT="$WEB_PORT" \
    VITE_API_PROXY_TARGET="http://127.0.0.1:$API_PORT" \
    VITE_LIVEKIT_PROXY_TARGET="http://127.0.0.1:$LIVEKIT_PORT" \
    exec npm run dev
) &
PIDS="$PIDS $!"

wait
