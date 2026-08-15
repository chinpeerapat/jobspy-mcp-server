"""Keep the MCPB manifest in lockstep with the Python package."""

from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_manifest_matches_package_metadata():
    manifest = json.loads((ROOT / "manifest.json").read_text())
    pyproject = (ROOT / "pyproject.toml").read_text()
    version = re.search(r'^version = "([^"]+)"', pyproject, re.M).group(1)
    assert manifest["manifest_version"] == "0.4"
    assert manifest["name"] == "jobspy-mcp-server"
    assert manifest["version"] == version
    assert manifest["server"]["type"] == "uv"
    assert manifest["server"]["mcp_config"]["command"] == "uv"
    assert "${__dirname}" in manifest["server"]["mcp_config"]["args"]
    assert (ROOT / manifest["icon"]).is_file()
    assert (ROOT / "PRIVACY.md").is_file()
    assert (ROOT / ".mcpbignore").is_file()


def test_manifest_declares_server_surface():
    manifest = json.loads((ROOT / "manifest.json").read_text())
    assert [t["name"] for t in manifest["tools"]] == ["search_jobs"]
    assert [p["name"] for p in manifest["prompts"]] == ["job-search"]
    env = manifest["server"]["mcp_config"]["env"]
    assert env["JOBSPY_PROXIES"] == "${user_config.proxies}"
    assert env["JOBSPY_CA_CERT"] == "${user_config.caCert}"
    assert manifest["user_config"]["proxies"]["sensitive"] is True
