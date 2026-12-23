import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { getSavedLens } from "@/lib/profile";
import { readTerritory } from "@/lib/territory";
import { ANYONE, readChoice, SELLS, tradeFor, TOWNS } from "@/lib/territory-rules";
import { ErrorState } from "@/components/app/ErrorState";
import { ProGate } from "@/components/app/ProGate";
import { Button } from "@/components/ds";
import { TerritoryScreen } from "@/components/app/TerritoryScreen";

export const dynamic = "force-dynamic";
export const metadata = { title: "Territory" };

export default async function TerritoryPage({ searchParams }: { searchParams: Promise<{ region?: string; sell?: string; to?: string }> }) {
  const user = await getCurrentUser();
  if (!user || !(await hasProAccess(user))) {
    return (
      <ProGate
        shape="table"
        icon="pin"
        title="Territory view"
        features={[
          "New companies you could sell to, town by town",
          "How many companies already sell what you sell there",
          "Open the full list for any town",
        ]}
      />
    );
  }
  const sp = await searchParams;
  const saved = await getSavedLens(user.id);
  const sell = tradeFor(sp.sell)?.key ?? SELLS[saved ?? ""] ?? "";
  const to = tradeFor(sp.to)?.key ?? ANYONE.key;
  const region = sp.region && Object.hasOwn(TOWNS, sp.region) ? sp.region : "";
  const choice = readChoice(region, sell, to);
  const found = choice
    ? await readTerritory(choice).catch((e) => (console.error("[territory] not read", e instanceof Error ? e.message : e), null))
    : null;
  return (
    <TerritoryScreen key={`${region}|${sell}|${to}`} region={region} sell={sell} to={to} rows={found?.rows ?? null} missing={found?.missing ?? 0}>
      {choice && !found ? <ErrorState inline title="These towns didn't load" body="It has been logged on our side. The rest of the app still works." actions={<Button href="/app/territory">Start again</Button>} /> : null}
    </TerritoryScreen>
  );
}
