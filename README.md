# JobSpy MCP Server

A modern MCP (Model Context Protocol) server that provides job scraping capabilities using the JobSpy library. Supports **Stateless Streamable HTTP** for remote/multi-worker deploys and **stdio** for local clients like Claude Desktop.

## 🚀 Features

- **Multi-site job scraping**: Search across 8 major job boards (LinkedIn, Indeed, Glassdoor, ZipRecruiter, Google Jobs, Bayt, Naukri, BDJobs)
- **Advanced filtering**: Filter by job type, location, posting date, remote work, salary range, and more
- **Stateless Streamable HTTP**: No server-side sessions — safe for multi-worker and load-balanced deploys (`stateless_http` + JSON responses)
- **stdio for local clients**: Claude Desktop and other local hosts still work over stdio
- **Structured results**: Job listings returned as JSON (`structuredContent`) with pagination (`has_more`, `next_offset`)
- **MCP 2026-07-28**: Built with Python SDK v2 (`MCPServer`), sessionless Streamable HTTP, cacheable catalogs
- **Error handling**: Tool failures set `isError` so clients can retry
- **One search tool**: Sites and countries are resources; search tips are a prompt

## 📦 Installation

### Prerequisites
- Python 3.10 or higher
- uv (recommended) or pip

### Quick Install
```bash
# Clone or download the project
cd jobspy-mcp-server

# Install with uv (recommended)
uv sync

# Or install with pip
pip install -e .
```

### Install Dependencies Manually
```bash
pip install "mcp[cli]>=2.0.0" python-jobspy>=1.1.82 pandas>=2.1.0 pydantic>=2.0.0 "uvicorn[standard]>=0.30.0"
```

## 🔧 Usage

### Local (stdio) — Claude Desktop
```bash
# Default transport is stdio
uv run jobspy-mcp-server

# Or
uv run python -m jobspy_mcp_server
```

### Remote (Stateless Streamable HTTP)
```bash
# Direct
uv run jobspy-mcp-server --transport streamable-http --host 127.0.0.1 --port 8000

# Bind all interfaces (Docker / LAN). Set MCP_ALLOWED_HOSTS for the public hostname.
uv run jobspy-mcp-server --transport streamable-http --host 0.0.0.0 --port 8000

# Or via env
MCP_TRANSPORT=streamable-http HOST=127.0.0.1 PORT=8000 uv run jobspy-mcp-server

# Multi-worker (requires stateless mode — already enabled)
uvicorn jobspy_mcp_server.server:app --host 0.0.0.0 --port 8000 --workers 4
```

MCP endpoint: `http://localhost:8000/mcp`

### Docker
```bash
docker build -t jobspy-mcp-server .
docker run --rm -p 8000:8000 jobspy-mcp-server
```

### Install in Claude Desktop
Add to your Claude Desktop configuration file:

**macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
**Windows**: `%APPDATA%/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "jobspy": {
      "command": "uv",
      "args": ["run", "jobspy-mcp-server"]
    }
  }
}
```

Alternative configuration (if installed globally):
```json
{
  "mcpServers": {
    "jobspy": {
      "command": "jobspy-mcp-server"
    }
  }
}
```

Alternative configuration (direct Python execution):
```json
{
  "mcpServers": {
    "jobspy": {
      "command": "python",
      "args": ["-m", "jobspy_mcp_server"]
    }
  }
}
```

For a remote Stateless HTTP server, point your MCP client at:
`http://<host>:8000/mcp`
## Tools, resources, and prompts

### Tool: `jobspy_search_jobs`
Search across LinkedIn, Indeed, Glassdoor, ZipRecruiter, Google Jobs, Bayt, Naukri, and BDJobs.
Returns structured listings plus `has_more` / `next_offset` for pagination.

**Parameters:**
- `search_term` (required): Job keywords (e.g., "software engineer", "data scientist")
- `location`: Job location (e.g., "San Francisco, CA", "Remote")
- `site_name`: List of job boards (default: ["indeed", "linkedin", "zip_recruiter", "google"])
- `results_wanted`: Number of results (1-100, default: 15)
- `job_type`: Employment type ("fulltime", "parttime", "internship", "contract")
- `is_remote`: Filter remote jobs only (default: false)
- `hours_old`: Filter by posting recency in hours
- `distance`: Search radius in miles (1-100, default: 50)
- `easy_apply`: Filter jobs with easy apply (default: false)
- `country_indeed`: Country for Indeed/Glassdoor (default: "usa")
- `linkedin_fetch_description`: Get full LinkedIn descriptions (slower, default: false)
- `offset`: Pagination offset (default: 0). Pass `next_offset` from the previous result.

