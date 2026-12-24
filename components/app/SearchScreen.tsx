"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Card, CardBody, Checkbox, Tag, StatusPill, Badge, CompanyAvatar, Icon, Select, IconButton, Button, Input, Tabs } from "@/components/ds";
import { FactualTags } from "@/components/app/Tags";
import { ExplorerGrid } from "@/components/app/ExplorerGrid";
import { BulkAddToProspect } from "@/components/app/BulkAddToProspect";
import { ContactLookup } from "@/components/app/ContactLookup";
import { TradingBadge } from "@/components/app/TradingBadge";
import { CONTACT_FILTERS } from "@/lib/contact-filter";
import { TRIGGERS, triggerFor } from "@/lib/triggers";
import { fmtDate } from "@/lib/format";
import { CheckProgress, useListCheck } from "@/components/search/CheckProgress";
import { fmtNumber, ageLabel } from "@/lib/format";
import { toast } from "@/lib/toast";
import { ALL_SECTORS } from "@/lib/sic";
import { COMMON_NATIONALITIES } from "@/lib/nationalities";
import type { EnrichedResult } from "@/lib/data";
import { downloadCSV } from "@/lib/csv";
import { LOOK_BATCH } from "@/lib/list-check";
import { exportMessage, fetchFullList, fetchListDetails, listCsv } from "@/lib/list-export";
import { readTextSearch } from "@/lib/search-query";
import { parsePreset } from "@/lib/market-link";
import { CHIP_LABEL } from "@/lib/search-parse";
import { windowLabel } from "@/lib/inc-window";

type StatusKey = "active" | "dormant" | "liquidation" | "dissolved";
const REGIONS = ["London", "South East", "South West", "East of England", "West Midlands", "East Midlands", "Yorkshire & the Humber", "North West", "North East", "Scotland", "Wales", "Northern Ireland"];
const INC_WINDOWS = [
  { label: "Any time", value: "any" },
  { label: "Last 30 days", value: "30d" },
  { label: "Last 12 months", value: "12m" },
  { label: "Last 5 years", value: "5y" },
];
const NETWORTH_BANDS = [
  { label: "Any net worth", value: "0" },
  { label: "£10k+", value: "10000" },
  { label: "£50k+", value: "50000" },
  { label: "£100k+", value: "100000" },
  { label: "£500k+", value: "500000" },
  { label: "£1m+", value: "1000000" },
];
const TURNOVER_BANDS = [
  { label: "Any turnover", value: "0" },
  { label: "£100k+", value: "100000" },
  { label: "£500k+", value: "500000" },
  { label: "£1m+", value: "1000000" },
  { label: "£5m+", value: "5000000" },
];
function shortGbp(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `£${(n / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}m`;
  if (abs >= 1_000) return `£${Math.round(n / 1_000)}k`;
  return `£${n.toLocaleString("en-GB")}`;
}
const TYPES = [
  { label: "Any type", value: "" },
  { label: "Private limited (LTD)", value: "ltd" },
  { label: "Public limited (PLC)", value: "plc" },
  { label: "LLP", value: "llp" },
  { label: "Community interest (CIC)", value: "community-interest-company" },
];

const NL_EXAMPLES = ["AI companies in London", "care companies in Scotland", "new construction firms", "fintech in the South East"];
const PAGE_SIZE = 40;
const LOAD_MORE_CAP = 1000; // Companies House caps deep paging; stop here.

/** What typed words set the filters to. No words: every active company. */
function filtersFor(query: string) {
  const t = readTextSearch(query);
  const has = (s: StatusKey) => (query.trim() ? t.status.includes(s) : s === "active");
  return {
    name: t.name,
    place: t.place ?? "",
    sector: t.sector ?? "",
    sic: t.sic?.join(", ") ?? "",
    sort: query.trim() && t.intent === "lookup" ? "match" : "inc",
    regions: (t.region ? { [t.region]: true } : {}) as Record<string, boolean>,
    incWindow: t.incorporated ?? "any",
    status: { active: has("active"), dormant: has("dormant"), dissolved: has("dissolved"), liquidation: has("liquidation") } as Record<StatusKey, boolean>,
    chips: t.reading.chips,
  };
}

