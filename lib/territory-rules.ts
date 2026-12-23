// ============================================================
// Territory view: for each town, new companies of the kind you want as
// customers against companies already selling what you sell. Two register counts
// and one division; what they mean is left to the reader. Client-safe and pure.
// ============================================================

export interface Trade {
  key: string;
  /** Plural, as it reads in a column heading. */
  label: string;
  codes: string[];
}

const t = (key: string, label: string, codes: string): Trade => ({ key, label, codes: codes.split(" ") });
export const TRADE_OPTIONS: Trade[] = [
  t("accountants", "Accountancy firms", "69201 69202 69203"),
  t("builders", "Builders", "41201 41202"),
  t("cafes", "Restaurants and cafes", "56101 56102"),
  t("takeaways", "Takeaways", "56103"),
  t("pubs", "Pubs and bars", "56302"),
  t("care", "Care homes", "87100 87300 87900"),
  t("cleaners", "Cleaning firms", "81210 81221 81222 81229"),
  t("dentists", "Dental practices", "86230"),
  t("electricians", "Electricians", "43210"),
  t("estate-agents", "Estate and letting agents", "68310"),
  t("garages", "Garages", "45200"),
  t("gyms", "Gyms", "93130"),
  t("hair", "Hair and beauty salons", "96020"),
  t("haulage", "Haulage firms", "49410"),
  t("hotels", "Hotels", "55100"),
  t("insurance", "Insurance brokers", "66220"),
  t("it", "IT and telecoms firms", "61900 62020 62030 62090"),
  t("law", "Law firms", "69102 69109"),
  t("lenders", "Lenders and leasing firms", "64910 64921 64929"),
  t("consultants", "Management consultants", "70221 70229"),
  t("marketing", "Marketing agencies", "70210 73110"),
  t("nurseries", "Nurseries", "85100 88910"),
  t("office", "Office equipment suppliers", "46650 46660"),
  t("plumbers", "Plumbers and heating engineers", "43220"),
  t("recruiters", "Recruitment agencies", "78109 78200 78300"),
  t("security", "Security firms", "80100 80200"),
  t("software", "Software companies", "62011 62012"),
  t("vehicle-hire", "Vehicle hire and leasing firms", "77110 77120"),
];
export const tradeFor = (key: string | null | undefined): Trade | undefined => TRADE_OPTIONS.find((x) => x.key === key);

/** Every kind of new company: what an accountant or a bank would count. */
export const ANYONE: Trade = { key: "all", label: "Companies of any kind", codes: [] };

/** What the customer told us they sell → the trade that sells it. Those with no
 *  trade of their own on the register (payments, energy broking) choose by hand. */
export const SELLS: Record<string, string> = {
  accountancy: "accountants", lending: "lenders", insurance_broking: "insurance", legal: "law", recruitment: "recruiters", consulting: "consultants",
  web_agency: "marketing", saas: "software", it_telecoms: "it", property: "estate-agents", fleet: "vehicle-hire", supplies: "office",
};

/** Ten towns a region: two counts each, so a view costs 20 requests at most. */
export const TOWNS: Record<string, string[]> = {
  London: ["Barnet", "Bromley", "Croydon", "Ealing", "Enfield", "Harrow", "Hounslow", "Ilford", "Romford", "Wembley"],
  "South East": ["Brighton", "Guildford", "Maidstone", "Milton Keynes", "Oxford", "Portsmouth", "Reading", "Slough", "Southampton", "Basingstoke"],
  "South West": ["Bath", "Bournemouth", "Bristol", "Cheltenham", "Exeter", "Gloucester", "Plymouth", "Poole", "Swindon", "Taunton"],
  "East of England": ["Bedford", "Cambridge", "Chelmsford", "Colchester", "Ipswich", "Luton", "Norwich", "Peterborough", "Southend-on-Sea", "Watford"],
  "West Midlands": ["Birmingham", "Coventry", "Dudley", "Shrewsbury", "Solihull", "Stoke-on-Trent", "Telford", "Walsall", "Wolverhampton", "Worcester"],
  "East Midlands": ["Chesterfield", "Derby", "Kettering", "Leicester", "Lincoln", "Loughborough", "Mansfield", "Northampton", "Nottingham", "Newark"],
  "North West": ["Blackburn", "Blackpool", "Bolton", "Liverpool", "Manchester", "Oldham", "Preston", "Stockport", "Warrington", "Wigan"],
  "Yorkshire & the Humber": ["Barnsley", "Bradford", "Doncaster", "Halifax", "Huddersfield", "Hull", "Leeds", "Sheffield", "Wakefield", "York"],
  "North East": ["Darlington", "Durham", "Gateshead", "Hartlepool", "Hexham", "Middlesbrough", "Newcastle upon Tyne", "South Shields", "Stockton-on-Tees", "Sunderland"],
  Scotland: ["Aberdeen", "Ayr", "Dundee", "Edinburgh", "Falkirk", "Glasgow", "Inverness", "Paisley", "Perth", "Stirling"],
  Wales: ["Barry", "Bridgend", "Cardiff", "Carmarthen", "Llandudno", "Merthyr Tydfil", "Newport", "Pontypridd", "Swansea", "Wrexham"],
  "Northern Ireland": ["Antrim", "Armagh", "Ballymena", "Bangor", "Belfast", "Coleraine", "Craigavon", "Lisburn", "Newry", "Omagh"],
};

export interface Choice {
  region: string;
  sell: Trade;
  to: Trade;
}
export function readChoice(region: unknown, sell: unknown, to: unknown): Choice | null {
  const s = typeof sell === "string" ? tradeFor(sell) : undefined;
  const c = to === ANYONE.key ? ANYONE : typeof to === "string" ? tradeFor(to) : undefined;
  return typeof region === "string" && Object.hasOwn(TOWNS, region) && s && c ? { region, sell: s, to: c } : null;
}

export interface Count {
  n: number;
  /** Scaled from the first 1,000 matches. */
  about: boolean;
}
export interface TownRow {
  town: string;
  fresh: Count | null;
  sellers: Count | null;
  /** New customers for each company already selling to them. Null when either is unknown or nobody sells there. */
  each: number | null;
}

/** Most new customers for each seller first; towns still to be counted last. */
export function rankTowns(rows: Omit<TownRow, "each">[]): TownRow[] {
  const value = (r: TownRow) => (!r.fresh || !r.sellers ? -1 : r.each ?? (r.fresh.n ? Infinity : 0));
  return rows
    .map((r) => ({ ...r, each: r.fresh && r.sellers?.n ? r.fresh.n / r.sellers.n : null }))
    .sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      return x === y ? (b.fresh?.n ?? 0) - (a.fresh?.n ?? 0) || a.town.localeCompare(b.town) : y > x ? 1 : -1;
    });
}
