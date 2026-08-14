import { DESCRIPTION_MAX_CHARS, type JobRecord } from "./types.js";

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

export function truncateDescription(text: string | null | undefined): string | undefined {
  if (!text) return undefined;
  if (text.length <= DESCRIPTION_MAX_CHARS) return text;
  return `${text.slice(0, DESCRIPTION_MAX_CHARS)} …[truncated]`;
}

export function formatSalary(opts: {
  min?: number | null;
  max?: number | null;
  currency?: string | null;
  interval?: string | null;
}): string | undefined {
  const { min, max } = opts;
  if (min == null && max == null) return undefined;
  const currency = opts.currency || "USD";
  const interval = (opts.interval || "yearly").toLowerCase();
  const fmt = (amount: number) =>
    Number.isInteger(amount) ? amount.toLocaleString("en-US") : amount.toLocaleString("en-US", { maximumFractionDigits: 0 });
  let amountStr: string;
  if (min != null && max != null) amountStr = `${fmt(min)}-${fmt(max)}`;
  else amountStr = fmt((min ?? max) as number);
  return `${currency} ${amountStr} ${interval}`;
}

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

export function extractEmails(text: string | null | undefined): string | undefined {
  if (!text) return undefined;
  const found = [...new Set(text.match(EMAIL_RE) ?? [])];
  return found.length ? found.join(", ") : undefined;
}

export function compactJob(record: JobRecord, includeDescription: boolean): JobRecord {
  const out: JobRecord = {
    id: record.id ?? undefined,
    site: record.site ?? undefined,
    title: record.title ?? undefined,
    company: record.company ?? undefined,
    location: record.location ?? undefined,
    date_posted: record.date_posted ?? undefined,
    job_type: record.job_type ?? undefined,
    is_remote: record.is_remote ?? undefined,
    job_url: record.job_url ?? undefined,
  };
  if (record.salary) out.salary = record.salary;
  if (record.job_url_direct) out.job_url_direct = record.job_url_direct;
  if (record.company_url) out.company_url = record.company_url;
  if (record.emails) out.emails = record.emails;
  if (includeDescription && record.description) {
    out.description = truncateDescription(record.description);
  }
  return out;
}

export function parseIsoDate(value: string | number | Date | null | undefined): string | undefined {
  if (value == null || value === "") return undefined;
  if (typeof value === "number") {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
}

export function hoursAgo(date: string | undefined, hoursOld: number | undefined): boolean {
  if (!hoursOld || !date) return true;
  const posted = new Date(date).getTime();
  if (Number.isNaN(posted)) return true;
  return Date.now() - posted <= hoursOld * 3600_000;
}

export function matchesJobType(
  actual: string | null | undefined,
  wanted: string | undefined,
): boolean {
  if (!wanted) return true;
  if (!actual) return true;
  const a = actual.replace(/[-_\s]/g, "").toLowerCase();
  const w = wanted.replace(/[-_\s]/g, "").toLowerCase();
  return a.includes(w) || w.includes(a);
}

export function textMatches(haystack: string, needle: string): boolean {
  const tokens = needle
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^\p{L}\p{N}+#.]/gu, ""))
    .filter((t) => t.length > 1);
  if (!tokens.length) return true;
  const h = haystack.toLowerCase();
  return tokens.some((t) => h.includes(t));
}

export type FetchJsonResult<T> =
  | { ok: true; data: T; status: number }
  | { ok: false; status: number; body: string };

export async function fetchJson<T>(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<FetchJsonResult<T>> {
  const { timeoutMs = 12_000, ...rest } = init;
  const response = await fetch(url, {
    ...rest,
    signal: rest.signal ?? AbortSignal.timeout(timeoutMs),
  });
  const body = await response.text();
  if (!response.ok) {
    return { ok: false, status: response.status, body: body.slice(0, 400) };
  }
  try {
    return { ok: true, data: JSON.parse(body) as T, status: response.status };
  } catch {
    return { ok: false, status: response.status, body: `Invalid JSON: ${body.slice(0, 200)}` };
  }
}

export class SourceError extends Error {
  constructor(
    readonly site: string,
    message: string,
  ) {
    super(message);
    this.name = "SourceError";
  }
}
