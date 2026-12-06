#!/bin/sh
set -e

# 1. Start bgutil PO-Token HTTP server on 127.0.0.1:4416
(
  while true; do
    echo "[bgutil] מפעיל שרת PO-Token על 127.0.0.1:4416..."
    if [ -n "$YTDLP_PROXY" ]; then
      HTTP_PROXY="$YTDLP_PROXY" HTTPS_PROXY="$YTDLP_PROXY" node /opt/bgutil/server/build/main.js --host 127.0.0.1 --port 4416 || true
    else
      node /opt/bgutil/server/build/main.js --host 127.0.0.1 --port 4416 || true
    fi
    echo "[bgutil] השרת נעצר, מפעיל מחדש בעוד 2 שניות..."
    sleep 2
  done
) &

# Wait briefly for bgutil to come up before serving API requests
i=0
while [ "$i" -lt 22 ]; do
  if curl -sf http://127.0.0.1:4416/ping >/dev/null 2>&1; then
    echo "[bgutil] שרת PO-Token מוכן"
    break
  fi
  i=$((i + 1))
  sleep 1
done

# 2. Start userspace Cloudflare WARP proxy only if explicitly enabled (Render blocks UDP 2408)
if [ "${ENABLE_WARP:-false}" = "true" ]; then
(
  mkdir -p /tmp/warp
  cd /tmp/warp
  if [ ! -f /tmp/warp/wgcf-profile.conf ]; then
    echo "[warp] רושם חשבון Cloudflare WARP דרך wgcf..."
    wgcf register --accept-tos >/tmp/warp/reg.log 2>&1 || (sleep 3 && wgcf register --accept-tos >/tmp/warp/reg.log 2>&1) || true
    if [ -f /tmp/warp/wgcf-account.toml ]; then
      wgcf generate >>/tmp/warp/reg.log 2>&1 || true
    fi
  fi

  if [ -f /tmp/warp/wgcf-profile.conf ]; then
    sed -i 's/^DNS = .*/DNS = 1.1.1.1/' /tmp/warp/wgcf-profile.conf
    if ! grep -q '^PersistentKeepalive' /tmp/warp/wgcf-profile.conf; then
      printf '\nPersistentKeepalive = 25\n' >> /tmp/warp/wgcf-profile.conf
    fi
    cat > /tmp/warp/wireproxy.conf << 'EOF'
WGConfig = /tmp/warp/wgcf-profile.conf

[Socks5]
BindAddress = 127.0.0.1:1080

[http]
BindAddress = 127.0.0.1:8118
EOF
    echo "[warp] מפעיל wireproxy..."
    while true; do
      wireproxy -c /tmp/warp/wireproxy.conf || true
      echo "[warp] wireproxy נעצר, מפעיל מחדש בעוד 2 שניות..."
      sleep 2
    done
  else
    echo "[warp] הרישום נכשל, ממשיך ישירות ללא WARP:"
    cat /tmp/warp/reg.log 2>/dev/null || true
  fi
) &
else
  echo "[warp] כבוי כברירת מחדל בענן (ENABLE_WARP!=true)"
fi

exec node /app/index.js
