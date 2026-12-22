// Look-up visitors are led to lists, and articles to the page that does the job.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { load } from "./lib-loader.mjs";

const { linksForCompany } = await load("lib/company-links.ts");
const { nextStepFor } = await load("lib/blog-next-step.ts");
const { isPriorityCombo, priorityCombos } = await load("lib/sector-city.ts");
const { CURATED_SIC_CODES } = await load("lib/sic.ts");
const hrefs = (c) => linksForCompany(c).map((l) => l.href);

test("a builder in Manchester leads to builders in Manchester", () => {
  const h = hrefs({ sector: "Construction", town: "MANCHESTER ", sicCodes: ["41202"] });
  assert.ok(h.includes("/industry/construction/manchester"));
  assert.ok(h.includes("/sic/41202"));
  assert.ok(h.includes("/city/manchester"));
});

test("company pages never link to a page we keep out of search, or to /search", () => {
  for (const sector of ["Construction", "Agriculture", "Retail & wholesale", undefined])
    for (const town of ["Leeds", "Hull", "Nowhere", null])
      for (const code of ["41202", "00000"]) {
        const h = hrefs({ sector, town, sicCodes: [code] });
        assert.ok(h.includes("/new-companies"));
        assert.equal(new Set(h).size, h.length);
        for (const href of h) {
          assert.ok(!href.startsWith("/search"), href);
          const [, kind, a, b] = href.split("/");
          if (kind === "industry") assert.ok(isPriorityCombo(a, b), href);
          if (kind === "sic") assert.ok(CURATED_SIC_CODES.includes(a), href);
        }
      }
});

test("every article's next step is a page that exists", () => {
  const roots = ["app", "app/(marketing)"];
  for (const slug of ["newly-registered-companies-uk", "company-status-meanings", "sic-codes-explained", "uk-business-leads", "uk-company-database", "companies-house-search-alternatives", "company-monitoring-alerts-uk"]) {
    const { href } = nextStepFor(slug);
    assert.ok(roots.some((r) => existsSync(`${r}${href}/page.tsx`)), href);
  }
  assert.equal(nextStepFor("anything-else"), null);
  assert.ok(readdirSync("app/(marketing)/new-companies").includes("page.tsx"));
});

test("llms.txt links only to public pages that exist, on the real host", () => {
  const text = readFileSync("public/llms.txt", "utf8");
  const links = [...text.matchAll(/\((https:[^)]+)\)/g)].map((m) => m[1]);
  assert.ok(links.length > 10);
  for (const l of links) {
    const u = new URL(l);
    assert.equal(u.host, "www.companiesiq.co.uk", l);
    assert.ok(["app", "app/(marketing)"].some((r) => existsSync(`${r}${u.pathname}/page.tsx`)), l);
  }
  assert.doesNotMatch(text, /\/app\/|no .*lead scores/i);
});

test("AI search crawlers can read the public site", async () => {
  const { default: robots } = await load("app/robots.ts");
  const { rules } = robots();
  const all = rules.find((r) => r.userAgent === "*");
  assert.ok(all.allow.includes("/") && !all.disallow.includes("/"));
  // A crawler with its own group ignores "*", so a new group must not shut one out.
  for (const bot of ["Googlebot", "Bingbot", "OAI-SearchBot", "Claude-SearchBot", "PerplexityBot"])
    for (const r of rules.filter((x) => x.userAgent === bot)) assert.ok(!r.disallow.includes("/"), bot);
});

test("town pages offered to search stay a short, chosen list", () => {
  // Google treats many near-identical town pages as doorway or scaled content.
  // Raise this only with Search Console evidence that the current ones earn clicks.
  assert.ok(priorityCombos().length <= 100, String(priorityCombos().length));
});
