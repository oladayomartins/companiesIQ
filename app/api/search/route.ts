import { NextRequest, NextResponse } from "next/server";
import { search, explore, exploreWithFiling } from "@/lib/data";
import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { readRegisterQuery } from "@/lib/register-search";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const { q, facets, hasFacets } = readRegisterQuery(sp);
  // Not a facet: a paginated plain query stays on the same (name-search)
  // endpoint across pages rather than switching to advanced search.
  const startIndex = Math.max(0, Number(sp.get("start") || 0) || 0);

  // Filing-status filters (accountant queries) — only the register cache can
  // answer these, since Companies House search can't filter on filing status.
  const accountsOverdue = sp.get("accountsOverdue") === "1";
  const accountsDueDays = Number(sp.get("accountsDue") || 0) || 0;
  const confirmationDue = sp.get("confirmationDue") === "1";
  const ownerNationality = sp.get("nationality") || undefined;

  // Financial filters (size/health) are a paid feature — gate server-side so
  // they're ignored for free users regardless of what the client sends.
  const pro = await hasProAccess(await getCurrentUser());
  const minNetWorth = pro ? Number(sp.get("minNetWorth") || 0) || 0 : 0;
  const minTurnover = pro ? Number(sp.get("minTurnover") || 0) || 0 : 0;
  const minEmployees = pro ? Number(sp.get("minEmployees") || 0) || 0 : 0;
  const hasAccounts = pro && sp.get("hasAccounts") === "1";
  const needsFinancial = minNetWorth > 0 || minTurnover > 0 || minEmployees > 0 || hasAccounts;

  // Both filing status and owner nationality need per-company enrichment (CH
  // search can't filter on either) — handled by the request-driven path.
  const needsEnrichment = accountsOverdue || accountsDueDays > 0 || confirmationDue || !!ownerNationality || needsFinancial;

  try {
    if (needsEnrichment) {
      // Request-driven: enrich the live search candidates (filing status and/or
      // owner nationality) on demand, cached, then filter — no pre-loaded register.
      const r = await exploreWithFiling(
        {
          ...facets,
          q: q || undefined,
          size: 40,
          startIndex,
          sectorBySic: true, // same companies as the plain search
        },
        {
          accountsOverdue: accountsOverdue || undefined,
          accountsDueDays: accountsDueDays || undefined,
          confirmationDue: confirmationDue || undefined,
          minNetWorth: minNetWorth || undefined,
          minTurnover: minTurnover || undefined,
          minEmployees: minEmployees || undefined,
          hasAccounts: hasAccounts || undefined,
        },
        ownerNationality
      );
      return NextResponse.json(r);
    }
    if (q && !hasFacets) {
      const r = await search(q, startIndex);
      return NextResponse.json(r);
    }
    const r = await explore({
      ...facets,
      q: q || undefined,
      size: 40,
      startIndex,
      // On-site search wants the real register total for sector searches.
      sectorBySic: true,
    });
    return NextResponse.json(r);
  } catch (e) {
    console.error("search failed", e);
    return NextResponse.json(
      { error: "Search failed", total: 0, results: [], live: false },
      { status: 502 }
    );
  }
}
