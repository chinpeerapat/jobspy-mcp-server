# JobSpy MCP Server — HTTP transport
# Build:  docker build -t jobspy-mcp-server .
# Run:    docker run --rm -p 8000:8000 jobspy-mcp-server
# Note: job boards often block datacenter IPs; prefer running locally via stdio.

FROM python:3.11-slim

# git is needed to install python-jobspy from GitHub
RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir uv

WORKDIR /app

COPY pyproject.toml README.md LICENSE ./
COPY src ./src

RUN uv pip install --system --no-cache .

EXPOSE 8000
CMD ["jobspy-mcp-server", "--http", "--stateless", "--host", "0.0.0.0", "--port", "8000"]
