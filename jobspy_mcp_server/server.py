#!/usr/bin/env python3
"""
JobSpy MCP Server

An MCP server that provides job scraping capabilities using the JobSpy library.
Uses Stateless Streamable HTTP for horizontally scalable deployments.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
from typing import Annotated, Literal, Optional

import pandas as pd
from jobspy import scrape_jobs
from jobspy.model import Country
from mcp.server import CacheHint, MCPServer
from mcp.server.mcpserver import Context
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from pydantic import BaseModel, Field

# Configure logging (stderr — never stdout for MCP wire compatibility)
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("jobspy-mcp")

VERSION = "1.0.0"

JobSite = Literal[
    "linkedin",
    "indeed",
    "glassdoor",
    "zip_recruiter",
    "google",
    "bayt",
    "naukri",
    "bdjobs",
]
JobType = Literal["fulltime", "parttime", "internship", "contract"]

DEFAULT_SITES: list[JobSite] = ["indeed", "linkedin", "zip_recruiter", "google"]
MAX_DESCRIPTION_CHARS = 500

SITES_INFO: dict[str, str] = {
    "linkedin": (
        "LinkedIn — professional networking job listings "
        "(strict rate limits; use sparingly)"
    ),
    "indeed": "Indeed — large global index (most reliable)",
    "glassdoor": "Glassdoor — listings with company reviews and salaries",
    "zip_recruiter": "ZipRecruiter — job matching for US/Canada",
    "google": "Google Jobs — aggregated listings (use specific search terms)",
    "bayt": "Bayt — Middle East focused job portal",
    "naukri": "Naukri — India-focused listings with detailed job information",
    "bdjobs": "BDJobs — Bangladesh job portal",
}

SEARCH_GUIDE = """\
JobSpy search guide

Search terms
- Prefer specific titles ("Python developer") over generic ones ("developer").
- Quote exact phrases: "machine learning engineer".
- Include technologies or level when it narrows results: "senior React", "AWS".

Location
- Remote: set is_remote=true and/or location="Remote".
- Cities: "San Francisco, CA". Distance is miles from that location.

Sites
- Start with indeed + zip_recruiter.
- Add linkedin only when you need it; it is the most rate-limited.
- Regional boards: bayt, naukri, bdjobs.
- Read resource jobspy://sites for the full list.

Filters
- results_wanted: start at 10–20 (max 100).
- hours_old: 24, 48, or 72 for recent posts.
- job_type: fulltime, parttime, internship, contract.
- linkedin_fetch_description=true only when you need full LinkedIn text (slower).
- Paginate with offset; if has_more is true, call again with next_offset.

