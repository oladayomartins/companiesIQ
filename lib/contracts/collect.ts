// ============================================================
// Daily contract-win collection (cron: /api/cron/contracts)
// ------------------------------------------------------------
// Collects each finished day from both services, newest first, matches the
// winners to companies and stores the safe matches. A day is ticked off in
// contract_days only when all of it is stored, so a run that is rate limited,
// runs out of time or finds Companies House busy is finished by a later one,
// which keeps the matches already made. Older days fill in as the budget allows.
//
// Companies House calls wait for low-priority budget (lib/ch-quota.ts): company
// pages always come first.
// ============================================================
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { CompaniesHouseError, getCompany, searchCompanies, waitForLow } from "@/lib/companies-house";
import { matchWinner, sameName, type Register, type RegisterCompany } from "./match";
import { winnersOf, type Release } from "./parse";
import { toRow, type NewWin } from "./row";
import type { ContractSource } from "./types";

type Db = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

const SOURCES: ContractSource[] = ["fts", "cf"];
/** How far back days are collected. */
const LOOKBACK_DAYS = 90;
const MAX_PAGES = 30;
const WORKERS = 3;

class OutOfTime extends Error {}
class ServiceLimit extends Error {}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => iso(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000));

function dayUrl(source: ContractSource, day: string): string {
  const [from, to] = [`${day}T00:00:00`, `${addDays(day, 1)}T00:00:00`];
  return source === "fts"
    ? `https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?updatedFrom=${from}&updatedTo=${to}&stages=award&limit=100`
    : `https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search?publishedFrom=${from}&publishedTo=${to}&stages=award&limit=100`;
}

async function fetchDay(source: ContractSource, day: string): Promise<Release[]> {
  const first = dayUrl(source, day);
  const releases: Release[] = [];
  let url: string | undefined = first;
  for (let page = 0; url; page++) {
    if (page >= MAX_PAGES) throw new Error(`${source} ${day}: more than ${MAX_PAGES} pages`);
    // Only ever follow the service's own next-page links.
    if (new URL(url).origin !== new URL(first).origin) throw new Error(`${source} ${day}: unexpected next page`);
    const res: Response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(45_000) });
    if (res.status === 429) throw new ServiceLimit(`${source} ${day}: HTTP 429`);
    if (!res.ok) throw new Error(`${source} ${day}: HTTP ${res.status}`);
    const body = (await res.json()) as { releases?: Release[]; links?: { next?: string } | null };
    if (!Array.isArray(body.releases)) throw new Error(`${source} ${day}: no releases in the answer`);
    releases.push(...body.releases);
    url = body.links?.next || undefined;
  }
  return releases;
}

/** Companies House, one answer per company or name per run. */
function liveRegister(deadline: number): Register {
  const once = <T>(ask: (key: string) => Promise<T>) => {
    const seen = new Map<string, Promise<T>>();
    return (key: string) => {
      if (!seen.has(key)) {
        seen.set(
          key,
          (async () => {
            if (!(await waitForLow(Math.max(0, deadline - Date.now())))) throw new OutOfTime();
            return ask(key);
          })()
        );
      }
      return seen.get(key)!;
    };
  };
  const byNumber = once(async (number): Promise<RegisterCompany | null> => {
    try {
      const c = await getCompany(number, "low");
      return { number: c.number, name: c.name, status: c.status, postcode: c.address?.postcode, sicCodes: c.sicCodes };
    } catch (e) {
      if (e instanceof CompaniesHouseError && e.kind === "not_found") return null;
      throw e;
    }
  });
  const byName = once(async (name) => (await searchCompanies(name, { perPage: 20, priority: "low" })).results);
  return { byNumber, byName };
}

async function store(db: Db, rows: NewWin[]): Promise<void> {
  // Two notices can describe the same win: keep one row per id and per win.
  const unique = new Map<string, NewWin>();
  const keys = new Set<string>();
  for (const r of rows) {
    if (!unique.has(r.id) && keys.has(r.win_key)) continue;
    unique.set(r.id, r);
    keys.add(r.win_key);
  }
  const list = [...unique.values()];
  for (let i = 0; i < list.length; i += 50) {
    const batch = list.slice(i, i + 50);
    const { data, error } = await db.from("contract_wins").select("id,win_key").in("win_key", batch.map((r) => r.win_key));
    if (error) throw new Error(`contract_wins read failed: ${error.message}`);
    const held = new Map((data ?? []).map((r: { id: string; win_key: string }) => [r.win_key, r.id]));
    const fresh = batch.filter((r) => !held.has(r.win_key) || held.get(r.win_key) === r.id);
    if (!fresh.length) continue;
    const saved = await db.from("contract_wins").upsert(fresh, { onConflict: "id" });
    if (saved.error) throw new Error(`contract_wins write failed: ${saved.error.message}`);
  }
}

