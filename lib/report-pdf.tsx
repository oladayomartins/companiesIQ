// The downloadable company report, drawn from lib/report-brief.ts. Page one has
// to be readable in 30 seconds: what happened, who to speak to, is it trading.
import "server-only";
import { join } from "node:path";
import { Document, Font, Link, Page, Path, Rect, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { gbp, type SalesReport } from "@/lib/report-brief";
import { accountsLabel } from "@/lib/enrichment/accounts-filing";
import { fmtDate } from "@/lib/format";
import { SITE_URL } from "@/lib/site";

// Two files per weight: Latin, then the accented letters Welsh and European
// names need. next.config.ts ships them with the route.
const FONTS = join(process.cwd(), "node_modules/@fontsource/plus-jakarta-sans/files");
for (const [family, subset] of [["Jakarta", "latin"], ["JakartaExt", "latin-ext"]]) {
  Font.register({ family, fonts: [400, 600, 700].map((w) => ({ src: join(FONTS, `plus-jakarta-sans-${subset}-${w}-normal.woff`), fontWeight: w })) });
}
Font.registerHyphenationCallback((word) => [word]);

const INK = "#0B1730";
const BLUE = "#2457D6";
const SOFT = "#4A5672";
const LINE = "#DCE3F0";
const WASH = "#F2F6FF";
const GOOD = "#1B7A4B";
const WATCH = "#A15C00";

const s = StyleSheet.create({
  page: { fontFamily: ["Jakarta", "JakartaExt"], fontSize: 9.5, color: INK, paddingTop: 66, paddingBottom: 46, paddingHorizontal: 40, lineHeight: 1.45 },
  bar: { position: "absolute", top: 0, left: 0, right: 0, height: 44, backgroundColor: INK, paddingHorizontal: 40, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  brand: { flexDirection: "row", alignItems: "center" },
  brandText: { color: "#FFFFFF", fontWeight: 700, fontSize: 12, marginLeft: 7 },
  barRight: { color: "#C9D6F5", fontSize: 8 },
  foot: { position: "absolute", top: 808, left: 40, right: 40, flexDirection: "row", justifyContent: "space-between", fontSize: 7.5, color: SOFT },
  name: { fontSize: 19, fontWeight: 700, lineHeight: 1.2 },
  meta: { color: SOFT, fontSize: 8.5, marginTop: 4 },
  lead: { backgroundColor: WASH, borderLeftWidth: 3, borderLeftColor: BLUE, padding: 12, marginTop: 12 },
  leadText: { fontSize: 13, fontWeight: 600, lineHeight: 1.35 },
  leadMeta: { color: SOFT, fontSize: 8.5, marginTop: 6 },
  section: { marginTop: 15 },
  h: { flexDirection: "row", alignItems: "center", marginBottom: 6 },
  n: { color: BLUE, fontWeight: 700, fontSize: 11.5, width: 20 },
  hText: { fontWeight: 700, fontSize: 11.5 },
  row: { flexDirection: "row", borderTopWidth: 0.75, borderTopColor: LINE, paddingVertical: 5 },
  date: { width: 74, color: SOFT },
  grow: { flex: 1 },
  bold: { fontWeight: 600 },
  soft: { color: SOFT },
  small: { color: SOFT, fontSize: 8.5 },
  cols: { flexDirection: "row", gap: 18 },
  box: { borderWidth: 0.75, borderColor: LINE, borderRadius: 4, padding: 10 },
  th: { color: SOFT, fontSize: 8, fontWeight: 600 },
  right: { textAlign: "right" },
});

function Section({ n, title, children, keep = false }: { n: number; title: string; children: ReactNode; keep?: boolean }) {
  return (
    <View style={s.section} wrap={!keep}>
      <View style={s.h} minPresenceAhead={50}>
        <Text style={s.n}>{n}</Text>
        <Text style={s.hText}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

function Mark() {
  return (
    <Svg width={18} height={18} viewBox="0 0 36 36">
      <Path d="M9 0h18a9 9 0 0 1 9 9v18a9 9 0 0 1-9 9H9a9 9 0 0 1-9-9V9a9 9 0 0 1 9-9z" fill="#D9531F" />
      <Rect x="9" y="20" width="4.5" height="7" fill="#FFFFFF" />
      <Rect x="15.75" y="15" width="4.5" height="12" fill="#FFFFFF" />
      <Rect x="22.5" y="9" width="4.5" height="18" fill="#FFFFFF" />
    </Svg>
  );
}

const YEAR_COLS = [
  { k: "Year to", w: "17%" },
  { k: "Type", w: "26%" },
  { k: "Net worth", w: "17%" },
  { k: "Cash", w: "15%" },
  { k: "Turnover", w: "15%" },
  { k: "Staff", w: "10%" },
];

function ReportDocument({ r }: { r: SalesReport }) {
  const c = r.company;
  const place = [c.geo?.locality ?? c.address?.locality, c.geo?.region].filter((x) => x && x !== "Unknown").join(", ");
  const register = `https://find-and-update.company-information.service.gov.uk/company/${c.number}`;
  const evidence = (title: string, items: SalesReport["trading"]["for"], tone: string, none: string) => (
    <View style={s.grow}>
      <Text style={[s.bold, { color: tone, marginBottom: 3 }]}>{title}</Text>
      {items.length ? (
        items.map((e) => (
          <View key={e.text} style={{ marginBottom: 3 }}>
            <Text>
              {e.text} <Text style={s.small}>{e.source}</Text>
            </Text>
          </View>
        ))
      ) : (
        <Text style={s.soft}>{none}</Text>
      )}
    </View>
  );

  return (
    <Document title={`${c.name}: company report`} author="CompaniesIQ" subject={`Company number ${c.number}`} language="en-GB">
      <Page size="A4" style={s.page}>
        <View style={s.bar} fixed>
          <View style={s.brand}>
            <Mark />
            <Text style={s.brandText}>CompaniesIQ</Text>
          </View>
          <Text style={s.barRight}>Company report for {r.score.audience}</Text>
        </View>
        <View style={s.foot} fixed>
          <Text>
            {c.name} ({c.number}). Checked {fmtDate(r.generatedAt)}
          </Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>

        <Text style={s.name}>{c.name}</Text>
        <Text style={s.meta}>
          {[`Company ${c.number}`, c.incorporated ? `Registered ${fmtDate(c.incorporated)}` : null, c.primaryClassification?.category, place].filter(Boolean).join("  ·  ")}
        </Text>

        <View style={s.lead}>
          <View style={[s.h, { marginBottom: 3 }]}>
            <Text style={s.n}>1</Text>
            <Text style={s.hText}>In short</Text>
          </View>
          <Text style={s.leadText}>{r.headline}</Text>
          <Text style={s.leadMeta}>
            Score {r.score.value} out of 100 for {r.score.audience}: {r.score.verdict.toLowerCase()}. Based on {r.score.coverage}% of the signals in the model.
          </Text>
          <Text style={[s.leadMeta, { marginTop: 2 }]}>
            Sources: {[...new Set(r.sources.filter((x) => x.fact !== "Score").map((x) => (/Companies House/.test(x.source) ? "Companies House" : x.source)))].join("; ")}. Each fact is listed in section 10.
          </Text>
        </View>

        <Section n={2} title="Why now">
          {r.reasons.length ? (
            r.reasons.map((x) => (
              <View key={x.id} style={s.row} wrap={false}>
                <Text style={s.date}>{x.date ? fmtDate(x.date) : "Current"}</Text>
                <View style={s.grow}>
                  <Text style={s.bold}>{x.title}</Text>
                  <Text>
                    {x.detail} <Text style={s.small}>{x.source}</Text>
                  </Text>
                </View>
              </View>
            ))
          ) : (
            <Text>Nothing on the register in the last 12 months stands out. That is a finding, not a gap in the report.</Text>
          )}
        </Section>

        <Section n={3} title="Who to contact">
          <View style={s.cols}>
            <View style={s.grow}>
              {r.people.length ? (
                r.people.slice(0, 3).map((p) => (
                  <View key={`${p.name}${p.since}`} style={{ marginBottom: 5 }} wrap={false}>
                    <Text style={s.bold}>{p.name}</Text>
                    <Text>
                      {p.role}
                      {p.since ? `, since ${fmtDate(p.since)}` : ""}
                    </Text>
                    <Text style={s.small}>{p.why}</Text>
                  </View>
                ))
              ) : (
                <Text>No serving director could be read from the register.</Text>
              )}
              {r.people.length > 3 ? <Text style={s.small}>And {r.people.length - 3} more on the register.</Text> : null}
            </View>
            <View style={s.grow}>
              {r.routes.map((x) => (
                <View key={x.value} style={{ marginBottom: 3 }} wrap={false}>
                  <Text>
                    <Text style={s.soft}>{x.kind} </Text>
                    <Text style={s.bold}>{x.value}</Text> <Text style={s.small}>{x.note}</Text>
                  </Text>
                </View>
              ))}
              <Text style={s.small}>{r.contactNote}</Text>
            </View>
          </View>
        </Section>

        <Section n={4} title="Is it really trading?" keep>
          <Text style={[s.bold, { marginBottom: 6 }]}>{r.trading.summary}</Text>
          <View style={s.cols}>
            {evidence("Evidence for", r.trading.for, GOOD, "None found.")}
            {evidence("Evidence against", r.trading.against, WATCH, "None found.")}
          </View>
        </Section>

        <Section n={5} title="Company health">
          {r.years.some((y) => y.type === "dormant" || [y.netAssets, y.cash, y.turnover, y.employees].some((v) => v != null)) ? (
            <View>
              <View style={{ flexDirection: "row", paddingBottom: 4 }}>
                {YEAR_COLS.map((h, i) => (
                  <Text key={h.k} style={[s.th, { width: h.w }, i > 1 ? s.right : {}]}>{h.k}</Text>
                ))}
              </View>
              {r.years.map((y) => {
                const cells = [fmtDate(y.periodEnd), (accountsLabel(y.type, null, []) ?? "Accounts").replace(/ accounts$/i, ""), gbp(y.netAssets), gbp(y.cash), gbp(y.turnover), y.employees == null ? "—" : y.employees.toLocaleString("en-GB")];
                return (
                  <View key={y.periodEnd} style={s.row} wrap={false}>
                    {cells.map((v, i) => (
                      <Text key={YEAR_COLS[i].k} style={[{ width: YEAR_COLS[i].w }, i > 1 ? s.right : {}, i === 2 ? s.bold : {}]}>{v}</Text>
                    ))}
                  </View>
                );
              })}
              <Text style={[s.small, { marginTop: 3, marginBottom: 6 }]}>As filed, not audited by us. A dash means the figure is not in the accounts, or was filed in a format we can't read.</Text>
            </View>
          ) : (
            <Text style={{ marginBottom: 6 }}>{c.accounts?.lastMadeUpTo ? `Its latest accounts, to ${fmtDate(c.accounts.lastMadeUpTo)}, are on the register, but not in a format we can read figures from.` : "No accounts have been filed yet."}</Text>
          )}
          {r.health.map((h) => (
            <View key={h.k} style={s.row} wrap={false}>
              <Text style={[s.soft, { width: 160 }]}>{h.k}</Text>
              <Text style={s.grow}>{h.v}</Text>
            </View>
          ))}
          {r.timeline.length ? (
            <View style={{ marginTop: 8 }}>
              <Text style={[s.bold, { marginBottom: 3 }]}>Latest filings</Text>
              {r.timeline.map((t, i) => (
                <View key={i} style={{ flexDirection: "row", marginBottom: 2 }} wrap={false}>
                  <Text style={s.date}>{fmtDate(t.date)}</Text>
                  <Text style={s.grow}>{t.label}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </Section>

        <Section n={6} title="What they may need from you">
          <Text style={[s.small, { marginBottom: 4 }]}>For: {r.sells}</Text>
          {r.needs.length ? (
            r.needs.map((x) => (
              <View key={x.need} style={s.row} wrap={false}>
                <View style={s.grow}>
                  <Text style={s.bold}>{x.need}</Text>
                  <Text>{x.evidence}</Text>
                </View>
              </View>
            ))
          ) : (
            <Text>Nothing on the public record points to a particular need. We'd rather say so than guess from its industry.</Text>
          )}
          {r.others.length ? <Text style={[s.small, { marginTop: 4 }]}>Also in the last year: {r.others.map((x) => x.title.toLowerCase()).join("; ")}.</Text> : null}
        </Section>

        <Section n={7} title="How to open the conversation" keep>
          {r.opening ? (
            <View>
              <View style={s.box}>
                <Text>{r.opening.message}</Text>
              </View>
              <Text style={[s.bold, { marginTop: 7 }]}>Two questions to ask</Text>
              {r.opening.questions.map((q, i) => (
                <Text key={q}>
                  {i + 1}. {q}
                </Text>
              ))}
              <Text style={[s.small, { marginTop: 5 }]}>
                Before a sales call, check the number against the Telephone Preference Service and its corporate register. You are responsible for following marketing and data protection rules.
              </Text>
            </View>
          ) : (
            <Text>{r.openingNote}</Text>
          )}
        </Section>

        <Section n={8} title="Local market">
          <Text style={{ marginBottom: 5 }}>{r.market.intro}</Text>
          {r.market.peers.map((p) => (
            <View key={p.number} style={s.row} wrap={false}>
              <Text style={[s.bold, { width: "52%" }]}>{p.name}</Text>
              <Text style={{ width: "28%" }}>{p.locality ?? p.region ?? "—"}</Text>
              <Text style={[s.soft, { width: "20%" }, s.right]}>{p.incorporated ? `Since ${p.incorporated.slice(0, 4)}` : "—"}</Text>
            </View>
          ))}
        </Section>

        <Section n={9} title="Risks and unknowns">
          {r.risks.map((x) => (
            <View key={x} style={{ flexDirection: "row", marginBottom: 3 }} wrap={false}>
              <Text style={{ width: 12, color: BLUE }}>•</Text>
              <Text style={s.grow}>{x}</Text>
            </View>
          ))}
        </Section>

        <Section n={10} title="Sources">
          {r.sources.map((x) => (
            <View key={x.fact} style={s.row} wrap={false}>
              <Text style={[s.bold, { width: "38%" }]}>{x.fact}</Text>
              <Text style={{ width: "39%", paddingRight: 8 }}>{x.source}</Text>
              <Text style={[s.soft, { width: "23%" }]}>{x.date}</Text>
            </View>
          ))}
          <Text style={[s.small, { marginTop: 5 }]}>
            Official record: <Link src={register}>{register}</Link>
          </Text>
          <Text style={s.small}>
            Latest version: <Link src={`${SITE_URL}/company/${c.number}`}>{`${SITE_URL}/company/${c.number}`}</Link>
          </Text>
          <Text style={[s.small, { marginTop: 4 }]}>Contains public sector information licensed under the Open Government Licence v3.0. This is a summary of public records, not credit, legal or financial advice.</Text>
        </Section>
      </Page>
    </Document>
  );
}

export function renderReportPdf(r: SalesReport): Promise<Buffer> {
  return renderToBuffer(<ReportDocument r={r} />);
}
