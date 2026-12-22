"use client";
import { useState } from "react";
import { Button } from "@/components/ds";
import { getSupabaseBrowser } from "@/lib/supabase/client";

/** The signed-in half of an invitation: accept it, or switch account. */
export function JoinTeam({ token, here, invited, signedInAs }: { token: string; here: string; invited: string; signedInAs: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wrongAccount = signedInAs.toLowerCase() !== invited;

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/team/join", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      });
      if (r.ok) {
        window.location.assign("/app");
        return;
      }
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      setError(d.error ?? "Couldn't accept the invitation. Please try again.");
    } catch {
      setError("Couldn't accept the invitation. Please try again.");
    }
    setBusy(false);
  }

  async function switchAccount() {
    setBusy(true);
    await getSupabaseBrowser()?.auth.signOut();
    window.location.assign(`/sign-in?next=${encodeURIComponent(here)}`);
  }

  return (
    <div className="auth-note">
      <p>
        {wrongAccount ? (
          <>
            This invitation is for <strong>{invited}</strong>, but you&apos;re signed in as <strong>{signedInAs}</strong>.
          </>
        ) : (
          <>
            You&apos;re signed in as <strong>{signedInAs}</strong>.
          </>
        )}
      </p>
      {error ? <p role="alert">{error}</p> : null}
      <Button variant="primary" block onClick={wrongAccount ? switchAccount : accept} disabled={busy}>
        {busy ? "One moment…" : wrongAccount ? "Switch account" : "Accept invitation"}
      </Button>
    </div>
  );
}
