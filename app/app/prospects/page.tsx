import { getCurrentUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { getDueProspects, getProspectLists, getProspectList } from "@/lib/prospects";
import { learnFrom } from "@/lib/outcome-rules";
import { outcomesOf } from "@/lib/outcomes";
import { ukToday } from "@/lib/lead-status";
import { ProGate } from "@/components/app/ProGate";
import { ProspectsScreen } from "@/components/app/ProspectsScreen";

export const dynamic = "force-dynamic";
export const metadata = { title: "Prospects · CompaniesIQ" };

export default async function ProspectsPage({ searchParams }: { searchParams: Promise<{ list?: string; view?: string }> }) {
  const user = await getCurrentUser();
  if (!(await hasProAccess(user))) {
    return (
      <ProGate
        shape="list"
        icon="bookmark"
        title="Prospect lists"
        features={[
          "Save qualified companies to lead lists",
          "Track each lead: status, notes and a follow-up date",
          "Export any list to CSV for your CRM or outreach",
        ]}
      />
    );
  }

  const { list, view } = await searchParams;
  const today = ukToday();
  const lists = await getProspectLists();
  const showDue = view === "due";
  const showResults = view === "results";
  const selId = showDue || showResults ? undefined : (list ?? lists[0]?.id);
  const db = getSupabaseAdmin();
  const [due, selected, results] = await Promise.all([
    getDueProspects(lists, today),
    selId ? getProspectList(selId) : null,
    showResults && user && db
      ? outcomesOf(db, user.id).then((o) => learnFrom(o)).catch((e) => (console.error("[outcomes] not read", e instanceof Error ? e.message : e), null))
      : null,
  ]);

  return <ProspectsScreen key={showDue || showResults ? view : selId} lists={lists} selected={selected} due={due} showDue={showDue} showResults={showResults} results={results} today={today} />;
}
