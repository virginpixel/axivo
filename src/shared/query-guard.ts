/**
 * Addresses can be typed, shortened by a chat app or saved for years, so a
 * filter in one may hold anything. A value the database would refuse is
 * dropped, and the page opens without that filter instead of failing.
 */

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Filters that hold a record's id, by the start of the page's path. */
const IDS: [path: string, names: string[]][] = [
  ["/requests", ["company", "form"]],
  ["/people", ["company", "department"]],
  ["/applications", ["company"]],
  ["/licenses", ["company"]],
  ["/assets", ["company", "category", "location"]],
  ["/contracts", ["company"]],
  ["/forms", ["company"]],
  ["/tickets", ["property"]],
  ["/infrastructure", ["company", "type"]],
];
const DATES: [path: string, names: string[]][] = [
  ["/audit", ["from", "to"]],
  ["/reports", ["from", "to"]],
];

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

/** The query without what cannot be used, or null when all of it can. */
export function cleanQuery(pathname: string, query: URLSearchParams): URLSearchParams | null {
  const under = (rules: [string, string[]][]) =>
    new Set(rules.filter(([path]) => pathname === path || pathname.startsWith(`${path}/`)).flatMap(([, names]) => names));
  const ids = under(IDS);
  const dates = under(DATES);
  const clean = new URLSearchParams();
  for (const [name, value] of query) {
    if (value.includes("\0") || name.includes("\0")) continue;
    if (name === "page" && !/^[1-9]\d{0,5}$/.test(value)) continue;
    if (value && ids.has(name) && !UUID.test(value)) continue;
    if (value && dates.has(name) && !isDate(value)) continue;
    clean.append(name, value);
  }
  return clean.size === query.size ? null : clean;
}
