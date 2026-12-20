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
TLS_CERT=${TLS_CERT:-}
TLS_KEY=${TLS_KEY:-}

need_auto_tls=0
if [ -z "$TLS_CERT" ] && [ -z "$TLS_KEY" ]; then
    case "${TLS:-auto}" in
        1|true|yes) need_auto_tls=1 ;;
        0|false|no) need_auto_tls=0 ;;
        *)
            case "$PUBLIC_HOST" in
                127.0.0.1|localhost|::1) need_auto_tls=0 ;;
                *) need_auto_tls=1 ;;
            esac
            ;;
    esac
fi

if [ "$need_auto_tls" -eq 1 ]; then
    if ! command -v openssl >/dev/null 2>&1; then
        echo "openssl is required to auto-generate a LAN TLS certificate (or pass TLS_CERT and TLS_KEY)." >&2
        exit 1
    fi
    TLS_DIR="$ROOT/.dev-tls"
    TLS_CERT="$TLS_DIR/cert.pem"
    TLS_KEY="$TLS_DIR/key.pem"
    case "$PUBLIC_HOST" in
        *[!0-9.:]*|'') SAN_ENTRY="DNS:$PUBLIC_HOST"; SAN_CHECK="DNS:$PUBLIC_HOST" ;;
        *) SAN_ENTRY="IP:$PUBLIC_HOST"; SAN_CHECK="IP Address:$PUBLIC_HOST" ;;
    esac
    SAN="$SAN_ENTRY,IP:127.0.0.1,DNS:localhost"
    regen=0
    if [ ! -s "$TLS_CERT" ] || [ ! -s "$TLS_KEY" ]; then
        regen=1
    elif ! openssl x509 -in "$TLS_CERT" -noout -checkend 2592000 >/dev/null 2>&1; then
        regen=1
    elif ! openssl x509 -in "$TLS_CERT" -noout -ext subjectAltName 2>/dev/null \
        | tr ',' '\n' | sed 's/^ *//' | grep -Fxq "$SAN_CHECK"; then
        regen=1
    fi
    if [ "$regen" -eq 1 ]; then
        mkdir -p "$TLS_DIR"
        chmod 700 "$TLS_DIR"
        openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
            -keyout "$TLS_KEY" -out "$TLS_CERT" \
            -subj "/CN=Lala dev" \
            -addext "subjectAltName=$SAN" >/dev/null 2>&1
        chmod 600 "$TLS_KEY" "$TLS_CERT"
        echo "Generated self-signed dev cert for $PUBLIC_HOST in .dev-tls/ (valid 365 days)."
    fi
fi

if [ -n "$TLS_CERT" ] && [ -n "$TLS_KEY" ]; then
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
if [ "$need_auto_tls" -eq 1 ]; then
    echo "Accept the self-signed certificate once in your browser (or pass TLS_CERT/TLS_KEY from mkcert)."
fi
echo "Override WEB_PORT/API_PORT/REDIS_PORT/LIVEKIT_PORT/RTC_TCP_PORT/RTC_UDP_PORT to run alongside e2e."

(
    cd "$ROOT/packages/web"
    VITE_PORT="$WEB_PORT" \
    VITE_API_PROXY_TARGET="http://127.0.0.1:$API_PORT" \
    VITE_LIVEKIT_PROXY_TARGET="http://127.0.0.1:$LIVEKIT_PORT" \
    TLS_CERT="$TLS_CERT" \
    TLS_KEY="$TLS_KEY" \
    exec npm run dev
) &
PIDS="$PIDS $!"

wait
