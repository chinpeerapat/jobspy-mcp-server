"""In-memory tests for the JobSpy MCP server (scrape_jobs mocked)."""

from __future__ import annotations

import json
import time
from unittest.mock import patch

import pandas as pd
import pytest
from fastmcp import Client
from jobspy.model import Site

from jobspy_mcp.server import (
    MAX_TOTAL_RESULTS,
    _ca_cert_from_env,
    mcp,
    parse_args,
)


def make_job_row(i: int = 0, **overrides) -> dict:
    row = {
        "id": f"in-{i}",
        "site": "indeed",
        "title": f"Python Developer {i}",
        "company": "Acme Corp",
        "location": "San Francisco, CA",
        "date_posted": "2026-08-10",
        "job_type": "fulltime",
        "is_remote": True,
        "job_url": f"https://indeed.com/job/{i}",
        "min_amount": float("nan"),
        "max_amount": float("nan"),
        "currency": None,
        "interval": None,
        "description": None,
        "job_url_direct": None,
        "company_url": None,
        "emails": None,
    }
    row.update(overrides)
    return row


@pytest.fixture
def sample_jobs_df() -> pd.DataFrame:
    return pd.DataFrame(
        [
            make_job_row(
                0,
                id="in-123",
                title="Senior Python Developer",
                min_amount=150000.0,
                max_amount=190000.0,
                currency="USD",
                interval="yearly",
                description="x" * 3000,
                job_url_direct="https://acme.example/careers/123",
            ),
            make_job_row(
                1,
                id="li-456",
                site="linkedin",
                title="Backend Engineer",
                company="Globex",
                location="Remote",
                date_posted=None,
                job_type=None,
                job_url="https://linkedin.com/jobs/456",
            ),
        ]
    )


async def call_search(arguments: dict, jobs_df=None, side_effect=None, **client_kwargs):
    kwargs = {"return_value": jobs_df} if side_effect is None else {"side_effect": side_effect}
    with patch("jobspy_mcp.server.scrape_jobs", **kwargs) as m:
        async with Client(mcp) as client:
            result = await client.call_tool("search_jobs", arguments, **client_kwargs)
    return result, m


async def test_search_jobs_success(sample_jobs_df):
    result, m = await call_search(
        {"search_term": "python developer", "sites": ["indeed"]}, sample_jobs_df
    )
    assert not result.is_error
    data = result.structured_content
    assert data["count"] == 2
    jobs = data["jobs"]
    assert jobs[0]["title"] == "Senior Python Developer"
    assert jobs[0]["salary"] == "USD 150,000-190,000 yearly"
    assert "salary" not in jobs[1] or jobs[1].get("salary") is None
    # descriptions excluded by default
    assert "description" not in jobs[0]
    assert m.call_args.kwargs["site_name"] == ["indeed"]


async def test_pagination_metadata(sample_jobs_df):
    result, _ = await call_search(
        {
            "search_term": "python",
            "sites": ["indeed", "linkedin"],
            "results_wanted": 10,
            "offset": 20,
        },
        sample_jobs_df,
    )
    data = result.structured_content
    assert data["sites_queried"] == ["indeed", "linkedin"]
    assert data["results_per_site"] == 10
    assert data["offset"] == 20
    assert data["next_offset"] == 30
    assert data["truncated"] is False


async def test_total_result_cap():
    big_df = pd.DataFrame([make_job_row(i) for i in range(100)])
    result, _ = await call_search(
        {"search_term": "python", "sites": ["indeed", "linkedin"], "results_wanted": 50},
        big_df,
    )
    data = result.structured_content
    assert data["count"] == MAX_TOTAL_RESULTS
    assert len(data["jobs"]) == MAX_TOTAL_RESULTS
    assert data["truncated"] is True
    assert "100" in data["note"]


async def test_optional_fields_only_when_present(sample_jobs_df):
    result, _ = await call_search({"search_term": "python"}, sample_jobs_df)
    jobs = result.structured_content["jobs"]
    assert jobs[0]["job_url_direct"] == "https://acme.example/careers/123"
    assert "job_url_direct" not in jobs[1]
    assert "company_url" not in jobs[0]
    assert "emails" not in jobs[0]


async def test_search_jobs_description_truncated(sample_jobs_df):
    result, _ = await call_search(
        {"search_term": "python", "include_description": True}, sample_jobs_df
    )
    job = result.structured_content["jobs"][0]
    assert job["description"].endswith("…[truncated]")
    assert len(job["description"]) < 1600


async def test_search_jobs_empty():
    result, _ = await call_search({"search_term": "nothing"}, pd.DataFrame())
    assert not result.is_error
    data = result.structured_content
    assert data["count"] == 0
    assert "No jobs found" in data["note"]


async def test_search_jobs_scraper_error():
    result, _ = await call_search(
        {"search_term": "python"},
        side_effect=Exception("429 blocked"),
        raise_on_error=False,
    )
    assert result.is_error
    assert "429 blocked" in result.content[0].text
    assert "retry" in result.content[0].text


async def test_blank_search_term_rejected():
    result, _ = await call_search(
        {"search_term": "   "}, pd.DataFrame(), raise_on_error=False
    )
    assert result.is_error
    assert "blank" in result.content[0].text


async def test_empty_sites_rejected():
    async with Client(mcp) as client:
        result = await client.call_tool(
            "search_jobs",
            {"search_term": "python", "sites": []},
            raise_on_error=False,
        )
    assert result.is_error


