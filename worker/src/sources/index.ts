import { adzunaSource } from "./adzuna.js";
import { arbeitnowSource } from "./arbeitnow.js";
import { indeedSource } from "./indeed.js";
import { remoteokSource } from "./remoteok.js";
import { remotiveSource } from "./remotive.js";
import { usajobsSource } from "./usajobs.js";
import type { JobSource, SiteName } from "../types.js";

export const SOURCES: Record<SiteName, JobSource> = {
  indeed: indeedSource,
  usajobs: usajobsSource,
  remotive: remotiveSource,
  arbeitnow: arbeitnowSource,
  remoteok: remoteokSource,
  adzuna: adzunaSource,
};

export const SITES_INFO = {
  indeed: {
    notes:
      "Same GraphQL API python-jobspy uses. Most complete hosted board. Datacenter IPs are sometimes blocked; if so, try remotive/arbeitnow/remoteok or the local Python server.",
    supports: ["hours_old", "is_remote", "job_type", "distance", "country_indeed"],
    auth: "none",
  },
  remotive: {
    notes: "Remote-only public API. Fast and reliable from Workers.",
    supports: ["hours_old", "job_type", "is_remote"],
    auth: "none",
  },
  arbeitnow: {
    notes: "European/international board with a public JSON API.",
    supports: ["hours_old", "job_type", "is_remote"],
    auth: "none",
  },
  remoteok: {
    notes: "Remote-only public API. First-party listings.",
    supports: ["hours_old", "job_type", "is_remote"],
    auth: "none",
  },
  usajobs: {
    notes: "Official USAJobs.gov API. US federal roles only. Ignored unless country_indeed is USA.",
    supports: ["hours_old", "is_remote", "location"],
    auth: "USAJOBS_API_KEY (optional USAJOBS_EMAIL)",
  },
  adzuna: {
    notes: "Official Adzuna search API covering many countries.",
    supports: ["hours_old", "is_remote", "job_type", "distance", "country_indeed"],
    auth: "ADZUNA_APP_ID and ADZUNA_APP_KEY",
  },
} as const;
