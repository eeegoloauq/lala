#!/bin/sh
# Runs the LiveKit server version production uses (docker-compose.yml), fetched once
# into .bin/ and checked against the release checksum.
set -eu
cd "$(dirname "$0")"

VERSION=1.14.0
case "$(uname -m)" in
    x86_64) ARCH=amd64; SHA256=9e1e8fccab70d0b5c0c9a507e94d0935fa8aead7aeef9bb4140a1127a1af793b ;;
    aarch64 | arm64) ARCH=arm64; SHA256=30938fd4ffbee4d9e828e5c411342d7d3c9babe4dc0313b6046400ef7c4908c5 ;;
    *) echo "unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

BIN=.bin/livekit-server-$VERSION
if [ ! -x "$BIN" ]; then
    mkdir -p .bin
    TGZ=.bin/livekit-$VERSION.tar.gz
    curl -fsSL -o "$TGZ" "https://github.com/livekit/livekit/releases/download/v$VERSION/livekit_${VERSION}_linux_$ARCH.tar.gz"
    echo "$SHA256  $TGZ" | sha256sum -c - >/dev/null
    tar -xzf "$TGZ" -C .bin livekit-server
    mv .bin/livekit-server "$BIN"
    rm "$TGZ"
fi

exec "$BIN" --config livekit-e2e.yaml
