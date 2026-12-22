// Whose contact details are these? A wrong match hands a customer another
// business's phone number. Runs the real code against fakes.  npm run test:contacts
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

const realFetch = globalThis.fetch;
let place, pages, asked;
beforeEach(() => {
  process.env.GOOGLE_PLACES_API_KEY = "k";
  place = null;
  pages = {};
  asked = [];
  globalThis.fetch = async () => Response.json({ places: place ? [place] : [] });
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const { lookupPlace } = await load("lib/enrichment/places.ts");
const fetchPage = async (url) => {
  asked.push(new URL(url).host);
  const html = pages[new URL(url).host];
  return html ? { ok: true, url, status: 200, html } : { ok: false, url, status: 0, html: "", error: "no" };
};
const { getCompanyContacts } = await load("lib/enrichment/contact.ts", {
  "lib/supabase/server": { getSupabaseAdmin: () => null },
  "lib/enrichment/fetch-page": { fetchPage },
});

const match = async (company, google) => {
  place = { id: "1", displayName: { text: google }, nationalPhoneNumber: "0161 496 0000" };
  return lookupPlace({ name: company });
};

test("a different business with a similar name is not a match", async () => {
  for (const [company, google] of [
    ["T.D. Haynes LTD", "Carter Haynes"],
    ["Auto Assist Plus LTD", "Auto Assist Group"],
    ["New Land Options Limited", "New Land Solutions Limited"],
    ["S.A.S. Plumbing & Heating (Scot) LTD", "SM Plumbing & Heating"],
    ["UK Health And Vitality Co LTD", "Vitality"],
  ]) {
    const r = await match(company, google);
    assert.equal(r.found, false, `${company} / ${google}`);
    assert.equal(r.phone, null);
  }
});

test("the same business under a shorter or fuller name still matches", async () => {
  for (const [company, google] of [
    ["Greggs PLC", "Greggs"],
    ["Starling Bank Limited", "Starling"],
    ["Blocks Online Limited", "Blocks Online - Block Management Software"],
    ["Northern Divers (Engineering) Limited", "Northern Divers"],
  ])
    assert.equal((await match(company, google)).found, true, `${company} / ${google}`);
});

test("only the same name scores 1, whatever its spacing and suffix", async () => {
  assert.equal((await match("Hh Sports Consultancy Limited", "H H Sports Consultancy Ltd")).best.matchScore, 1);
  assert.ok((await match("Security Wise Solutions Limited", "WISE Security Solutions Ltd")).best.matchScore < 1);
  assert.ok((await match("Starling Bank Limited", "Starling")).best.matchScore < 1);
});

const contacts = (over) =>
  getCompanyContacts({ number: "01234567", name: "Acme Roofing Ltd", postcode: "M1 1AA", placesPhone: "0161 496 0000", placesSource: "https://maps.google.com/x", ...over });

test("with no verified website, Google's phone needs the same name", async () => {
  assert.equal((await contacts({ placesScore: 0.85 })).phones.length, 0);
  assert.equal((await contacts({ placesScore: null })).phones.length, 0);
  assert.equal((await contacts({ placesScore: 0.85 })).status, "no_website");
  assert.equal((await contacts({ placesScore: 1 })).phones.length, 1);
});

test("a verified website keeps Google's phone alongside its own details", async () => {
  pages["acmeroofing.co.uk"] = '<title>Acme Roofing</title><p>Company 01234567, M1 1AA</p><a href="mailto:hello@acmeroofing.co.uk">Email</a>';
  const r = await contacts({ placesScore: 0.85 });
  assert.equal(r.website.host, "acmeroofing.co.uk");
  assert.deepEqual([r.emails.length, r.phones.length], [1, 1]);
});

test("initials count as part of the name", async () => {
  pages["ksconstruction.group"] = "<title>KS Construction Group</title>";
  const r = await contacts({ name: "K,S,K Group Ltd", placesWebsite: "https://ksconstruction.group", placesScore: 0.85 });
  assert.equal(r.website, null);
  await contacts({ name: "M.A.B Civils Ltd" });
  assert.ok(asked.includes("mabcivils.co.uk") && !asked.includes("civils.co.uk"), asked.join());
});

// ---- Google's terms: its details may be shown, never saved or exported --------

const GOOGLE = { id: "place-1", displayName: { text: "Acme Roofing" }, nationalPhoneNumber: "0161 496 0000", websiteUri: "https://acme-roofers.example", googleMapsUri: "https://maps.google.com/?cid=1", rating: 4.7, userRatingCount: 98731, formattedAddress: "1 High St" };
const LEAKS = ["496", "+44161", "maps.google", "4.7", "98731", "High St", "google", "Google"];
const live = async (tables) => {
  const stubs = { "lib/supabase/server": { getSupabaseAdmin: () => fakeDb(tables) }, "lib/enrichment/fetch-page": { fetchPage } };
  const { enrichCompany } = await load("lib/enrichment/index.ts", stubs);
  const { getCompanyContacts } = await load("lib/enrichment/contact.ts", stubs);
  const g = await enrichCompany({ number: "01234567", name: "Acme Roofing Ltd" });
  const c = await getCompanyContacts({ number: "01234567", name: "Acme Roofing Ltd", postcode: "M1 1AA", placesWebsite: g.websiteUrl, placesPhone: g.phone, placesSource: g.placesSource, placesScore: g.matchScore });
  return { g, c };
};
const google = (byId = () => Response.json(GOOGLE)) => {
  const calls = [];
  globalThis.fetch = async (url) => (calls.push(String(url).includes(":searchText") ? "search" : "id"), String(url).includes(":searchText") ? Response.json({ places: GOOGLE ? [GOOGLE] : [] }) : byId());
  return calls;
};
const clean = (tables) => {
  const saved = JSON.stringify([tables.company_enrichment, tables.company_contacts], (k, v) => (k === "checked_at" ? undefined : v));
  for (const leak of LEAKS) assert.ok(!saved.includes(leak), `saved ${leak}: ${saved}`);
};

test("Google's details reach the reader, and only its place ID is saved", async () => {
  google();
  const t = {};
  const { g, c } = await live(t);
  assert.deepEqual([g.phone, g.reviewCount, g.reviewRating], ["0161 496 0000", 98731, 4.7]);
  assert.equal(c.phones.length, 1);
  assert.deepEqual(t.company_enrichment[0].raw, { placeId: "place-1" });
  clean(t);
});

test("a repeat view asks Google by ID and still shows its phone beside the saved details", async () => {
  const calls = google();
  pages["acme-roofers.example"] = '<title>Acme Roofing</title><a href="mailto:hello@acme-roofers.example">Email</a>';
  const t = {};
  const first = await live(t);
  const second = await live(t);
  assert.deepEqual(calls, ["search", "id"]);
  assert.equal(second.c.cached, true);
  for (const { c } of [first, second]) assert.deepEqual([c.website.host, c.emails.length, c.phones.length, c.website.confidence], ["acme-roofers.example", 1, 1, "medium"]);
  clean(t);
  assert.equal(t.company_contacts[0].emails.length, 1, "what the company's own site says is kept");
});

test("a phone on both Google and the company's site is saved as the site's", async () => {
  google();
  pages["acme-roofers.example"] = '<title>Acme Roofing</title><a href="tel:01614960000">Call</a>';
  const t = {};
  const { c } = await live(t);
  assert.ok(c.phones[0].sources.includes("google-places"));
  assert.deepEqual(t.company_contacts[0].phones.map((p) => p.sources.includes("google-places")), [false]);
  assert.ok(t.company_contacts[0].phones[0].score < c.phones[0].score);
});

test("a site Google names that isn't provably theirs is not saved either", async () => {
  google();
  pages["acme-roofers.example"] = "<title>Something else</title>";
  const t = {};
  assert.equal((await live(t)).c.website, null);
  assert.ok(!JSON.stringify(t.company_contacts).includes("acme-roofers"));
});

test("a place Google has retired is searched for again; an outage isn't", async () => {
  const t = {};
  google();
  await live(t);
  const calls = google(() => new Response("", { status: 404 }));
  assert.equal((await live(t)).g.phone, "0161 496 0000");
  assert.deepEqual(calls, ["id", "search"]);
  google(() => new Response("", { status: 500 }));
  await assert.rejects(live(t));
});

test("no match is remembered without asking again, and old saved details are blanked", async () => {
  const t = { company_enrichment: [{ company_number: "01234567", website_url: "https://old.example", review_count: 9, places_source: "https://maps.google.com/old", raw: { phone: "0161 496 0000" }, checked_at: "2026-01-01" }] };
  const { enrichCompany } = await load("lib/enrichment/index.ts", { "lib/supabase/server": { getSupabaseAdmin: () => fakeDb(t) } });
  let calls = 0;
  globalThis.fetch = async () => (calls++, Response.json({ places: [] }));
  const ask = () => enrichCompany({ number: "01234567", name: "Acme Roofing Ltd" });
  assert.equal((await ask()).gbpPresent, false);
  assert.equal((await ask()).gbpPresent, false);
  assert.equal(calls, 1);
  const row = t.company_enrichment[0];
  assert.deepEqual([row.website_url, row.review_count, row.places_source, row.raw], [null, null, null, null]);
});

test("someone who opted out stays hidden, whether the number comes from Google or the saved copy", async () => {
  google();
  const t = {};
  await live(t);
  t.contact_suppressions = [{ value: "+441614960000" }];
  assert.equal((await live(t)).c.phones.length, 0);
});

test("a refused Google lookup is written to the log, without the key", async () => {
  const logged = [];
  const realError = console.error;
  const { GOOGLE_PLACES_API_KEY: before } = process.env;
  process.env.GOOGLE_PLACES_API_KEY = "secret-key";
  console.error = (...a) => logged.push(a.join(" "));
  globalThis.fetch = async () => new Response('{"error":{"status":"PERMISSION_DENIED"}}', { status: 403 });
  try {
    await assert.rejects(lookupPlace({ name: "Acme Ltd" }), /Places API 403/);
  } finally {
    console.error = realError;
    if (before === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = before;
  }
  assert.equal(logged.length, 1);
  assert.match(logged[0], /^\[places\] Places API 403: .*PERMISSION_DENIED/);
  assert.doesNotMatch(logged[0], /secret-key/);
});
