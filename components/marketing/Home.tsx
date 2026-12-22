import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/ds";
import type { FieldRecord } from "@/components/marketing/RegisterField";
import { TrendChart } from "@/components/marketing/TrendChart";
import { fmtNumber } from "@/lib/format";
import { slugify } from "@/lib/slug";
import type { RegisterSnapshot } from "@/lib/register-snapshot";

const day = (iso?: string) =>
  iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "";
const LISTED = 3; // companies named in the hero's search card
const place = (c: { locality?: string | null; region?: string | null }) => (c.locality || c.region || "").replace(/[\s,]+$/, "");

/** The hero's backdrop: the newest companies, from after the ones its search card lists. */
export const fieldRecords = (newest: RegisterSnapshot["newest"]): FieldRecord[] =>
  [...newest.slice(LISTED), ...newest.slice(0, LISTED)].map((c) => ({ title: c.name, detail: [place(c), c.trade ?? `No. ${c.number}`].filter(Boolean).join(" · ") }));

/** The latest names on the register, inside the hero's search card. */
export function NewestRows({ newest }: { newest: RegisterSnapshot["newest"] }) {
  if (!newest.length) return null;
  return (
    <div className="hp-new">
      <h2 className="hp-new__h">Newest on the register</h2>
      <ul>
        {newest.slice(0, LISTED).map((c) => (
          <li key={c.number}>
            <Link className="hp-new__i" href={`/company/${c.number}`}>
              <span className="hp-ic hp-ic--sm"><Icon name="building" size={16} /></span>
              <span className="hp-new__n">{c.name}</span>
              {c.trade ? <span className="hp-new__tr">{c.trade}</span> : null}
              <span className="hp-new__m">{[place(c), day(c.incorporated)].filter(Boolean).join(" · ")}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function HomeStats({ data }: { data: RegisterSnapshot }) {
  const figs: { v: string; l: string; href?: string }[] = [];
  if (data.active != null) figs.push({ v: fmtNumber(data.active), l: "live companies to search" });
  if (data.registered != null) figs.push({ v: fmtNumber(data.registered), l: "registered in the last 30 days" });
  if (data.industry) figs.push({ v: data.industry.name, l: "busiest sector this month", href: `/industry/${slugify(data.industry.name)}` });
  figs.push({ v: "24 hours", l: "or less from register to search" });
  return (
    <div className="hp-stats">
      {figs.map((f) => {
        const inner = (
          <>
            <span className="hp-stats__v">{f.v}</span>
            <span className="hp-stats__l">{f.l}</span>
          </>
        );
        return f.href ? (
          <Link className="hp-stats__i" href={f.href} key={f.l}>{inner}</Link>
        ) : (
          <div className="hp-stats__i" key={f.l}>{inner}</div>
        );
      })}
    </div>
  );
}

/** A month of registrations as a small chart card. */
export function MonthChart({ data }: { data: RegisterSnapshot }) {
  const { daily, registered } = data;
  if (daily.length < 7) return null;
  return (
    <div className="hp-panel">
      <div className="hp-panel__top">
        <span className="hp-ic"><Icon name="trendUp" size={20} /></span>
        <div>
          <strong>New UK companies</strong>
          <span>{registered != null ? `${fmtNumber(registered)} in 30 days` : "Last 30 days"}</span>
        </div>
      </div>
      <TrendChart daily={daily} />
    </div>
  );
}

const longDay = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The two dates the law sets the day a private company is formed: its first
 *  accounts (21 months on) and first confirmation statement (a year and 14 days). */
function firstDates(incorporated: string) {
  const [y, m, d] = incorporated.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + 22, 0)).getUTCDate();
  return {
    accounts: longDay(Date.UTC(y, m - 1 + 21, Math.min(d, lastDay))),
    statement: longDay(Date.UTC(y + 1, m - 1, d - 1 + 14)),
  };
}

/** The start of a real report: the newest company on the register. */
export function ReportCard({ company }: { company?: RegisterSnapshot["newest"][number] }) {
  if (!company) return null;
  // A public company has different deadlines, so its dates are left out.
  const dates = company.incorporated && /\b(ltd|limited)\.?$/i.test(company.name.trim()) ? firstDates(company.incorporated) : null;
  const rows: [string, string | undefined][] = [
    ["What it does", company.trade],
    ["Registered office", place(company)],
    ["Formed", day(company.incorporated)],
    ["First accounts due", dates?.accounts],
    ["First confirmation statement due", dates?.statement],
  ];
  return (
    <div className="hp-panel">
      <div className="hp-panel__top">
        <span className="hp-ic"><Icon name="building" size={20} /></span>
        <div>
          <strong>{company.name}</strong>
          <span>No. {company.number}</span>
        </div>
        <span className="hp-live">Active</span>
      </div>
      <dl className="hp-facts">
        {rows.map(([label, value]) => (value ? <div key={label}><dt>{label}</dt><dd>{value}</dd></div> : null))}
      </dl>
      <Link className="hp-panel__more" href={`/company/${company.number}`}>
        Open this company <Icon name="arrowRight" size={16} />
      </Link>
    </div>
  );
}

/** One of the stacked product cards: words on the left, the product on the right. */
export function StackCard({ title, body, points, action, children }: {
  title: string;
  body: string;
  points: [IconName, string][];
  action: ReactNode;
  children: ReactNode;
}) {
  return (
    <article className="hp-card">
      <div className="hp-card__copy">
        <h3 className="hp-card__t">{title}</h3>
        <p className="hp-card__b">{body}</p>
        <ul className="hp-points">
          {points.map(([icon, text]) => (
            <li key={text}><Icon name={icon} size={20} />{text}</li>
          ))}
        </ul>
        <div className="hp-actions">{action}</div>
      </div>
      <div className="hp-card__ui">{children}</div>
    </article>
  );
}
