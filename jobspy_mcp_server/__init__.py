"""JobSpy MCP Server package.

This package provides job scraping capabilities using the JobSpy library.
Uses Stateless Streamable HTTP for scalable MCP deployments.
"""

from .server import (
    VERSION,
    create_app,
    jobspy_search_jobs,
    main,
    search_guide_text,
    supported_countries,
    supported_sites,
)

__all__ = [
    "VERSION",
    "main",
    "create_app",
    "jobspy_search_jobs",
    "supported_countries",
    "supported_sites",
    "search_guide_text",
]
