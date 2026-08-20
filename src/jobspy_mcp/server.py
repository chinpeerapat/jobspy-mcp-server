"""JobSpy MCP server built on FastMCP 4 (MCP spec 2026-07-28).

Exposes one search tool, two static resources (sites, countries), and a
job-search prompt. Runs on stdio by default; pass --http for Streamable HTTP.
HTTP is sessionless by default so any worker can handle any request.

Environment variables:
    JOBSPY_PROXIES     Comma-separated proxy list passed to JobSpy.
    JOBSPY_CA_CERT     Path to a CA certificate bundle for proxied HTTPS.
    JOBSPY_HTTP_TOKEN  If set, HTTP mode requires this bearer token.
"""

from __future__ import annotations

import argparse
import json
import os
import time
from pathlib import Path
from typing import Annotated, Literal

import anyio
from fastmcp import Context, FastMCP
from fastmcp.exceptions import ToolError
from fastmcp.tools import ToolResult
from jobspy import scrape_jobs
from jobspy.model import Country
from mcp.types import TextContent, ToolAnnotations
from pydantic import BaseModel, Field

from .formatting import jobs_to_records

SiteName = Literal[
    "linkedin",
    "indeed",
    "zip_recruiter",
    "glassdoor",
    "google",
    "bayt",
    "naukri",
    "bdjobs",
]

JobTypeName = Literal["fulltime", "parttime", "contract", "temporary", "internship"]

MAX_RESULTS = 50
MAX_TOTAL_RESULTS = 60
SCRAPE_TIMEOUT_SECONDS = 120.0
HEARTBEAT_INTERVAL_SECONDS = 5.0


class JobRecord(BaseModel):
    """Compact job posting record."""

    id: str | None = None
    site: str | None = None
    title: str | None = None
    company: str | None = None
    location: str | None = None
    date_posted: str | None = None
    job_type: str | None = None
    is_remote: bool | None = None
    job_url: str | None = None
    salary: str | None = Field(None, description="Formatted as 'CUR min-max interval'.")
    description: str | None = Field(None, description="Truncated markdown; only when requested.")
    job_url_direct: str | None = Field(None, description="Direct employer link, when known.")
    company_url: str | None = None
    emails: str | None = None


class SearchJobsResult(BaseModel):
    """Structured output of the search_jobs tool."""

    count: int = Field(description="Number of jobs returned in this response.")
    offset: int = Field(description="Per-site offset that was applied to this search.")
    results_per_site: int = Field(description="Results requested from each site.")
    sites_queried: list[str]
    truncated: bool = Field(description="True if results were cut to the total cap.")
    next_offset: int | None = Field(None, description="Per-site offset for the next page.")
    note: str | None = None
    jobs: list[JobRecord]


mcp = FastMCP(
    name="JobSpy",
    instructions=(
        "Scrapes live job postings from major job boards via python-jobspy. "
        "Use the search_jobs tool for queries. Board capabilities and supported "
        "Indeed/Glassdoor countries are documented in the jobspy://sites and "
        "jobspy://countries resources."
    ),
    cache_ttl=300,
    cache_scope="public",
)


def _proxies_from_env() -> list[str] | None:
    raw = os.environ.get("JOBSPY_PROXIES", "")
    proxies = [p.strip() for p in raw.split(",") if p.strip()]
    return proxies or None


def _ca_cert_from_env() -> str | None:
    raw = (os.environ.get("JOBSPY_CA_CERT") or "").strip()
    if not raw:
        return None
    path = Path(raw).expanduser()
    if not path.is_file():
        raise ToolError(
            "JOBSPY_CA_CERT is set but is not a readable file. "
            "Pick a CA bundle in the extension settings or clear the field."
        )
    return str(path)


def _validate_country(value: str) -> None:
    try:
        Country.from_string(value)
    except ValueError as exc:
        raise ToolError(
            f"Unknown country_indeed {value!r}. Use a supported country such as "
            "'usa', 'uk', or 'thailand' - the full list is in the "
            "jobspy://countries resource."
        ) from exc


