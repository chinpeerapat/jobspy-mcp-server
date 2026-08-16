#!/usr/bin/env bash
# Pack the JobSpy MCP server as a .mcpb bundle (UV runtime).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VERSION="$(python3 -c 'import json; print(json.load(open("manifest.json"))["version"])')"
NAME="$(python3 -c 'import json; print(json.load(open("manifest.json"))["name"])')"
OUT_DIR="${ROOT}/dist"
VERSIONED="${OUT_DIR}/${NAME}-${VERSION}.mcpb"
STABLE="${OUT_DIR}/${NAME}.mcpb"

npx --yes @anthropic-ai/mcpb validate "${ROOT}/manifest.json"
mkdir -p "${OUT_DIR}"
npx --yes @anthropic-ai/mcpb pack "${ROOT}" "${VERSIONED}"
cp "${VERSIONED}" "${STABLE}"
if command -v sha256sum >/dev/null; then
  (cd "${OUT_DIR}" && sha256sum "$(basename "${VERSIONED}")" "$(basename "${STABLE}")" > SHA256SUMS)
else
  (cd "${OUT_DIR}" && shasum -a 256 "$(basename "${VERSIONED}")" "$(basename "${STABLE}")" > SHA256SUMS)
fi

echo "Packed ${VERSIONED}"
echo "Stable  ${STABLE}"
npx --yes @anthropic-ai/mcpb info "${VERSIONED}"
