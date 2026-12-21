// Does the live database have every table and column that supabase/*.sql defines?
//
// Those files are run by hand, so one can be forgotten: `alerts.sic` was missing
// in production, and no customer could save an alert (found 2026-12-21).
//
// Runs before every build ("prebuild"). On a Vercel production deploy a gap fails
// the build, so the version already live keeps serving until the SQL is run.
// Elsewhere it only warns: a pull request may add SQL that isn't applied yet.
// With no database settings (CI) or no answer from Supabase it skips, so an
// outage there never blocks a deploy. Reads names only, never rows.
//
//   npm run check:db      check now, using .env.local; exits 1 on a gap
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SQL_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "supabase");
const NOT_A_COLUMN = /^(primary|foreign|unique|check|constraint|exclude|like)\b/i;

/** Split on commas that aren't inside brackets or quotes. */
function splitTopLevel(s) {
  const parts = [""];
  let depth = 0;
  let quoted = false;
  for (const ch of s) {
    if (ch === "'") quoted = !quoted;
    if (!quoted && ch === "(") depth++;
    if (!quoted && ch === ")") depth--;
    if (!quoted && depth === 0 && ch === ",") parts.push("");
    else parts[parts.length - 1] += ch;
  }
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** The text inside the bracket that opens at `open`. */
function bracketBody(s, open) {
  let depth = 0;
  let quoted = false;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "'") quoted = !quoted;
    if (quoted) continue;
    if (s[i] === "(") depth++;
    if (s[i] === ")" && --depth === 0) return s.slice(open + 1, i);
  }
  throw new Error("Unclosed bracket in a create table statement");
}

/** [{ name, sql }] → Map of table → Map of column → file that defines it. */
export function expectedSchema(files) {
  const tables = new Map();
  const add = (table, column, file) => {
    if (!tables.has(table)) tables.set(table, new Map());
    if (column) tables.get(table).set(column, file);
  };
  for (const { name, sql } of files) {
    const s = sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "");
    for (const m of s.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?(\w+)"?\s*\(/gi)) {
      add(m[1], null, name);
      for (const part of splitTopLevel(bracketBody(s, m.index + m[0].length - 1))) {
        if (!NOT_A_COLUMN.test(part)) add(m[1], part.match(/^"?(\w+)"?/)[1], name);
      }
    }
    for (const m of s.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:public\.)?"?(\w+)"?([^;]*);/gi)) {
      for (const c of m[2].matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?"?(\w+)"?/gi)) add(m[1], c[1], name);
    }
  }
  return tables;
}

/** Gaps in `live` (table → column names), one readable line each. */
export function findGaps(expected, live) {
  const gaps = [];
  for (const [table, columns] of expected) {
    const files = [...new Set(columns.values())];
    if (!live.has(table)) gaps.push(`table "${table}" is missing (defined in supabase/${files.join(", supabase/")})`);
    else for (const [column, file] of columns) if (!live.get(table).has(column)) gaps.push(`column "${table}.${column}" is missing (defined in supabase/${file})`);
  }
  return gaps;
}

/** Table and column names from Supabase's own API description. */
async function liveSchema(url, key) {
  const res = await fetch(`${url.replace(/\/$/, "")}/rest/v1/`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Supabase answered HTTP ${res.status}`);
  const { definitions } = await res.json();
  if (!definitions || !Object.keys(definitions).length) throw new Error("Supabase returned no tables");
  return new Map(Object.entries(definitions).map(([t, d]) => [t, new Set(Object.keys(d.properties ?? {}))]));
}

export async function main({ env = process.env, strict = false, read = liveSchema } = {}) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const blocking = strict || env.VERCEL_ENV === "production";
  if (!url || !key) {
    console.log("[check-db] Skipped: no database settings here.");
    return strict ? 1 : 0;
  }
  const files = readdirSync(SQL_DIR).filter((f) => f.endsWith(".sql")).sort();
  const expected = expectedSchema(files.map((name) => ({ name, sql: readFileSync(join(SQL_DIR, name), "utf8") })));
  let live;
  try {
    live = await read(url, key);
  } catch (e) {
    console.warn(`[check-db] Skipped: could not read the database (${e instanceof Error ? e.message : "unknown error"}).`);
    return strict ? 1 : 0;
  }
  const gaps = findGaps(expected, live);
  if (!gaps.length) {
    console.log(`[check-db] OK: the database has all ${expected.size} tables and their columns.`);
    return 0;
  }
  console.error(`[check-db] The database is behind the code:\n${gaps.map((g) => `  - ${g}`).join("\n")}`);
  console.error("[check-db] Run the missing SQL in the Supabase SQL editor, then deploy again. Re-running a file does not add columns to a table that already exists: use \"alter table … add column if not exists …\".");
  return blocking ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main({ strict: process.argv.includes("--strict") });
}
