#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies..."
  npm install
fi

if [ ! -d "dist" ]; then
  echo "Building UI bundle..."
  npm run build
fi

PORT="${PORT:-4321}"
URL="http://127.0.0.1:${PORT}"

# Open browser shortly after server starts
(sleep 1.2 && open "$URL" >/dev/null 2>&1 || true) &

echo "Starting Antigravity TUI Workspace at $URL"
exec npx tsx server/index.ts
