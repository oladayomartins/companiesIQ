// ============================================================
// Everyday names for a kind of business → the SIC codes those businesses file
// under. "Restaurants in Manchester" should list Manchester's restaurants, not
// companies with "restaurants" in their name. Client-safe and pure; every code
// is checked against the register's own list in scripts/test-search-words.mjs.
// ============================================================
const TRADES: [names: string, codes: string][] = [
  ["restaurant", "56101 56102"],
  ["cafe|coffee shop", "56102"],
  ["takeaway|take away|takeaway shop", "56103"],
  ["caterer|catering", "56210 56290"],
  ["pub|bar", "56302"],
  ["hotel", "55100"],
  ["bakery|baker", "10710 47240"],
  ["butcher", "47220"],
  ["florist", "47760"],
  ["pharmacy|chemist", "47730"],
  ["garage|car repair|car garage|mechanic", "45200"],
  ["car dealer|car dealership", "45111 45112"],
  ["hairdresser|barber|hair salon|beauty salon|salon", "96020"],
  ["gym|fitness", "93130"],
  ["dentist|dental|dental practice", "86230"],
  ["care home|nursing home", "87100 87300 87900"],
  ["nursery|day nursery|childcare", "85100 88910"],
  ["accountant|accountancy|accounting|bookkeeper", "69201 69202 69203"],
  ["solicitor|law|legal", "69102 69109"],
  ["estate agent|letting agent", "68310"],
  ["architect", "71111"],
  ["recruitment|recruiter|recruitment agency|staffing", "78109 78200"],
  ["marketing|marketing agency|advertising|advertising agency", "70210 73110"],
  ["cleaning|cleaner", "81210 81221 81222 81229"],
  ["security", "80100 80200"],
  ["electrician|electrical", "43210"],
  ["plumber|plumbing|heating engineer", "43220"],
  ["roofer|roofing", "43910"],
  ["builder|house builder|housebuilder", "41201 41202"],
  ["landscaper|landscaping|gardener", "81300"],
  ["haulage|haulier", "49410"],
  ["courier", "53201 53202"],
  ["taxi", "49320"],
  ["software", "62011 62012"],
  ["it", "62011 62012 62020 62030 62090"],
];

const plural = (w: string) => (/[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`);

const CODES = new Map<string, string[]>();
for (const [names, codes] of TRADES) {
  for (const n of names.split("|")) {
    CODES.set(n, codes.split(" "));
    CODES.set(plural(n), codes.split(" "));
  }
}

/** SIC codes when the words are the name of a trade and nothing else. */
export const tradeCodes = (words: string): string[] | undefined => CODES.get(words.trim().toLowerCase());
export const allTradeCodes = (): string[] => [...new Set([...CODES.values()].flat())];
