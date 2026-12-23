import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { getSavedLens } from "@/lib/profile";
import { todaysList } from "@/lib/daily-leads";
import { PROFILE_BY_KEY } from "@/lib/lens";
import { fmtDate } from "@/lib/format";
import { Card, Button } from "@/components/ds";
import { ErrorState } from "@/components/app/ErrorState";
import { ProGate } from "@/components/app/ProGate";
import { BuildLeads, LeadRows } from "@/components/app/DailyLeads";

export const dynamic = "force-dynamic";
export const metadata = { title: "Daily Top 10" };

export default async function LeadsPage() {
  const user = await getCurrentUser();
  if (!user || !(await hasProAccess(user))) {
    return (
      <ProGate
        shape="list"
        icon="star"
        title="Daily Top 10"
        features={[
          "Ten companies each morning, chosen for what you sell",
          "The dated reason to contact each one",
          "Whether each company looks to be trading, with the evidence",
        ]}
      />
    );
  }
  const [lens, list] = await Promise.all([
    getSavedLens(user.id),
    todaysList(user.id).catch((e) => {
      console.error("[daily-leads] list not read", e instanceof Error ? e.message : e);
      return undefined;
    }),
  ]);
  const sells = lens && lens !== "other" ? PROFILE_BY_KEY[lens]?.label : null;

  return (
    <div className="screen">
      <div className="screen-head">
        <div>
          <div className="app-eyebrow">{list ? fmtDate(list.day) : "Today"}</div>
          <h1 className="screen-title">Daily Top 10</h1>
        </div>
        <Button href="/search#saved" variant="secondary">
          Choose your markets
        </Button>
      </div>
      <p className="muted lead-basis">
        {sells ? `Chosen for ${sells}` : "Chosen on general opportunity"}
        {list ? (list.basis ? `, from your saved markets: ${list.basis}.` : ", from the whole UK. Save a search and tomorrow's list comes from that market instead.") : "."}{" "}
        Companies where something has changed come first; a filing due soon only fills the gaps. A company you have been shown is not repeated for six months.
      </p>
      {list === undefined ? (
        <ErrorState inline title="Today's list didn't load" body="It has been logged on our side. The rest of the app still works." actions={<Button href="/app/leads">Try again</Button>} />
      ) : (
        <Card>{list ? <LeadRows leads={list.leads} /> : <BuildLeads />}</Card>
      )}
      {list && list.leads.length < 10 ? <p className="muted lead-basis">Only {list.leads.length} of the companies checked today had a good enough reason. A wider market gives more.</p> : null}
    </div>
  );
}
