import { resolveCountry } from "../countries.js";
import {
  compactJob,
  fetchJson,
  formatSalary,
  htmlToText,
  hoursAgo,
  parseIsoDate,
  SourceError,
  truncateDescription,
} from "../format.js";
import type { Env, JobRecord, JobSource, SearchParams } from "../types.js";

interface AdzunaJob {
  id?: string;
  title?: string;
  description?: string;
  created?: string;
  redirect_url?: string;
  company?: { display_name?: string };
  location?: { display_name?: string };
  salary_min?: number;
  salary_max?: number;
  contract_time?: string;
  contract_type?: string;
}

interface AdzunaResponse {
  results?: AdzunaJob[];
}

const JOB_TYPE_QUERY: Record<string, string> = {
  fulltime: "full_time",
  parttime: "part_time",
  contract: "contract",
  temporary: "temporary",
  internship: "internship",
};

function mapJobType(job: AdzunaJob): string | undefined {
  const t = `${job.contract_time ?? ""} ${job.contract_type ?? ""}`.toLowerCase();
  if (t.includes("full")) return "fulltime";
  if (t.includes("part")) return "parttime";
  if (t.includes("contract")) return "contract";
  if (t.includes("intern")) return "internship";
  if (t.includes("temp")) return "temporary";
  return undefined;
}

async function search(params: SearchParams, env: Env): Promise<JobRecord[]> {
  if (!env.ADZUNA_APP_ID || !env.ADZUNA_APP_KEY) {
    throw new SourceError(
      "adzuna",
      "adzuna requires ADZUNA_APP_ID and ADZUNA_APP_KEY. Register at https://developer.adzuna.com",
    );
  }
  const country = resolveCountry(params.countryIndeed);
  const adzunaCountry = country?.adzuna;
  if (!adzunaCountry) {
    throw new SourceError(
      "adzuna",
      `Adzuna has no country mapping for ${JSON.stringify(params.countryIndeed)}. Try usa, uk, canada, germany, india, …`,
    );
  }

  const page = Math.floor(params.offset / params.resultsWanted) + 1;
  const qs = new URLSearchParams({
    app_id: env.ADZUNA_APP_ID,
    app_key: env.ADZUNA_APP_KEY,
    what: params.searchTerm,
    results_per_page: String(params.resultsWanted),
    content_type: "json",
  });
  if (params.location) qs.set("where", params.location);
  if (params.distance) qs.set("distance", String(Math.round(params.distance * 1.60934))); // miles → km
  if (params.isRemote) qs.set("what", `${params.searchTerm} remote`);
  if (params.jobType && JOB_TYPE_QUERY[params.jobType]) {
    qs.set("full_time", params.jobType === "fulltime" ? "1" : "0");
    if (params.jobType === "parttime") qs.set("part_time", "1");
    if (params.jobType === "contract") qs.set("contract", "1");
  }

  const result = await fetchJson<AdzunaResponse>(
    `https://api.adzuna.com/v1/api/jobs/${adzunaCountry}/search/${page}?${qs}`,
  );
  if (!result.ok) {
    throw new SourceError("adzuna", `Adzuna HTTP ${result.status}: ${result.body}`);
  }

  const jobs: JobRecord[] = [];
  for (const job of result.data.results ?? []) {
    const datePosted = parseIsoDate(job.created);
    if (!hoursAgo(datePosted, params.hoursOld)) continue;
    const description = job.description ? htmlToText(job.description) : undefined;
    jobs.push(
      compactJob(
        {
          id: job.id ? `adzuna-${job.id}` : undefined,
          site: "adzuna",
          title: job.title,
          company: job.company?.display_name,
          location: job.location?.display_name,
          date_posted: datePosted,
          job_type: mapJobType(job),
          is_remote: `${job.title ?? ""} ${job.description ?? ""}`.toLowerCase().includes("remote"),
          job_url: job.redirect_url,
          salary: formatSalary({
            min: job.salary_min,
            max: job.salary_max,
            currency: adzunaCountry === "gb" ? "GBP" : adzunaCountry === "us" ? "USD" : undefined,
            interval: "yearly",
          }),
          description: description ? truncateDescription(description) : undefined,
        },
        params.includeDescription,
      ),
    );
  }
  return jobs;
}

export const adzunaSource: JobSource = { id: "adzuna", search };
