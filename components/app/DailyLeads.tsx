"use client";
// Today's ten leads, as rows, and the button that builds the list when the
// morning job didn't reach this customer.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, CardBody } from "@/components/ds";
import { TradingBadge } from "@/components/app/TradingBadge";
import type { DailyLead } from "@/lib/daily-lead-rules";
import { fmtDate } from "@/lib/format";

export function LeadRows({ leads }: { leads: DailyLead[] }) {
  return (
    <CardBody flush>
      {leads.map((l, i) => (
        <Link key={l.number} href={`/company/${l.number}`} className="alert-row lead-row">
          <span className="hotspot__rank">{i + 1}</span>
          <div className="alert-row__main">
            <div className="alert-row__name">{l.name}</div>
            <div className="alert-row__rule">{[l.trade, l.town].filter(Boolean).join(" · ")}</div>
            <p className="lead-row__why">
              <strong>
                {l.reason.title}
                {l.reason.date && !/^(due|overdue)$/.test(l.reason.id) ? `, ${fmtDate(l.reason.date)}` : ""}.
              </strong>{" "}
              {l.reason.detail}
            </p>
            {l.learned ? <p className="lead-row__why muted">From your results: {l.learned}</p> : null}
            <div className="cell-tags">
              <TradingBadge label={l.trading} note={l.tradingNote} />
              {l.onFile ? <Badge tone="info">{l.onFile}</Badge> : null}
            </div>
          </div>
        </Link>
      ))}
    </CardBody>
  );
}

export function BuildLeads() {
  const router = useRouter();
  const [state, setState] = useState<"working" | "none" | string>("working");
  const asked = useRef(false);

  async function build() {
    setState("working");
    try {
      const r = await fetch("/api/daily-leads", { method: "POST" });
      const d = (await r.json().catch(() => ({}))) as { found?: number; error?: string };
      if (!r.ok) return setState(d.error ?? "Today's list could not be made. Try again shortly.");
      if (!d.found) return setState("none");
      router.refresh();
    } catch {
      setState("Today's list could not be made. Check your connection and try again.");
    }
  }
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void build();
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state === "working") {
    return (
      <div className="app-loading">
        <span className="load-pulse" />
        Checking companies for today&apos;s list. This can take up to a minute.
      </div>
    );
  }
  return (
    <div className="empty-row lead-empty" role="status">
      <p>{state === "none" ? "None of the companies checked so far has a good reason to contact it today. Check some more, or save a wider market." : state}</p>
      <Button variant="secondary" onClick={build}>
        {state === "none" ? "Check more companies" : "Try again"}
      </Button>
    </div>
  );
}
