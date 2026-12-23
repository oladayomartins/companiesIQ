// POST /api/report/{number} — the company report as a PDF, for paying readers.
//
// Contact details are printed only when this reader has already looked the
// company up this month (or isn't metered), so a download never spends a lookup
// by itself: the button runs /api/contacts first when asked to.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { contactAllowance, hasProAccess } from "@/lib/access";
import { getCompanyBundle } from "@/lib/data";
import { buildIntelligenceReport } from "@/lib/analytics";
import { getSimilarCompanies } from "@/lib/similar";
import { getAccountsHistory, getCompanyFinancials } from "@/lib/enrichment/financials";
import { getCompanyContacts } from "@/lib/enrichment/contact";
import { DEFAULT_PROFILE, PROFILE_BY_KEY } from "@/lib/lens";
import { siblingFor } from "@/lib/lead-signals";
import { contactsOnFile } from "@/lib/contactable";
import { buildSalesReport } from "@/lib/report-brief";
import { renderReportPdf } from "@/lib/report-pdf";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, { params }: { params: Promise<{ number: string }> }) {
  const limited = rateLimit(req, "report-pdf", 10);
  if (limited) return limited;
  const { number } = await params;
  if (!/^[A-Z0-9]{6,8}$/i.test(number)) return NextResponse.json({ error: "Company not found." }, { status: 404 });

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in to download reports." }, { status: 401 });
  if (!(await hasProAccess(user))) return NextResponse.json({ error: "Report downloads are part of the paid plans." }, { status: 403 });

  const body = (await req.json().catch(() => null)) as { profile?: unknown; other?: unknown; contacts?: unknown } | null;
  const profileKey = typeof body?.profile === "string" && PROFILE_BY_KEY[body.profile] ? body.profile : DEFAULT_PROFILE;
  const otherText = typeof body?.other === "string" ? body.other : undefined;

  let bundle;
  try {
    bundle = await getCompanyBundle(number);
  } catch {
    return NextResponse.json({ error: "Companies House is busy. Try again in a minute." }, { status: 503 });
  }
  if (!bundle) return NextResponse.json({ error: "Company not found." }, { status: 404 });
  const c = bundle.company;

  const allowance = body?.contacts === true ? await contactAllowance(user, c.number).catch(() => null) : null;
  const mayShowContacts = !!allowance?.allowed && (!!allowance.counted || allowance.limit === -1);

  try {
    const [similar, financials, years, contacts, sibling, onFile] = await Promise.all([
      getSimilarCompanies(c.number, c.sicCodes[0], c.geo?.region, 24, c.geo?.locality ?? c.address?.locality),
      getCompanyFinancials(c.number, { name: c.name }).catch(() => null),
      getAccountsHistory(c.number).catch(() => null),
      // No Google details are passed in: they may not be put in a download.
      mayShowContacts
        ? getCompanyContacts({ number: c.number, name: c.name, postcode: c.address?.postcode ?? c.geo?.postcode }).catch(() => null)
        : null,
      siblingFor(c, bundle.officers),
      contactsOnFile([c.number]).catch(() => null),
    ]);

    const report = buildSalesReport({
      ...bundle,
      report: buildIntelligenceReport(c),
      enrichment: null,
      profileKey,
      otherText,
      financials,
      similar,
      contacts,
      sibling,
      noWebsiteOn: onFile?.get(c.number)?.noWebsiteOn ?? null,
      // The several-years read failed: fall back to the two years already held.
      years: years ?? (financials?.periodEnd ? [
        { periodEnd: financials.periodEnd, type: financials.accountsType, turnover: financials.turnover, netAssets: financials.netAssets, cash: financials.cash, employees: financials.employees },
        ...(financials.prevPeriodEnd ? [{ periodEnd: financials.prevPeriodEnd, type: null, turnover: financials.prevTurnover, netAssets: financials.prevNetAssets, cash: null, employees: financials.prevEmployees }] : []),
      ] : []),
    });
    const pdf = await renderReportPdf(report);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="companiesiq-${c.number}-report.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    console.error("[report-pdf] failed", c.number, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "The report could not be made. Try again shortly." }, { status: 500 });
  }
}
