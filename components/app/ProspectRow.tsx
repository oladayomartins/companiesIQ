"use client";
// One saved lead: where it has got to, when to follow it up, and a note. Each
// change is saved on its own as it is made.
import Link from "next/link";
import { useState } from "react";
import { Badge, Icon, Select } from "@/components/ds";
import { fmtDate } from "@/lib/format";
import { isDue, isFollowUpDate, LEAD_STATUSES, NOTE_LIMIT, type LeadStatus } from "@/lib/lead-status";
import { toast } from "@/lib/toast";
import type { ProspectItem } from "@/lib/prospects";

const OPTIONS = LEAD_STATUSES.map((s) => ({ value: s.key, label: s.label }));

export function ProspectRow({ item, listId, listName, today, onSaved, onRemove }: {
  item: ProspectItem;
  listId: string;
  /** Shown when leads from several lists are together. */
  listName?: string;
  today: string;
  onSaved: () => void;
  onRemove?: () => void;
}) {
  const [status, setStatus] = useState(item.status);
  const [date, setDate] = useState(item.followUpOn ?? "");
  const [savedDate, setSavedDate] = useState(item.followUpOn);
  const [note, setNote] = useState(item.note ?? "");
  const [savedNote, setSavedNote] = useState(item.note ?? "");
  const [writing, setWriting] = useState(false);
  const name = item.companyName ?? item.companyNumber;

  async function save(change: Record<string, unknown>): Promise<boolean> {
    const r = await fetch("/api/prospects/items", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ listId, companyNumber: item.companyNumber, ...change }),
    }).catch(() => null);
    if (r?.ok) {
      onSaved();
      return true;
    }
    const d = (await r?.json().catch(() => null)) as { error?: string } | null;
    toast(d?.error ?? "That change could not be saved. Try again.", { tone: "error" });
    return false;
  }

  async function changeStatus(next: LeadStatus) {
    const before = status;
    setStatus(next);
    if (!(await save({ status: next }))) setStatus(before);
  }

  async function changeDate(next: string | null) {
    if (next === savedDate) return;
    if (await save({ followUpOn: next })) setSavedDate(next);
    else setDate(savedDate ?? "");
  }

  async function saveNote() {
    const next = note.trim();
    if (next !== savedNote) {
      if (!(await save({ note: next || null }))) return; // stay open, so nothing typed is lost
      setSavedNote(next);
    }
    setNote(next);
    setWriting(false);
  }

  return (
    <div className="prospect-item">
      <div className="prospect-row">
        <Link href={`/company/${item.companyNumber}`} className="prospect-row__name">
          {name}
          <span className="prospect-row__no">{[item.companyNumber, item.sector, item.region, listName].filter(Boolean).join(" · ")}</span>
        </Link>
        <Select size="sm" options={OPTIONS} value={status} aria-label={`Status of ${name}`} onChange={(e) => changeStatus(e.target.value as LeadStatus)} />
        <input
          type="date"
          className={"prospect-row__date" + (isDue({ status, followUpOn: savedDate }, today) ? " is-due" : "")}
          aria-label={`Follow up ${name} on`}
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            // A date being typed passes through years like 0202; wait for a real one.
            if (isFollowUpDate(e.target.value)) void changeDate(e.target.value);
          }}
          onBlur={(e) => {
            // Half a date reads as empty too, so clear only one that is really blank.
            if (!e.target.value && !e.target.validity.badInput) void changeDate(null);
          }}
        />
        <span className="prospect-row__extra">{item.score != null ? <Badge tone="accent">{item.score}</Badge> : "—"}</span>
        <span className="mono prospect-row__extra">{item.addedAt ? fmtDate(item.addedAt) : "—"}</span>
        {onRemove ? (
          <button className="prospect-row__rm" onClick={onRemove} aria-label={`Remove ${name} from this list`}>
            <Icon name="x" size={15} />
          </button>
        ) : (
          <span />
        )}
      </div>
      <div className="prospect-note">
        {writing ? (
          <textarea className="text-area" rows={3} autoFocus maxLength={NOTE_LIMIT} aria-label={`Note about ${name}`} placeholder="What was said, who to ask for…" value={note} onChange={(e) => setNote(e.target.value)} onBlur={saveNote} />
        ) : (
          <button className={"prospect-note__open" + (savedNote ? " has-note" : "")} onClick={() => setWriting(true)} aria-label={savedNote ? `Edit note about ${name}: ${savedNote}` : `Add a note about ${name}`}>
            {savedNote || "Add a note"}
          </button>
        )}
      </div>
    </div>
  );
}
