// GET /api/market-summary?sector=&place=&region= → MarketSummary | null
// Public: counts of the public register (see lib/market-summary.ts). Cached
// server-side for 6h per (sector, location), so repeat views cost nothing.
import { NextRequest, NextResponse } from "next/server";
import { getMarketSummary, getTownSummary } from "@/lib/market-summary";

export const dynamic = "force-dynamic";

const param = (v: string | null) => (v && v.trim() ? v.trim().slice(0, 80) : null);

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const [sector, place, region] = ["sector", "place", "region"].map((k) => param(sp.get(k)));
  const summary = place ? await getTownSummary(sector, place) : await getMarketSummary({ sector, region });
  // A missing count means Companies House was busy just now: don't let it stick.
  return NextResponse.json({ summary }, { headers: { "cache-control": summary ? "public, max-age=600" : "no-store" } });
}