async def test_invalid_country_rejected():
    result, _ = await call_search(
        {"search_term": "python", "country_indeed": "narnia"},
        pd.DataFrame(),
        raise_on_error=False,
    )
    assert result.is_error
    assert "jobspy://countries" in result.content[0].text


async def test_google_requires_google_search_term():
    async with Client(mcp) as client:
        result = await client.call_tool(
            "search_jobs",
            {"search_term": "python", "sites": ["google"]},
            raise_on_error=False,
        )
    assert result.is_error
    assert "google_search_term" in result.content[0].text


async def test_scrape_timeout(monkeypatch):
    monkeypatch.setattr("jobspy_mcp.server.SCRAPE_TIMEOUT_SECONDS", 0.2)

    def slow_scrape(*args, **kwargs):
        time.sleep(3)
        return pd.DataFrame()

    result, _ = await call_search(
        {"search_term": "python"}, side_effect=slow_scrape, raise_on_error=False
    )
    assert result.is_error
    assert "timed out" in result.content[0].text


async def test_results_wanted_cap_rejected():
    async with Client(mcp) as client:
        with pytest.raises(Exception):
            await client.call_tool(
                "search_jobs", {"search_term": "python", "results_wanted": 500}
            )


async def test_resources():
    async with Client(mcp) as client:
        resources = await client.list_resources()
        uris = {str(r.uri) for r in resources}
        assert {"jobspy://sites", "jobspy://countries"} <= uris

        sites = json.loads((await client.read_resource("jobspy://sites"))[0].text)
        # every JobSpy board is documented, and nothing extra
        assert set(sites) == {s.value for s in Site}

        countries = json.loads(
            (await client.read_resource("jobspy://countries"))[0].text
        )
        assert "usa" in countries["country_indeed"]
        assert "thailand" in countries["country_indeed"]


async def test_prompt():
    async with Client(mcp) as client:
        prompts = await client.list_prompts()
        assert any(p.name == "job-search" for p in prompts)
        rendered = await client.get_prompt(
            "job-search", {"role": "data engineer", "location": "Bangkok"}
        )
        text = rendered.messages[0].content.text
        assert "data engineer" in text and "Bangkok" in text


def test_parse_args_http_defaults_to_stateless():
    args = parse_args(["--http"])
    assert args.http is True
    assert args.stateless_http is True
    assert args.stateful is False


def test_parse_args_stateless_with_http():
    args = parse_args(["--http", "--stateless", "--port", "9000"])
    assert args.http is True
    assert args.stateless_http is True
    assert args.port == 9000


def test_parse_args_stateful_with_http():
    args = parse_args(["--http", "--stateful"])
    assert args.http is True
    assert args.stateless_http is False


def test_parse_args_stateless_requires_http():
    with pytest.raises(SystemExit):
        parse_args(["--stateless"])


def test_parse_args_stateful_requires_http():
    with pytest.raises(SystemExit):
        parse_args(["--stateful"])


def test_parse_args_stateless_and_stateful_conflict():
    with pytest.raises(SystemExit):
        parse_args(["--http", "--stateless", "--stateful"])


def test_main_http_defaults_stateless(monkeypatch):
    from jobspy_mcp import server

    called: dict = {}

    def fake_run(**kwargs):
        called.update(kwargs)

    monkeypatch.delenv("JOBSPY_HTTP_TOKEN", raising=False)
    monkeypatch.setattr(server.mcp, "run", fake_run)
    monkeypatch.setattr("sys.argv", ["jobspy-mcp-server", "--http"])
    server.main()
    assert called["transport"] == "http"
    assert called["stateless_http"] is True
    assert called["json_response"] is True


def test_main_passes_stateful_http(monkeypatch):
    from jobspy_mcp import server

    called: dict = {}

    def fake_run(**kwargs):
        called.update(kwargs)

    monkeypatch.delenv("JOBSPY_HTTP_TOKEN", raising=False)
    monkeypatch.setattr(server.mcp, "run", fake_run)
    monkeypatch.setattr("sys.argv", ["jobspy-mcp-server", "--http", "--stateful"])
    server.main()
    assert called["stateless_http"] is False
    assert called["json_response"] is False


def test_ca_cert_from_env_missing_file(monkeypatch, tmp_path):
    from fastmcp.exceptions import ToolError

    monkeypatch.setenv("JOBSPY_CA_CERT", str(tmp_path / "nope.pem"))
    with pytest.raises(ToolError, match="not a readable file"):
        _ca_cert_from_env()


def test_ca_cert_from_env_valid_file(monkeypatch, tmp_path):
    cert = tmp_path / "ca.pem"
    cert.write_text("dummy")
    monkeypatch.setenv("JOBSPY_CA_CERT", str(cert))
    assert _ca_cert_from_env() == str(cert)


def test_ca_cert_from_env_blank(monkeypatch):
    monkeypatch.setenv("JOBSPY_CA_CERT", "  ")
    assert _ca_cert_from_env() is None


async def test_tool_annotations_and_schema():
    async with Client(mcp) as client:
        tools = await client.list_tools()
    tool = next(t for t in tools if t.name == "search_jobs")
    assert tool.annotations.read_only_hint is True
    assert tool.annotations.destructive_hint is False
    assert tool.annotations.open_world_hint is True
    assert tool.output_schema is not None
    assert "jobs" in tool.output_schema.get("properties", {})