@mcp.tool(
    annotations=ToolAnnotations(
        title="Search jobs",
        read_only_hint=True,
        destructive_hint=False,
        idempotent_hint=True,
        open_world_hint=True,
    ),
    output_schema=SearchJobsResult.model_json_schema(),
)
async def search_jobs(
    ctx: Context,
    search_term: Annotated[
        str,
        Field(
            min_length=1,
            description="Keywords for the job search, e.g. 'python developer'.",
        ),
    ],
    sites: Annotated[
        list[SiteName],
        Field(
            min_length=1,
            description=(
                "Job boards to scrape. Fewer sites = faster. 'indeed' is the most "
                "reliable. 'google' also requires google_search_term. See the "
                "jobspy://sites resource for per-board capabilities."
            ),
        ),
    ] = ["indeed"],
    location: Annotated[
        str | None,
        Field(description="City/state/country, e.g. 'San Francisco, CA' or 'Singapore'."),
    ] = None,
    results_wanted: Annotated[
        int,
        Field(
            ge=1,
            le=MAX_RESULTS,
            description=(
                f"Results per site (total response capped at {MAX_TOTAL_RESULTS}). "
                "Keep small for speed."
            ),
        ),
    ] = 15,
    job_type: Annotated[
        JobTypeName | None, Field(description="Filter by employment type.")
    ] = None,
    is_remote: Annotated[bool, Field(description="Only remote jobs.")] = False,
    hours_old: Annotated[
        int | None,
        Field(ge=1, description="Only jobs posted within the last N hours, e.g. 72."),
    ] = None,
    distance: Annotated[
        int, Field(ge=0, description="Search radius in miles around the location.")
    ] = 50,
    offset: Annotated[
        int, Field(ge=0, description="Skip the first N results per site (pagination).")
    ] = 0,
    country_indeed: Annotated[
        str,
        Field(
            description=(
                "Country for Indeed/Glassdoor searches, e.g. 'usa', 'uk', 'thailand'. "
                "Full list in the jobspy://countries resource."
            )
        ),
    ] = "usa",
    google_search_term: Annotated[
        str | None,
        Field(
            description=(
                "Full natural-language query for Google Jobs, e.g. "
                "'software engineer jobs near Austin, TX since yesterday'. "
                "Required when 'google' is in sites."
            )
        ),
    ] = None,
    include_description: Annotated[
        bool,
        Field(
            description=(
                "Include job descriptions (truncated to 1500 chars). Slower on "
                "LinkedIn (one extra request per job); off by default."
            )
        ),
    ] = False,
) -> ToolResult:
    """Search live job postings across job boards.

    Returns compact, point-in-time job records (title, company, location,
    salary, posted date, URL) scraped at call time. Use offset to page
    through more results (offset applies per site).

    Does NOT apply to jobs, fetch company reviews, or save searches/alerts -
    it only reads current public listings.
    """
    if not search_term.strip():
        raise ToolError("search_term must not be blank.")
    if "google" in sites and not google_search_term:
        raise ToolError(
            "Google Jobs requires google_search_term (a full natural-language "
            "query). Provide it or drop 'google' from sites."
        )
    _validate_country(country_indeed)

    await ctx.info(f"Scraping {', '.join(sites)} for {search_term!r}…")

    def _scrape():
        return scrape_jobs(
            site_name=list(sites),
            search_term=search_term,
            google_search_term=google_search_term,
            location=location,
            distance=distance,
            is_remote=is_remote,
            job_type=job_type,
            results_wanted=results_wanted,
            country_indeed=country_indeed,
            hours_old=hours_old,
            offset=offset,
            proxies=_proxies_from_env(),
            ca_cert=_ca_cert_from_env(),
            description_format="markdown",
            linkedin_fetch_description=include_description and "linkedin" in sites,
            verbose=0,
        )

    started = time.monotonic()
    jobs_df = None
    scrape_error: Exception | None = None

    with anyio.move_on_after(SCRAPE_TIMEOUT_SECONDS) as cancel_scope:
        async with anyio.create_task_group() as tg:

            async def _heartbeat() -> None:
                while True:
                    await anyio.sleep(HEARTBEAT_INTERVAL_SECONDS)
                    elapsed = int(time.monotonic() - started)
                    await ctx.report_progress(
                        progress=elapsed,
                        message=f"Still scraping {', '.join(sites)}… {elapsed}s elapsed",
                    )

            tg.start_soon(_heartbeat)
            try:
                jobs_df = await anyio.to_thread.run_sync(_scrape, abandon_on_cancel=True)
            except Exception as exc:  # jobspy raises plain Exceptions per scraper
                scrape_error = exc
            finally:
                tg.cancel_scope.cancel()

    if cancel_scope.cancelled_caught:
        raise ToolError(
            f"Scraping timed out after {int(SCRAPE_TIMEOUT_SECONDS)}s. Retry with "
            "fewer sites, a smaller results_wanted, or without include_description."
        )
    if scrape_error is not None:
        raise ToolError(
            f"Scraping failed: {scrape_error}. Job boards rate-limit aggressively - "
            "retry with fewer sites, fewer results_wanted, or a different board."
        ) from scrape_error

    if jobs_df is None or jobs_df.empty:
        records = []
        truncated = False
        note = (
            "No jobs found. Try broader search_term, more sites, a larger "
            "distance, or removing filters (hours_old, job_type, is_remote)."
        )
        text = note
    else:
        records = jobs_to_records(jobs_df, include_description=include_description)
        truncated = len(records) > MAX_TOTAL_RESULTS
        if truncated:
            total_scraped = len(records)
            records = records[:MAX_TOTAL_RESULTS]
            note = (
                f"Returned {MAX_TOTAL_RESULTS} of {total_scraped} scraped jobs "
                "(total cap). Narrow sites or filters, or page with offset."
            )
        else:
            note = None

    data = SearchJobsResult(
        count=len(records),
        offset=offset,
        results_per_site=results_wanted,
        sites_queried=list(sites),
        truncated=truncated,
        next_offset=offset + results_wanted if records else None,
        note=note,
        jobs=[JobRecord(**r) for r in records],
    ).model_dump(exclude_none=True)

    if records:
        text = json.dumps(data, indent=2, ensure_ascii=False)

    return ToolResult(
        content=[TextContent(type="text", text=text)],
        structured_content=data,
    )


