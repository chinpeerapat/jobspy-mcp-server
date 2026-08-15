# Privacy policy — JobSpy MCP Server

Last updated: 15 August 2026

JobSpy is a **local** MCP server. It runs on your computer. The authors of this package do not operate a backend that receives your searches, listings, or configuration.

## What the server does

When you (or Claude) call `search_jobs`, the process on your machine requests public job listings from the job boards you selected — for example LinkedIn, Indeed, Glassdoor, ZipRecruiter, Google Jobs, Bayt, Naukri, or BDJobs. Those sites see a scrape from your IP address (or from a proxy you configured).

The tool is read-only. It does not create accounts, apply to jobs, or store searches on any server we control.

## Data that stays on your machine

- Install-time settings (optional proxies, optional CA certificate path) are stored by the MCP host (for example Claude Desktop). Sensitive fields are marked so the host can keep them in the OS keychain.
- Scraped listings are returned to the host as tool results and may appear in your chat transcript.

## Data sent to third parties

- **Job boards you query:** search keywords, location, and the other filters you pass to `search_jobs`.
- **Optional proxies you configure:** traffic is sent through those proxies; the proxy operator can see that traffic.
- **Package install (UV runtime):** the host may download Python and Python packages (including `python-jobspy` from GitHub) when the bundle is first installed or updated.

This project does not use analytics, crash reporting, or advertising SDKs.

## What we do not collect

We do not receive your search terms, job results, resume, account credentials, or proxy URLs. There is no JobSpy cloud account.

## Contact

Questions or concerns: [open an issue](https://github.com/chinpeerapat/jobspy-mcp-server/issues).
