import { resolveCountry } from "./countries.js";
import { SourceError } from "./format.js";
import { SOURCES } from "./sources/index.js";
import {
  MAX_TOTAL_RESULTS,
  type Env,
  type SearchJobsResult,
  type SearchParams,
  type SiteName,
} from "./types.js";

export function validateSearch(params: SearchParams): string | null {
  if (!params.searchTerm.trim()) {
    return "search_term must not be blank.";
  }
  if (!params.sites.length) {
    return "sites must not be empty.";
  }
  if (!resolveCountry(params.countryIndeed)) {
    return `Unknown country_indeed ${JSON.stringify(params.countryIndeed)}. Use a supported country such as 'usa', 'uk', or 'thailand' — the full list is in the jobspy://countries resource.`;
  }
  return null;
}

export async function searchJobs(
  params: SearchParams,
  env: Env,
): Promise<SearchJobsResult | { error: string }> {
  const invalid = validateSearch(params);
  if (invalid) return { error: invalid };

  const settled = await Promise.allSettled(
    params.sites.map(async (site: SiteName) => {
      const jobs = await SOURCES[site].search(params, env);
      return { site, jobs };
    }),
  );

  const jobs = [];
  const failures: string[] = [];
  const succeeded: string[] = [];

  for (const [i, result] of settled.entries()) {
    const site = params.sites[i];
    if (result.status === "fulfilled") {
      succeeded.push(site);
      jobs.push(...result.value.jobs);
    } else {
      const reason = result.reason;
      const message =
        reason instanceof SourceError
          ? reason.message
          : reason instanceof Error
            ? reason.message
            : String(reason);
      failures.push(`${site}: ${message}`);
    }
  }

  if (!jobs.length && failures.length && !succeeded.length) {
    return {
      error: `Search failed: ${failures.join(" | ")}. Job boards rate-limit datacenter IPs — retry with remotive, arbeitnow, or remoteok, or run the local Python JobSpy server.`,
    };
  }

  const truncated = jobs.length > MAX_TOTAL_RESULTS;
  const sliced = truncated ? jobs.slice(0, MAX_TOTAL_RESULTS) : jobs;

  const notes: string[] = [];
  if (!sliced.length) {
    notes.push(
      "No jobs found. Try broader search_term, more sites, a larger distance, or removing filters (hours_old, job_type, is_remote).",
    );
  }
  if (truncated) {
    notes.push(
      `Returned ${MAX_TOTAL_RESULTS} of ${jobs.length} scraped jobs (total cap). Narrow sites or filters, or page with offset.`,
    );
  }
  if (failures.length) {
    notes.push(`Some sites failed (${failures.join(" | ")}).`);
  }

  return {
    count: sliced.length,
    offset: params.offset,
    results_per_site: params.resultsWanted,
    sites_queried: params.sites,
    truncated,
    next_offset: sliced.length ? params.offset + params.resultsWanted : null,
    note: notes.length ? notes.join(" ") : undefined,
    jobs: sliced,
  };
}
