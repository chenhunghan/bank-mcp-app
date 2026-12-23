/** Money in thousandths, as whole numbers: exact for every currency with up to three decimals. Days and times in Finland. */

/** "12.34" as 12340. Undefined for anything that isn't a plain decimal number, or is finer than a thousandth. */
export function amountOf(value: unknown): number | undefined {
  const m = /^([+-]?)(\d{1,12})(?:\.(\d+))?$/.exec(typeof value === "string" ? value.trim() : "");
  if (!m) return undefined;
  const rest = (m[3] ?? "").replace(/0+$/, "");
  if (rest.length > 3) return undefined;
  const amount = Number(m[2]) * 1000 + Number(rest.padEnd(3, "0"));
  return m[1] === "-" ? -amount || 0 : amount;
}

/** 12340 as "12.34 €", 1234567000 as "1,234,567.00 €" */
export function money(amount: number, currency = "EUR"): string {
  const abs = Math.abs(amount);
  const rest = String(abs % 1000).padStart(3, "0");
  const whole = String(Math.floor(abs / 1000)).replace(/\B(?=(\d{3})+$)/g, ",");
  return `${amount < 0 ? "-" : ""}${whole}.${rest.endsWith("0") ? rest.slice(0, 2) : rest} ${currency === "EUR" ? "€" : currency}`;
}

/** An amount shared out, to the nearest hundredth */
export const share = (amount: number, parts: number): number => Math.round(amount / parts / 10) * 10;

/** The change from one amount to another: "+9.3 %" */
export function change(from: number, to: number): string {
  const tenths = Math.round(((Math.abs(to) - Math.abs(from)) / Math.abs(from)) * 1000);
  return `${tenths < 0 ? "-" : "+"}${Math.floor(Math.abs(tenths) / 10)}.${Math.abs(tenths) % 10} %`;
}

const HELSINKI = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Helsinki", dateStyle: "short", timeStyle: "short" });

/** A moment as "2026-12-23 17:05" in Finland. */
export const inFinland = (at: number): string => HELSINKI.format(at);
export const dayOf = (at: number): string => inFinland(at).slice(0, 10);

/** A real day, as YYYY-MM-DD */
export const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
/** Days from one YYYY-MM-DD to another. */
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
export const addDays = (day: string, days: number): string => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
/** The same day some months later, or the last of that month when it has no such day */
export function addMonths(day: string, months: number): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, last))).toISOString().slice(0, 10);
}

/** Those with the same key together, in the order they came */
export function groupBy<T>(list: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of list) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}
