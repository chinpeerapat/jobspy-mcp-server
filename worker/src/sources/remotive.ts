import {
  compactJob,
  htmlToText,
  hoursAgo,
  matchesJobType,
  parseIsoDate,
  SourceError,
  textMatches,
  truncateDescription,
} from "../format.js";
import { fetchJson } from "../format.js";
import type { Env, JobRecord, JobSource, SearchParams } from "../types.js";

interface RemotiveJob {
  id: number;
  url: string;
  title: string;
  company_name: string;
  company_logo?: string;
  category?: string;
  tags?: string[];
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

interface RemotiveResponse {
  jobs?: RemotiveJob[];
}

function mapJobType(value?: string): string | undefined {
  if (!value) return undefined;
  const v = value.replace(/[-_\s]/g, "").toLowerCase();
  if (v.includes("full")) return "fulltime";
  if (v.includes("part")) return "parttime";
  if (v.includes("contract")) return "contract";
  if (v.includes("intern")) return "internship";
  if (v.includes("temp")) return "temporary";
  return value;
}

async function search(params: SearchParams, _env: Env): Promise<JobRecord[]> {
  const qs = new URLSearchParams({ search: params.searchTerm });
  const result = await fetchJson<RemotiveResponse>(
    `https://remotive.com/api/remote-jobs?${qs}`,
  );
  if (!result.ok) {
    throw new SourceError("remotive", `Remotive HTTP ${result.status}: ${result.body}`);
  }

  const jobs: JobRecord[] = [];
  for (const job of result.data.jobs ?? []) {
    const description = job.description ? htmlToText(job.description) : "";
    const haystack = `${job.title} ${job.company_name} ${job.category ?? ""} ${(job.tags ?? []).join(" ")} ${description}`;
    if (!textMatches(haystack, params.searchTerm)) continue;
    if (params.location) {
      const loc = (job.candidate_required_location ?? "").toLowerCase();
      if (
        loc &&
        loc !== "worldwide" &&
        !loc.includes("anywhere") &&
        !loc.includes(params.location.toLowerCase())
      ) {
        continue;
      }
    }
    const jobType = mapJobType(job.job_type);
    if (!matchesJobType(jobType, params.jobType)) continue;
    const datePosted = parseIsoDate(job.publication_date);
    if (!hoursAgo(datePosted, params.hoursOld)) continue;

    jobs.push(
      compactJob(
        {
          id: `remotive-${job.id}`,
          site: "remotive",
          title: job.title,
          company: job.company_name,
          location: job.candidate_required_location || "Remote",
          date_posted: datePosted,
          job_type: jobType,
          is_remote: true,
          job_url: job.url,
          salary: job.salary || undefined,
          description: description ? truncateDescription(description) : undefined,
        },
        params.includeDescription,
      ),
    );
  }

  return jobs.slice(params.offset, params.offset + params.resultsWanted);
}

export const remotiveSource: JobSource = { id: "remotive", search };
