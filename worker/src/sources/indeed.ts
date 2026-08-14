import { resolveCountry } from "../countries.js";
import {
  compactJob,
  extractEmails,
  fetchJson,
  type FetchJsonResult,
  formatSalary,
  htmlToText,
  parseIsoDate,
  SourceError,
} from "../format.js";
import type { Env, JobRecord, JobSource, SearchParams } from "../types.js";

const JOB_TYPE_KEYS: Record<string, string> = {
  fulltime: "CF3CP",
  parttime: "75GKK",
  contract: "NJXCK",
  internship: "VDTG7",
};

const INDEED_API_KEY =
  "161092c2017b5bbab13edb12461a62d5a833871e7cad6d9d475304573de67ac8";

function gqlEscape(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, " ");
}

function buildFilters(params: SearchParams): string {
  if (params.hoursOld) {
    return `filters: { date: { field: "dateOnIndeed", start: "${params.hoursOld}h" } }`;
  }
  const keys: string[] = [];
  if (params.jobType && JOB_TYPE_KEYS[params.jobType]) {
    keys.push(JOB_TYPE_KEYS[params.jobType]);
  }
  if (params.isRemote) keys.push("DSQF7");
  if (!keys.length) return "";
  const keysStr = keys.join('", "');
  return `filters: { composite: { filters: [{ keyword: { field: "attributes", keys: ["${keysStr}"] } }] } }`;
}

function buildQuery(params: SearchParams, cursor: string | null): string {
  const what = params.searchTerm
    ? `what: "${gqlEscape(params.searchTerm)}"`
    : "";
  const location = params.location
    ? `location: {where: "${gqlEscape(params.location)}", radius: ${params.distance}, radiusUnit: MILES}`
    : "";
  const cursorArg = cursor ? `cursor: "${gqlEscape(cursor)}"` : "";
  const filters = buildFilters(params);
  return `
    query GetJobData {
      jobSearch(
        ${what}
        ${location}
        limit: 100
        ${cursorArg}
        sort: RELEVANCE
        ${filters}
      ) {
        pageInfo { nextCursor }
        results {
          job {
            key
            title
            datePublished
            description { html }
            location {
              countryName
              countryCode
              admin1Code
              city
              formatted { short long }
            }
            compensation {
              estimated {
                currencyCode
                baseSalary {
                  unitOfWork
                  range { ... on Range { min max } }
                }
              }
              baseSalary {
                unitOfWork
                range { ... on Range { min max } }
              }
              currencyCode
            }
            attributes { key label }
            employer {
              relativeCompanyPageUrl
              name
              dossier {
                links { corporateWebsite }
              }
            }
            recruit { viewJobUrl }
          }
        }
      }
    }
  `;
}

interface IndeedJob {
  key: string;
  title: string;
  datePublished?: number;
  description?: { html?: string };
  location?: {
    countryName?: string;
    countryCode?: string;
    admin1Code?: string;
    city?: string;
    formatted?: { short?: string; long?: string };
  };
  compensation?: {
    estimated?: {
      currencyCode?: string;
      baseSalary?: {
        unitOfWork?: string;
        range?: { min?: number; max?: number };
      };
    };
    baseSalary?: {
      unitOfWork?: string;
      range?: { min?: number; max?: number };
    };
    currencyCode?: string;
  };
  attributes?: { key: string; label: string }[];
  employer?: {
    relativeCompanyPageUrl?: string;
    name?: string;
    dossier?: { links?: { corporateWebsite?: string } };
  };
  recruit?: { viewJobUrl?: string };
}

interface IndeedResponse {
  errors?: { message: string }[];
  data?: {
    jobSearch?: {
      pageInfo?: { nextCursor?: string | null };
      results?: { job: IndeedJob }[];
    };
  };
}

const INTERVAL: Record<string, string> = {
  DAY: "daily",
  YEAR: "yearly",
  HOUR: "hourly",
  WEEK: "weekly",
  MONTH: "monthly",
};

function jobTypeFromAttributes(attributes: { label: string }[]): string | undefined {
  for (const attr of attributes) {
    const label = attr.label.replace(/[-\s]/g, "").toLowerCase();
    if (label.includes("fulltime")) return "fulltime";
    if (label.includes("parttime")) return "parttime";
    if (label.includes("contract")) return "contract";
    if (label.includes("intern")) return "internship";
    if (label.includes("temporary")) return "temporary";
  }
  return undefined;
}

