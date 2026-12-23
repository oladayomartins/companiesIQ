import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { getDueProspects, getProspectLists, getProspectList } from "@/lib/prospects";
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
  const selId = showDue ? undefined : (list ?? lists[0]?.id);
  const [due, selected] = await Promise.all([getDueProspects(lists, today), selId ? getProspectList(selId) : null]);

  return <ProspectsScreen key={showDue ? "due" : selId} lists={lists} selected={selected} due={due} showDue={showDue} today={today} />;
}
