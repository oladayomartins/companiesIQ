# Public contract wins

A UK-wide list of companies that recently won a public contract (`/app/contracts`, paid plans) and a card on the company
report, shown only when the company has a win.

- **Sources:** Find a Tender and Contracts Finder award notices, Open Government Licence v3.0. No key needed. Both limit
  request rates (HTTP 429, `retry-after: 120`), so we collect once a day and never on a page view.
- **Job:** `/api/cron/contracts` at 04:35, 05:35, 06:35, 10:35, 13:35 and 16:35 UTC. Each run collects finished days not yet ticked off in
  `contract_days`, newest first, up to 90 days back. A run that runs out of Companies House budget keeps its matches and the
  next one carries on, so the first 90 days fill in over about two to three weeks with no manual load.
- **Matching:** `lib/contracts/match.ts`. A company number counts only if the name or postcode agrees; otherwise the name
  and postcode must match exactly one live company. Everything else is dropped and not stored.
- **Companies House use:** about 30 to 350 low-priority calls for a normal day, more while the first 90 days fill in; the job waits when the shared budget is low.
- **Dates:** an award date after publication is a data error and is treated as not given; the list then uses the
  publication date and says so.
- **Values:** 0 and 1 mean withheld, and sums over £10bn are filing errors; both show as not given. When a notice has several winners the value is their shared total, is labelled so,
  and is left out of value filters.
- **Stored:** company wins only. Sole traders, public bodies and contact names in the notices are not kept.
- **Set-up:** run `supabase/contract-wins.sql` before merging; the production build stops without it.
- **Tests:** `npm run test:contracts`.

Measured on 24 Sep to 22 Dec 2026: 10,503 notices, 13,383 winners, about two thirds matched safely.
