#!/bin/bash
# Load .env and start the MCP server
DIR="$(cd "$(dirname "$0")" && pwd)"
set -a
source "$DIR/.env"
set +a
exec node "$DIR/dist/index.js"
