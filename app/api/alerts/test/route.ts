// "Test run" on the Alerts page: shows what each of the signed-in user's rules
// matches right now. Never delivers and never records, so a test can't use up
// or repeat a real alert. (The delivering run, /api/alerts/run, is cron-only.)
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServer, getCurrentUser, isSupabaseConfigured } from "@/lib/supabase/server";
import { canUseAlerts } from "@/lib/access";
import { parseAlertInput, type AlertRule } from "@/lib/alerts";
import { searchForRule, ALERT_WINDOW_DAYS } from "@/lib/alert-search";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** A rule can cost several register calls; a test covers the newest few. */
const MAX_RULES = 10;

async function rulesToTest(req: NextRequest): Promise<AlertRule[] | NextResponse> {
  if (!isSupabaseConfigured()) {
    // Local demo mode keeps rules in the browser, so they arrive in the body.
    if (process.env.NODE_ENV === "production") return NextResponse.json({ error: "Alerts are not available." }, { status: 503 });
    const body = (await req.json().catch(() => ({}))) as { alerts?: { id?: unknown }[] };
    return (Array.isArray(body.alerts) ? body.alerts : []).flatMap((a) => {
      const parsed = parseAlertInput(a);
      return parsed.ok ? [{ ...parsed.rule, id: String(a.id ?? ""), active: true }] : [];
    });
  }
  const supabase = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!supabase || !user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!(await canUseAlerts(user))) {
    return NextResponse.json({ error: "Alerts are available on the Team and Enterprise plans." }, { status: 403 });
  }
  const { data, error } = await supabase
    .from("alerts")
    .select("*")
    .eq("user_id", user.id)
    .eq("active", true)
    .order("created_at", { ascending: false })
    .limit(MAX_RULES);
  if (error) {
    console.error("[alerts] test could not load rules", error.message);
    return NextResponse.json({ error: "Could not load your alerts." }, { status: 502 });
  }
  return (data ?? []) as AlertRule[];
}

export async function POST(req: NextRequest) {
  const rules = await rulesToTest(req);
  if (rules instanceof NextResponse) return rules;
  const report: { id: string; matches: number | null; capped: boolean }[] = [];
  for (const rule of rules.slice(0, MAX_RULES)) {
    try {
      const r = await searchForRule(rule);
      report.push({ id: rule.id, matches: r.matches.length, capped: r.capped });
    } catch {
      report.push({ id: rule.id, matches: null, capped: false }); // register busy
    }
  }
  return NextResponse.json({ days: ALERT_WINDOW_DAYS, report });
}
