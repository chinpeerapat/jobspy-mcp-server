# -------- JobSpy MCP Server Docker image ----------
# Build:   docker build -t jobspy-mcp-server .
# Run:     docker run --rm -p 8000:8000 jobspy-mcp-server
# MCP endpoint: http://localhost:8000/mcp (Stateless Streamable HTTP)

FROM python:3.11-slim

RUN pip install --no-cache-dir uv

WORKDIR /app

# Install from the frozen uv.lock (MCP SDK v2 / spec 2026-07-28)
COPY pyproject.toml uv.lock README.md LICENSE ./
COPY jobspy_mcp_server ./jobspy_mcp_server
RUN uv export --frozen --no-dev --no-hashes -o /tmp/requirements.txt \
    && uv pip install --system --no-cache -r /tmp/requirements.txt \
    && uv pip install --system --no-cache --no-deps .

ENV MCP_TRANSPORT=streamable-http
ENV HOST=0.0.0.0
ENV PORT=8000
ENV MCP_ALLOWED_HOSTS=localhost,localhost:*,127.0.0.1,127.0.0.1:*

EXPOSE 8000

CMD ["jobspy-mcp-server", "--transport", "streamable-http", "--host", "0.0.0.0", "--port", "8000"]
