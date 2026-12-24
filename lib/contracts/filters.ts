// The contract-wins list's filters, read from the page address. Pure.
import { ALL_SECTORS } from "@/lib/sic";
import { ALL_REGIONS } from "@/lib/geography";

export const PAGE_SIZE = 50;
export const PERIODS = [30, 90, 180, 365];
export const VALUES = [25_000, 100_000, 1_000_000];

export interface ContractFilters {
  sector: string | null;
  region: string | null;
  min: number | null;
  days: number;
  smaller: boolean;
  page: number;
}

type Params = Record<string, string | string[] | undefined>;

export function readFilters(p: Params): ContractFilters {
  const one = (k: string) => (Array.isArray(p[k]) ? p[k]![0] : (p[k] as string | undefined)) ?? "";
  const pick = <T>(list: T[], v: T) => (list.includes(v) ? v : null);
  const page = Math.floor(Number(one("page")));
  return {
    sector: pick(ALL_SECTORS, one("sector")),
    region: pick(ALL_REGIONS, one("region")),
    min: pick(VALUES, Number(one("min"))),
    days: pick(PERIODS, Number(one("days"))) ?? 30,
    smaller: one("smaller") === "1",
    page: page >= 1 && page <= 1000 ? page : 1,
  };
}

export function pageHref(f: ContractFilters, page: number): string {
  const q = new URLSearchParams();
  if (f.sector) q.set("sector", f.sector);
  if (f.region) q.set("region", f.region);
  if (f.min) q.set("min", String(f.min));
  if (f.days !== 30) q.set("days", String(f.days));
  if (f.smaller) q.set("smaller", "1");
  if (page > 1) q.set("page", String(page));
  const s = q.toString();
  return `/app/contracts${s ? `?${s}` : ""}`;
}
