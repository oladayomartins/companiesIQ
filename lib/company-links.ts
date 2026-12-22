// Where a company page leads next.
//
// Most of our search visits land on one company's page, looking up its address
// or directors. That is a look-up, not someone building a list, so the page has
// to offer the next step: other companies in the same trade and place. These
// links also pass the company pages' standing on to the pages we want found.
//
// Only cached, indexable pages are linked. Never link /search from here: every
// crawler visit to a results page would spend Companies House requests.
import { CITIES } from "@/lib/cities";
import type { Guide } from "@/lib/guides";
import { isPriorityCombo } from "@/lib/sector-city";
import { CURATED_SIC_CODES, sicCategory } from "@/lib/sic";
import { slugify } from "@/lib/slug";

const CURATED = new Set<string>(CURATED_SIC_CODES);

export function linksForCompany(c: { sector?: string | null; town?: string | null; sicCodes: string[] }): Guide[] {
  const city = CITIES.find((x) => x.name.toLowerCase() === c.town?.trim().toLowerCase());
  const links: Guide[] = [];
  if (city && c.sector && isPriorityCombo(slugify(c.sector), slugify(city.name))) {
    links.push({ label: `${c.sector} companies in ${city.name}`, href: `/industry/${slugify(c.sector)}/${slugify(city.name)}` });
  }
  for (const code of c.sicCodes.filter((s) => CURATED.has(s)).slice(0, 2)) {
    links.push({ label: `Companies with SIC code ${code}: ${sicCategory(code)}`, href: `/sic/${code}` });
  }
  if (city) links.push({ label: `New companies in ${city.name}`, href: `/city/${slugify(city.name)}` });
  links.push({ label: "Newly registered UK companies", href: "/new-companies" });
  links.push({ label: "Search the UK company database", href: "/company-database" });
  return links;
}
