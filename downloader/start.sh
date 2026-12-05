#!/bin/sh
set -e

# Run bgutil PO-Token HTTP server in a supervised background loop on 127.0.0.1:4416
(
  while true; do
    echo "[bgutil] starting PO-Token HTTP server on 127.0.0.1:4416..."
    node /opt/bgutil/server/build/main.js --host 127.0.0.1 --port 4416 || true
    echo "[bgutil] server exited, restarting in 2s..."
    sleep 2
  done
) &

# Wait briefly for bgutil to come up before serving API requests
i=0
while [ "$i" -lt 15 ]; do
  if curl -sf http://127.0.0.1:4416/ping >/dev/null 2>&1; then
    echo "[bgutil] PO-Token HTTP server is ready"
    break
  fi
  i=$((i + 1))
  sleep 1
done

exec node /app/index.js
