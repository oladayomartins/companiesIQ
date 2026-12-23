"use client";
import { useEffect, useState } from "react";
import { Card, CardHeader, CardBody, Button, Input, Select, Badge, Icon } from "@/components/ds";
import { ALL_SECTORS } from "@/lib/sic";
import { ALL_REGIONS } from "@/lib/geography";
import { parseAlertInput, ruleSummary, type AlertRule, type AlertChannel } from "@/lib/alerts";
import { toast } from "@/lib/toast";

const LS_KEY = "ciq.alerts.demo";

function uid(): string {
  return "a_" + Math.abs(Date.now() ^ 2654435761).toString(36) + Math.floor(performance.now()).toString(36);
}

export function AlertsScreen() {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [authed, setAuthed] = useState(false);
  const [alerts, setAlerts] = useState<AlertRule[]>([]);
  const [run, setRun] = useState<{ days: number; report: { id: string; matches: number | null; capped: boolean }[] } | null>(null);
  const [running, setRunning] = useState(false);

  // form (factual criteria only)
  const [name, setName] = useState("New tech companies in London");
  const [sector, setSector] = useState("Technology");
  const [sic, setSic] = useState("");
  const [region, setRegion] = useState("London");
  const [statusKey, setStatusKey] = useState("active");
  const [channel, setChannel] = useState<AlertChannel>("email");
  const [destination, setDestination] = useState("");

  useEffect(() => {
    fetch("/api/alerts")
      .then((r) => r.json())
      .then((d) => {
        setConfigured(!!d.configured);
        setAuthed(!!d.authed);
        if (d.email) setDestination((cur) => cur || d.email);
        if (d.configured && d.authed && Array.isArray(d.alerts)) {
          setAlerts(
            d.alerts.map((a: Record<string, unknown>) => ({
              id: a.id, name: a.name, sector: a.sector ?? undefined, sic: a.sic ?? undefined,
              region: a.region ?? undefined, status: a.status ?? [], channel: a.channel, destination: a.destination, active: a.active,
            })) as AlertRule[]
          );
        } else {
          try {
            const local = JSON.parse(localStorage.getItem(LS_KEY) || "[]");
            setAlerts(local);
          } catch {
            setAlerts([]);
          }
        }
      })
      .catch(() => setConfigured(false));
  }, []);

  const persistLocal = (next: AlertRule[]) => {
    setAlerts(next);
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  async function addAlert() {
    const rule: AlertRule = {
      id: uid(),
      name: name.trim() || "Untitled alert",
      sector: sector || undefined,
      sic: sic.trim() || undefined,
      region: region || undefined,
      status: statusKey ? [statusKey] : [],
      channel,
      destination: destination.trim(),
      active: true,
      createdAt: new Date().toISOString(),
    };
    const check = parseAlertInput(rule);
    if (!check.ok) {
      toast(check.error, { tone: "error" });
      return;
    }
    if (configured && authed) {
      const res = await fetch("/api/alerts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(rule) });
      const d = await res.json().catch(() => ({}));
      if (d.alert) {
        setAlerts((a) => [{ ...rule, id: d.alert.id }, ...a]);
        toast(`Alert “${rule.name}” created`);
      } else {
        toast(d.error || "Couldn't create the alert — try again.", { tone: "error" });
      }
    } else {
      persistLocal([rule, ...alerts]);
      toast(`Alert “${rule.name}” created`);
    }
  }

  async function removeAlert(id: string) {
    if (configured && authed) {
      const res = await fetch(`/api/alerts?id=${id}`, { method: "DELETE" }).catch(() => null);
      if (!res?.ok) {
        toast("Couldn't delete the alert — try again.", { tone: "error" });
        return;
      }
      setAlerts((a) => a.filter((x) => x.id !== id));
    } else {
      persistLocal(alerts.filter((x) => x.id !== id));
    }
    toast("Alert deleted", { tone: "info" });
  }

  async function testRun() {
    setRunning(true);
    setRun(null);
    try {
      const res = await fetch("/api/alerts/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ alerts }) });
      const d = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(d.report)) setRun(d);
      else toast(d.error || "Couldn't run the test — try again.", { tone: "error" });
    } catch {
      toast("Couldn't run the test — try again.", { tone: "error" });
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="screen">
      <div className="screen-head">
        <div>
          <div className="app-eyebrow">Standing intelligence</div>
          <h1 className="screen-title">Alerts</h1>
        </div>
        <Button variant="secondary" iconLeft="bell" onClick={testRun} disabled={running || !alerts.length}>
          {running ? "Evaluating…" : "Test run"}
        </Button>
      </div>

      {configured === false ? (
        <div className="chips-row" style={{ marginBottom: 16 }}>
          <Badge tone="warn">Demo mode — alerts saved in this browser. Configure Supabase to persist + schedule.</Badge>
        </div>
      ) : null}

      <div className="alerts-grid">
        <Card>
          <CardHeader subtitle="New rule" title="Create an alert" />
          <CardBody>
            <div className="alert-form">
              <Input label="Alert name" value={name} onChange={(e) => setName(e.target.value)} placeholder="New tech companies in London" />
              <div className="ciq-field">
                <span className="ciq-field__label">Industry</span>
                <Select value={sector} onChange={(e) => setSector(e.target.value)} options={[{ value: "", label: "Any industry" }, ...ALL_SECTORS.map((s) => ({ value: s, label: s }))]} />
              </div>
              <Input label="SIC code (optional)" value={sic} onChange={(e) => setSic(e.target.value)} placeholder="e.g. 62012" />
              <div className="ciq-field">
                <span className="ciq-field__label">Region</span>
                <Select value={region} onChange={(e) => setRegion(e.target.value)} options={[{ value: "", label: "Any region" }, ...ALL_REGIONS.map((s) => ({ value: s, label: s }))]} />
              </div>
              <div className="ciq-field">
                <span className="ciq-field__label">Status</span>
                <Select value={statusKey} onChange={(e) => setStatusKey(e.target.value)} options={[{ value: "active", label: "Active (new incorporations)" }, { value: "dissolved", label: "Dissolved" }, { value: "", label: "Any status" }]} />
              </div>
              <div className="ciq-field">
                <span className="ciq-field__label">Deliver via</span>
                <Select value={channel} onChange={(e) => setChannel(e.target.value as AlertChannel)} options={[{ value: "webhook", label: "Webhook" }, { value: "slack", label: "Slack" }, { value: "email", label: "Email" }]} />
              </div>
              <Input label="Destination" value={destination} onChange={(e) => setDestination(e.target.value)} placeholder={channel === "email" ? "you@company.co.uk" : "https://…"} />
              <Button variant="primary" iconLeft="plus" onClick={addAlert}>
                Create alert
              </Button>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader subtitle="Active" title="Your alerts" action={<Badge tone="accent">{alerts.length}</Badge>} />
          <CardBody flush>
            {alerts.length === 0 ? (
              <div style={{ padding: 28 }} className="muted">
                No alerts yet. Create one to watch the register for new companies that match.
              </div>
            ) : (
              alerts.map((a) => {
                const hit = run?.report.find((r) => r.id === a.id);
                return (
                  <div className="alert-row" key={a.id}>
                    <span className={"signal__icon signal__icon--info"}>
                      <Icon name="bell" size={15} />
                    </span>
                    <div className="alert-row__main">
                      <div className="alert-row__name">{a.name}</div>
                      <div className="alert-row__rule">{ruleSummary(a)}</div>
                      <div className="alert-row__delivery">
                        {a.channel.toUpperCase()} → {a.destination || "—"}
                      </div>
                    </div>
                    {a.active === false ? <Badge tone="warn">Stopped from the email</Badge> : null}
                    {hit ? (
                      <Badge tone={hit.matches ? "pos" : hit.matches === null ? "warn" : "neutral"}>
                        {hit.matches === null ? "Register busy" : `${hit.matches}${hit.capped ? "+" : ""} match${hit.matches === 1 ? "" : "es"}`}
                      </Badge>
                    ) : null}
                    <button className="link-btn" onClick={() => removeAlert(a.id)} aria-label="Delete">
                      <Icon name="x" size={16} />
                    </button>
                  </div>
                );
              })
            )}
          </CardBody>
        </Card>
      </div>

      {run ? (
        <div className="report__disclaimer">
          Checked {run.report.length} alert{run.report.length === 1 ? "" : "s"} against the last {run.days} days of the register. Nothing was sent: alerts run
          once a day and include only companies you haven&apos;t been sent before.
        </div>
      ) : null}
    </div>
  );
}
