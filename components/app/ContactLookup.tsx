"use client";
// Looks up contact details for a few companies, one at a time. Each company not
// already looked up this month uses one of the plan's look-ups, so it only ever
// runs on a click and the button says so.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ds";
import { printable } from "@/lib/report-brief";
import { onFileLabel } from "@/lib/contact-filter";
import { LOOK_BATCH } from "@/lib/list-check";
import type { CompanyContacts } from "@/lib/enrichment/contact-types";
import { toast } from "@/lib/toast";

export function ContactLookup({ numbers, label, onDone }: { numbers: string[]; label: string; onDone: (found: Map<string, string | undefined>) => void }) {
  const [at, setAt] = useState<number | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);
  const batch = numbers.slice(0, LOOK_BATCH);

  async function run() {
    const found = new Map<string, string | undefined>();
    let problem: string | null = null;
    for (const [i, number] of batch.entries()) {
      if (!live.current) return; // left the page: stop spending look-ups
      setAt(i + 1);
      try {
        const r = await fetch(`/api/contacts/${encodeURIComponent(number)}`, { method: "POST" });
        const d = (await r.json().catch(() => ({}))) as { contacts?: CompanyContacts; error?: string };
        if (r.status === 401 || r.status === 403) {
          problem = d.error ?? "No look-ups left this month.";
          break;
        }
        if (!r.ok || !d.contacts) {
          problem = "Some companies could not be looked up. Try them again shortly.";
          continue;
        }
        const usable = (ps: CompanyContacts["emails"]) => ps.some((p) => printable(p) && p.confidence !== "low");
        found.set(number, onFileLabel({ email: usable(d.contacts.emails), phone: usable(d.contacts.phones), website: !!d.contacts.website, noWebsiteOn: null }) ?? undefined);
      } catch {
        problem = "Some companies could not be looked up. Check your connection.";
      }
    }
    if (!live.current) return;
    setAt(null);
    const hits = [...found.values()].filter(Boolean).length;
    toast(`Looked up ${found.size}. Details found for ${hits}.${problem ? ` ${problem}` : ""}`, { tone: problem ? "error" : "info", duration: 8000 });
    if (found.size) onDone(found);
  }

  if (!batch.length) return null;
  return (
    <Button variant="secondary" size="sm" onClick={run} disabled={at != null} title={`Uses up to ${batch.length} of this month's contact look-ups`}>
      {at != null ? `Looking up ${at} of ${batch.length}…` : `${label} (uses up to ${batch.length} look-up${batch.length === 1 ? "" : "s"})`}
    </Button>
  );
}
