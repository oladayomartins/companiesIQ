import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { clientsOf, savedLookalikes } from "@/lib/lookalikes";
import { ErrorState } from "@/components/app/ErrorState";
import { LookalikesScreen } from "@/components/app/LookalikesScreen";
import { ProGate } from "@/components/app/ProGate";
import { Button } from "@/components/ds";

export const dynamic = "force-dynamic";
export const metadata = { title: "Similar to your clients" };

export default async function LookalikesPage() {
  const user = await getCurrentUser();
  if (!user || !(await hasProAccess(user))) {
    return (
      <ProGate
        shape="table"
        icon="users"
        title="Companies similar to your clients"
        features={[
          "Start from the clients you already have",
          "Up to 200 active companies in the same trades and areas",
          "How each one matches, in plain words",
        ]}
      />
    );
  }
  const [saved, list] = await Promise.all([clientsOf(user.id), savedLookalikes(user.id)]).catch((e) => {
    console.error("[lookalikes] not read", e instanceof Error ? e.message : e);
    return [null, null] as const;
  });
  if (!saved) {
    return (
      <div className="screen">
        <ErrorState inline title="This page didn't load" body="It has been logged on our side. The rest of the app still works." actions={<Button href="/app/lookalikes">Try again</Button>} />
      </div>
    );
  }
  // Saved or watched since the list was made: no longer a new name.
  return <LookalikesScreen clients={saved.clients.length} list={list && { ...list, companies: list.companies.filter((c) => !saved.known.has(c.number)) }} />;
}