### Resource: `jobspy://countries`
JSON list of country identifiers for `country_indeed`.

### Resource: `jobspy://sites`
JSON list of supported job boards for `site_name`.

### Prompt: `jobspy_search_guide`
Search tips (site choice, filters, pagination).

## 💡 Example Queries

Ask Claude:

> "Find me 25 remote Python developer jobs from Indeed and LinkedIn"

> "Search for data scientist positions in San Francisco posted in the last 48 hours"

> "Look for entry-level marketing jobs in New York with easy apply options"

> "Show me all supported job sites and their descriptions"

> "Give me tips for searching software engineering jobs effectively"

## 🌍 Supported Job Boards

- **LinkedIn**: Professional networking platform (rate limited)  
- **Indeed**: Largest job search engine (most reliable)
- **Glassdoor**: Jobs with company reviews and salaries
- **ZipRecruiter**: Job matching for US/Canada
- **Google Jobs**: Aggregated job listings  
- **Bayt**: Middle East job portal
- **Naukri**: India's leading job portal
- **BDJobs**: Bangladesh job portal

## 🌎 Supported Countries

The server supports 50+ countries including:
- USA, Canada, UK, Australia
- Germany, France, Spain, Italy
- India, Singapore, Japan, South Korea
- And many more...

Read the `jobspy://countries` resource for the complete list.

## 🚨 Rate Limiting & Best Practices

- **LinkedIn**: Most restrictive, use sparingly
- **Indeed**: Most reliable, good for large searches
- **Start small**: Begin with 10-15 results
- **Use filtering**: Leverage job_type, hours_old, is_remote filters
- **Be specific**: Use targeted search terms for better results

## 🔍 Advanced Search Examples

### Remote Software Jobs
```json
{
  "search_term": "software engineer",
  "location": "Remote", 
  "is_remote": true,
  "site_name": ["indeed", "zip_recruiter"],
  "results_wanted": 20
}
```

### Recent Data Science Jobs
```json
{
  "search_term": "data scientist",
  "location": "San Francisco, CA",
  "hours_old": 48,
  "site_name": ["linkedin", "glassdoor"],
  "linkedin_fetch_description": true
}
```

### Entry Level Positions
```json
{
  "search_term": "junior developer",
  "job_type": "fulltime",
  "easy_apply": true,
  "site_name": ["indeed", "zip_recruiter"],
  "results_wanted": 30
}
```

## 🧪 Testing

Run the test suite:
```bash
# With uv
uv run pytest

# With pip
pip install pytest
pytest

# Run specific tests
uv run pytest test/test_jobspy_mcp.py -v

# Run integration tests only
uv run pytest test/test_jobspy_mcp.py::TestJobSpyIntegration -v
```

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests if applicable
5. Submit a pull request

## 📄 License

This project is licensed under the MIT License - see the LICENSE file for details.

## 🔧 Troubleshooting

### Common Issues

**"Module not found" errors**
- Ensure all dependencies are installed: `uv sync` or `pip install -e .`

**"No results found"**
- Try broader search terms
- Check different job boards
- Verify location spelling

**Rate limiting/blocking**
- Reduce `results_wanted` parameter
- Use different job boards (avoid LinkedIn for large searches)
- Add delays between searches

**Claude Desktop not detecting tools**
- Verify configuration file path and JSON syntax
- Restart Claude Desktop after configuration changes
- Check server logs for errors

### Getting Help

1. Use the `jobspy_search_guide` prompt
2. Review the example queries above
3. Start with small searches and expand gradually
4. Read `jobspy://sites` if a board name is rejected

## 🚀 Quick Start

1. Install: `uv sync`
2. Local: `uv run jobspy-mcp-server` (stdio)
3. Remote: `uv run jobspy-mcp-server --transport streamable-http`
4. Configure Claude Desktop (stdio) or point an MCP client at `http://localhost:8000/mcp`
5. Ask: "Find me remote Python jobs using JobSpy"

Happy job hunting! 🎯
