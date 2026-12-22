"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input, Icon } from "@/components/ds";
import { PROFILES, PROFILE_BY_KEY } from "@/lib/lens";
import { readLensChoice, rememberLensChoice } from "@/lib/lens-choice";
import { toast } from "@/lib/toast";

const GROUPS = [...new Set(PROFILES.map((p) => p.group))];

// First-run card on the dashboard. The server decides which questions are still
// open (lib/onboarding.ts). "What do you sell?" comes first: it sets how every
// company is scored. Skippable, and saved in one call to /api/profile.
export function OnboardingPrompt({
  askName,
  askLens,
  suggestedName,
  suggestedCompany,
}: {
  askName: boolean;
  askLens: boolean;
  suggestedName: string;
  suggestedCompany: string;
}) {
  const router = useRouter();
  const [profile, setProfile] = useState("");
  const [other, setOther] = useState("");
  const [name, setName] = useState(suggestedName);
  const [company, setCompany] = useState(suggestedCompany);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [hidden, setHidden] = useState(false);

  // Someone who picked before signing up shouldn't have to pick again.
  useEffect(() => {
    if (!askLens) return;
    const chosen = readLensChoice();
    if (chosen.profile) setProfile((p) => p || chosen.profile!);
    if (chosen.other) setOther((o) => o || chosen.other!);
  }, [askLens]);

  if (hidden) return null;

  async function post(payload: Record<string, unknown>) {
    try {
      const r = await fetch("/api/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      return r.ok;
    } catch {
      return false;
    }
  }

  const ready = askLens ? !!profile : !!name.trim();

  async function save() {
    if (!ready) return;
    setBusy(true);
    setFailed(false);
    const ok = await post({
      ...(askLens ? { lens_profile: profile, lens_other: other } : {}),
      ...(askName && name.trim() ? { full_name: name, company } : {}),
      onboarded: true,
    });
    setBusy(false);
    if (!ok) return setFailed(true); // keep the answers on screen
    if (askLens) {
      rememberLensChoice(profile, other);
      toast(profile === "other" ? "Saved. Companies are scored on general opportunity for now." : `Saved. Companies are now scored for ${PROFILE_BY_KEY[profile].label}.`);
    }
    setHidden(true);
    router.refresh(); // so the dashboard greeting updates immediately
  }

  async function skip() {
    setHidden(true);
    await post({ onboarded: true }); // mark done so it doesn't reappear
  }

  return (
    <section className="onboard" aria-labelledby="onboard-title">
      <button type="button" className="onboard__close" aria-label="Skip" onClick={skip}>
        <Icon name="x" size={16} />
      </button>
      <h2 className="onboard__title" id="onboard-title">
        {askName ? "Welcome to CompaniesIQ" : "One quick question"}
      </h2>
      <p className="onboard__sub">
        {askLens
          ? "Tell us what you sell and we'll score every company for how well it fits. You can change it on any company page."
          : "What should we call you? It personalises your dashboard."}
      </p>
      <div className="onboard__fields">
        {askLens ? (
          <div className="ciq-field onboard__sell">
            <label className="ciq-field__label" htmlFor="onboard-sell">
              What do you sell?
            </label>
            <div className="ciq-select ciq-select--md">
              <select id="onboard-sell" value={profile} onChange={(e) => setProfile(e.target.value)}>
                <option value="" disabled>
                  Choose the closest match
                </option>
                {GROUPS.map((g) => (
                  <optgroup key={g} label={g}>
                    {PROFILES.filter((p) => p.group === g).map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <span className="ciq-select__chev">
                <Icon name="chevronDown" size={16} />
              </span>
            </div>
          </div>
        ) : null}
        {askLens && profile === "other" ? (
          <Input label="In a few words (optional)" placeholder="e.g. commercial waste contracts" maxLength={200} value={other} onChange={(e) => setOther(e.target.value)} />
        ) : null}
        {askName ? (
          <>
            <Input label={askLens ? "Your name (optional)" : "Your name"} placeholder="Jane Smith" value={name} onChange={(e) => setName(e.target.value)} />
            <Input label="Company (optional)" placeholder="Acme Ltd" value={company} onChange={(e) => setCompany(e.target.value)} />
          </>
        ) : null}
      </div>
      <div className="onboard__actions">
        <Button variant="primary" onClick={save} disabled={busy || !ready} iconRight="arrowRight">
          {busy ? "Saving…" : "Save"}
        </Button>
        <button type="button" className="onboard__skip" onClick={skip}>
          Skip for now
        </button>
        {failed ? (
          <span className="onboard__error" role="alert">
            That didn&apos;t save. Try again.
          </span>
        ) : null}
      </div>
    </section>
  );
}
