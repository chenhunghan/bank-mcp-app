import { describe, expect, test } from "vitest";
import type { Payment } from "../src/bank/read.js";
import { byPayee, recurring } from "../src/recurring.js";
import { recurringList, upcoming } from "../src/reports.js";
import { addDays, addMonths } from "../src/units.js";

const p = (day: string, amount: number, who = "PALVELU OY", more: Partial<Payment> = {}): Payment => ({ day, amount: -amount * 1000, currency: "EUR", who, ...more });
/** Every month up to December, the last one the newest */
const months = (n: number, amount: (i: number) => number, who?: string, more?: Partial<Payment>) => Array.from({ length: n }, (_, i) => p(addMonths("2026-12-10", i + 1 - n), amount(i), who, more));
const sorted = (...lists: Payment[][]) => lists.flat().toSorted((a, b) => (a.day < b.day ? -1 : 1));
const today = "2026-12-23";
const find = (...lists: Payment[][]) => recurring(sorted(...lists), today).map((r) => ({ who: r.who, every: r.every, prices: r.prices?.map((x) => x.amount / -1000), ended: r.ended, next: r.next }));

describe("payments that come again", () => {
  test("a subscription whose price rose", () => {
    expect(find(months(12, (i) => (i < 7 ? 9.99 : 11.99)))).toEqual([{ who: "PALVELU OY", every: "every month", prices: [9.99, 11.99], ended: false, next: "2027-01-10" }]);
  });
  test("a bill that differs each time", () => {
    const [found] = recurring(months(8, (i) => 40 + ((i * 37) % 50)), today);
    expect(found).toMatchObject({ every: "every month", prices: undefined });
    expect(found!.monthly).toBe(-Math.round(found!.payments.reduce((sum, x) => sum - x.amount, 0) / 8 / 10) * 10);
  });
  test("a yearly premium is known from two payments, and its rise too", () => {
    expect(find([p("2025-03-01", 312.4), p("2026-02-27", 341.2)])).toEqual([{ who: "PALVELU OY", every: "every year", prices: [312.4, 341.2], ended: false, next: "2027-02-27" }]);
  });
  test("nor when it was due in days that are missing here, though later ones are known", () => {
    const gap = [{ from: "2023-01-01", to: "2025-01-31" }, { from: "2026-09-01", to: today }];
    const seen = (...payments: Payment[]) => recurring(payments, today, () => gap).map((r) => [r.every, r.ended, r.next])[0];
    expect(seen(p("2023-12-28", 300), p("2024-12-28", 300))).toEqual(["every year", false, "2026-12-28"]);
    // A monthly one would have come since September
    const monthly = [p("2024-10-10", 9), p("2024-11-10", 9), p("2024-12-10", 9)];
    expect(recurring(monthly, today, () => gap)[0]).toMatchObject({ every: "every month", ended: true });
    expect(recurring(monthly, today, () => [gap[0]!, { from: "2026-12-01", to: today }])[0]).toMatchObject({ ended: false });
  });
  test("two contracts at one company, by their references", () => {
    const found = find(months(12, () => 31.2, "PILVI", { reference: "1" }), months(12, () => 15.3, "PILVI", { reference: "2" }));
    expect(found.map((f) => f.prices)).toEqual([[31.2], [15.3]]);
  });
  test("and by their prices when there's no reference", () => {
    const other = months(12, () => 15.3, "PILVI").map((x) => ({ ...x, day: addDays(x.day, 5) }));
    expect(find(months(12, (i) => (i < 6 ? 31.2 : 34.1), "PILVI"), other).map((f) => f.prices)).toEqual([[31.2, 34.1], [15.3]]);
  });
  test("one that stopped has ended", () => {
    expect(find(months(12, () => 30).slice(0, 8))).toMatchObject([{ ended: true }]);
    // Ten days late isn't an end
    expect(find([p("2026-09-13", 5), p("2026-10-13", 5), p("2026-11-13", 5)])).toMatchObject([{ ended: false }]);
  });
  test("nor is it one when nobody has looked since: the next is the first that's still to come", () => {
    const rent = months(8, () => 890).map((x) => ({ ...x, day: addMonths(x.day, -4) }));
    const [last, ...later] = ["2026-08-10", "2026-09-10", "2026-12-10", "2027-01-10"];
    const seen = (known: string) => recurring(rent, today, () => [{ from: "2025-01-01", to: known }]).map((r) => [r.last.day, r.next, r.ended])[0];
    expect(seen("2026-08-20")).toEqual([last, later[2], false]);
    // By then it should have come
    expect(seen("2026-09-15")).toEqual([last, later[0], false]);
    expect(seen("2026-11-15")).toEqual([last, later[0], true]);
    // Each payment's account has its own
    const two = [...rent, ...months(8, () => 12, "TV").map((x) => ({ ...x, day: addMonths(x.day, -4) }))];
    expect(recurring(two, today, (x) => [{ from: "2025-01-01", to: x.who === "TV" ? today : "2026-08-20" }]).map((r) => [r.who, r.ended])).toEqual([["PALVELU OY", false], ["TV", true]]);
  });
  test("shopping isn't a contract, nor are two payments of the same kind", () => {
    const shopping = Array.from({ length: 60 }, (_, i) => p(addDays("2026-06-01", i * 3 + (i % 2)), 5 + ((i * 7919) % 60), "KAUPPA"));
    expect(find(shopping)).toEqual([]);
    const weekly = Array.from({ length: 20 }, (_, i) => p(addDays("2026-08-01", i * 7), 20 + ((i * 7919) % 90), "TORI"));
    expect(find(weekly)).toEqual([]);
    expect(find([p("2026-11-10", 5), p("2026-12-10", 5)])).toEqual([]);
  });
  /** Without a name, `who` is from the message */
  const unnamed = (list: Payment[], text: (i: number) => string, other?: string) => list.map((x, i): Payment => ({ ...x, who: text(i), unnamed: true, message: text(i), ...(other && { other }) }));
  test("without a name, the account tells that it's the same payee, whatever each message says", () => {
    const names = ["TAMMIKUU", "HELMIKUU", "MAALISKUU"];
    const rent = unnamed(months(9, () => 890), (i) => `VUOKRA ${names[i % 3]} ${i}`, "FI1410093000123458");
    expect(find(rent)).toMatchObject([{ who: "VUOKRA", every: "every month", prices: [890] }]);
    expect(byPayee(rent).map((g) => [g.who, g.payments.length])).toEqual([["VUOKRA", 9]]);
    // No words in common: the newest one's
    expect(find(unnamed(months(6, () => 30), (i) => ["JOOGA", "TREENI", "KERHO"][i % 3]!, "FI1410093000123458"))).toMatchObject([{ who: "KERHO", every: "every month" }]);
  });
  test("two payments a year apart are one payee's when they also have a word in common", () => {
    const yearly = (...texts: string[]) => unnamed([p("2025-12-01", 45), p("2026-12-02", 48)], (i) => texts[i]!, "FI1410093000123458");
    expect(find(yearly("JÄSENMAKSU KEVÄT", "JÄSENMAKSU SYKSY"))).toMatchObject([{ who: "JÄSENMAKSU", every: "every year", prices: [45, 48] }]);
    expect(find(yearly("OSTO KENKÄ", "OSTO KUKKA"))).toEqual([]);
  });
  test("one that's on its way isn't also expected, whatever its message says", () => {
    const other = "FI1410093000123458";
    const rent = unnamed(months(4, () => 890), (i) => `VUOKRA ${["ELOKUU", "SYYSKUU", "LOKAKUU", "MARRASKUU"][i]}`, other).map((x) => ({ ...x, account: 1 }));
    const next = { ...rent[0]!, day: "2027-01-08", who: "VUOKRA JOULUKUU", message: "VUOKRA JOULUKUU", status: "SCHD" };
    const coming = (...waiting: typeof rent) => upcoming(waiting, rent, () => false, today, 30, { several: false, numbers: false });
    expect(coming()).toContain("- about 2027-01-10: “VUOKRA” 890.00 €");
    expect(coming(next)).toMatch(/on the way[^]*“VUOKRA JOULUKUU”/);
    expect(coming(next)).not.toContain("Expected");
    // Another one's payment doesn't hide it
    expect(coming({ ...next, other: "FI2112345600000785" })).toContain("Expected");
  });
  test("but an account that's paid at any time collects for many shops, and those stay apart", () => {
    const shops = unnamed(Array.from({ length: 60 }, (_, i) => p(addDays("2026-06-01", i * 3 + (i % 2)), 5 + ((i * 7919) % 60))), (i) => `KAUPPA ${"ABC"[i % 3]}`, "FI1410093000123458");
    expect(byPayee(shops).map((g) => g.who)).toEqual(["KAUPPA A", "KAUPPA B", "KAUPPA C"]);
    // Nor does an account join payees that the bank names
    const named = months(6, () => 30).map((x, i): Payment => ({ ...x, who: `KAUPPA ${"ABC"[i % 3]}`, message: "Kiitos", other: "FI1410093000123458" }));
    expect(byPayee(named)).toHaveLength(3);
    // Also when the message has their name too, and others without a name are paid there regularly
    const twice = named.map((x): Payment => ({ ...x, message: `Lasku ${x.who}` }));
    expect(byPayee(twice)).toHaveLength(3);
    expect(byPayee(sorted(twice, unnamed(months(6, () => 12), (i) => `KERHO ${i}`, "FI1410093000123458"))).map((g) => g.payments.length)).toEqual([2, 6, 2, 2]);
  });
  test("a payee whose name comes only sometimes is one payee", () => {
    const other = "FI1410093000123458";
    const all = unnamed(months(6, () => 25), () => "KUNTOSALI", other).map((x, i): Payment => (i % 2 ? { day: x.day, amount: x.amount, currency: x.currency, who: "Kuntosali", other } : x));
    expect(byPayee(all)).toHaveLength(1);
    expect(find(all)).toMatchObject([{ every: "every month", prices: [25] }]);
    expect(byPayee(months(6, () => 25).map((x, i): Payment => (i % 2 ? { ...x, other } : { ...x, unnamed: true, message: x.who, other })))).toHaveLength(1);
  });
  test("a name written in different ways is one payee, and currencies aren't mixed", () => {
    const names = ["Näyttö TV 123", "NÄYTTÖ TV", "NÄYTTÖ-TV 9"];
    expect(find(months(6, () => 9.99).map((x, i) => ({ ...x, who: names[i % 3]! })))).toHaveLength(1);
    expect(find(months(6, () => 9.99).map((x, i) => ({ ...x, currency: i % 2 ? "EUR" : "SEK" })))).not.toMatchObject([{ every: "every month" }]);
  });
});

