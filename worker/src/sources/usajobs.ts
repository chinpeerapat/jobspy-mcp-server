import { isUsa, resolveCountry } from "../countries.js";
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

interface UsaJobsItem {
  MatchedObjectId?: string;
  MatchedObjectDescriptor?: {
    PositionTitle?: string;
    PositionURI?: string;
    ApplyURI?: string[];
    OrganizationName?: string;
    DepartmentName?: string;
    PositionLocationDisplay?: string;
    PublicationStartDate?: string;
    PositionRemuneration?: {
      MinimumRange?: string;
      MaximumRange?: string;
      RateIntervalCode?: string;
    }[];
    UserArea?: { Details?: { JobSummary?: string } };
    PositionSchedule?: { Name?: string }[];
    TeleworkEligible?: string;
  };
}

interface UsaJobsResponse {
  SearchResult?: {
    SearchResultItems?: UsaJobsItem[];
  };
}

const INTERVAL: Record<string, string> = {
  PA: "yearly",
  PH: "hourly",
  PW: "weekly",
  PM: "monthly",
  PC: "daily",
};

async function search(params: SearchParams, env: Env): Promise<JobRecord[]> {
  if (!env.USAJOBS_API_KEY) {
    throw new SourceError(
      "usajobs",
      "usajobs requires USAJOBS_API_KEY (and optionally USAJOBS_EMAIL). Get a key at https://developer.usajobs.gov",
    );
  }
  const country = resolveCountry(params.countryIndeed);
  if (country && !isUsa(country)) {
    return [];
  }

  const page = Math.floor(params.offset / params.resultsWanted) + 1;
  const qs = new URLSearchParams({
    Keyword: params.searchTerm,
    ResultsPerPage: String(params.resultsWanted),
    Page: String(page),
  });
  if (params.location) qs.set("LocationName", params.location);
  if (params.isRemote) qs.set("RemoteIndicator", "true");
  if (params.hoursOld) {
    const days = Math.max(1, Math.ceil(params.hoursOld / 24));
    qs.set("DatePosted", String(Math.min(days, 30)));
  }

  const result = await fetchJson<UsaJobsResponse>(
    `https://data.usajobs.gov/api/search?${qs}`,
    {
      headers: {
        "User-Agent": env.USAJOBS_EMAIL || "jobspy-mcp-server@workers.dev",
        "Authorization-Key": env.USAJOBS_API_KEY,
        Accept: "application/json",
      },
    },
  );
  if (!result.ok) {
    throw new SourceError("usajobs", `USAJobs HTTP ${result.status}: ${result.body}`);
  }

  const items = result.data.SearchResult?.SearchResultItems ?? [];
  const jobs: JobRecord[] = [];
  for (const item of items) {
    const d = item.MatchedObjectDescriptor;
    if (!d) continue;
    const pay = d.PositionRemuneration?.[0];
    const min = pay?.MinimumRange ? Number(pay.MinimumRange) : undefined;
    const max = pay?.MaximumRange ? Number(pay.MaximumRange) : undefined;
    const summary = d.UserArea?.Details?.JobSummary
      ? htmlToText(d.UserArea.Details.JobSummary)
      : undefined;
    const datePosted = parseIsoDate(d.PublicationStartDate);
    if (!hoursAgo(datePosted, params.hoursOld)) continue;
    const schedule = d.PositionSchedule?.[0]?.Name?.toLowerCase() ?? "";
    let jobType: string | undefined;
    if (schedule.includes("full")) jobType = "fulltime";
    else if (schedule.includes("part")) jobType = "parttime";
    else if (schedule.includes("intern")) jobType = "internship";

    jobs.push(
      compactJob(
        {
          id: item.MatchedObjectId ? `usajobs-${item.MatchedObjectId}` : undefined,
          site: "usajobs",
          title: d.PositionTitle,
          company: d.OrganizationName || d.DepartmentName,
          location: d.PositionLocationDisplay,
          date_posted: datePosted,
          job_type: jobType,
          is_remote:
            d.TeleworkEligible?.toLowerCase() === "true" ||
            (d.PositionLocationDisplay ?? "").toLowerCase().includes("remote"),
          job_url: d.PositionURI,
          salary: formatSalary({
            min: Number.isFinite(min) ? min : undefined,
            max: Number.isFinite(max) ? max : undefined,
            currency: "USD",
            interval: INTERVAL[pay?.RateIntervalCode ?? ""] ?? "yearly",
          }),
          description: summary ? truncateDescription(summary) : undefined,
          job_url_direct: d.ApplyURI?.[0],
        },
        params.includeDescription,
      ),
    );
  }
  return jobs.slice(0, params.resultsWanted);
}

export const usajobsSource: JobSource = { id: "usajobs", search };