If a search returns no jobs, broaden the term, drop LinkedIn, or change country_indeed.
Country identifiers are listed in resource jobspy://countries.
"""


class JobListing(BaseModel):
    """A single job posting."""

    title: str
    company: Optional[str] = None
    location: Optional[str] = None
    site: Optional[str] = None
    job_type: Optional[str] = None
    date_posted: Optional[str] = None
    is_remote: bool = False
    min_amount: Optional[float] = None
    max_amount: Optional[float] = None
    currency: Optional[str] = None
    interval: Optional[str] = None
    job_url: Optional[str] = None
    description: Optional[str] = None
    company_industry: Optional[str] = None
    job_level: Optional[str] = None
    skills: Optional[str] = None
    experience_range: Optional[str] = None
    company_rating: Optional[float] = None


class JobSearchResult(BaseModel):
    """Structured job search results for agents."""

    search_term: str
    location: Optional[str] = None
    sites_searched: list[str]
    count: int
    offset: int
    has_more: bool
    next_offset: Optional[int] = None
    jobs: list[JobListing]
    message: str


mcp = MCPServer(
    "jobspy_mcp",
    title="JobSpy Job Search",
    version=VERSION,
    instructions=(
        "Search jobs with jobspy_search_jobs. "
        "Read jobspy://sites and jobspy://countries for valid site_name and "
        "country_indeed values. Use prompt jobspy_search_guide for search tips. "
        "Paginate with next_offset when has_more is true."
    ),
    cache_hints={
        "tools/list": CacheHint(ttl_ms=300_000, scope="public"),
        "prompts/list": CacheHint(ttl_ms=300_000, scope="public"),
        "resources/list": CacheHint(ttl_ms=300_000, scope="public"),
        "resources/read": CacheHint(ttl_ms=300_000, scope="public"),
    },
)

# Transport options (stateless_http / json_response) are passed to run() /
# streamable_http_app() — not the MCPServer constructor (MCP SDK v2).
STATELESS_HTTP_KWARGS = {
    "stateless_http": True,
    "json_response": True,
}


def _scalar(value: object) -> object | None:
    """Turn pandas NA / NaN into None."""
    if value is None:
        return None
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    return value


def _str_cell(value: object) -> str | None:
    value = _scalar(value)
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def _float_cell(value: object) -> float | None:
    value = _scalar(value)
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _bool_cell(value: object) -> bool:
    value = _scalar(value)
    return bool(value) if value is not None else False


def _validate_search_args(
    results_wanted: int,
    distance: int,
    offset: int,
    hours_old: int | None,
    site_name: list[str] | None,
) -> None:
    """Enforce constraints the SDK advertises but does not apply at call time."""
    if not 1 <= results_wanted <= 100:
        raise ValueError("results_wanted must be between 1 and 100.")
    if not 1 <= distance <= 100:
        raise ValueError("distance must be between 1 and 100 miles.")
    if offset < 0:
        raise ValueError("offset must be >= 0.")
    if hours_old is not None and hours_old < 1:
        raise ValueError("hours_old must be >= 1.")
    if site_name:
        invalid = [site for site in site_name if site not in SITES_INFO]
        if invalid:
            raise ValueError(
                f"Invalid site names: {invalid}. "
                f"Valid sites: {sorted(SITES_INFO)}. "
                "Read resource jobspy://sites."
            )


def jobs_from_dataframe(jobs_df: pd.DataFrame) -> list[JobListing]:
    """Convert a JobSpy DataFrame into structured listings."""
    listings: list[JobListing] = []
    for _, job in jobs_df.iterrows():
        description = _str_cell(job.get("description"))
        if description and len(description) > MAX_DESCRIPTION_CHARS:
            description = description[:MAX_DESCRIPTION_CHARS] + "..."
        listings.append(
            JobListing(
                title=_str_cell(job.get("title")) or "N/A",
                company=_str_cell(job.get("company")),
                location=_str_cell(job.get("location")),
                site=_str_cell(job.get("site")),
                job_type=_str_cell(job.get("job_type")),
                date_posted=_str_cell(job.get("date_posted")),
                is_remote=_bool_cell(job.get("is_remote")),
                min_amount=_float_cell(job.get("min_amount")),
                max_amount=_float_cell(job.get("max_amount")),
                currency=_str_cell(job.get("currency")),
                interval=_str_cell(job.get("interval")),
                job_url=_str_cell(job.get("job_url")),
                description=description,
                company_industry=_str_cell(job.get("company_industry")),
                job_level=_str_cell(job.get("job_level")),
                skills=_str_cell(job.get("skills")),
                experience_range=_str_cell(job.get("experience_range")),
                company_rating=_float_cell(job.get("company_rating")),
            )
        )
    return listings


def supported_sites() -> dict[str, str]:
    """Job boards accepted by jobspy_search_jobs."""
    return dict(SITES_INFO)


def supported_countries() -> dict[str, str]:
    """Country identifiers accepted by country_indeed."""
    countries: dict[str, str] = {}
    for country in Country:
        countries[country.name] = str(country.value[0])
    return dict(sorted(countries.items()))


def search_guide_text() -> str:
    """Search tips for the jobspy_search_guide prompt."""
    return SEARCH_GUIDE


def http_transport_security(
    host: str | None = None, port: int | None = None
) -> TransportSecuritySettings:
    """DNS-rebinding protection for Streamable HTTP."""
    host = host if host is not None else os.getenv("HOST", "127.0.0.1")
    port = port if port is not None else int(os.getenv("PORT", "8000"))

    allowed_hosts = [
        "127.0.0.1",
        "127.0.0.1:*",
        f"127.0.0.1:{port}",
        "localhost",
        "localhost:*",
        f"localhost:{port}",
        "[::1]",
        "[::1]:*",
        f"[::1]:{port}",
    ]
    if host not in {"127.0.0.1", "localhost", "::1", "0.0.0.0", "::"}:
        allowed_hosts.extend([host, f"{host}:*", f"{host}:{port}"])
    for item in os.getenv("MCP_ALLOWED_HOSTS", "").split(","):
        item = item.strip()
        if item:
            allowed_hosts.append(item)

    allowed_origins = [
        "http://127.0.0.1:*",
        "http://localhost:*",
        "https://127.0.0.1:*",
        "https://localhost:*",
    ]
    for item in os.getenv("MCP_ALLOWED_ORIGINS", "").split(","):
        item = item.strip()
        if item:
            allowed_origins.append(item)

    return TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=allowed_hosts,
        allowed_origins=allowed_origins,
    )


def streamable_http_kwargs(
    host: str | None = None, port: int | None = None
) -> dict:
    """Kwargs for run() / streamable_http_app()."""
    return {
        **STATELESS_HTTP_KWARGS,
        "transport_security": http_transport_security(host, port),
    }


@mcp.tool(
    name="jobspy_search_jobs",
    title="Search jobs",
    annotations=ToolAnnotations(
        read_only_hint=True,
        destructive_hint=False,
        idempotent_hint=True,
        open_world_hint=True,
    ),
)
async def jobspy_search_jobs(
    search_term: Annotated[
        str,
        Field(
            min_length=1,
            max_length=200,
            description="Job keywords, e.g. 'software engineer' or 'data scientist'.",
        ),
    ],
    location: Annotated[
        Optional[str],
        Field(default=None, description="City, region, or 'Remote'."),
    ] = None,
    site_name: Annotated[
        Optional[list[JobSite]],
        Field(
            default=None,
            description=(
                "Job boards to search. Default: indeed, linkedin, zip_recruiter, google. "
                "Read jobspy://sites for the full list."
            ),
        ),
    ] = None,
    results_wanted: Annotated[
        int,
        Field(
            default=15,
            ge=1,
            le=100,
            description="Number of jobs to return (1-100). Start with 10-20.",
        ),
    ] = 15,
    job_type: Annotated[
        Optional[JobType],
        Field(
            default=None,
            description="Employment type: fulltime, parttime, internship, or contract.",
        ),
    ] = None,
    is_remote: Annotated[
        bool,
        Field(default=False, description="If true, only return remote jobs."),
    ] = False,
    hours_old: Annotated[
        Optional[int],
        Field(
            default=None,
            ge=1,
            description="Only jobs posted in the last N hours (e.g. 24, 48, 72).",
        ),
    ] = None,
    distance: Annotated[
        int,
        Field(
            default=50,
            ge=1,
            le=100,
            description="Search radius in miles from location.",
        ),
    ] = 50,
    easy_apply: Annotated[
        bool,
        Field(default=False, description="If true, only jobs with easy apply."),
    ] = False,
    country_indeed: Annotated[
        str,
        Field(
            default="usa",
            description=(
                "Country for Indeed/Glassdoor. Use identifiers from jobspy://countries."
            ),
        ),
    ] = "usa",
    linkedin_fetch_description: Annotated[
        bool,
        Field(
            default=False,
            description="Fetch full LinkedIn descriptions (slower; use only when needed).",
        ),
    ] = False,
    offset: Annotated[
        int,
        Field(
            default=0,
            ge=0,
            description="Results to skip. Use next_offset from the previous response.",
        ),
    ] = 0,
    ctx: Context | None = None,
) -> JobSearchResult:
    """Search LinkedIn, Indeed, Glassdoor, ZipRecruiter, Google Jobs, Bayt, Naukri, and BDJobs.

    Returns structured listings plus pagination (has_more, next_offset).
    This tool only searches; it does not apply to jobs.
    """
    sites: list[JobSite] = site_name or list(DEFAULT_SITES)
    _validate_search_args(
        results_wanted=results_wanted,
        distance=distance,
        offset=offset,
        hours_old=hours_old,
        site_name=list(sites) if site_name else None,
    )
    logger.info("Starting job search for: %s", search_term)

    if ctx is not None:
        await ctx.report_progress(0, 100, message="Starting job search")

    try:
        jobs_df = await asyncio.to_thread(
            scrape_jobs,
            site_name=list(sites),
            search_term=search_term,
            location=location,
            results_wanted=results_wanted,
            job_type=job_type,
            is_remote=is_remote,
            hours_old=hours_old,
            distance=distance,
            easy_apply=easy_apply,
            country_indeed=country_indeed,
            linkedin_fetch_description=linkedin_fetch_description,
            offset=offset,
            verbose=0,
            description_format="markdown",
        )
    except Exception as exc:
        logger.error("Job scrape failed: %s", exc)
        raise RuntimeError(
            "Job search failed. Try fewer sites (indeed, zip_recruiter), "
            "a smaller results_wanted, or omit linkedin if you are being rate-limited."
        ) from exc

    if ctx is not None:
        await ctx.report_progress(80, 100, message="Formatting results")

    jobs = jobs_from_dataframe(jobs_df) if not jobs_df.empty else []
    count = len(jobs)
    has_more = count >= results_wanted
    next_offset = offset + count if has_more else None

    if count == 0:
        message = (
            f"No jobs found for {search_term!r}"
            + (f" in {location}" if location else "")
            + ". Try a broader term, different sites, or another country_indeed."
        )
    else:
        message = f"Found {count} jobs for {search_term!r}"
        if location:
            message += f" in {location}"
        if has_more:
            message += f". More results available at offset {next_offset}."

    logger.info("Found %s jobs for %r", count, search_term)
    if ctx is not None:
        await ctx.report_progress(100, 100, message="Done")

    return JobSearchResult(
        search_term=search_term,
        location=location,
        sites_searched=list(sites),
        count=count,
        offset=offset,
        has_more=has_more,
        next_offset=next_offset,
        jobs=jobs,
        message=message,
    )


@mcp.resource("jobspy://sites")
def jobspy_sites() -> str:
    """Supported job boards for the site_name argument of jobspy_search_jobs."""
    return json.dumps(
        {
            "default": list(DEFAULT_SITES),
            "sites": [
                {"id": site_id, "description": description}
                for site_id, description in SITES_INFO.items()
            ],
        },
        indent=2,
    )


@mcp.resource("jobspy://countries")
def jobspy_countries() -> str:
    """Country identifiers for the country_indeed argument of jobspy_search_jobs."""
    return json.dumps(
        {
            "note": "Pass the country name or any listed alias as country_indeed.",
            "popular": [
                "usa",
                "uk",
                "canada",
                "australia",
                "germany",
                "france",
                "india",
                "singapore",
            ],
            "countries": supported_countries(),
        },
        indent=2,
    )


@mcp.prompt(title="JobSpy search guide")
def jobspy_search_guide() -> str:
    """Tips for effective JobSpy searches (sites, filters, pagination)."""
    return search_guide_text()


def create_app():
    """Return the ASGI app for Stateless Streamable HTTP (uvicorn / multi-worker)."""
    return mcp.streamable_http_app(**streamable_http_kwargs())


# Lazy ASGI entrypoint: uvicorn jobspy_mcp_server.server:app --workers 4
_app = None


def __getattr__(name: str):
    """Lazy ASGI app so stdio imports do not require HTTP initialization."""
    global _app
    if name == "app":
        if _app is None:
            _app = create_app()
        return _app
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


def main() -> None:
    """Run the JobSpy MCP server (stdio or Stateless Streamable HTTP)."""
    parser = argparse.ArgumentParser(description="JobSpy MCP Server")
    parser.add_argument(
        "--transport",
        choices=["stdio", "streamable-http", "http"],
        default=os.getenv("MCP_TRANSPORT", "stdio"),
        help="MCP transport (default: stdio; use streamable-http for remote/stateless)",
    )
    parser.add_argument(
        "--host",
        default=os.getenv("HOST", "127.0.0.1"),
        help="Host for Streamable HTTP (default: 127.0.0.1; use 0.0.0.0 in Docker)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.getenv("PORT", "8000")),
        help="Port for Streamable HTTP (default: 8000)",
    )
    args = parser.parse_args()

    transport = "streamable-http" if args.transport == "http" else args.transport

    logger.info(
        "Starting JobSpy MCP Server (transport=%s, stateless_http=%s, json_response=%s)...",
        transport,
        STATELESS_HTTP_KWARGS["stateless_http"],
        STATELESS_HTTP_KWARGS["json_response"],
    )

    try:
        if transport == "stdio":
            mcp.run(transport="stdio")
        else:
            mcp.run(
                transport="streamable-http",
                host=args.host,
                port=args.port,
                **streamable_http_kwargs(args.host, args.port),
            )
    except KeyboardInterrupt:
        logger.info("Server stopped by user")
    except Exception as e:
        logger.error("Server error: %s", e)
        raise


if __name__ == "__main__":
    main()
