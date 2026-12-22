// Whose contact details are these? A wrong match hands a customer another
// business's phone number. Runs the real code against fakes.  npm run test:contacts
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load } from "./lib-loader.mjs";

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