test("the sums are the program's own, to the cent", () => {
  const list = recurring(sorted(months(12, (i) => (i < 7 ? 9.99 : 11.99), "TV"), [p("2025-03-01", 312.4, "KOTI"), p("2026-02-27", 341.2, "KOTI")], months(12, () => 5, "VANHA").slice(0, 6)), today);
  expect(recurringList(list, { limit: 10, dearer: false })).toBe(`2 recurring payments, judged by their rhythm: about 40.42 € a month, 485.04 € a year.
- “KOTI” 341.20 € every year since 2026-02-27, 312.40 € before (+9.2 %). Last 2026-02-27, next about 2027-02-27.
- “TV” 11.99 € every month since 2026-08-10, 9.99 € before (+20.0 %). Last 2026-12-10, next about 2027-01-10.
Didn't come when they were due, so they may have ended:
- “VANHA” 5.00 € every month. Last 2026-06-10.`);
  const krona = recurring(months(12, () => 499, "GYM").map((x) => ({ ...x, currency: "SEK" })), today);
  expect(recurringList(krona, { limit: 10, dearer: false })).toContain("1 recurring payment, judged by their rhythm: about 499.00 SEK a month, 5,988.00 SEK a year.");
  expect(recurringList([...krona, ...list], { limit: 10, dearer: false })).toContain("3 recurring payments, judged by their rhythm: about 40.42 € and 499.00 SEK a month, 485.04 € and 5,988.00 SEK a year.");
  expect(recurringList(list, { limit: 1, dearer: true })).toMatch(/^2 recurring payments that became dearer.*\n- “KOTI”.*\n… 1 smaller ones\.$/);
});