/** The filters in the address: typed words (?q=), or a list opened from an email
 *  or another page (?sector=&region=&inc=), which words can't always express. */
function filtersFromUrl(params: URLSearchParams) {
  const words = params.get("q") ?? "";
  const f = filtersFor(words);
  if (words) return f;
  const preset = parsePreset(Object.fromEntries(params));
  const inc = params.get("inc");
  return {
    ...f,
    place: preset?.place ?? "",
    sector: preset?.sector ?? "",
    sic: preset?.sic?.split(",").join(", ") ?? "",
    regions: (preset?.region ? { [preset.region]: true } : {}) as Record<string, boolean>,
    incWindow: INC_WINDOWS.find((w) => w.value === inc)?.value ?? "any",
  };
}

function FilterGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="filter-group">
      <div className="filter-group__head">{title}</div>
      <div className="filter-group__body">{children}</div>
    </div>
  );
}

export function SearchScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const query = params.get("q") ?? "";

  // The words in the URL (?q=, from either search box) set the filters; from
  // there each filter can be changed by hand.
  const [initial] = useState(() => filtersFromUrl(params));
  const [name, setName] = useState(initial.name);
  const [place, setPlace] = useState(initial.place);
  const [status, setStatus] = useState(initial.status);
  const [regions, setRegions] = useState(initial.regions);
  const [incWindow, setIncWindow] = useState<string>(initial.incWindow);
  const [sector, setSector] = useState(initial.sector);
  const [sic, setSic] = useState(initial.sic);
  const [ctype, setCtype] = useState("");
  const [sort, setSort] = useState(initial.sort);
  const [view, setView] = useState("table");
  // Filing-status filters (the accountant queries).
  const [accountsOverdue, setAccountsOverdue] = useState(false);
  const [accountsDueSoon, setAccountsDueSoon] = useState(false);
  const [confirmationDue, setConfirmationDue] = useState(false);
  const [ownerNationality, setOwnerNationality] = useState("");
  // Financial filters (from filed accounts) — size/health.
  const [minNetWorth, setMinNetWorth] = useState("0");
  const [minTurnover, setMinTurnover] = useState("0");
  const [hasAccounts, setHasAccounts] = useState(false);
  // Lead filters: is it trading, why now, can they be reached.
  const [trading, setTrading] = useState(false);
  const [trigger, setTrigger] = useState("");
  const [contact, setContact] = useState("");
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<{ total: number; results: EnrichedResult[]; live: boolean; about?: boolean; sampled?: boolean; scan?: number }>({ total: 0, results: [], live: true });
  // Companies House can't apply these filters, so companies are checked one by
  // one, a step at a time (lib/checked-list.ts). Further steps add matches here.
  const deepMode = accountsOverdue || accountsDueSoon || confirmationDue || !!ownerNationality || minNetWorth !== "0" || minTurnover !== "0" || hasAccounts || trading || !!trigger || !!contact;
  const list = useListCheck(
    useCallback(
      (more) =>
        setData((prev) => {
          const have = new Set(prev.results.map((r) => r.number));
          const results = [...prev.results, ...more.filter((r) => !have.has(r.number))];
          return { ...prev, results, total: results.length };
        }),
      []
    )
  );
  const beginCheck = list.begin;
  const loadingMsg = deepMode ? "Checking the matching companies live…" : "Searching the register…";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nl, setNl] = useState(query);
  const readAs = useMemo(() => filtersFor(query).chips, [query]);

  function applyFilters(f: ReturnType<typeof filtersFor>) {
    setNl(query);
    setName(f.name);
    setPlace(f.place);
    setSector(f.sector);
    setRegions(f.regions);
    setIncWindow(f.incWindow);
    setStatus(f.status);
    setSic(f.sic);
    setSort(f.sort);
    setCtype("");
  }
  // Applied while rendering, not in an effect, so a new query never first runs
  // with the previous query's filters.
  const address = params.toString();
  const [applied, setApplied] = useState(address);
  if (applied !== address) {
    setApplied(address);
    applyFilters(filtersFromUrl(params));
  }

  function runNL(phrase: string) {
    const p = phrase.trim();
    if (p && p === query) applyFilters(filtersFor(p)); // same words again: put their filters back
    else router.push(p ? `/app/companies?q=${encodeURIComponent(p)}` : "/app/companies");
  }

  const activeStatuses = useMemo(() => (Object.keys(status) as StatusKey[]).filter((k) => status[k]), [status]);
  const activeRegions = useMemo(() => REGIONS.filter((r) => regions[r]), [regions]);

  // server-side filters that re-fetch
  const sicKey = sic.trim();
  const [page, setPage] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  // Asked of the server: the newest companies may not be on the page we'd sort.
  const newest = sort !== "match";
  // The query string for the current filters (shared by the search + load-more).
  const buildParams = useCallback(() => {
    const sp = new URLSearchParams();
    if (name) sp.set("q", name);
    if (place) sp.set("location", place);
    activeStatuses.forEach((s) => sp.append("status", s));
    if (incWindow !== "any") sp.set("incorporated", incWindow);
    for (const code of sicKey.split(/[\s,]+/).filter(Boolean)) sp.append("sic", code);
    if (ctype) sp.append("type", ctype);
    if (sector) sp.set("sector", sector);
    activeRegions.forEach((rg) => sp.append("region", rg));
    if (accountsOverdue) sp.set("accountsOverdue", "1");
    if (accountsDueSoon) sp.set("accountsDue", "60");
    if (confirmationDue) sp.set("confirmationDue", "1");
    if (ownerNationality) sp.set("nationality", ownerNationality);
    if (minNetWorth !== "0") sp.set("minNetWorth", minNetWorth);
    if (minTurnover !== "0") sp.set("minTurnover", minTurnover);
    if (hasAccounts) sp.set("hasAccounts", "1");
    if (trading) sp.set("trading", "1");
    if (trigger) sp.set("trigger", trigger);
    if (contact) sp.set("contact", contact);
    if (newest) sp.set("sort", "new");
    return sp;
  }, [newest, name, place, activeStatuses, incWindow, sicKey, ctype, sector, activeRegions, accountsOverdue, accountsDueSoon, confirmationDue, ownerNationality, minNetWorth, minTurnover, hasAccounts, trading, trigger, contact]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const query = buildParams().toString();
    beginCheck(query, null);
    fetch(`/api/search?${query}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d.error) setError(d.error);
        setData({ total: d.total ?? 0, results: d.results ?? [], live: d.live !== false, about: !!d.about, sampled: d.exact === false, scan: d.scan });
        setSelected(new Set()); // new search → reset selection + paging
        setPage(0);
        beginCheck(query, d.check ?? null);
      })
      .catch((e) => !cancelled && setError(String(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [buildParams, beginCheck, reload]);

  // Append the next page of results (selection + loaded rows are preserved).
  async function loadMore() {
    setLoadingMore(true);
    const next = page + 1;
    const sp = buildParams();
    sp.set("start", String(next * PAGE_SIZE));
    try {
      const r = await fetch(`/api/search?${sp.toString()}`);
      const d = await r.json();
      if (!d.error && Array.isArray(d.results)) {
        setData((prev) => ({ ...prev, results: [...prev.results, ...d.results], total: d.total ?? prev.total }));
        setPage(next);
      }
    } finally {
      setLoadingMore(false);
    }
  }

  // Region is filtered server-side now; just sort the returned rows.
  const sortRows = useCallback(
    (list: EnrichedResult[]) => {
      const r = [...list];
      if (sort === "name") r.sort((a, b) => a.name.localeCompare(b.name));
      else if (sort === "inc") r.sort((a, b) => (b.incorporated || "").localeCompare(a.incorporated || ""));
      return r;
    },
    [sort]
  );
  const rows = useMemo(() => sortRows(data.results), [data.results, sortRows]);
  const [exporting, setExporting] = useState(false);

  // Multi-select → bulk "Add to prospect list".
  const [selected, setSelected] = useState<Set<string>>(new Set());
  function toggleSel(number: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(number)) next.delete(number);
      else next.add(number);
      return next;
    });
  }
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.number));
  function toggleAll() {
    setSelected((prev) => {
      if (rows.every((r) => prev.has(r.number))) {
        const next = new Set(prev);
        rows.forEach((r) => next.delete(r.number));
        return next;
      }
      const next = new Set(prev);
      rows.forEach((r) => next.add(r.number));
      return next;
    });
  }
  const selectedCompanies = rows
    .filter((r) => selected.has(r.number))
    .map((r) => ({ number: r.number, name: r.name, sector: r.classification?.sector ?? null, region: r.region ?? null, score: null }));

  // With a checked filter, what is loaded is every match found so far.
  // An English region's first answer is a sample, so it is never the whole list.
  // A big town's total is an estimate, so paging runs on the offsets instead.
  const morePages = data.scan ? (page + 1) * PAGE_SIZE < data.scan : data.results.length < data.total;
  const partial = !deepMode && (data.sampled || morePages || data.results.length < data.total);
  async function exportCsv() {
    if (exporting || loading || !rows.length) return;
    setExporting(true);
    try {
      let rowsOut = selected.size ? rows.filter((r) => selected.has(r.number)) : rows;
      if (!selected.size && partial) {
        const full = await fetchFullList(buildParams());
        rowsOut = sortRows(full.results);
        if (full.capped) {
          toast(
            `${full.about ? "About " : ""}${fmtNumber(full.total)} companies match. An export holds the first ${fmtNumber(full.results.length)}; narrow by region, age or SIC code to get the rest.`,
            { tone: "info", duration: 9000 }
          );
        }
      }
      const details = await fetchListDetails(rowsOut.map((r) => r.number));
      downloadCSV(`companiesiq-companies-${new Date().toISOString().slice(0, 10)}.csv`, listCsv(rowsOut, details));
      toast(exportMessage(rowsOut.length, details.directors, selected.size ? null : list.check), { tone: "info", duration: 6000 });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setExporting(false);
    }
  }

  const noMatches = list.check?.next ? "No matches yet. Check more of the list to keep looking." : "No companies match these filters.";

  function reset() {
    setStatus({ active: true, dormant: false, dissolved: false, liquidation: false });
    setRegions({});
    setIncWindow("any");
    setSector("");
    setSic("");
    setCtype("");
    setAccountsOverdue(false);
    setAccountsDueSoon(false);
    setConfirmationDue(false);
    setMinNetWorth("0");
    setMinTurnover("0");
    setHasAccounts(false);
    setTrading(false);
    setTrigger("");
    setContact("");
    setOwnerNationality("");
    setName("");
    setPlace("");
    setNl("");
    router.push("/app/companies");
  }

  return (
    <div className="screen search-screen">
      <aside className="filters">
        <div className="filters__head">
          <span className="app-eyebrow">Refine</span>
          <button className="link-btn" onClick={reset}>
            Reset
          </button>
        </div>
        <FilterGroup title="Reason to contact">
          <Select size="sm" value={trigger} onChange={(e) => setTrigger(e.target.value)} options={[{ value: "", label: "Any reason" }, ...TRIGGERS.map((t) => ({ value: t.id, label: t.name }))]} />
          {triggerFor(trigger) ? (
            <p className="filter-note">
              {triggerFor(trigger)!.rule} Suits {triggerFor(trigger)!.suits}.
            </p>
          ) : null}
        </FilterGroup>
        <FilterGroup title="Trading check">
          <Checkbox label="Trading or probably trading" checked={trading} onChange={(e) => setTrading(e.target.checked)} />
        </FilterGroup>
        <FilterGroup title="Contact details">
          <Select size="sm" value={contact} onChange={(e) => setContact(e.target.value)} options={[{ value: "", label: "Any or none" }, ...CONTACT_FILTERS]} />
        </FilterGroup>
        <FilterGroup title="Industry">
          <Select size="sm" value={sector} onChange={(e) => setSector(e.target.value)} options={[{ value: "", label: "All industries" }, ...ALL_SECTORS.map((s) => ({ value: s, label: s }))]} />
        </FilterGroup>
        <FilterGroup title="SIC code">
          <Input size="sm" placeholder="e.g. 62012" value={sic} onChange={(e) => setSic(e.target.value)} iconLeft="filter" />
        </FilterGroup>
        <FilterGroup title="Company type">
          <Select size="sm" value={ctype} onChange={(e) => setCtype(e.target.value)} options={TYPES} />
        </FilterGroup>
        <FilterGroup title="Company status">
          <Checkbox label="Active" checked={status.active} onChange={(e) => setStatus((s) => ({ ...s, active: e.target.checked }))} />
          <Checkbox label="Dormant" checked={status.dormant} onChange={(e) => setStatus((s) => ({ ...s, dormant: e.target.checked }))} />
          <Checkbox label="In liquidation" checked={status.liquidation} onChange={(e) => setStatus((s) => ({ ...s, liquidation: e.target.checked }))} />
          <Checkbox label="Dissolved" checked={status.dissolved} onChange={(e) => setStatus((s) => ({ ...s, dissolved: e.target.checked }))} />
        </FilterGroup>
        <FilterGroup title="Region">
          {REGIONS.slice(0, 6).map((r) => (
            <Checkbox key={r} label={r} checked={!!regions[r]} onChange={(e) => setRegions((s) => ({ ...s, [r]: e.target.checked }))} />
          ))}
        </FilterGroup>
        <FilterGroup title="Incorporated">
          <Select size="sm" value={incWindow} onChange={(e) => setIncWindow(e.target.value)} options={INC_WINDOWS.some((w) => w.value === incWindow) ? INC_WINDOWS : [...INC_WINDOWS, { value: incWindow, label: `Formed ${windowLabel(incWindow)}` }]} />
        </FilterGroup>
        <FilterGroup title="Filing signals">
          <Checkbox label="Accounts overdue" checked={accountsOverdue} onChange={(e) => setAccountsOverdue(e.target.checked)} />
          <Checkbox label="Accounts due ≤ 60 days" checked={accountsDueSoon} onChange={(e) => setAccountsDueSoon(e.target.checked)} />
          <Checkbox label="Confirmation statement due" checked={confirmationDue} onChange={(e) => setConfirmationDue(e.target.checked)} />
        </FilterGroup>
        <FilterGroup title="Financials (filed accounts)">
          <Select size="sm" value={minNetWorth} onChange={(e) => setMinNetWorth(e.target.value)} options={NETWORTH_BANDS} />
          <Select size="sm" value={minTurnover} onChange={(e) => setMinTurnover(e.target.value)} options={TURNOVER_BANDS} />
          <Checkbox label="Has filed accounts" checked={hasAccounts} onChange={(e) => setHasAccounts(e.target.checked)} />
        </FilterGroup>
        <FilterGroup title="Owner nationality">
          <Select
            size="sm"
            value={ownerNationality}
            onChange={(e) => setOwnerNationality(e.target.value)}
            options={[{ value: "", label: "Any nationality" }, ...COMMON_NATIONALITIES.map((n) => ({ value: n, label: n }))]}
          />
        </FilterGroup>
      </aside>

      <div className="results">
        <form
          className="nl-bar"
          onSubmit={(e) => {
            e.preventDefault();
            runNL(nl);
          }}
        >
          <Icon name="search" size={18} />
          <input placeholder="Search in plain English — “AI companies in London”" value={nl} onChange={(e) => setNl(e.target.value)} />
          <Button variant="primary" type="submit">
            Search
          </Button>
        </form>
        <div className="signal-chips" style={{ marginBottom: 12 }}>
          <span className="sort-label">Try</span>
          {NL_EXAMPLES.map((ex) => (
            <button key={ex} type="button" className="signal-chip" style={{ cursor: "pointer" }} onClick={() => runNL(ex)}>
              {ex}
            </button>
          ))}
        </div>
        {readAs.length ? (
          <div className="nl-parsed">
            <span className="nl-parsed__label">Read as</span>
            {readAs.map((c) => (
              <Badge key={`${c.kind}:${c.value}`} tone={c.kind === "place" || c.kind === "region" ? "pos" : c.kind === "status" ? "neutral" : "info"}>
                {CHIP_LABEL[c.kind]}: {c.value}
              </Badge>
            ))}
          </div>
        ) : null}

        <div className="results__bar">
          <div className="results__count">
            {data.about ? "About " : ""}
            <span className="results__num mono">{fmtNumber(data.total)}</span> companies{list.check?.next ? " so far" : ""}
            {query ? <span className="results__q"> for “{query}”</span> : null}
          </div>
          <div className="results__sort">
            <Tabs variant="pill" value={view} onChange={setView} tabs={[{ id: "table", label: "Table" }, { id: "grid", label: "Grid" }]} />
            <span className="sort-label">Sort</span>
            <Select
              size="sm"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              options={[
                { value: "inc", label: "Newest" },
                { value: "match", label: "Best match" },
                { value: "name", label: "Name A–Z" },
              ]}
            />
            <IconButton icon="download" variant="solid" label="Export to CSV" onClick={exportCsv} />
          </div>
        </div>

        <div className="chips-row">
          {name ? <Tag onRemove={() => setName("")}>Name: {name}</Tag> : null}
          {place ? <Tag onRemove={() => setPlace("")}>{place}</Tag> : null}
          {activeRegions.map((r) => (
            <Tag key={r} onRemove={() => setRegions((s) => ({ ...s, [r]: false }))}>
              {r}
            </Tag>
          ))}
          {sector ? <Tag onRemove={() => setSector("")}>{sector}</Tag> : null}
          {sicKey ? <Tag onRemove={() => setSic("")}>SIC {sicKey}</Tag> : null}
          <Badge tone={deepMode ? "neutral" : "pos"} dot>
            {deepMode ? "Checked one by one" : "Live register"}
          </Badge>
        </div>

        {loading ? null : <CheckProgress list={list} matches={data.results.length} canContinue />}

        {!loading && (contact || trigger === "no-website") && list.check?.lookNext?.length && !list.running ? (
          <div className="bulk-bar">
            <ContactLookup numbers={list.check.lookNext} label={`Look up the next ${list.check.lookNext.length}`} onDone={() => setReload((n) => n + 1)} />
          </div>
        ) : null}

        {selected.size > 0 ? (
          <div className="bulk-bar">
            <span className="bulk-bar__count">{selected.size} selected</span>
            <button className="bulk-bar__clear" onClick={() => setSelected(new Set())}>
              Clear
            </button>
            <div className="bulk-bar__action">
              <ContactLookup
                numbers={selectedCompanies.map((c) => c.number)}
                label={selected.size > LOOK_BATCH ? `Look up contacts for the first ${LOOK_BATCH}` : "Look up contacts"}
                onDone={(found) => setData((prev) => ({ ...prev, results: prev.results.map((r) => (found.has(r.number) ? { ...r, onFile: found.get(r.number) } : r)) }))}
              />
              <BulkAddToProspect companies={selectedCompanies} onDone={() => setSelected(new Set())} />
            </div>
          </div>
        ) : null}

        {view === "grid" ? (
          loading ? (
            <div className="app-loading"><span className="load-pulse" />{loadingMsg}</div>
          ) : error ? (
            <div className="app-error">{error}</div>
          ) : rows.length === 0 ? (
            <Card variant="flat">
              <div className="empty-row" style={{ padding: 36, textAlign: "center" }}>
                {noMatches}
              </div>
            </Card>
          ) : (
            <ExplorerGrid rows={rows} />
          )
        ) : (
          <Card variant="flat">
            <CardBody flush>
              <div className="table-scroll"><table className="data-table data-table--full">
                <thead>
                  <tr>
                    <th className="chk-col">
                      <Checkbox checked={allOnPage} onChange={toggleAll} />
                    </th>
                    <th>Company</th>
                    <th>Status</th>
                    <th>Tags</th>
                    <th>SIC</th>
                    <th>Region</th>
                    <th className="num">Age</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr className="empty-row">
                      <td colSpan={8}><span className="load-pulse" />{loadingMsg}</td>
                    </tr>
                  ) : error ? (
                    <tr className="empty-row">
                      <td colSpan={8}>{error}</td>
                    </tr>
                  ) : rows.length === 0 ? (
                    <tr className="empty-row">
                      <td colSpan={8}>{noMatches}</td>
                    </tr>
                  ) : (
                    rows.map((c) => (
                      <tr key={c.number} onClick={() => router.push(`/company/${c.number}`)} className={selected.has(c.number) ? "is-selected" : ""}>
                        <td className="chk-col" onClick={(e) => e.stopPropagation()}>
                          <Checkbox checked={selected.has(c.number)} onChange={() => toggleSel(c.number)} />
                        </td>
                        <td>
                          <div className="cell-co">
                            <CompanyAvatar name={c.name} size="md" />
                            <div>
                              <div className="cell-co__name">{c.name}</div>
                              <div className="cell-co__no">
                                {c.number}
                                {c.incorporated ? ` · inc. ${c.incorporated.slice(0, 4)}` : ""}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <StatusPill status={c.status} />
                        </td>
                        <td>
                          <div className="cell-tags">
                            <FactualTags incorporated={c.incorporated} sector={c.classification?.sector} sicCodes={c.sicCodes} status={c.status} />
                            {c.trigger ? (
                              <Badge tone="accent" title={c.trigger.detail}>
                                {c.trigger.name}
                                {c.trigger.date ? ` · ${fmtDate(c.trigger.date)}` : ""}
                              </Badge>
                            ) : null}
                            {c.trading ? <TradingBadge label={c.trading} note={c.tradingNote} /> : null}
                            {c.onFile ? <Badge tone="info">{c.onFile}</Badge> : null}
                            {c.accountsOverdue ? <Badge tone="warn">Accounts overdue</Badge> : null}
                            {!c.accountsOverdue && c.accountsNextDue ? <Badge tone="neutral">Accounts due {c.accountsNextDue.slice(0, 10)}</Badge> : null}
                            {c.confirmationOverdue ? <Badge tone="warn">Conf. stmt overdue</Badge> : null}
                            {c.finNetAssets != null ? <Badge tone="pos">Net worth {shortGbp(c.finNetAssets)}</Badge> : null}
                            {c.finTurnover != null ? <Badge tone="neutral">Turnover {shortGbp(c.finTurnover)}</Badge> : null}
                            {ownerNationality && c.pscNationalities?.length ? (
                              <Badge tone="accent">Owner: {c.pscNationalities.join(", ")}</Badge>
                            ) : null}
                          </div>
                        </td>
                        <td>{c.sicCodes[0] ? <Badge tone="neutral">{c.sicCodes[0]}</Badge> : <span className="muted">—</span>}</td>
                        <td className="muted">{c.region ?? "—"}</td>
                        <td className="num mono">{ageLabel(c.incorporated)}</td>
                        <td className="num">
                          <Icon name="chevronRight" size={16} color="var(--text-faint)" />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table></div>
            </CardBody>
          </Card>
        )}

        {!loading && rows.length > 0 ? (
          <div className="load-more">
            {morePages && data.results.length < LOAD_MORE_CAP ? (
              <Button variant="secondary" onClick={loadMore} disabled={loadingMore}>
                {loadingMore
                  ? "Loading…"
                  : `Load more · showing ${fmtNumber(data.results.length)} of ${data.about ? "about " : ""}${fmtNumber(data.total)}`}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={exportCsv} iconLeft="download" disabled={exporting}>
              {exporting
                ? "Preparing the list…"
                : selected.size
                  ? `Export ${fmtNumber(selected.size)} selected to CSV`
                  : partial
                    ? "Export the full list to CSV"
                    : `Export ${fmtNumber(rows.length)} companies to CSV`}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
