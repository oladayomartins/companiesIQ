import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { getWatchedCompanies } from "@/lib/watchlist";
import { ProGate } from "@/components/app/ProGate";
import { WatchlistsScreen } from "@/components/app/WatchlistsScreen";

export const dynamic = "force-dynamic";
export const metadata = { title: "Watchlists · CompaniesIQ" };

export default async function WatchlistsPage() {
  const user = await getCurrentUser();
  if (!(await hasProAccess(user))) {
    return (
      <ProGate
        shape="list"
        icon="bookmark"
        title="Watchlists"
        features={[
          "A daily email when a watched company files something new",
          "Warning signs at your own clients: strike-off notices, insolvency and late accounts",
          "One place for every company you watch",
        ]}
      />
    );
  }
  const companies = await getWatchedCompanies();
  return <WatchlistsScreen companies={companies} />;
}
