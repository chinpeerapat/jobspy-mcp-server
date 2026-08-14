# JobSpy MCP Server — Cloudflare Worker

Hosted, stateless MCP server for the same `search_jobs` tool surface as the Python package. python-jobspy cannot run on Workers (`tls-client` is a native binary, and job boards block most datacenter IPs), so this Worker talks to HTTP APIs instead.

MCP endpoint: `/mcp` (Streamable HTTP, sessionless).

## Boards

| Site | Auth | Notes |
|---|---|---|
| `indeed` (default) | none | Same GraphQL API python-jobspy uses. Sometimes blocked from Cloudflare IPs. |
| `remotive` | none | Remote jobs, public API. Most reliable hosted source. |
| `arbeitnow` | none | EU/international public API. |
| `remoteok` | none | Remote jobs, public API. |
| `usajobs` | `USAJOBS_API_KEY` | US federal roles only. |
| `adzuna` | `ADZUNA_APP_ID` + `ADZUNA_APP_KEY` | Official search API, many countries. |

LinkedIn, Glassdoor, ZipRecruiter, Bayt, Naukri, and BDJobs still need the [local Python server](../README.md).

## Setup

Requires Node 20+ and a Cloudflare account.

```bash
cd worker
npm install
cp .dev.vars.example .dev.vars   # optional secrets
npm start                        # http://127.0.0.1:8787/mcp
```

### Test with MCP Inspector

```bash
npx @modelcontextprotocol/inspector@latest
# URL: http://127.0.0.1:8787/mcp
```

### Deploy

```bash
npx wrangler deploy
# → https://jobspy-mcp-server.<account>.workers.dev/mcp
```

Optional secrets (same names as `.dev.vars`):

```bash
npx wrangler secret put JOBSPY_HTTP_TOKEN    # require Authorization: Bearer …
npx wrangler secret put USAJOBS_API_KEY
npx wrangler secret put USAJOBS_EMAIL
npx wrangler secret put ADZUNA_APP_ID
npx wrangler secret put ADZUNA_APP_KEY
```

## Connect a client

**Claude Desktop / Cursor** (`claude_desktop_config.json` / Cursor MCP settings):

```json
{
  "mcpServers": {
    "jobspy": {
      "command": "npx",
      "args": ["mcp-remote", "https://jobspy-mcp-server.<account>.workers.dev/mcp"]
    }
  }
}
```

If you set `JOBSPY_HTTP_TOKEN`, pass it as a header through your client's remote MCP config (or `mcp-remote`'s header flags).

Remote clients that speak Streamable HTTP can use the URL directly: `https://jobspy-mcp-server.<account>.workers.dev/mcp`.

## What it exposes

Same as the Python server: tool `search_jobs`, resources `jobspy://sites` and `jobspy://countries`, prompt `job-search`.

`search_jobs` is read-only, paginates with `offset`/`next_offset`, caps at 50 results per site and 60 total, and truncates descriptions at 1,500 characters.

## Tests

```bash
npm test
```

Scrapers are mocked; no live job-board calls.
