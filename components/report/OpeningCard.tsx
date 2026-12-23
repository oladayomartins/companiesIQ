"use client";
// A first message for this company, to edit and copy. Nothing is sent from here.
// Same words as section 7 of the PDF (lib/report-brief.ts), with the source of
// every fact beside them.
import { useState } from "react";
import { Button, Card, CardBody, CardHeader } from "@/components/ds";
import { CALLING_RULES, type Opening } from "@/lib/report-brief";
import { fmtDate } from "@/lib/format";
import { toast } from "@/lib/toast";

const KINDS = [
  { key: "message", label: "Email" },
  { key: "call", label: "Phone call" },
] as const;

export function OpeningCard({ opening, none, companyNumber }: { opening: Opening | null; /** Why there is no message. */ none: string; companyNumber: string }) {
  return (
    <Card>
      <CardHeader title="Opening message" subtitle="Draft for you to edit" />
      <CardBody>{opening ? <Draft key={opening.message} opening={opening} companyNumber={companyNumber} /> : <p className="muted">{none}</p>}</CardBody>
    </Card>
  );
}

function Draft({ opening, companyNumber }: { opening: Opening; companyNumber: string }) {
  const [kind, setKind] = useState<(typeof KINDS)[number]["key"]>("message");
  const [text, setText] = useState({ message: opening.message, call: opening.call });

  async function copy() {
    try {
      await navigator.clipboard.writeText(text[kind]);
      toast("Copied. Fill in anything in [brackets] before you use it.");
    } catch {
      toast("Couldn't copy. Select the text and copy it yourself.", { tone: "error" });
    }
  }

  return (
    <>
      <div className="opening__bar">
        <div className="opening__kinds" role="group" aria-label="Type of message">
          {KINDS.map((k) => (
            <button key={k.key} type="button" className="pick" aria-pressed={kind === k.key} onClick={() => setKind(k.key)}>
              {k.label}
            </button>
          ))}
        </div>
        <Button variant="secondary" size="sm" onClick={copy}>
          Copy
        </Button>
      </div>
      <div className="opening__grid">
        <div>
          <textarea className="text-area" rows={10} aria-label={kind === "call" ? "What to say on the phone" : "Email text"} value={text[kind]} onChange={(e) => setText({ ...text, [kind]: e.target.value })} />
          {kind === "call" ? <p className="opening__rules">{CALLING_RULES}</p> : null}
        </div>
        <div>
          <span className="whynow__label">Where each fact comes from</span>
          <ul className="opening__facts">
            {opening.facts.map((f) => (
              <li key={f.text}>
                {f.text}
                <span>
                  {f.source === "Website search" ? (
                    f.source
                  ) : (
                    <a href={`https://find-and-update.company-information.service.gov.uk/company/${companyNumber}`} target="_blank" rel="noopener noreferrer">
                      {f.source}
                    </a>
                  )}
                  {f.date ? `, ${fmtDate(f.date)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}
