#!/usr/bin/env bash
# 教师端一键启动（Linux / macOS）
set -e
cd "$(dirname "$0")"
PORT="${CF_PORT:-8080}"
echo "启动 ClassFlow 教师端局域网服务器（端口 $PORT）..."
exec node server/server.js --port "$PORT" "$@"
