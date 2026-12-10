#!/bin/bash
set -e
cd "$(dirname "$0")"
PORT="${PORT:-3000}"
echo "Iniciando Córdoba Racing Team Challenge en http://localhost:${PORT} ..."
(sleep 1.2 && open "http://localhost:${PORT}") &
exec ruby server/app.rb
