import { getCurrentUser } from "@/lib/supabase/server";
import { canUseAlerts } from "@/lib/access";
import { planById } from "@/lib/subscription";
import { ProGate } from "@/components/app/ProGate";
import { AlertsScreen } from "@/components/app/AlertsScreen";

export const dynamic = "force-dynamic";
export const metadata = { title: "Alerts · CompaniesIQ" };

export default async function AlertsPage() {
  const user = await getCurrentUser();
  // Sold on Team and above. Gating this on hasProAccess handed it to Analyst,
  // who is not paying for it.
  if (!(await canUseAlerts(user))) {
    return (
      <ProGate
        shape="list"
        icon="bell"
        title="Alerts"
        plan={planById("team")}
        features={["New companies by sector, region or SIC code", "Companies dissolved in the markets you follow", "Sent daily by email, Slack or webhook"]}
      />
    );
  }
  return <AlertsScreen />;
}
