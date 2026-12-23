"use client";
// "Download report": the PDF. When the reader's plan includes contact lookups it
// first asks whether to include them, because a new one uses up a lookup.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ds";
import { downloadBlob } from "@/lib/csv";
import { toast } from "@/lib/toast";

export function ReportDownload({ number, profileKey, otherText, canLookUp, counted, remaining }: {
  number: string;
  profileKey: string;
  otherText: string;
  /** The plan includes contact lookups. */
  canLookUp: boolean;
  /** Already looked up this month, so including contacts is free. */
  counted: boolean;
  /** Lookups left; -1 = unlimited. */
  remaining: number | null;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [include, setInclude] = useState(true);
  const [done, setDone] = useState(counted);
  const box = useRef<HTMLDivElement>(null);
  const free = done || remaining === -1;
  const none = !free && !remaining;

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("keydown", key);
    document.addEventListener("mousedown", away);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("mousedown", away);
    };
  }, [open]);

  async function download(contacts: boolean) {
    setOpen(false);
    try {
      if (contacts && !done) {
        setBusy("Finding contacts…");
        const res = await fetch(`/api/contacts/${encodeURIComponent(number)}`, { method: "POST" });
        if (res.ok) setDone(true);
        else {
          contacts = false;
          toast("Contact details could not be looked up, so the report is without them.", { tone: "info" });
        }
      }
      setBusy("Making the PDF…");
      const res = await fetch(`/api/report/${encodeURIComponent(number)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profile: profileKey, other: otherText, contacts }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        toast(body?.error ?? "The report could not be made. Try again shortly.", { tone: "error" });
        return;
      }
      downloadBlob(`companiesiq-${number}-report.pdf`, await res.blob());
      toast("Report downloaded", { tone: "info" });
    } catch {
      toast("The report could not be downloaded. Check your connection and try again.", { tone: "error" });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="report-dl" ref={box}>
      <Button variant="primary" iconLeft="download" disabled={!!busy} aria-expanded={canLookUp ? open : undefined} onClick={() => (canLookUp ? setOpen((v) => !v) : download(false))}>
        {busy ?? "Download report"}
      </Button>
      {open ? (
        <div className="report-dl__panel" role="group" aria-label="Report options">
          <label className="report-dl__opt">
            <input type="checkbox" checked={include && !none} disabled={none} onChange={(e) => setInclude(e.target.checked)} />
            <span>
              <strong>Include contact details</strong>
              <span>
                {none
                  ? "You have used all your contact lookups this month."
                  : free
                    ? "Email, phone and website from the company's own site. No extra lookup used."
                    : `Email, phone and website from the company's own site. Uses 1 of the ${remaining} lookups you have left this month.`}
              </span>
            </span>
          </label>
          <Button variant="primary" onClick={() => download(include && !none)}>
            Download PDF
          </Button>
        </div>
      ) : null}
    </div>
  );
}
