import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ds";
import { getCurrentUser } from "@/lib/supabase/server";
import { readInvite } from "@/lib/team";
import { JoinTeam } from "@/components/app/JoinTeam";

export const dynamic = "force-dynamic";
// The address is a private link: keep it out of search and referrers.
export const metadata: Metadata = {
  title: "Join your team · CompaniesIQ",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [invite, user] = await Promise.all([readInvite(token), getCurrentUser()]);
  const here = `/join/${encodeURIComponent(token)}`;
  return (
    <main className="auth-wrap" id="main-content" tabIndex={-1}>
      <div className="auth-card">
        <Link className="site-logo" href="/">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo/ciq-mark.svg" width={26} height={26} alt="" />
          <span className="site-logo__word">
            Companies<span className="site-logo__iq">IQ</span>
          </span>
        </Link>
        <div className="auth-box">
          {!invite ? (
            <>
              <h1 className="auth-title">This invitation has ended</h1>
              <p className="auth-sub">It has been used, withdrawn or has expired. Ask the person who invited you for a new one.</p>
              <Button href={user ? "/app" : "/sign-in"} variant="secondary" block>
                {user ? "Go to CompaniesIQ" : "Sign in"}
              </Button>
            </>
          ) : (
            <>
              <h1 className="auth-title">Join your team</h1>
              <p className="auth-sub">
                {invite.ownerEmail ?? "A colleague"} has invited you to their CompaniesIQ plan. You get your own sign-in, and
                there is nothing for you to pay.
              </p>
              {!user ? (
                <div className="auth-note">
                  <p>
                    Sign in as <strong>{invite.email}</strong> to accept. If you&apos;re new, that creates your account.
                  </p>
                  <Button href={`/sign-in?next=${encodeURIComponent(here)}`} variant="primary" block iconRight="arrowRight">
                    Sign in to accept
                  </Button>
                </div>
              ) : (
                <JoinTeam token={token} here={here} invited={invite.email} signedInAs={user.email ?? ""} />
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
