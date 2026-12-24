// PUBLIC company report — the SEO surface. Crawlable profile (overview,
// industry, location, people, filing history, basic market snapshot) with the
// deep intelligence gated behind sign-in. Logged-in users see the full report
// inline; logged-out visitors (and Googlebot) see the free preview + an
// "Unlock full intelligence" gate.
import { cache } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getCompanyBundle, getStoredCompany } from "@/lib/data";
import { StoredCompanyView } from "@/components/report/StoredCompanyView";
import { AHREFS_GAP_MS, classifyVisitor, companyPageAgents, isAhrefs, mustWait, Pace } from "@/lib/agent-telemetry";
import { METER_COOKIE } from "@/lib/meter";
import { getCompany, CompaniesHouseError } from "@/lib/companies-house";
import { quota } from "@/lib/ch-quota";
import { buildIntelligenceReport } from "@/lib/analytics";
import { getSimilarCompanies } from "@/lib/similar";
import { getRegionLive } from "@/lib/nomis";
import { enrichCompany, type CompanyEnrichment } from "@/lib/enrichment";
import { getCurrentUser } from "@/lib/supabase/server";
import { isPartner } from "@/lib/admin";
import { hasProAccess, canUseHistoricalData, contactAllowance, FREE_FILING_WINDOW } from "@/lib/access";
import { isWatched } from "@/lib/watchlist";
import { getSavedLens, getReportTourSeen } from "@/lib/profile";
import { getDirectorNetwork } from "@/lib/network";
import { siblingFor } from "@/lib/lead-signals";
import { contactsOnFile } from "@/lib/contactable";
import { Button } from "@/components/ds";
import { ErrorState } from "@/components/app/ErrorState";
import { CompanyProfile } from "@/components/app/CompanyProfile";
import { TrackCompanyCta } from "@/components/app/TrackCompanyCta";
import { RelatedGuides } from "@/components/RelatedGuides";
import { guidesForCompany } from "@/lib/guides";
import { linksForCompany } from "@/lib/company-links";
import { getCompanyFinancials } from "@/lib/enrichment/financials";
import { winsForCompany } from "@/lib/contracts/read";
import { getSectorFormationTrend } from "@/lib/sector-trend";
import { PublicReportChrome } from "@/components/report/PublicChrome";
import { PublicShell } from "@/components/public/PublicShell";
import { JsonLd } from "@/components/JsonLd";
import { SITE_URL } from "@/lib/site";
import { fmtDate } from "@/lib/format";

export const revalidate = 300;

// Backstop for the limit in middleware.ts. A little shorter, so a request
// middleware let through isn't refused here for arriving slightly early.
const ahrefsPace = new Pace(AHREFS_GAP_MS - 2_000);

/** Who is asking, and must they give way to people right now? Middleware sets
 *  x-ciq-meter on every request without a verified session (overwriting any
 *  value sent), so its absence means a signed-in customer. Cached per request:
 *  the metadata and the page both ask, and must count as one visit. */
const visitor = cache(async () => {
  const h = await headers();
  const v = classifyVisitor((name) => h.get(name), {
    signedIn: !h.has("x-ciq-meter"),
    returning: (h.get("cookie") ?? "").includes(`${METER_COOKIE}=`),
  });
  const tooFast = v.tier === "crawler" && isAhrefs(h.get("user-agent")) && ahrefsPace.take() > 0;
  return { ...v, wait: tooFast || mustWait(v.tier, quota.remaining()) };
});

