"use client";
import { useState, type CSSProperties } from "react";

export interface FitModel {
  key: string;
  label: string;
  question: string;
  weights: { label: string; share: number }[];
}

/** Pick what you sell; see what the score then looks at. The shares are the
 *  product's own model, passed in from the server. */
export function FitDemo({ models }: { models: FitModel[] }) {
  const [key, setKey] = useState(models[0].key);
  const m = models.find((x) => x.key === key) ?? models[0];
  const max = m.weights[0].share;
  return (
    <div className="fit">
      <div className="fit__pick" role="group" aria-label="What do you sell?">
        {models.map((x) => (
          <button key={x.key} type="button" className="fit__opt" aria-pressed={x.key === key} onClick={() => setKey(x.key)}>
            {x.label}
          </button>
        ))}
      </div>
      <div className="fit__out" aria-live="polite">
        <p className="fit__q">{m.question}</p>
        <ul className="fit__rows">
          {m.weights.map((w) => (
            <li className="fit__row" key={w.label}>
              <span className="fit__l">{w.label}</span>
              <span className="fit__n">{w.share}%</span>
              <span className="fit__t" aria-hidden="true">
                <span style={{ "--w": `${(w.share / max) * 100}%` } as CSSProperties} />
              </span>
            </li>
          ))}
        </ul>
        <p className="fit__note">Share of the score each check carries. Anything we can&apos;t check is left out of the score, not guessed.</p>
      </div>
    </div>
  );
}
