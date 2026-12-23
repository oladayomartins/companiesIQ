// When the register can't be read, public pages say so. They never claim zero.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "./lib-loader.mjs";

// Only the reads are faked: each page's own code decides what to print.
let down = true;
let retries = 0;
const rows = [{ number: "17000001", name: "New Ltd", incorporated: "2026-12-20", sicCodes: ["41202"], status: "active" }];
const answer = (v) => async () => {
  if (down) throw new Error("register busy");
  return v;
};
const orNull = (v) => async () => (down ? null : v);
const el = (tag) => ({ children, title, label, value, subtitle }) => createElement(tag, null, title, label, value != null ? ` ${value} ` : null, subtitle, children);
const none = () => null;

const stubs = {
  "next/link": { default: el("a") },
  "next/navigation": { notFound: () => { throw new Error("404"); } },
  "next/cache": { unstable_cache: (fn, [key]) => (key === "page-retry" ? async () => ++retries : fn) },
  "components/ds": Object.fromEntries(["Card", "CardHeader", "CardBody", "Stat", "Badge", "Icon", "CompanyAvatar", "Button"].map((k) => [k, el("div")])),
  "components/app/Tags": { FactualTags: none },
  "components/public/PublicShell": { PublicShell: el("main"), PublicCta: none, PublicCtaBody: none },
  "components/public/MarketReports": { MarketReports: none },
  "components/public/Breadcrumbs": { Breadcrumbs: none, DatasetLd: none },
  "components/RelatedGuides": { RelatedGuides: none },
  "components/FreeAlertForm": { FreeAlertForm: none },
  "components/JsonLd": { JsonLd: none },
  "lib/research/editions": { latestMarketEditions: async () => [] },
  "lib/data": { explore: answer({ total: 1, results: rows }), search: answer({ total: 1, results: rows }) },
  "lib/companies-house": { countCompanies: answer(9463), isoDaysAgo: () => "2026-01-01" },
  "lib/market-summary": {
    getMarketSummary: orNull({ active: 9463, new30: 109, new12m: 1390, sicCodes: 25 }),
    getNewestInMarket: orNull({ total: 1, results: rows }),
  },
};
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const ZERO = /(^|[^\d,.])0 (?!to )[a-z]|none found|No (newly|recent)/i;

const pages = [
  ["app/industry/[sector]/[city]/page.tsx", { sector: "construction", city: "manchester" }, "9,463"],
  ["app/sic/[code]/page.tsx", { code: "41202" }, "9,463"],
  ["app/city/[city]/page.tsx", { city: "manchester" }, "New Ltd"],
];
for (const [file, params, figure] of pages) {
  test(`${file} never turns an unread figure into zero`, async () => {
    const page = await load(file, stubs);
    const args = { params: Promise.resolve(params) };
    const show = async () => {
      const meta = await page.generateMetadata(args);
      return `${meta.title} | ${meta.description} | ${text(renderToStaticMarkup(await page.default(args)))}`;
    };
    down = true;
    retries = 0;
    const unread = await show();
    assert.doesNotMatch(unread, ZERO);
    assert.match(unread, /couldn’t be loaded/);
    assert.ok(retries > 0, "tries again soon");
    down = false;
    retries = 0;
    const read = await show();
    assert.ok(read.includes(figure));
    assert.doesNotMatch(read, /couldn’t be loaded/);
    assert.equal(retries, 0);
  });
}

test("a sample of the town's companies is listed, but never given as a total", async () => {
  const page = await load("app/industry/[sector]/[city]/page.tsx", {
    ...stubs,
    "lib/data": { explore: async () => ({ total: 7, results: Array.from({ length: 7 }, (_, i) => ({ ...rows[0], number: `1700000${i}` })) }) },
  });
  down = true; // the totals are refused; the sample still answers
  const args = { params: Promise.resolve({ sector: "construction", city: "manchester" }) };
  const meta = await page.generateMetadata(args);
  const body = text(renderToStaticMarkup(await page.default(args)));
  assert.ok(body.includes("New Ltd"));
  assert.doesNotMatch(`${meta.title} ${meta.description} ${body}`, /(^|[^\d,.])7 /);
});