@mcp.resource(
    "jobspy://sites",
    name="Supported job boards",
    description="Job boards JobSpy can scrape and their capabilities/quirks.",
    mime_type="application/json",
)
def sites_resource() -> str:
    sites_info = {
        "linkedin": {
            "notes": "Global. Rate-limits hardest; descriptions require an extra request per job.",
            "supports": ["hours_old", "is_remote", "job_type", "distance"],
        },
        "indeed": {
            "notes": "Most reliable board. Set country_indeed for non-US searches.",
            "supports": ["hours_old", "is_remote", "job_type", "distance", "country_indeed"],
        },
        "glassdoor": {
            "notes": "Uses country_indeed for country selection.",
            "supports": ["hours_old", "job_type", "distance", "country_indeed"],
        },
        "zip_recruiter": {
            "notes": "US/Canada only.",
            "supports": ["hours_old", "is_remote", "job_type", "distance"],
        },
        "google": {
            "notes": "Requires google_search_term (full natural-language query). Other filters are ignored.",
            "supports": ["google_search_term"],
        },
        "bayt": {"notes": "Middle East. Uses search_term only.", "supports": []},
        "naukri": {"notes": "India.", "supports": ["hours_old", "is_remote", "distance"]},
        "bdjobs": {"notes": "Bangladesh. Uses search_term only.", "supports": []},
    }
    return json.dumps(sites_info, indent=2)


@mcp.resource(
    "jobspy://countries",
    name="Supported countries",
    description="Valid country_indeed values for Indeed/Glassdoor searches.",
    mime_type="application/json",
)
def countries_resource() -> str:
    countries = sorted(
        c.value[0].split(",")[0]
        for c in Country
        if c not in (Country.US_CANADA, Country.WORLDWIDE)
    )
    return json.dumps({"country_indeed": countries}, indent=2)


@mcp.prompt(
    name="job-search",
    description="Run a thorough multi-board job search for a role.",
)
def job_search(role: str, location: str = "") -> str:
    where = f" in {location}" if location else " (remote)"
    return (
        f"Find current openings for '{role}'{where}. Use the search_jobs tool: "
        "start with indeed and linkedin, results_wanted=20, hours_old=168. "
        f"{'Set location and a sensible country_indeed. ' if location else 'Set is_remote=true. '}"
        "Then summarize the best matches in a table (title, company, location, "
        "salary, posted date) with links, grouped by fit. Flag postings that "
        "look like spam or staffing agencies."
    )


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="JobSpy MCP server")
    parser.add_argument(
        "--http",
        action="store_true",
        help="Serve streamable HTTP instead of stdio",
    )
    parser.add_argument(
        "--stateless",
        action="store_true",
        help=(
            "HTTP only: sessionless requests (MCP 2026-07-28 default). "
            "Safe with multiple workers or a load balancer. This is the HTTP default."
        ),
    )
    parser.add_argument(
        "--stateful",
        action="store_true",
        help=(
            "HTTP only: keep per-client sessions (legacy handshake-era clients). "
            "Requires sticky routing if you run more than one process."
        ),
    )
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args(argv)
    if args.stateless and args.stateful:
        parser.error("--stateless and --stateful cannot be used together")
    if args.stateless and not args.http:
        parser.error("--stateless requires --http")
    if args.stateful and not args.http:
        parser.error("--stateful requires --http")
    args.stateless_http = args.http and not args.stateful
    return args


def main() -> None:
    args = parse_args()

    if args.http:
        token = os.environ.get("JOBSPY_HTTP_TOKEN")
        if token:
            from fastmcp.server.auth import StaticTokenVerifier

            mcp.auth = StaticTokenVerifier(tokens={token: {"client_id": "jobspy"}})
        else:
            print(
                "Warning: HTTP mode without JOBSPY_HTTP_TOKEN - endpoint is "
                "unauthenticated. Do not expose beyond localhost.",
                flush=True,
            )
        mcp.run(
            transport="http",
            host=args.host,
            port=args.port,
            stateless_http=args.stateless_http,
            json_response=args.stateless_http,
        )
    else:
        mcp.run()


if __name__ == "__main__":
    main()
