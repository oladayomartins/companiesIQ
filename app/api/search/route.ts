import { NextRequest, NextResponse } from "next/server";
import { search, explore } from "@/lib/data";
import { checkStep, hasChecks, readCursor, type CheckFilters } from "@/lib/checked-list";
import { rateLimit } from "@/lib/rate-limit";
import type { SearchResult } from "@/lib/types";
import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { readRegisterQuery } from "@/lib/register-search";
import { readTrigger } from "@/lib/triggers";
import { withStoredSignals } from "@/lib/lead-signals";
import { readContactFilter } from "@/lib/contact-filter";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // a step of the filing, accounts and owner checks

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const { q, facets, hasFacets } = readRegisterQuery(sp);
  // Not a facet: a paginated plain query stays on the same (name-search)
  // endpoint across pages rather than switching to advanced search.
  const startIndex = Math.max(0, Number(sp.get("start") || 0) || 0);

  // Filters Companies House can't apply, checked company by company in steps
  // (lib/checked-list.ts). Financial ones are a paid feature: gated here, so they
  // are ignored for free users whatever the client sends.
  const pro = await hasProAccess(await getCurrentUser());
  const amount = (k: string) => Math.max(0, Number(sp.get(k) || 0) || 0) || undefined;
  const checks: CheckFilters = {
    accountsOverdue: sp.get("accountsOverdue") === "1" || undefined,
    accountsDueDays: amount("accountsDue"),
    confirmationDue: sp.get("confirmationDue") === "1" || undefined,
    ownerNationality: sp.get("nationality")?.trim() || undefined,
    minNetWorth: pro ? amount("minNetWorth") : undefined,
    minTurnover: pro ? amount("minTurnover") : undefined,
    minEmployees: pro ? amount("minEmployees") : undefined,
    hasAccounts: (pro && sp.get("hasAccounts") === "1") || undefined,
    trading: (pro && sp.get("trading") === "1") || undefined,
    trigger: pro ? readTrigger(sp.get("trigger")) : undefined,
    contact: pro ? readContactFilter(sp.get("contact")) : undefined,
  };
  const labelled = async <T extends { results: SearchResult[] }>(r: T) => NextResponse.json(pro ? { ...r, results: await withStoredSignals(r.results) } : r);
  const cursor = readCursor(sp.get("cursor"));

  try {
    if (hasChecks(checks)) {
      // The first step is open to everyone; going further through the list is paid.
      if (sp.has("cursor")) {
        if (!cursor) return NextResponse.json({ error: "That search has changed. Run it again." }, { status: 400 });
        if (!pro) return NextResponse.json({ error: "Checking the whole list is part of the paid plans." }, { status: 403 });
        const limited = rateLimit(req, "search-check", 40);
        if (limited) return limited;
      }
      return NextResponse.json(await checkStep({ ...facets, q: q || undefined }, checks, cursor));
    }
    // Newest first has to be asked for: Companies House returns matches in no
    // order, so sorting one page of them only sorts that page.
    const newest = sp.get("sort") === "new";
    if (q && !hasFacets && !newest) {
      const r = await search(q, startIndex);
      return labelled(r);
    }
    const r = await explore({
      ...facets,
      q: q || undefined,
      size: 40,
      startIndex,
      newest,
      // On-site search wants the real register total for sector searches.
      sectorBySic: true,
    });
    return labelled(r);
  } catch (e) {
    console.error("search failed", e);
    return NextResponse.json(
      { error: "Search failed", total: 0, results: [], live: false },
      { status: 502 }
    );
  }
}
