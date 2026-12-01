#!/usr/bin/env bash
# One command to run AetherPQ: the local post-quantum helper + the web app.
set -e
cd "$(dirname "$0")/.."
VENV="${PQ_VENV:-$HOME/pqvenv}"
if [ ! -f "$VENV/bin/activate" ]; then
  echo "Python venv not found at $VENV."
  echo "Create it with:  python3 -m venv ~/pqvenv && ~/pqvenv/bin/pip install dilithium-py==1.4.0"
  exit 1
fi
if [ ! -f .env.local ]; then
  echo "Missing .env.local. Copy .env.example to .env.local and add your RPC URLs."
  exit 1
fi
if curl -s localhost:8787/health >/dev/null 2>&1; then
  echo "Helper already running on port 8787."
else
  "$VENV/bin/python" wallet/agent/pq_service.py &
  HELPER=$!
  trap 'kill $HELPER 2>/dev/null' EXIT INT TERM
  sleep 1
fi
npm run dev
