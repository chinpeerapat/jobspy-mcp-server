import { afterEach, describe, expect, it, vi } from "vitest";
import { searchJobs } from "../src/search.js";
import type { Env, SearchParams } from "../src/types.js";

const env: Env = {};

function params(overrides: Partial<SearchParams> = {}): SearchParams {
  return {
    searchTerm: "python developer",
    sites: ["indeed"],
    resultsWanted: 15,
    isRemote: false,
    distance: 50,
    offset: 0,
    countryIndeed: "usa",
    includeDescription: false,
    ...overrides,
  };
}

function indeedPayload(jobs: { key: string; title: string; company: string }[]) {
  return {
    data: {
      jobSearch: {
        pageInfo: { nextCursor: null },
        results: jobs.map((j) => ({
          job: {
            key: j.key,
            title: j.title,
            datePublished: Date.now(),
            description: { html: "<p>Build things</p>" },
            location: {
              city: "San Francisco",
              admin1Code: "CA",
              countryCode: "US",
              formatted: { short: "San Francisco, CA", long: "San Francisco, CA" },
            },
            compensation: {
              baseSalary: { unitOfWork: "YEAR", range: { min: 150000, max: 190000 } },
              currencyCode: "USD",
            },
            attributes: [{ key: "CF3CP", label: "Full-time" }],
            employer: { name: j.company, relativeCompanyPageUrl: "/cmp/Acme" },
            recruit: { viewJobUrl: "https://acme.example/jobs/1" },
          },
        })),
      },
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("searchJobs validation", () => {
  it("rejects a blank search term", async () => {
    const result = await searchJobs(params({ searchTerm: "   " }), env);
    expect(result).toMatchObject({ error: expect.stringContaining("blank") });
  });

  it("rejects an unknown country", async () => {
    const result = await searchJobs(params({ countryIndeed: "narnia" }), env);
    expect(result).toMatchObject({ error: expect.stringContaining("jobspy://countries") });
  });
});

describe("searchJobs indeed", () => {
  it("maps GraphQL hits into compact records", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify(
            indeedPayload([
              { key: "abc", title: "Senior Python Developer", company: "Acme Corp" },
            ]),
          ),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const result = await searchJobs(params({ includeDescription: true }), env);
    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.count).toBe(1);
    expect(result.jobs[0].title).toBe("Senior Python Developer");
    expect(result.jobs[0].salary).toBe("USD 150,000-190,000 yearly");
    expect(result.jobs[0].job_url).toBe("https://www.indeed.com/viewjob?jk=abc");
    expect(result.jobs[0].description).toBe("Build things");
    expect(result.next_offset).toBe(15);
  });

  it("omits descriptions by default", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(JSON.stringify(indeedPayload([{ key: "1", title: "Dev", company: "X" }])), {
          status: 200,
        });
      }),
    );
    const result = await searchJobs(params(), env);
    if ("error" in result) throw new Error(result.error);
    expect(result.jobs[0].description).toBeUndefined();
  });

  it("pages with offset", async () => {
    const hits = Array.from({ length: 5 }, (_, i) => ({
      key: String(i),
      title: `Job ${i}`,
      company: "Acme",
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(indeedPayload(hits)), { status: 200 })),
    );
    const result = await searchJobs(params({ offset: 2, resultsWanted: 2 }), env);
    if ("error" in result) throw new Error(result.error);
    expect(result.jobs.map((j) => j.title)).toEqual(["Job 2", "Job 3"]);
    expect(result.offset).toBe(2);
    expect(result.next_offset).toBe(4);
  });

  it("returns a recoverable error when Indeed is blocked", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("blocked", { status: 403 })),
    );
    const result = await searchJobs(params(), env);
    expect("error" in result).toBe(true);
    if (!("error" in result)) return;
    expect(result.error).toMatch(/403|blocked|remotive/i);
  });
});

describe("searchJobs mixed sources", () => {
  it("keeps successful sites when another source fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("apis.indeed.com")) {
          return new Response("nope", { status: 429 });
        }
        if (url.includes("remotive.com")) {
          return new Response(
            JSON.stringify({
              jobs: [
                {
                  id: 9,
                  url: "https://remotive.com/jobs/9",
                  title: "Python Developer",
                  company_name: "Globex",
                  job_type: "full_time",
                  publication_date: new Date().toISOString(),
                  candidate_required_location: "Worldwide",
                  description: "<p>Remote python role</p>",
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response("not found", { status: 404 });
      }),
    );

    const result = await searchJobs(params({ sites: ["indeed", "remotive"] }), env);
    if ("error" in result) throw new Error(result.error);
    expect(result.count).toBe(1);
    expect(result.jobs[0].site).toBe("remotive");
    expect(result.note).toMatch(/indeed/i);
  });

  it("errors when usajobs is requested without a key", async () => {
    const result = await searchJobs(params({ sites: ["usajobs"] }), env);
    expect("error" in result).toBe(true);
    if (!("error" in result)) return;
    expect(result.error).toMatch(/USAJOBS_API_KEY/);
  });
});
