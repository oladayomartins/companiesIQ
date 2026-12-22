"use client";
import { useState, type PointerEvent } from "react";
import { fmtNumber } from "@/lib/format";

type Day = { label: string; value: number | null };

const nice = (n: number) => Math.ceil(n / 1000) * 1000 || 1000;

/**
 * New companies over the month. Few are registered at weekends, so the main
 * line is a seven-day average; the pale shape behind it is each day's count.
 */
export function TrendChart({ daily }: { daily: Day[] }) {
  const [at, setAt] = useState<number | null>(null);
  const last = daily.length - 1;
  const top = nice(Math.max(...daily.map((d) => d.value ?? 0)));
  const x = (i: number) => (i / last) * 100;
  const y = (v: number) => 100 - (v / top) * 100;

  // The latest day is still filling up, so it is drawn but not averaged.
  const avg = daily.map((_, i) => {
    const week = daily.slice(i - 6, i + 1).map((d) => d.value);
    if (i < 6 || i === last || week.some((v) => v == null)) return null;
    return Math.round(week.reduce<number>((sum, v) => sum + (v ?? 0), 0) / 7);
  });
  const path = (values: (number | null)[]) =>
    values.reduce((d, v, i) => (v == null ? d : `${d}${i && values[i - 1] != null ? "L" : "M"}${x(i).toFixed(2)} ${y(v).toFixed(2)}`), "");
  // Each day as a shape standing on zero; a day not read yet leaves a gap at zero.
  const shape = `M0 100${daily.map((d, i) => `L${x(i).toFixed(2)} ${y(d.value ?? 0).toFixed(2)}`).join("")}L100 100Z`;
  const known = avg.flatMap((v, i) => (v == null ? [] : [{ v, i }]));
  const first = known[0];
  const end = known[known.length - 1];

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setAt(Math.min(last, Math.max(0, Math.round(((e.clientX - box.left) / box.width) * last))));
  };
  const day = at == null ? null : daily[at];
  const dot = at == null ? end : avg[at] == null ? null : { v: avg[at] as number, i: at };
  const summary = `New UK companies a day, ${daily[0].label} to ${daily[last].label}.${
    first && end ? ` The seven-day average went from ${fmtNumber(first.v)} on ${daily[first.i].label} to ${fmtNumber(end.v)} on ${daily[end.i].label}.` : ""
  }`;

  return (
    <div className="hp-trend">
      <div className="hp-trend__key" aria-hidden="true">
        <span><i /> 7-day average</span>
        <span><i className="is-day" /> Each day</span>
      </div>
      <div className="hp-trend__plot" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        {[0, 0.5, 1].map((t) => (
          <span className="hp-trend__grid" key={t} style={{ bottom: `${t * 100}%` }} aria-hidden="true">
            {t ? fmtNumber(top * t) : "0"}
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={summary}>
          <path className="hp-trend__day" d={shape} />
          <path className="hp-trend__avg" d={path(avg)} />
        </svg>
        {at != null ? <span className="hp-trend__line" style={{ left: `${x(at)}%` }} aria-hidden="true" /> : null}
        {dot ? <span className="hp-trend__dot" style={{ left: `${x(dot.i)}%`, top: `${y(dot.v)}%` }} aria-hidden="true" /> : null}
        {day && at != null ? (
          <div className="hp-trend__tip" style={{ left: `${x(at)}%`, transform: `translateX(${-x(at)}%)` }} aria-hidden="true">
            <strong>{day.label}</strong>
            <span>{day.value == null ? "Not read yet" : `${fmtNumber(day.value)} registered${at === last ? " so far" : ""}`}</span>
            {avg[at] != null ? <span>{fmtNumber(avg[at] as number)} on average</span> : null}
          </div>
        ) : null}
      </div>
      <div className="hp-trend__x" aria-hidden="true">
        <span>{daily[0].label}</span>
        <span>{daily[last].label}</span>
      </div>
    </div>
  );
}
