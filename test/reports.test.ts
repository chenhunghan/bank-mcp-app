import { describe, expect, test } from "vitest";
import type { Payment } from "../src/bank/read.js";
import { recurring } from "../src/recurring.js";
import { between, freshness, knownDays, type Line, line, missing } from "../src/reports.js";
import type { Account, Bank } from "../src/store.js";

const [MINE, SAVINGS, THIRD] = ["FI2112345600000785", "FI1410093000123458", "FI7944052020036082"];
const p = (more: Partial<Line>): Line => ({ account: 1, day: "2026-12-10", amount: -100_000, currency: "EUR", who: "SIIRTO", ...more });

describe("money between the person's own accounts", () => {
  const accounts = [
    { n: 1, iban: MINE },
    { n: 2, iban: SAVINGS },
    { n: 3, iban: THIRD },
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
  test("two accounts can have one number, in two currencies", () => {
    const both = [accounts[0], accounts[1], { n: 3, iban: SAVINGS }] as Account[];
    const lines = [out("2026-12-10"), came("2026-12-10"), { ...came("2026-12-10"), account: 3, currency: "SEK" }];
    expect(lines.map(between(both, lines))).toEqual([true, true, false]);
  });
  test("equal transfers from two accounts: the order in which they're read makes no difference", () => {
    const lines = [p({ account: 1, day: "2026-12-13", other: THIRD }), p({ account: 2, day: "2026-12-10", other: THIRD }), p({ account: 3, day: "2026-12-11", amount: 100_000 }), p({ account: 3, day: "2026-12-16", amount: 100_000 })];
    // Here the side that names the first is needed by the second
    const crossed = [p({ account: 1, day: "2026-12-10", other: SAVINGS }), p({ account: 1, day: "2026-12-13", other: SAVINGS }), came("2026-12-12", MINE), came("2026-12-08")];
    for (const four of [lines, crossed]) for (const [a, b, c, d] of [[0, 1, 2, 3], [1, 0, 2, 3], [3, 2, 1, 0], [2, 1, 3, 0]]) expect(found(four[a!]!, four[b!]!, four[c!]!, four[d!]!)).toEqual([true, true, true, true]);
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

describe("payments that couldn't be read", () => {
  const bank: Bank = { n: 1, name: "OP", session: "s", until: Date.now() + 90 * 86_400_000, needs: [] };
  const account = (more: Partial<Account>): Account => ({ n: 1, hash: "h", uid: "u", bank: 1, label: "Tili", kind: "Account", iban: MINE, currency: "EUR", current: true, balances: [], waiting: [], covered: [{ from: "2026-02-01", to: "2026-12-20" }], unread: [], asked: [], ...more });
  test("are told also of an account that the newest consent left out, since its payments are still counted", () => {
    const says = (a: Account) => freshness([bank], [a], Date.now(), { fetching: false, refused: false, knowsVisitor: true });
    expect(says(account({ current: false, unread: ["2026-03-01"] }))).toContain("1 payment couldn't be read and is left out.");
    expect(says(account({ current: false })).join(" ")).not.toContain("left out");
  });
  test("could be the ones that seem not to have come, so nothing is said to have ended", () => {
    const rent = ["2026-06-10", "2026-07-10", "2026-08-10"].map((day) => p({ day, amount: -890_000, who: "VUOKRA" }));
    const seen = (...unread: string[]) => recurring(rent, "2026-12-20", () => knownDays(account({ unread }))).map((r) => [r.ended, r.next])[0];
    expect(seen()).toEqual([true, "2026-09-10"]);
    expect(seen("2026-09-10", "2026-10-10", "2026-11-10", "2026-12-10")).toEqual([false, "2027-01-10"]);
    expect(seen("")).toEqual([false, "2027-01-10"]);
    // From before the last one, or still on its way
    expect(seen("2026-07-01", "9999")).toEqual([true, "2026-09-10"]);
    expect(knownDays(account({ unread: ["2026-02-01", "2026-03-05", "2026-12-20"] }))).toEqual([{ from: "2026-02-02", to: "2026-03-04" }, { from: "2026-03-06", to: "2026-12-19" }]);
  });
  test("from before the first one here: it isn't said that the bank gave none", () => {
    const says = (...unread: string[]) => missing([account({ unread })], undefined, "2026-12-20", false);
    expect(says("2026-01-05")).toEqual(["Payments begin on 2026-02-01: the bank gave none before that could be read."]);
    // Nobody knows from when it is
    expect(says("")).toEqual(says("2026-01-05"));
    expect(says("2026-03-01", "9999")).toEqual(["Payments begin on 2026-02-01: the bank gave none before."]);
  });
});
