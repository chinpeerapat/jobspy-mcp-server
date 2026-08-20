"""Protocol tests for the JobSpy MCP server (SDK v2 / 2026-07-28)."""

from __future__ import annotations

import asyncio

import pytest
from mcp import Client

from jobspy_mcp_server.server import STATELESS_HTTP_KWARGS, create_app, mcp


def _run(coro):
    return asyncio.run(coro)


def test_server_structure():
    assert mcp is not None
    assert hasattr(mcp, "run")
    assert mcp.name == "jobspy_mcp"


def test_stateless_http_factory():
    assert STATELESS_HTTP_KWARGS["stateless_http"] is True
    assert STATELESS_HTTP_KWARGS["json_response"] is True
    app = create_app()
    assert app is not None


def test_lists_one_search_tool():
    async def _inner():
        async with Client(mcp) as client:
            listed = await client.list_tools()
            names = [tool.name for tool in listed.tools]
            assert names == ["jobspy_search_jobs"]
            tool = listed.tools[0]
            assert tool.annotations is not None
            assert tool.annotations.read_only_hint is True
            assert tool.annotations.open_world_hint is True
            assert tool.output_schema is not None

    _run(_inner())


def test_exposes_sites_and_countries_resources():
    async def _inner():
        async with Client(mcp) as client:
            listed = await client.list_resources()
            uris = {str(resource.uri) for resource in listed.resources}
            assert "jobspy://sites" in uris
            assert "jobspy://countries" in uris

            sites = await client.read_resource("jobspy://sites")
            site_text = "".join(
                block.text for block in sites.contents if hasattr(block, "text")
            )
            assert "linkedin" in site_text
            assert "indeed" in site_text

            countries = await client.read_resource("jobspy://countries")
            country_text = "".join(
                block.text for block in countries.contents if hasattr(block, "text")
            )
            assert "USA" in country_text

    _run(_inner())


def test_exposes_search_guide_prompt():
    async def _inner():
        async with Client(mcp) as client:
            listed = await client.list_prompts()
            names = [prompt.name for prompt in listed.prompts]
            assert "jobspy_search_guide" in names
            result = await client.get_prompt("jobspy_search_guide")
            assert result.messages
            text = str(result.messages[0].content)
            assert "Paginate" in text or "offset" in text

    _run(_inner())


def test_client_negotiates_without_legacy_initialize_script():
    """Connecting via Client exercises server/discover (or compatible fallback)."""

    async def _inner():
        async with Client(mcp) as client:
            assert client.protocol_version is not None
            assert client.server_info is None or client.server_info.name == "jobspy_mcp"

    _run(_inner())


@pytest.mark.parametrize("flag", ["stateless_http", "json_response"])
def test_stateless_flags_enabled(flag):
    assert STATELESS_HTTP_KWARGS[flag] is True
