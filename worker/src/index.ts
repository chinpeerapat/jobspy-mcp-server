import { createMcpHandler } from "@modelcontextprotocol/server";
import { createJobSpyServer } from "./server.js";
import type { Env } from "./types.js";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Expose-Headers": "mcp-session-id, mcp-protocol-version",
  "Access-Control-Max-Age": "86400",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function unauthorized(): Response {
  return withCors(
    new Response("Unauthorized", {
      status: 401,
      headers: { "WWW-Authenticate": "Bearer" },
    }),
  );
}

function checkBearer(request: Request, env: Env): boolean {
  const token = env.JOBSPY_HTTP_TOKEN;
  if (!token) return true;
  const header = request.headers.get("Authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1] === token;
}

const LANDING = `JobSpy MCP Server (Cloudflare Workers)

MCP endpoint:  POST/GET /mcp
Local Python:  linkedin, glassdoor, zip_recruiter, bayt, naukri, bdjobs
Hosted boards: indeed, remotive, arbeitnow, remoteok
Optional:      usajobs (USAJOBS_API_KEY), adzuna (ADZUNA_APP_ID + ADZUNA_APP_KEY)

Claude Desktop / Cursor (via mcp-remote):
  npx mcp-remote https://<this-worker>/mcp
`;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === "/" || url.pathname === "") {
      return withCors(
        new Response(LANDING, {
          status: 200,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        }),
      );
    }

    if (url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) {
      if (!checkBearer(request, env)) return unauthorized();
      const handler = createMcpHandler(() => createJobSpyServer(env));
      return withCors(await handler.fetch(request));
    }

    return withCors(new Response("Not found", { status: 404 }));
  },
} satisfies ExportedHandler<Env>;
