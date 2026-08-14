import {
  compactJob,
  fetchJson,
  formatSalary,
  htmlToText,
  hoursAgo,
  matchesJobType,
  parseIsoDate,
  SourceError,
  textMatches,
  truncateDescription,
} from "../format.js";
import type { Env, JobRecord, JobSource, SearchParams } from "../types.js";

interface RemoteOkJob {
  id?: string | number;
  slug?: string;
  position?: string;
  company?: string;
  location?: string;
  url?: string;
  apply_url?: string;
  date?: string;
  description?: string;
  salary_min?: number;
  salary_max?: number;
  tags?: string[];
  legal?: string;
}

function mapJobType(tags?: string[]): string | undefined {
  const joined = (tags ?? []).join(" ").toLowerCase();
  if (joined.includes("full-time") || joined.includes("fulltime")) return "fulltime";
  if (joined.includes("part-time") || joined.includes("parttime")) return "parttime";
  if (joined.includes("contract")) return "contract";
  if (joined.includes("intern")) return "internship";
  return undefined;
}

async function search(params: SearchParams, _env: Env): Promise<JobRecord[]> {
  const result = await fetchJson<RemoteOkJob[]>("https://remoteok.com/api", {
    headers: {
      Accept: "application/json",
      "User-Agent": "jobspy-mcp-server/2.1 (Cloudflare Worker)",
    },
  });
  if (!result.ok) {
    throw new SourceError("remoteok", `RemoteOK HTTP ${result.status}: ${result.body}`);
  }
  if (!Array.isArray(result.data)) {
    throw new SourceError("remoteok", "RemoteOK returned a non-array payload.");
  }

  const jobs: JobRecord[] = [];
  for (const job of result.data) {
    if (job.legal || !job.position) continue;
    const description = job.description ? htmlToText(job.description) : "";
    const haystack = `${job.position} ${job.company ?? ""} ${job.location ?? ""} ${(job.tags ?? []).join(" ")} ${description}`;
    if (!textMatches(haystack, params.searchTerm)) continue;
    if (params.location) {
      const loc = (job.location ?? "").toLowerCase();
      if (loc && loc !== "worldwide" && loc !== "remote" && !loc.includes(params.location.toLowerCase())) {
        continue;
      }
    }
    const jobType = mapJobType(job.tags);
    if (!matchesJobType(jobType, params.jobType)) continue;
    const datePosted = parseIsoDate(job.date);
    if (!hoursAgo(datePosted, params.hoursOld)) continue;

    jobs.push(
      compactJob(
        {
          id: job.id != null ? `remoteok-${job.id}` : job.slug,
          site: "remoteok",
          title: job.position,
          company: job.company,
          location: job.location || "Remote",
          date_posted: datePosted,
          job_type: jobType,
          is_remote: true,
          job_url: job.url || (job.slug ? `https://remoteok.com/remote-jobs/${job.slug}` : undefined),
          salary: formatSalary({
            min: job.salary_min,
            max: job.salary_max,
            currency: "USD",
            interval: "yearly",
          }),
          description: description ? truncateDescription(description) : undefined,
          job_url_direct: job.apply_url,
        },
        params.includeDescription,
      ),
    );
  }

  return jobs.slice(params.offset, params.offset + params.resultsWanted);
}

export const remoteokSource: JobSource = { id: "remoteok", search };