function isRemote(job: IndeedJob, description: string): boolean {
  const keywords = ["remote", "work from home", "wfh"];
  const haystacks = [
    ...(job.attributes ?? []).map((a) => a.label.toLowerCase()),
    description.toLowerCase(),
    (job.location?.formatted?.long ?? "").toLowerCase(),
  ];
  return haystacks.some((h) => keywords.some((k) => h.includes(k)));
}

function salaryFrom(job: IndeedJob): string | undefined {
  const comp = job.compensation;
  if (!comp) return undefined;
  const base = comp.baseSalary ?? comp.estimated?.baseSalary;
  if (!base) return undefined;
  const interval = base.unitOfWork ? INTERVAL[base.unitOfWork.toUpperCase()] : "yearly";
  const currency = comp.estimated?.currencyCode || comp.currencyCode || "USD";
  return formatSalary({
    min: base.range?.min,
    max: base.range?.max,
    currency,
    interval,
  });
}

function toRecord(job: IndeedJob, baseUrl: string, includeDescription: boolean): JobRecord | null {
  const jobUrl = `${baseUrl}/viewjob?jk=${job.key}`;
  const html = job.description?.html ?? "";
  const description = html ? htmlToText(html) : "";
  const loc = job.location;
  const location =
    loc?.formatted?.short ||
    [loc?.city, loc?.admin1Code, loc?.countryCode].filter(Boolean).join(", ") ||
    undefined;
  const companyUrl = job.employer?.relativeCompanyPageUrl
    ? `${baseUrl}${job.employer.relativeCompanyPageUrl}`
    : undefined;
  return compactJob(
    {
      id: `in-${job.key}`,
      site: "indeed",
      title: job.title,
      company: job.employer?.name,
      location,
      date_posted: job.datePublished ? parseIsoDate(job.datePublished) : undefined,
      job_type: jobTypeFromAttributes(job.attributes ?? []),
      is_remote: isRemote(job, description),
      job_url: jobUrl,
      salary: salaryFrom(job),
      description,
      job_url_direct: job.recruit?.viewJobUrl,
      company_url: companyUrl,
      emails: extractEmails(description),
    },
    includeDescription,
  );
}

async function search(params: SearchParams, _env: Env): Promise<JobRecord[]> {
  const country = resolveCountry(params.countryIndeed);
  if (!country) {
    throw new SourceError(
      "indeed",
      `Unknown country_indeed ${JSON.stringify(params.countryIndeed)}. See jobspy://countries.`,
    );
  }

  const baseUrl = `https://${country.indeedSubdomain}.indeed.com`;
  const needed = params.offset + params.resultsWanted;
  const jobs: JobRecord[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  let pages = 0;

  while (jobs.length < needed && pages < 2) {
    pages += 1;
    const result: FetchJsonResult<IndeedResponse> = await fetchJson<IndeedResponse>(
      "https://apis.indeed.com/graphql",
      {
        method: "POST",
        timeoutMs: 12_000,
        headers: {
          "content-type": "application/json",
          "indeed-api-key": INDEED_API_KEY,
          accept: "application/json",
          "indeed-locale": "en-US",
          "accept-language": "en-US,en;q=0.9",
          "user-agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Indeed App 193.1",
          "indeed-app-info": "appv=193.1; appid=com.indeed.jobsearch; osv=16.6.1; os=ios; dtype=phone",
          "indeed-co": country.indeedCountry,
        },
        body: JSON.stringify({ query: buildQuery(params, cursor) }),
      },
    );

    if (!result.ok) {
      throw new SourceError(
        "indeed",
        `Indeed GraphQL HTTP ${result.status}. Datacenter IPs are often blocked — retry with remotive, arbeitnow, or remoteok, or run the local Python server.`,
      );
    }
    if (result.data.errors?.length) {
      throw new SourceError("indeed", `Indeed GraphQL error: ${result.data.errors[0].message}`);
    }

    const page: NonNullable<NonNullable<IndeedResponse["data"]>["jobSearch"]> | undefined =
      result.data.data?.jobSearch;
    const rows = page?.results ?? [];
    if (!rows.length) break;

    for (const row of rows) {
      const record = toRecord(row.job, baseUrl, params.includeDescription);
      if (!record?.job_url || seen.has(record.job_url)) continue;
      seen.add(record.job_url);
      jobs.push(record);
    }

    cursor = page?.pageInfo?.nextCursor ?? null;
    if (!cursor) break;
  }

  return jobs.slice(params.offset, params.offset + params.resultsWanted);
}

export const indeedSource: JobSource = { id: "indeed", search };
