-- ============================================================
-- Delete Google business details saved before we stopped keeping them
-- ------------------------------------------------------------
-- Google's terms let us keep a place ID and nothing else, but these tables held
-- names, phones, websites and ratings. Run ONCE, AFTER the code that stopped
-- saving them is live: the old code would save them again.
--
-- company_enrichment is a cache of Google lookups, so every row goes and is
-- rebuilt on demand. company_contacts loses only rows that hold a Google detail.
-- ============================================================
delete from public.company_enrichment;

delete from public.company_contacts
where website ->> 'discoveredVia' = 'google-places'
   or phones @> '[{"sources": ["google-places"]}]'::jsonb;

-- Nothing reads this table with the public key.
drop policy if exists "read enrichment" on public.company_enrichment;
