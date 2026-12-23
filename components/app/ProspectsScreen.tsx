"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Card, CardBody, Button, Icon } from "@/components/ds";
import { ProspectRow } from "@/components/app/ProspectRow";
import { WhatWorks } from "@/components/app/WhatWorks";
import type { Learning } from "@/lib/outcome-rules";
import { LEAD_STATUSES, type LeadStatus } from "@/lib/lead-status";
import { toast } from "@/lib/toast";
import type { DueProspect, ProspectList, ProspectItem } from "@/lib/prospects";

/** Rows drawn at once; a saved full list can hold thousands. */
const PAGE = 100;

export function ProspectsScreen({
  lists,
  selected,
  due,
  showDue,
  showResults,
  results,
  today,
}: {
  lists: ProspectList[];
  selected: { list: ProspectList; items: ProspectItem[] } | null;
  /** Leads from every list whose follow-up date has come. */
  due: DueProspect[];
  showDue: boolean;
  showResults: boolean;
  /** Null when they could not be read. */
  results: Learning | null;
  today: string;
}) {
  const router = useRouter();
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [only, setOnly] = useState<LeadStatus | null>(null);
  const [shown, setShown] = useState(PAGE);
  const items = selected?.items ?? [];
  const counts = LEAD_STATUSES.map((s) => ({ ...s, n: items.filter((i) => i.status === s.key).length }));
  const picked = only ? items.filter((i) => i.status === only) : items;

  async function createList(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      const r = await fetch("/api/prospects/lists", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: newName.trim() }),
      });
      const d = (await r.json().catch(() => ({}))) as { list?: { id: string } };
      const name = newName.trim();
      setNewName("");
      if (d.list?.id) router.push(`/app/prospects?list=${d.list.id}`);
      router.refresh();
      toast(`Created list “${name}”`);
    } finally {
      setBusy(false);
    }
  }

  async function remove(companyNumber: string) {
    if (!selected) return;
    setBusy(true);
    try {
      await fetch(`/api/prospects/items?listId=${selected.list.id}&number=${companyNumber}`, { method: "DELETE" });
      router.refresh();
      toast("Removed from list", { tone: "info" });
    } finally {
      setBusy(false);
    }
  }

  async function deleteList() {
    if (!selected) return;
    if (!confirm(`Delete the list "${selected.list.name}"? This can't be undone.`)) return;
    setBusy(true);
    try {
      await fetch(`/api/prospects/lists/${selected.list.id}`, { method: "DELETE" }).catch(() => {});
      router.push("/app/prospects");
      router.refresh();
      toast("List deleted", { tone: "info" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="screen">
      <div className="screen-head">
        <div>
          <div className="app-eyebrow">Lead lists</div>
          <h1 className="screen-title">Prospects</h1>
        </div>
      </div>

      <div className="prospects">
        {/* Sidebar — lists */}
        <aside className="prospects__side">
          {lists.length ? (
            <div className="prospects__due">
              <Link href="/app/prospects?view=due" className={"prospects__list" + (showDue ? " is-active" : "")}>
                <span>To follow up</span>
                <span className="prospects__list-count">{due.length}</span>
              </Link>
              <Link href="/app/prospects?view=results" className={"prospects__list" + (showResults ? " is-active" : "")}>
                <span>What works for you</span>
              </Link>
            </div>
          ) : null}
          <div className="prospects__side-title">Your lists</div>
          <div className="prospects__lists">
            {lists.length ? (
              lists.map((l) => (
                <Link
                  key={l.id}
                  href={`/app/prospects?list=${l.id}`}
                  className={"prospects__list" + (selected?.list.id === l.id ? " is-active" : "")}
                >
                  <span className="prospects__list-name">{l.name}</span>
                  <span className="prospects__list-count">{l.count}</span>
                </Link>
              ))
            ) : (
              <p className="rsec__note">No lists yet. Create one, or use “Add to prospect list” on any company report.</p>
            )}
          </div>
          <form className="prospects__new" onSubmit={createList}>
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New list name…" maxLength={120} />
            <Button variant="secondary" size="sm" type="submit" disabled={busy || !newName.trim()} iconLeft="plus">
              Create
            </Button>
          </form>
        </aside>

        {/* Main — selected list */}
        <section className="prospects__main">
          {showResults ? (
            <WhatWorks results={results} />
          ) : showDue ? (
            <Card>
              <CardBody>
                <div className="prospects__head">
                  <div>
                    <h2 className="prospects__name">To follow up</h2>
                    <span className="rsec__note">Leads from all your lists whose follow-up date is today or has passed.</span>
                  </div>
                </div>
                {due.length ? (
                  <div className="prospect-rows">
                    <Head />
                    {due.map((it) => (
                      <ProspectRow key={`${it.listId}|${it.companyNumber}`} item={it} listId={it.listId} listName={it.listName} today={today} onSaved={() => router.refresh()} />
                    ))}
                  </div>
                ) : (
                  <div className="prospects__empty">
                    <Icon name="calendar" size={28} />
                    <p>Nothing to follow up today. Set a follow-up date on any lead and it will appear here on the day.</p>
                  </div>
                )}
              </CardBody>
            </Card>
          ) : selected ? (
            <Card>
              <CardBody>
                <div className="prospects__head">
                  <div>
                    <h2 className="prospects__name">{selected.list.name}</h2>
                    <span className="rsec__note">
                      {selected.items.length} compan{selected.items.length === 1 ? "y" : "ies"}
                    </span>
                  </div>
                  <div className="prospects__actions">
                    <a
                      className="ciq-btn ciq-btn--secondary ciq-btn--sm"
                      href={`/api/prospects/export?listId=${selected.list.id}`}
                      onClick={() => toast(`Exporting ${selected.items.length} compan${selected.items.length === 1 ? "y" : "ies"} to CSV`, { tone: "info" })}
                    >
                      <Icon name="download" size={15} />
                      <span>Export CSV</span>
                    </a>
                    <Button variant="ghost" size="sm" onClick={deleteList} disabled={busy}>
                      Delete list
                    </Button>
                  </div>
                </div>

                {items.length ? (
                  <>
                    <div className="prospect-filters" role="group" aria-label="Show leads by status">
                      <button className="pick" aria-pressed={only === null} onClick={() => setOnly(null)}>
                        All {items.length.toLocaleString("en-GB")}
                      </button>
                      {counts.filter((s) => s.n || s.key === only).map((s) => (
                        <button key={s.key} className="pick" aria-pressed={only === s.key} onClick={() => setOnly(s.key)}>
                          {s.label} {s.n.toLocaleString("en-GB")}
                        </button>
                      ))}
                    </div>
                    <div className="prospect-rows">
                      <Head />
                      {picked.slice(0, shown).map((it) => (
                        <ProspectRow key={it.companyNumber} item={it} listId={selected.list.id} today={today} onSaved={() => router.refresh()} onRemove={() => remove(it.companyNumber)} />
                      ))}
                    </div>
                    {only && !picked.length ? <p className="muted">No leads with this status.</p> : null}
                    {picked.length > shown ? (
                      <Button variant="secondary" size="sm" onClick={() => setShown(shown + PAGE)}>
                        Show {Math.min(PAGE, picked.length - shown)} more of {picked.length.toLocaleString("en-GB")}
                      </Button>
                    ) : null}
                  </>
                ) : (
                  <div className="prospects__empty">
                    <Icon name="bookmark" size={28} />
                    <p>This list is empty. Open any company report and use “Add to prospect list”.</p>
                    <Button href="/app/companies" variant="primary" size="sm" iconRight="arrowRight">
                      Find companies
                    </Button>
                  </div>
                )}
              </CardBody>
            </Card>
          ) : (
            <Card>
              <CardBody>
                <div className="prospects__empty">
                  <Icon name="bookmark" size={28} />
                  <p>Create a list to group your leads, track who you have contacted and set follow-up dates.</p>
                </div>
              </CardBody>
            </Card>
          )}
        </section>
      </div>
    </div>
  );
}

function Head() {
  return (
    <div className="prospect-row prospect-row--head">
      <span>Company</span>
      <span>Status</span>
      <span>Follow up</span>
      <span>Score</span>
      <span>Added</span>
      <span />
    </div>
  );
}
