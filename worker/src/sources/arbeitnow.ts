import {
  compactJob,
  fetchJson,
  hoursAgo,
  matchesJobType,
  parseIsoDate,
  SourceError,
  textMatches,
  truncateDescription,
} from "../format.js";
import type { Env, JobRecord, JobSource, SearchParams } from "../types.js";

interface ArbeitnowJob {
  slug: string;
  company_name: string;
  title: string;
  description?: string;
  remote: boolean;
  url: string;
  tags?: string[];
  job_types?: string[];
  location?: string;
  created_at: number;
}

interface ArbeitnowResponse {
  data?: ArbeitnowJob[];
}

function mapJobType(types?: string[]): string | undefined {
  if (!types?.length) return undefined;
  const joined = types.join(" ").toLowerCase();
  if (joined.includes("full")) return "fulltime";
  if (joined.includes("part")) return "parttime";
  if (joined.includes("contract")) return "contract";
  if (joined.includes("intern")) return "internship";
  if (joined.includes("temp")) return "temporary";
  return types[0];
}

async function search(params: SearchParams, _env: Env): Promise<JobRecord[]> {
  const page = Math.floor(params.offset / Math.max(params.resultsWanted, 1)) + 1;
  const result = await fetchJson<ArbeitnowResponse>(
    `https://www.arbeitnow.com/api/job-board-api?page=${page}`,
  );
  if (!result.ok) {
    throw new SourceError("arbeitnow", `Arbeitnow HTTP ${result.status}: ${result.body}`);
  }

  const jobs: JobRecord[] = [];
  for (const job of result.data.data ?? []) {
    if (params.isRemote && !job.remote) continue;
    const haystack = `${job.title} ${job.company_name} ${job.location ?? ""} ${(job.tags ?? []).join(" ")} ${job.description ?? ""}`;
    if (!textMatches(haystack, params.searchTerm)) continue;
    if (params.location) {
      const loc = (job.location ?? "").toLowerCase();
      if (loc && !loc.includes(params.location.toLowerCase()) && !job.remote) continue;
    }
    const jobType = mapJobType(job.job_types);
    if (!matchesJobType(jobType, params.jobType)) continue;
    const datePosted = parseIsoDate(job.created_at);
    if (!hoursAgo(datePosted, params.hoursOld)) continue;

    jobs.push(
      compactJob(
        {
          id: `arbeitnow-${job.slug}`,
          site: "arbeitnow",
          title: job.title,
          company: job.company_name,
          location: job.location,
          date_posted: datePosted,
          job_type: jobType,
          is_remote: job.remote,
          job_url: job.url,
          description: job.description ? truncateDescription(job.description) : undefined,
        },
        params.includeDescription,
      ),
    );
    if (jobs.length >= params.resultsWanted) break;
  }
  return jobs;
}

export const arbeitnowSource: JobSource = { id: "arbeitnow", search };
