#!/usr/bin/env bash
# Pack the JobSpy MCP server as a .mcpb bundle (UV runtime).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VERSION="$(python3 -c 'import json; print(json.load(open("manifest.json"))["version"])')"
NAME="$(python3 -c 'import json; print(json.load(open("manifest.json"))["name"])')"
OUT_DIR="${ROOT}/dist"
OUT_FILE="${OUT_DIR}/${NAME}-${VERSION}.mcpb"

npx --yes @anthropic-ai/mcpb validate "${ROOT}/manifest.json"
mkdir -p "${OUT_DIR}"
npx --yes @anthropic-ai/mcpb pack "${ROOT}" "${OUT_FILE}"

echo "Packed ${OUT_FILE}"
npx --yes @anthropic-ai/mcpb info "${OUT_FILE}"
