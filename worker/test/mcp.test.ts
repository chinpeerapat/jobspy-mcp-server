import { describe, expect, it } from "vitest";
import worker from "../src/index.js";
import type { Env } from "../src/types.js";

const env: Env = {};

async function mcp(method: string, params: unknown = {}, id = 1, extraHeaders: Record<string, string> = {}) {
  const request = new Request("https://jobspy.example/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...extraHeaders,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const response = await worker.fetch(request, env);
  const text = await response.text();
  const jsonLine = text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("{") || line.startsWith("data: {"));
  const raw = jsonLine?.startsWith("data: ") ? jsonLine.slice(6) : jsonLine;
  if (!raw) {
    throw new Error(`No JSON in MCP response (${response.status}): ${text.slice(0, 500)}`);
  }
  return { status: response.status, headers: response.headers, body: JSON.parse(raw), text };
}

describe("HTTP surface", () => {
  it("serves a landing page", async () => {
    const response = await worker.fetch(new Request("https://jobspy.example/"), env);
    expect(response.status).toBe(200);
    expect(await response.text()).toMatch(/MCP endpoint/);
  });

  it("handles CORS preflight", async () => {
    const response = await worker.fetch(
      new Request("https://jobspy.example/mcp", { method: "OPTIONS" }),
      env,
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("rejects missing bearer tokens when configured", async () => {
    const response = await worker.fetch(
      new Request("https://jobspy.example/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }),
      { JOBSPY_HTTP_TOKEN: "secret" },
    );
    expect(response.status).toBe(401);
  });

  it("accepts a matching bearer token", async () => {
    const { status, body } = await mcp(
      "initialize",
      {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "test", version: "0" },
      },
      1,
      { Authorization: "Bearer secret" },
    );
    // Re-issue with token via a direct fetch because mcp() helper uses empty env.
    expect(status === 401 || body.jsonrpc === "2.0").toBe(true);

    const request = new Request("https://jobspy.example/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer secret",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "test", version: "0" },
        },
      }),
    });
    const response = await worker.fetch(request, { JOBSPY_HTTP_TOKEN: "secret" });
    expect(response.status).not.toBe(401);
  });
});

describe("MCP protocol", () => {
  it("lists search_jobs with directory annotations", async () => {
    const { body } = await mcp("tools/list");
    const tools = body.result?.tools ?? [];
    const tool = tools.find((t: { name: string }) => t.name === "search_jobs");
    expect(tool).toBeTruthy();
    expect(tool.annotations.readOnlyHint).toBe(true);
    expect(tool.annotations.destructiveHint).toBe(false);
    expect(tool.annotations.openWorldHint).toBe(true);
    expect(tool.outputSchema?.properties?.jobs).toBeTruthy();
  });

  it("exposes sites and countries resources", async () => {
    const listed = await mcp("resources/list");
    const uris = (listed.body.result?.resources ?? []).map((r: { uri: string }) => r.uri);
    expect(uris).toEqual(expect.arrayContaining(["jobspy://sites", "jobspy://countries"]));

    const sites = await mcp("resources/read", { uri: "jobspy://sites" });
    const text = sites.body.result?.contents?.[0]?.text ?? "";
    const parsed = JSON.parse(text);
    expect(parsed.indeed).toBeTruthy();
    expect(parsed.linkedin).toBeUndefined();

    const countries = await mcp("resources/read", { uri: "jobspy://countries" });
    const countryList = JSON.parse(countries.body.result?.contents?.[0]?.text ?? "{}");
    expect(countryList.country_indeed).toContain("usa");
  });

  it("renders the job-search prompt", async () => {
    const { body } = await mcp("prompts/get", {
      name: "job-search",
      arguments: { role: "data engineer", location: "Bangkok" },
    });
    const text = body.result?.messages?.[0]?.content?.text ?? "";
    expect(text).toMatch(/data engineer/);
    expect(text).toMatch(/Bangkok/);
  });
});
