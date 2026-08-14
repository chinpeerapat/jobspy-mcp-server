import { describe, expect, it } from "vitest";
import { countryIndeedValues, resolveCountry } from "../src/countries.js";
import {
  compactJob,
  extractEmails,
  formatSalary,
  htmlToText,
  hoursAgo,
  parseIsoDate,
  textMatches,
  truncateDescription,
} from "../src/format.js";

describe("htmlToText", () => {
  it("strips tags and decodes entities", () => {
    expect(htmlToText("<p>Hello&nbsp;<b>world</b></p>")).toBe("Hello world");
  });
});

describe("formatSalary", () => {
  it("formats a min-max yearly range", () => {
    expect(formatSalary({ min: 150000, max: 190000, currency: "USD", interval: "yearly" })).toBe(
      "USD 150,000-190,000 yearly",
    );
  });

  it("returns undefined when both amounts are missing", () => {
    expect(formatSalary({})).toBeUndefined();
  });
});

describe("truncateDescription", () => {
  it("appends a truncation marker past the cap", () => {
    const text = "x".repeat(3000);
    const out = truncateDescription(text)!;
    expect(out.endsWith("…[truncated]")).toBe(true);
    expect(out.length).toBeLessThan(1600);
  });
});

describe("compactJob", () => {
  it("omits description unless requested", () => {
    const job = compactJob(
      { title: "Eng", description: "hello", job_url_direct: "https://x.example/job" },
      false,
    );
    expect(job.description).toBeUndefined();
    expect(job.job_url_direct).toBe("https://x.example/job");
  });
});

describe("helpers", () => {
  it("extracts unique emails", () => {
    expect(extractEmails("write to a@x.com or a@x.com")).toBe("a@x.com");
  });

  it("parses unix ms timestamps", () => {
    expect(parseIsoDate(1_713_312_000_000)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("filters by hoursAgo", () => {
    const recent = new Date(Date.now() - 3600_000).toISOString();
    const old = new Date(Date.now() - 10 * 24 * 3600_000).toISOString();
    expect(hoursAgo(recent, 24)).toBe(true);
    expect(hoursAgo(old, 24)).toBe(false);
  });

  it("matches search tokens", () => {
    expect(textMatches("Senior Python Developer", "python")).toBe(true);
    expect(textMatches("Chef de partie", "golang")).toBe(false);
  });
});

describe("countries", () => {
  it("resolves aliases used by python-jobspy", () => {
    expect(resolveCountry("usa")?.indeedCountry).toBe("US");
    expect(resolveCountry("united states")?.indeedSubdomain).toBe("www");
    expect(resolveCountry("uk")?.indeedCountry).toBe("GB");
    expect(resolveCountry("thailand")?.indeedSubdomain).toBe("th");
    expect(resolveCountry("narnia")).toBeUndefined();
  });

  it("lists canonical country_indeed values", () => {
    const values = countryIndeedValues();
    expect(values).toContain("usa");
    expect(values).toContain("thailand");
    expect(values).not.toContain("worldwide");
  });
});
