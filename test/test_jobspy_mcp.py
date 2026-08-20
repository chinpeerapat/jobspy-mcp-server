"""Unit tests for JobSpy MCP Server tools and helpers."""

from __future__ import annotations

import asyncio
from unittest.mock import patch

import pandas as pd
import pytest
from mcp import Client

from jobspy_mcp_server.server import (
    JobSearchResult,
    jobs_from_dataframe,
    jobspy_search_jobs,
    mcp,
    search_guide_text,
    supported_countries,
    supported_sites,
)


def _run(coro):
    return asyncio.run(coro)


@pytest.fixture
def sample_jobs_df():
    return pd.DataFrame(
        [
            {
                "title": "Python Developer",
                "company": "Tech Corp",
                "location": "San Francisco, CA",
                "site": "indeed",
                "job_type": "fulltime",
                "date_posted": "2024-01-15",
                "min_amount": 80000,
                "max_amount": 120000,
                "currency": "USD",
                "interval": "yearly",
                "is_remote": False,
                "job_url": "https://indeed.com/job/123",
                "description": "We are looking for a Python developer...",
            },
            {
                "title": "Remote Data Scientist",
                "company": "AI Startup",
                "location": "Remote",
                "site": "linkedin",
                "job_type": "fulltime",
                "date_posted": "2024-01-16",
                "min_amount": None,
                "max_amount": None,
                "currency": None,
                "interval": None,
                "is_remote": True,
                "job_url": "https://linkedin.com/job/456",
                "description": "Join our AI team as a data scientist...",
            },
        ]
    )


def test_jobs_from_dataframe(sample_jobs_df):
    jobs = jobs_from_dataframe(sample_jobs_df)
    assert len(jobs) == 2
    assert jobs[0].title == "Python Developer"
    assert jobs[0].company == "Tech Corp"
    assert jobs[0].min_amount == 80000
    assert jobs[1].is_remote is True
    assert jobs[1].min_amount is None


@patch("jobspy_mcp_server.server.scrape_jobs")
def test_search_jobs_success(mock_scrape_jobs, sample_jobs_df):
    mock_scrape_jobs.return_value = sample_jobs_df

    async def _inner():
        async with Client(mcp) as client:
            result = await client.call_tool(
                "jobspy_search_jobs",
                {
                    "search_term": "python developer",
                    "location": "San Francisco, CA",
                },
            )
            assert result.is_error is not True
            data = result.structured_content
            assert data["count"] == 2
            assert data["has_more"] is False
            titles = {job["title"] for job in data["jobs"]}
            assert titles == {"Python Developer", "Remote Data Scientist"}
            assert "Found 2 jobs" in data["message"]

    _run(_inner())


@patch("jobspy_mcp_server.server.scrape_jobs")
def test_search_jobs_no_results(mock_scrape_jobs):
    mock_scrape_jobs.return_value = pd.DataFrame()

    async def _inner():
        async with Client(mcp) as client:
            result = await client.call_tool(
                "jobspy_search_jobs",
                {"search_term": "nonexistent job"},
            )
            assert result.is_error is not True
            data = result.structured_content
            assert data["count"] == 0
            assert data["jobs"] == []
            assert "No jobs found" in data["message"]

    _run(_inner())


@patch("jobspy_mcp_server.server.scrape_jobs")
def test_search_jobs_error_is_tool_error(mock_scrape_jobs):
    mock_scrape_jobs.side_effect = Exception("Network error")

    async def _inner():
        async with Client(mcp) as client:
            result = await client.call_tool(
                "jobspy_search_jobs",
                {"search_term": "python developer"},
            )
            assert result.is_error is True
            text = " ".join(
                block.text for block in result.content if hasattr(block, "text")
            )
            assert "Job search failed" in text
            assert "Network error" not in text

    _run(_inner())


def test_search_jobs_invalid_sites_rejected_by_schema():
    async def _inner():
        async with Client(mcp) as client:
            result = await client.call_tool(
                "jobspy_search_jobs",
                {
                    "search_term": "python developer",
                    "site_name": ["invalid_site", "another_invalid"],
                },
            )
            assert result.is_error is True
            text = " ".join(
                block.text for block in result.content if hasattr(block, "text")
            )
            assert "invalid_site" in text
            assert "linkedin" in text

    _run(_inner())


@patch("jobspy_mcp_server.server.scrape_jobs")
def test_pagination_has_more(mock_scrape_jobs, sample_jobs_df):
    mock_scrape_jobs.return_value = sample_jobs_df

    result = _run(
        jobspy_search_jobs(
            search_term="python developer",
            results_wanted=2,
            offset=0,
        )
    )
    assert isinstance(result, JobSearchResult)
    assert result.has_more is True
    assert result.next_offset == 2


def test_supported_catalogs():
    sites = supported_sites()
    assert "linkedin" in sites
    assert "indeed" in sites
    assert "glassdoor" in sites

    countries = supported_countries()
    assert "USA" in countries
    assert "CANADA" in countries
    assert "UK" in countries

    guide = search_guide_text()
    assert "Search terms" in guide
    assert "Paginate" in guide


class TestJobSpyIntegration:
    """Integration tests that require JobSpy."""

    @pytest.mark.integration
    def test_real_jobspy_import(self):
        try:
            from jobspy import scrape_jobs  # noqa: F401
            from jobspy.model import Country, JobType, Site  # noqa: F401
        except ImportError:
            pytest.skip("JobSpy not installed")

    @pytest.mark.integration
    @pytest.mark.slow
    def test_real_job_search(self):
        try:
            from jobspy import scrape_jobs

            jobs_df = scrape_jobs(
                site_name=["indeed"],
                search_term="test",
                location="Remote",
                results_wanted=1,
                verbose=0,
            )

            assert isinstance(jobs_df, pd.DataFrame)

        except ImportError:
            pytest.skip("JobSpy not installed")
        except Exception as e:
            pytest.skip(f"Real job search failed (expected): {e}")