export async function generateMetadata({ params }: { params: Promise<{ number: string }> }): Promise<Metadata> {
  const { number } = await params;
  // Metadata only needs the company profile (1 call) — not the full 5-call
  // bundle. The call dedupes with the page render's getCompany within the request.
  // Never throw from metadata — a CH error (404, 429, …) just yields a fallback title.
  // When Companies House is rate-limiting, the page may render our stored copy
  // (see below); give it the same title/description template from that row.
  const c =
    ((await visitor()).wait ? null : await getCompany(number).catch(() => null)) ??
    (await getStoredCompany(number)
      .then((st) =>
        st
          ? {
              name: st.name,
              number: st.number,
              status: st.status,
              incorporated: st.incorporated,
              address: st.postcode ? ({ postcode: st.postcode } as { line1?: string; locality?: string; postcode?: string }) : undefined,
            }
          : null
      )
      .catch(() => null));
  if (!c) return { title: "Company" };
  // Search Console (Oct 2026): company pages are found by LOOK-UP searches —
  // "<name> company address", "<name> companies house" — and the old snippet
  // ("<name> · CompaniesIQ" + a market-intelligence blurb) answered none of
  // them, so pages ranking 3–7 earned ~0% CTR. Lead with the name, say what the
  // page has, and put the registered office in the description itself.
  const address = [c.address?.line1, c.address?.locality, c.address?.postcode].filter(Boolean).join(", ");
  const status = c.status ? c.status.charAt(0).toUpperCase() + c.status.slice(1).replace(/-/g, " ") : "";
  const who = `${c.name} (${c.number})${address ? ` registered office: ${address}.` : "."}`;
  const since = c.incorporated ? `, incorporated ${fmtDate(c.incorporated)}` : "";
  // Longest first; the first that fits ~160 chars wins, so nothing is cut mid-word.
  const desc =
    [
      `${who} ${status}${since}. View directors and filing history.`,
      `${who} ${status}${since}.`,
      `${who}${status ? ` ${status}.` : ""}`,
    ].find((d) => d.length <= 160) ?? who;
  // Google shows ~60 characters; on a long name, shorten the promise, not the name.
  const title = `${c.name} — ${c.name.length > 20 ? "Address & Directors" : "Registered Address, Directors & Filings"}`;
  return {
    // absolute: the " · CompaniesIQ" suffix would push the useful part past
    // Google's ~60-character cut-off on all but the shortest names.
    title: { absolute: title },
    description: desc,
    alternates: { canonical: `/company/${c.number}` },
    openGraph: { title, description: desc, type: "profile", url: `${SITE_URL}/company/${c.number}` },
  };
}

