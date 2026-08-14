import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { countryIndeedValues } from "./countries.js";
import { searchJobs } from "./search.js";
import { SITES_INFO } from "./sources/index.js";
import {
  JOB_TYPE_NAMES,
  MAX_RESULTS,
  MAX_TOTAL_RESULTS,
  SITE_NAMES,
  type Env,
} from "./types.js";

const siteSchema = z.enum(SITE_NAMES);
const jobTypeSchema = z.enum(JOB_TYPE_NAMES);

const searchInput = z.object({
  search_term: z
    .string()
    .min(1)
    .describe("Keywords for the job search, e.g. 'python developer'."),
  sites: z
    .array(siteSchema)
    .min(1)
    .default(["indeed"])
    .describe(
      "Boards to query. Fewer sites = faster. 'indeed' is the most complete. 'remotive', 'arbeitnow', and 'remoteok' are the most reliable from Cloudflare. See jobspy://sites.",
    ),
  location: z
    .string()
    .optional()
    .describe("City/state/country, e.g. 'San Francisco, CA' or 'Singapore'."),
  results_wanted: z
    .number()
    .int()
    .min(1)
    .max(MAX_RESULTS)
    .default(15)
    .describe(
      `Results per site (total response capped at ${MAX_TOTAL_RESULTS}). Keep small for speed.`,
    ),
  job_type: jobTypeSchema.optional().describe("Filter by employment type."),
  is_remote: z.boolean().default(false).describe("Only remote jobs."),
  hours_old: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Only jobs posted within the last N hours, e.g. 72."),
  distance: z
    .number()
    .int()
    .min(0)
    .default(50)
    .describe("Search radius in miles around the location (Indeed/Adzuna)."),
  offset: z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe("Skip the first N results per site (pagination)."),
  country_indeed: z
    .string()
    .default("usa")
    .describe(
      "Country for Indeed/Adzuna searches, e.g. 'usa', 'uk', 'thailand'. Full list in jobspy://countries.",
    ),
  include_description: z
    .boolean()
    .default(false)
    .describe("Include job descriptions (truncated to 1500 chars). Off by default."),
});

const jobRecordSchema = z.object({
  id: z.string().nullable().optional(),
  site: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  company: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  date_posted: z.string().nullable().optional(),
  job_type: z.string().nullable().optional(),
  is_remote: z.boolean().nullable().optional(),
  job_url: z.string().nullable().optional(),
  salary: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  job_url_direct: z.string().nullable().optional(),
  company_url: z.string().nullable().optional(),
  emails: z.string().nullable().optional(),
});

const searchOutput = z.object({
  count: z.number(),
  offset: z.number(),
  results_per_site: z.number(),
  sites_queried: z.array(z.string()),
  truncated: z.boolean(),
  next_offset: z.number().nullable(),
  note: z.string().nullable().optional(),
  jobs: z.array(jobRecordSchema),
});

export function createJobSpyServer(env: Env): McpServer {
  const server = new McpServer(
    { name: "JobSpy", version: "2.1.0" },
    {
      instructions:
        "Searches live job postings. Use search_jobs. Board capabilities are in jobspy://sites; Indeed/Adzuna countries are in jobspy://countries. LinkedIn, Glassdoor, ZipRecruiter, Bayt, Naukri, and BDJobs are not available on this hosted Worker — use the local python-jobspy MCP server for those.",
    },
  );

  server.registerTool(
    "search_jobs",
    {
      title: "Search jobs",
      description:
        "Search live job postings across job boards. Returns compact, point-in-time records (title, company, location, salary, posted date, URL). Use offset to page (offset applies per site). Does NOT apply to jobs, fetch company reviews, or save searches/alerts — it only reads current public listings.",
      inputSchema: searchInput,
      outputSchema: searchOutput,
      annotations: {
        title: "Search jobs",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      const result = await searchJobs(
        {
          searchTerm: args.search_term,
          sites: args.sites,
          location: args.location,
          resultsWanted: args.results_wanted,
          jobType: args.job_type,
          isRemote: args.is_remote,
          hoursOld: args.hours_old,
          distance: args.distance,
          offset: args.offset,
          countryIndeed: args.country_indeed,
          includeDescription: args.include_description,
        },
        env,
      );

      if ("error" in result) {
        return {
          isError: true,
          content: [{ type: "text", text: result.error }],
        };
      }

      const text = result.jobs.length
        ? JSON.stringify(result, null, 2)
        : (result.note ?? "No jobs found.");
      return {
        content: [{ type: "text", text }],
        structuredContent: result,
      };
    },
  );

  server.registerResource(
    "sites",
    "jobspy://sites",
    {
      title: "Supported job boards",
      description: "Job boards this hosted server can query and their capabilities/quirks.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(SITES_INFO, null, 2),
        },
      ],
    }),
  );

  server.registerResource(
    "countries",
    "jobspy://countries",
    {
      title: "Supported countries",
      description: "Valid country_indeed values for Indeed/Adzuna searches.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify({ country_indeed: countryIndeedValues() }, null, 2),
        },
      ],
    }),
  );

  server.registerPrompt(
    "job-search",
    {
      title: "Job search",
      description: "Run a thorough multi-board job search for a role.",
      argsSchema: z.object({
        role: z.string().describe("Role or keywords to search for."),
        location: z.string().optional().describe("City, region, or country. Omit for remote."),
      }),
    },
    ({ role, location }) => {
      const where = location ? ` in ${location}` : " (remote)";
      const locLine = location
        ? "Set location and a sensible country_indeed. "
        : "Set is_remote=true. ";
      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text:
                `Find current openings for '${role}'${where}. Use the search_jobs tool: ` +
                "start with indeed and remotive, results_wanted=20, hours_old=168. " +
                locLine +
                "Then summarize the best matches in a table (title, company, location, " +
                "salary, posted date) with links, grouped by fit. Flag postings that " +
                "look like spam or staffing agencies.",
            },
          },
        ],
      };
    },
  );

  return server;
}
