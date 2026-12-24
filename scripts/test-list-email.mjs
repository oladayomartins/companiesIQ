// The design shared by the "new companies" emails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./lib-loader.mjs";

const { pickCompanies, summarise, listEmailHtml } = await load("lib/list-email.ts");
const { appHref, marketSearchHref } = await load("lib/market-link.ts");
const co = (i, over = {}) => ({ number: String(i), name: `CO ${i} LTD`, incorporated: "2026-12-20", address: `${i} High Street`, locality: "LEEDS", postcode: "LS1 1AA", sicCodes: ["41202"], ...over });
const list = (over = {}) => ({ label: "Builders", companies: [co(1)], href: "/app/companies?sector=Construction", stop: { url: "https://x.test/stop", label: "Stop" }, ...over });
const email = (lists) => listEmailHtml({ lists, campaign: "t", footer: "f" });

test("picks: spread over towns, and shared or placeholder addresses come last", () => {
  const agent = [1, 2, 3].map((i) => co(i, { address: "71 Shelton Street", incorporated: "2026-12-23" }));
  const removed = co(4, { postcode: "CF14 8LH", incorporated: "2026-12-23" });
  const real = [co(5), co(6), co(7, { locality: "York" })];
  assert.deepEqual(pickCompanies([...agent, removed, ...real], 3).map((c) => c.number), ["5", "6", "7"]);
  assert.equal(pickCompanies(agent, 3).length, 3, "still filled when that is all there is");
  assert.deepEqual(pickCompanies([], 3), []);
  assert.equal(pickCompanies([co(1), co(1), co(2)], 3).length, 2, "never the same company twice");
});

test("summary: real counts, and nothing said when there is nothing to compare", () => {
  assert.equal(
    summarise([co(1), co(2), co(3, { locality: "York", sicCodes: ["43910"] }), co(4, { locality: "york", sicCodes: ["43910"] }), co(5, { sicCodes: ["43910"] })]).startsWith("3 are in Leeds and 2 in York. The most common trade is "),
    true
  );
  assert.equal(summarise([co(1), co(2)]), "", "all one town, all one trade");
  assert.equal(summarise([co(1)]), "");
});

test("a list only partly read never has its towns counted", () => {
  const companies = [co(1), co(2), co(3, { locality: "York" })];
  assert.match(email([list({ companies })]), /2 are in Leeds/);
  const html = email([list({ companies, total: 5000 })]);
  assert.match(html, /5,000 new companies/);
  assert.doesNotMatch(html, /are in Leeds/);
});

test("several lists stay short, and each opens its own list and can be stopped", () => {
  const companies = Array.from({ length: 30 }, (_, i) => co(i));
  const html = email(Array.from({ length: 10 }, (_, i) => list({ label: `L${i}`, companies, href: `/app/companies?place=T${i}`, stop: { url: `https://x.test/stop/${i}`, label: "Stop" } })));
  assert.equal(html.split("/company/").length - 1, 10);
  for (let i = 0; i < 10; i++) assert.ok(html.includes(`place=T${i}&amp;utm_source`) && html.includes(`https://x.test/stop/${i}"`));
  assert.match(html, /300 new companies/);
});

test("closed companies are called closed, and named because no page can list them", () => {
  const html = email([list({ closed: true, companies: Array.from({ length: 30 }, (_, i) => co(i)), href: "/app/alerts", here: { show: 25, action: "Open your alerts" } })]);
  assert.match(html, /30 closed companies/);
  assert.match(html, /Open your alerts/);
  assert.equal(html.split("/company/").length - 1, 25);
});

test("a market link opens the same list in the workspace", () => {
  assert.equal(appHref(marketSearchHref({ sector: "Construction", incorporated: "30d" })), "/app/companies?sector=Construction&inc=30d");
  assert.equal(appHref("/search?q=builders"), "/app/companies?q=builders");
});
