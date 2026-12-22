import Link from "next/link";
import type { CSSProperties } from "react";
import { fmtNumber } from "@/lib/format";
import { slugify } from "@/lib/slug";
import type { RegisterSnapshot } from "@/lib/register-snapshot";

const day = (iso?: string) =>
  iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "";

/** The register itself: a month of registrations, and the latest names on it. */
export function RegisterPanel({ data }: { data: RegisterSnapshot }) {
  const { daily, newest, registered } = data;
  const chart = daily.length >= 7;
  const main = chart || registered != null;
  if (!main && !newest.length) return null;
  const max = Math.max(...daily.map((d) => d.value ?? 0), 1);
  const best = daily.find((d) => d.value === max);
  return (
    <div className={"reg ciq-dark" + (main && newest.length ? "" : " reg--single")}>
      {main ? (
        <div className={"reg__main" + (chart ? "" : " reg__main--bare")}>
          <div className="reg__head">
            {registered != null ? <div className="reg__total">{fmtNumber(registered)}</div> : null}
            <p className="reg__cap">companies registered in the UK in the last 30 days</p>
          </div>
          {chart ? (
            <>
              <div
                className="reg__bars"
                role="img"
                aria-label={`Companies registered each day from ${daily[0].label} to ${daily[daily.length - 1].label}. ${best ? `The busiest day was ${best.label}, with ${fmtNumber(max)}.` : ""}`}
              >
                {daily.map((d, i) => (
                  <span className="reg__col" key={d.label} data-tip={`${d.label}: ${d.value == null ? "not read yet" : fmtNumber(d.value)}`}>
                    {d.value == null ? null : <span className="reg__bar" style={{ "--h": `${(d.value / max) * 100}%`, "--i": i } as CSSProperties} />}
                  </span>
                ))}
              </div>
              <div className="reg__axis" aria-hidden="true">
                <span>{daily[0].label}</span>
                <span>Quietest at weekends</span>
                <span>{daily[daily.length - 1].label}</span>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
      {newest.length ? (
        <div className="reg__side">
          <h2 className="reg__h">Newest on the register</h2>
          <ul className="reg__list">
            {newest.slice(0, 6).map((c) => (
              <li key={c.number}>
                <Link className="reg__co" href={`/company/${c.number}`}>
                  <span className="reg__name">{c.name}</span>
                  <span className="reg__meta">{[(c.locality || c.region || "").replace(/[\s,]+$/, ""), day(c.incorporated)].filter(Boolean).join(" · ")}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Headline figures in one ruled row. */
export function RegisterFigures({ data }: { data: RegisterSnapshot }) {
  const figs: { v: string; l: string; href?: string }[] = [];
  if (data.active != null) figs.push({ v: fmtNumber(data.active), l: "live companies you can search" });
  if (data.industry) figs.push({ v: data.industry.name, l: `busiest sector, ${fmtNumber(data.industry.count)} new in 30 days`, href: `/industry/${slugify(data.industry.name)}` });
  if (data.region) figs.push({ v: data.region.name, l: `busiest region, ${fmtNumber(data.region.count)} new in 30 days`, href: `/market/${slugify(data.region.name)}` });
  figs.push({ v: "24 hours", l: "or less from the register to your search" });
  return (
    <div className="figs">
      {figs.map((f) => {
        const inner = (
          <>
            <span className="figs__v">{f.v}</span>
            <span className="figs__l">{f.l}</span>
          </>
        );
        return f.href ? (
          <Link className="figs__i" href={f.href} key={f.l}>
            {inner}
          </Link>
        ) : (
          <div className="figs__i" key={f.l}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}
