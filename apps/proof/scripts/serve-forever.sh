#!/usr/bin/env bash
# Keeps the preview server alive across crashes and port races.
# If the sandbox pauses, the process dies with it; on resume this loop is
# restarted by the platform and re-binds the port.
set -u
cd "$(dirname "$0")/.."
while true; do
  node scripts/sync-headtts.mjs >/dev/null 2>&1 || true
  ./node_modules/.bin/vite preview --host 0.0.0.0 --port 4173 --strictPort
  code=$?
  echo "[supervisor] server exited with $code; restarting in 2s" >&2
  sleep 2
done
