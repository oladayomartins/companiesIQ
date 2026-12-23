// Loads the app's real TypeScript modules in plain Node, for unit tests.
// Transpiles a file and everything it imports from the repo, and swaps any
// module named in `stubs` for the object given. No bundler, no network.
import { readFileSync, writeFileSync, mkdtempSync, existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

process.setMaxListeners(0); // one clean-up per load()

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OPTIONS = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX };
const resolveTs = (base) => [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find((p) => /\.tsx?$/.test(p) && existsSync(p));

// Outside Next there is no cache to read: call straight through unless a test says otherwise.
const DEFAULT_STUBS = { "next/cache": { unstable_cache: (fn) => fn } };

/** `stubs` keys are import names as written ("stripe") or repo paths ("lib/access"). */
export async function load(entry, given = {}) {
  const stubs = { ...DEFAULT_STUBS, ...given };
  const out = mkdtempSync(join(tmpdir(), "ciq-test-"));
  // Not before exit: a module can still import another one later. The link to
  // node_modules is removed as a link, never followed.
  process.on("exit", () => rmSync(out, { recursive: true, force: true }));
  symlinkSync(join(ROOT, "node_modules"), join(out, "node_modules"));
  const registry = (globalThis.__ciqStubs ??= new Map());
  const done = new Map();
  let n = 0;

  const stubFile = (key, stub) => {
    const id = `${out}:${key}`;
    if (!registry.has(id)) {
      registry.set(id, stub);
      const names = Object.keys(stub).filter((k) => k !== "default");
      const body = names.map((k) => `export const ${k} = s[${JSON.stringify(k)}];`).join("\n");
      writeFileSync(
        join(out, `stub-${registry.size}.mjs`),
        `const s = globalThis.__ciqStubs.get(${JSON.stringify(id)});\n${body}\n${"default" in stub ? "export default s.default;" : ""}`
      );
      done.set(id, `./stub-${registry.size}.mjs`);
    }
    return done.get(id);
  };

  const emit = (file) => {
    if (done.has(file)) return done.get(file);
    const name = `./m${n++}.mjs`;
    done.set(file, name);
    const js = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: OPTIONS, fileName: file }).outputText;
    const rewritten = js.replace(/((?:^|\n)\s*(?:import|export)[^;'"]*?from\s*|(?:^|\n)\s*import\s*)(["'])([^"']+)\2/g, (whole, head, _q, spec) => {
      if (spec === "server-only") return "\n";
      const local = spec.startsWith("@/") ? join(ROOT, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(file), spec) : null;
      const key = local ? local.slice(ROOT.length + 1) : spec;
      if (stubs[key]) return `${head}"${stubFile(key, stubs[key])}"`;
      if (!local) return `${head}"${spec === "next/server" ? "next/server.js" : spec}"`;
      const target = resolveTs(local);
      if (!target) throw new Error(`${file}: cannot find ${spec}`);
      return `${head}"${emit(target)}"`;
    });
    writeFileSync(join(out, name), rewritten);
    return name;
  };

  mkdirSync(out, { recursive: true });
  return import(pathToFileURL(join(out, emit(join(ROOT, entry)))).href);
}

/** An in-memory Supabase client: the query-builder calls our jobs make.
 *  `fail` names operations that return an error, e.g. "alert_hits.insert". */
export function fakeDb(tables, { fail = new Set(), emails = {} } = {}) {
  const from = (table) => {
    let op = "select";
    let payload;
    let conflict = [];
    let single = false;
    let range = null;
    const filters = [];
    const q = {
      select: () => q,
      insert: (p) => ((op = "insert"), (payload = p), q),
      delete: () => ((op = "delete"), q),
      update: (p) => ((op = "update"), (payload = p), q),
      upsert: (p, o) => ((op = "upsert"), (payload = p), (conflict = o.onConflict.split(",")), q),
      eq: (k, v) => (filters.push((r) => r[k] === v), q),
      in: (k, vs) => (filters.push((r) => vs.includes(r[k])), q),
      is: (k, v) => (filters.push((r) => (r[k] ?? null) === v), q),
      gt: (k, v) => (filters.push((r) => r[k] != null && r[k] > v), q),
      lt: (k, v) => (filters.push((r) => r[k] != null && r[k] < v), q),
      // Only the "col.op.value" forms the code uses: lt and is.null.
      or: (s) => {
        const tests = s.split(",").map((t) => {
          const [k, op2, ...v] = t.split(".");
          if (op2 === "lt") return (r) => r[k] != null && r[k] < v.join(".");
          if (op2 === "is" && v[0] === "null") return (r) => (r[k] ?? null) === null;
          throw new Error(`fakeDb.or: ${t} not supported`);
        });
        return filters.push((r) => tests.some((f) => f(r))), q;
      },
      order: () => q,
      limit: () => q,
      range: (a, b) => ((range = [a, b]), q),
      maybeSingle: () => ((single = true), q),
      single: () => ((single = true), q),
      then: (ok, bad) => Promise.resolve().then(run).then(ok, bad),
    };
    const run = () => {
      if (fail.has(`${table}.${op}`)) return { data: null, error: { message: `${table}.${op} failed` } };
      const rows = (tables[table] ??= []);
      if (op === "insert") rows.push(...[payload].flat());
      if (op === "upsert") {
        for (const p of [payload].flat()) {
          const old = rows.find((r) => conflict.every((k) => r[k] === p[k]));
          if (old) Object.assign(old, p);
          else rows.push({ ...p });
        }
      }
      let hit = rows.filter((r) => filters.every((f) => f(r)));
      if (op === "delete") tables[table] = rows.filter((r) => !hit.includes(r));
      if (op === "update") hit.forEach((r) => Object.assign(r, payload));
      if (range) hit = hit.slice(range[0], range[1] + 1);
      return { data: single ? hit[0] ?? null : hit, error: null };
    };
    return q;
  };
  return {
    from,
    rpc: async () => ({ data: 1, error: null }),
    auth: { admin: { getUserById: async (id) => ({ data: { user: { id, email: emails[id] ?? `${id}@example.com` } }, error: null }) } },
  };
}