async function collectDay(db: Db, source: ContractSource, day: string, register: Register, deadline: number) {
  const releases = await fetchDay(source, day);
  const winners = releases.flatMap((r) => winnersOf(source, r));
  const rows: NewWin[] = [];

  // What an unfinished run already matched. Without this, a day needing more
  // lookups than one run may make would start again every time and never end.
  const { data: kept, error: keptError } = await db.from("contract_wins").select("id,company_name").eq("source", source).eq("published_on", day);
  if (keptError) throw new Error(`contract_wins read failed: ${keptError.message}`);
  const names = new Map<string, string[]>();
  for (const r of (kept ?? []) as { id: string; company_name: string }[]) {
    const ocid = r.id.split("|")[0];
    names.set(ocid, [...(names.get(ocid) ?? []), r.company_name]);
  }
  const todo = winners.filter((w) => !names.get(w.ocid)?.some((n) => sameName(n, w.name)));

  let next = 0;
  const workers = await Promise.allSettled(
    Array.from({ length: WORKERS }, async () => {
      while (next < todo.length) {
        if (Date.now() > deadline) throw new OutOfTime();
        const w = todo[next++];
        const match = await matchWinner(w, register);
        if (!match) continue;
        // A name search doesn't say what the company does; its profile does.
        const company = match.company.sicCodes?.length ? match.company : (await register.byNumber(match.company.number)) ?? match.company;
        rows.push(toRow(w, { ...match, company }));
      }
    })
  );
  await store(db, rows);
  const stopped = workers.find((w) => w.status === "rejected");
  if (stopped) throw stopped.reason;
  const linked = rows.length + winners.length - todo.length;
  const { error } = await db
    .from("contract_days")
    .upsert({ source, day, notices: releases.length, winners: winners.length, linked, done_at: new Date().toISOString() }, { onConflict: "source,day" });
  if (error) throw new Error(`contract_days write failed: ${error.message}`);
  return { source, day, notices: releases.length, winners: winners.length, linked };
}

export interface ContractRun {
  done: { source: ContractSource; day: string; notices: number; winners: number; linked: number }[];
  /** Days still to collect, left for the next run. */
  left: number;
  failed: number;
}

export async function collectContractWins({ budgetMs = 270_000, now = new Date() } = {}): Promise<ContractRun> {
  const db = getSupabaseAdmin();
  if (!db) throw new Error("Supabase service role is not configured.");
  const deadline = Date.now() + budgetMs;
  const today = iso(now);
  const days = Array.from({ length: LOOKBACK_DAYS }, (_, i) => addDays(today, -1 - i)); // from yesterday back

  const { data, error } = await db.from("contract_days").select("source,day").in("day", days);
  if (error) throw new Error(`contract_days read failed: ${error.message}`);
  const have = new Set((data ?? []).map((r: { source: string; day: string }) => `${r.source}|${r.day}`));
  const todo = days.flatMap((day) => SOURCES.map((source) => ({ source, day }))).filter((t) => !have.has(`${t.source}|${t.day}`));

  const run: ContractRun = { done: [], left: 0, failed: 0 };
  const register = liveRegister(deadline);
  const failures: Record<ContractSource, number> = { fts: 0, cf: 0 };
  for (const [i, t] of todo.entries()) {
    if (Date.now() > deadline) {
      run.left += todo.length - i;
      break;
    }
    if (failures[t.source] >= 2) {
      run.left++;
      continue;
    }
    try {
      run.done.push(await collectDay(db, t.source, t.day, register, deadline));
    } catch (e) {
      run.left++;
      const busy = e instanceof OutOfTime || (e instanceof CompaniesHouseError && (e.kind === "deferred" || e.kind === "rate_limited"));
      if (busy) {
        run.left += todo.length - i - 1;
        break;
      }
      // One service being down must not hold up the other, and one bad day must
      // not hold up the days behind it. A second failure means the service.
      run.failed++;
      failures[t.source] += e instanceof ServiceLimit ? 2 : 1;
      console.error("[contracts] day failed", e instanceof Error ? e.message : e);
    }
  }
  return run;
}
