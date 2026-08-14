export interface Env {
  JOBSPY_HTTP_TOKEN?: string;
  ADZUNA_APP_ID?: string;
  ADZUNA_APP_KEY?: string;
  USAJOBS_EMAIL?: string;
  USAJOBS_API_KEY?: string;
}

export const SITE_NAMES = [
  "indeed",
  "usajobs",
  "remotive",
  "arbeitnow",
  "remoteok",
  "adzuna",
] as const;

export type SiteName = (typeof SITE_NAMES)[number];

export const JOB_TYPE_NAMES = [
  "fulltime",
  "parttime",
  "contract",
  "temporary",
  "internship",
] as const;

export type JobTypeName = (typeof JOB_TYPE_NAMES)[number];

export const MAX_RESULTS = 50;
export const MAX_TOTAL_RESULTS = 60;
export const DESCRIPTION_MAX_CHARS = 1500;
export const SOURCE_TIMEOUT_MS = 12_000;

export interface JobRecord {
  id?: string | null;
  site?: string | null;
  title?: string | null;
  company?: string | null;
  location?: string | null;
  date_posted?: string | null;
  job_type?: string | null;
  is_remote?: boolean | null;
  job_url?: string | null;
  salary?: string | null;
  description?: string | null;
  job_url_direct?: string | null;
  company_url?: string | null;
  emails?: string | null;
}

export interface SearchJobsResult {
  count: number;
  offset: number;
  results_per_site: number;
  sites_queried: string[];
  truncated: boolean;
  next_offset: number | null;
  note?: string | null;
  jobs: JobRecord[];
}

export interface SearchParams {
  searchTerm: string;
  sites: SiteName[];
  location?: string;
  resultsWanted: number;
  jobType?: JobTypeName;
  isRemote: boolean;
  hoursOld?: number;
  distance: number;
  offset: number;
  countryIndeed: string;
  includeDescription: boolean;
}

export interface JobSource {
  id: SiteName;
  search(params: SearchParams, env: Env): Promise<JobRecord[]>;
}