export default async function CompanyPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  // Who is spending the Companies House quota? Counted first, so the requests
  // refused during a drain (which throw below) are included. One "[ch-agents]"
  // count line per instance per minute (lib/agent-telemetry.ts).
  const who = await visitor();
  companyPageAgents.record(who.label, who.wait);
  // getCompanyBundle returns null on 404; other Companies House errors (e.g. a
  // 429 rate-limit) throw — catch them and show a graceful "register busy" page
  // instead of a 500.
  let bundle;
  try {
    // Budget running low: crawlers, then visits with no sign of a person, then
    // search engines, get the answer they would get once it is gone (stored
    // copy, or a 5xx to come back later). Customers and people keep the rest.
    if (who.wait) {
      throw new CompaniesHouseError("Company page held back to keep the register available to customers.", 429, "rate_limited");
    }
    bundle = await getCompanyBundle(number);
  } catch (e) {
    if (e instanceof CompaniesHouseError && e.status === 404) notFound();
    // "Try again in a moment" is only true when the register itself is busy.
    // Anything else is ours to fix, and telling the visitor to keep refreshing
    // would leave them doing it forever.
    const busy = e instanceof CompaniesHouseError && e.kind === "rate_limited";
    if (busy) {
      // Rate-limited (crawler bursts can outrun the key: ~160 req/min vs 120).
      // A substantial stored copy renders as a labelled partial page; otherwise
      // throw, so the response is a 5xx (app router pages can't send 503):
      // crawlers neither index a "busy" page as this company's content nor keep
      // hammering — Google slows its crawl on 5xx. People get error.tsx.
      const stored = await getStoredCompany(number).catch(() => null);
      if (stored) {
        return (
          <PublicShell>
            <StoredCompanyView c={stored} />
          </PublicShell>
        );
      }
      throw e;
    }
    return (
      <PublicShell>
        <div className="screen">
          <ErrorState
            title="We couldn't load this company"
            body="Something went wrong on our side fetching this company from Companies House. It's logged — please try again shortly."
            actions={
              <>
                <Button href={`/company/${number}`} variant="primary" iconRight="arrowRight">
                  Try again
                </Button>
                <Button href="/search" variant="secondary">
                  Search companies
                </Button>
              </>
            }
            links={
              <>
                <Link href="/industry">Industries</Link>
                <Link href="/market">Markets</Link>
                <Link href="/city">Cities</Link>
                <Link href="/sources">Sources &amp; methodology</Link>
              </>
            }
          />
        </div>
      </PublicShell>
    );
  }
  if (!bundle) notFound();

  const c = bundle.company;
  const user = await getCurrentUser();
  // Intelligence is Pro-only: subscribers see the full report; everyone else
  // (anonymous or free) gets the public profile + a blurred Go-Pro teaser.
  const signedIn = !!user;
  const subscribed = await hasProAccess(user);
  const unlocked = subscribed;
  const partner = isPartner(user);
  // "Complete filing history" is an Analyst feature. Free accounts see the most
  // recent window instead. The FULL list still reaches the scorer below — the
  // opportunity score must not change with the reader's plan.
  const fullHistory = await canUseHistoricalData(user);

  // Metered free access, decided in middleware (a page cannot set cookies during
  // render). A logged-out visitor reads a few full reports before the gate
  // appears — Google's flexible-sampling guidance prefers that to a hard lead-in
  // gate, and a search visitor who lands on a blur just goes back to the SERP.
  const h = await headers();
  const metered = !signedIn && h.get("x-ciq-meter") === "allow";
  const meterLeft = Number(h.get("x-ciq-meter-left") ?? 0) || 0;

  const [economicLive, similar, enrichment, network, financials, trend, sibling, onFile, contractWins] = await Promise.all([
    getRegionLive(c.geo?.region),
    // 24 peers (not 6) so the Competitors tab has a table AND a score
    // chart worth drawing — it is one shared request per SIC code either way.
    getSimilarCompanies(c.number, c.sicCodes[0], c.geo?.region, 24, c.geo?.locality ?? c.address?.locality),
    // Digital-presence enrichment hits the paid Places API — only run it for
    // unlocked users so public crawler traffic never burns the quota.
    unlocked
      ? enrichCompany({
          number: c.number,
          name: c.name,
          locality: c.geo?.locality ?? c.address?.locality,
          postcode: c.address?.postcode ?? c.geo?.postcode,
        }).catch(() => null as CompanyEnrichment | null)
      : Promise.resolve(null as CompanyEnrichment | null),
    // Director network (shared-director connections) — gated, costs officer-
    // appointment calls, so unlocked-only.
    unlocked ? getDirectorNetwork(bundle.officers, c.number, c.name).catch(() => null) : Promise.resolve(null),
    // Financials from filed accounts (iXBRL) — free Companies House data, so
    // shown on the public report too. Phase 2 moves this to the register cache
    // (see docs/financials-ixbrl.md) to drop the per-request document fetch.
    getCompanyFinancials(c.number, { name: c.name }).catch(() => null),
    // Quarterly sector incorporations for the Market tab. Cached per sector for
    // an hour inside sector-trend.ts (shared with /industry pages), and null on
    // any failure, which simply omits the chart.
    c.primaryClassification?.sector
      ? getSectorFormationTrend(c.primaryClassification.sector).catch(() => null)
      : Promise.resolve(null),
    unlocked ? siblingFor(c, bundle.officers) : null,
    unlocked ? contactsOnFile([c.number]).catch(() => null) : null,
    // Public contract wins, from our own table (open data, shown to everyone).
    winsForCompany(c.number).catch(() => []),
  ]);
  const report = buildIntelligenceReport(c, economicLive);
  const watched = unlocked ? await isWatched(c.number).catch(() => false) : false;
  // Contact discovery is metered per plan. Read the allowance here so the card
  // renders in its correct state on first paint rather than flickering from
  // "buy this" to "you already have it" once the client asks.
  const contacts = unlocked
    ? await contactAllowance(user, c.number).catch(() => null)
    : null;
  // A signed-in user's saved lens ("what I sell") seeds the report; the client still
  // overrides it with a per-session switch.
  const [savedLens, tourSeen] = user
    ? await Promise.all([
        getSavedLens(user.id).catch(() => null),
        // First-visit tour seen-state (supabase/profiles-report-tour.sql).
        getReportTourSeen(user.id).catch(() => null),
      ])
    : [null, null];

  const orgSchema = {
    "@context": "https://schema.org",
    "@type": "Organization",
    // A stable @id, because the layout also emits an Organization for
    // CompaniesIQ itself. Two unlabelled Organization nodes leave a parser
    // guessing which one the page is actually about; this one is named as the
    // page's mainEntity below.
    "@id": `${SITE_URL}/company/${c.number}#organization`,
    name: c.name,
    identifier: c.number,
    url: `${SITE_URL}/company/${c.number}`,
    // The full registered office, not just the region. Rich Results flagged
    // streetAddress, addressLocality and postalCode as missing-but-optional —
    // and we hold all three, from the same Companies House record the page
    // already renders them from. A complete PostalAddress is what lets an
    // answer engine place the company, so partial data here was a straight loss.
    ...(c.address || (c.geo?.region && c.geo.region !== "Unknown")
      ? {
          address: {
            "@type": "PostalAddress",
            ...(c.address?.line1
              ? { streetAddress: [c.address.line1, c.address.line2].filter(Boolean).join(", ") }
              : {}),
            ...(c.address?.locality ? { addressLocality: c.address.locality } : {}),
            ...(c.geo?.region && c.geo.region !== "Unknown" ? { addressRegion: c.geo.region } : {}),
            ...(c.address?.postcode ? { postalCode: c.address.postcode } : {}),
            addressCountry: "GB",
          },
        }
      : {}),
    ...(c.incorporated ? { foundingDate: c.incorporated } : {}),
    // Answer engines quote status and dates directly; make both machine-readable
    // rather than leaving them to be parsed out of the prose.
    ...(c.dissolved ? { dissolutionDate: c.dissolved } : {}),
    ...(c.primaryClassification?.sector ? { knowsAbout: c.primaryClassification.sector } : {}),
  };
  // Paywall declaration — REQUIRED, not optional polish.
  //
  // We serve the gated intelligence to Googlebot in full (it is in the DOM,
  // blurred by CSS) while a logged-out human has to register to read it.
  // Google treats exactly that as cloaking unless the gated section is declared
  // with isAccessibleForFree:false and a hasPart cssSelector pointing at it —
  // and the documented penalty is the page not appearing in search at all.
  //
  // Only emitted when THIS response is gated. Signed-in readers have the
  // content, and so does anyone still inside their metered free reports, which
  // includes every crawler (they arrive without a meter cookie). Those renders
  // have no .intelgate__veil, so the declaration would name a missing element
  // and call content locked that we had just served in full.
  // https://developers.google.com/search/docs/appearance/structured-data/paywalled-content
  const paywallSchema = !signedIn && !metered
    ? {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "@id": `${SITE_URL}/company/${c.number}`,
        url: `${SITE_URL}/company/${c.number}`,
        name: `${c.name} — company report`,
        mainEntity: { "@id": `${SITE_URL}/company/${c.number}#organization` },
        isAccessibleForFree: false,
        hasPart: {
          "@type": "WebPageElement",
          isAccessibleForFree: false,
          // Must match the class on the wrapper around the gated content
          // (components/app/IntelGate.tsx). Google accepts .class selectors only.
          cssSelector: ".intelgate__veil",
        },
      }
    : null;

  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Companies", item: `${SITE_URL}/` },
      { "@type": "ListItem", position: 2, name: c.name, item: `${SITE_URL}/company/${c.number}` },
    ],
  };

  return (
    <>
      <JsonLd data={[orgSchema, breadcrumb, ...(paywallSchema ? [paywallSchema] : [])]} />
      <PublicReportChrome unlocked={unlocked} signedIn={signedIn}>
        <CompanyProfile
          company={c}
          officers={bundle.officers}
          filings={bundle.filings}
          filingLimit={fullHistory ? null : FREE_FILING_WINDOW}
          charges={bundle.charges}
          pscs={bundle.pscs}
          report={report}
          similar={similar}
          enrichment={enrichment}
          live={bundle.live}
          unlocked={unlocked}
          partner={partner}
          signedIn={signedIn}
          watched={watched}
          network={network}
          sibling={sibling}
          noWebsiteOn={onFile?.get(c.number)?.noWebsiteOn ?? null}
          savedLens={savedLens}
          metered={metered}
          meterLeft={meterLeft}
          financials={financials}
          contractWins={contractWins}
          contactEntitled={!!contacts && contacts.limit !== 0}
          contactRemaining={contacts?.remaining ?? null}
          contactCounted={!!contacts?.counted}
          trend={trend}
          tourSeen={tourSeen}
        />
        {/* The free-alerts band sits BELOW the report now, not above the company
            name. It predates the registration gate, and with the gate in place
            two orange asks 400px apart were competing: "create an account" and
            "give us your email instead". Ordered by commitment, they stop
            fighting — the gate is the primary ask, and this is the fallback for
            someone who does not want an account at all. */}
        {!signedIn ? (
          <TrackCompanyCta company={c.name} number={c.number} sector={c.primaryClassification?.sector} />
        ) : null}
        <div className="screen" style={{ paddingTop: 0 }}>
          <RelatedGuides
            title="Find more companies like this"
            guides={linksForCompany({
              sector: c.primaryClassification?.sector,
              town: c.address?.locality ?? c.geo?.locality,
              sicCodes: c.sicCodes,
            })}
            dark
          />
          <RelatedGuides guides={guidesForCompany()} dark />
        </div>
      </PublicReportChrome>
    </>
  );
}
