import { describe, expect, test } from "vitest";
import type { Payment } from "../src/bank/read.js";
import { between, type Line, line } from "../src/reports.js";
import type { Account } from "../src/store.js";

const [MINE, SAVINGS] = ["FI2112345600000785", "FI1410093000123458"];
const p = (more: Partial<Line>): Line => ({ account: 1, day: "2026-12-10", amount: -100_000, currency: "EUR", who: "SIIRTO", ...more });

describe("money between the person's own accounts", () => {
  const accounts = [
    { n: 1, iban: MINE },
    { n: 2, iban: SAVINGS },
  ] as Account[];
  /** Which of these are taken for one */
  const found = (...lines: Line[]) => lines.map(between(accounts, lines));
  const out = (day: string) => p({ day, other: SAVINGS });
  const came = (day: string, other?: string) => p({ account: 2, day, amount: 100_000, ...(other && { other }) });

  test("two equal transfers have two other sides, whichever of them says whose it is", () => {
    for (const [first, second] of [[MINE, undefined], [undefined, MINE], [undefined, undefined], [MINE, MINE]]) {
      expect(found(out("2026-12-10"), out("2026-12-11"), came("2026-12-10", first), came("2026-12-11", second))).toEqual([true, true, true, true]);
      expect(found(came("2026-12-11", second), out("2026-12-11"), came("2026-12-10", first), out("2026-12-10"))).toEqual([true, true, true, true]);
    }
  });
  test("one transfer has only one, and money from others is earned", () => {
    expect(found(out("2026-12-10"), came("2026-12-10"), came("2026-12-11"))).toEqual([true, true, false]);
    expect(found(out("2026-12-10"), came("2026-12-10", MINE), came("2026-12-10"))).toEqual([true, true, false]);
    expect(found(out("2026-12-10"), came("2026-12-10", "FI9999999999999999"), came("2026-12-14"), { ...came("2026-12-10"), amount: 99_999 })).toEqual([true, false, false, false]);
  });
});

describe("a payment's line", () => {
  const text = (payment: Partial<Payment>) => line(p(payment), { several: false, numbers: false, details: true });
  test("leaves out of the message only a payee that was taken from it", () => {
    expect(text({ who: "SHOP", message: "WORKSHOP fee" })).toContain("“SHOP” “WORKSHOP fee”");
    expect(text({ who: "SHOP", message: "Invoice SHOP 12" })).toContain("“SHOP” “Invoice SHOP 12”");
    expect(text({ who: "SHOP", unnamed: true, message: "OSTO SHOP WORKSHOP" })).toContain("“SHOP” “OSTO WORKSHOP”");
    expect(text({ who: "SHOP", unnamed: true, message: "SHOP" })).toMatch(/“SHOP”$/);
  });
});
