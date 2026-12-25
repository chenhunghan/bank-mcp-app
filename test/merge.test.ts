import { describe, expect, test } from "vitest";
import type { Payment } from "../src/bank/read.js";
import { cover, merge, stillUnread } from "../src/merge.js";

const p = (day: string, amount = -1000, more: Partial<Payment> = {}): Payment => ({ day, amount, currency: "EUR", who: "KAUPPA", ...more });
const today = "2026-12-23";
const days = (list: Payment[]) => list.map((x) => x.day.slice(5)).sort();
const covered = [{ from: "2026-01-01", to: "2026-12-20" }];

describe("putting new payments beside the saved ones", () => {
  test("a complete answer replaces its days, so a payment whose text the bank changed isn't there twice", () => {
    const saved = [p("2026-12-01"), p("2026-12-18", -1000, { who: "KAUP" })];
    const { payments, covered: now, fine } = merge(saved, covered, { booked: [p("2026-12-18"), p("2026-12-22")], from: "2026-12-10", today, complete: true });
    expect(payments).toEqual([p("2026-12-01"), p("2026-12-18"), p("2026-12-22")]);
    expect(now).toEqual([{ from: "2026-01-01", to: today }]);
    expect(fine).toBe(true);
  });

  test("at the edge, where the bank may count days otherwise, nothing is lost or doubled", () => {
    const saved = [p("2026-12-09"), p("2026-12-10"), p("2026-12-11", -5), p("2026-12-12", -7)];
    // The bank goes by another day: it leaves one of the 11th out, and gives one of the 9th
    const booked = [p("2026-12-09"), p("2026-12-10"), p("2026-12-12", -7), p("2026-12-15")];
    expect(days(merge(saved, covered, { booked, from: "2026-12-10", today, complete: true }).payments)).toEqual(["12-09", "12-10", "12-11", "12-12", "12-15"]);
  });

  test("two equal payments on one day are two", () => {
    const twice = [p("2026-12-10"), p("2026-12-10")];
    const all = merge([p("2026-12-10")], covered, { booked: twice, from: "2026-12-10", today, complete: true }).payments;
    expect(all).toHaveLength(2);
    expect(merge(all, covered, { booked: twice, from: "2026-12-10", today, complete: true }).payments).toHaveLength(2);
  });

  test("nor is one whose text changed doubled at the edge: the newer text stays", () => {
    const { payments } = merge([p("2026-12-10", -5, { who: "KAUP" }), p("2026-12-10", -6)], covered, { booked: [p("2026-12-10", -5)], from: "2026-12-10", today, complete: true });
    expect(payments).toEqual([p("2026-12-10", -6), p("2026-12-10", -5)]);
  });

  test("of two payments with one day and amount, the one that didn't come again stays", () => {
    const [milk, bus] = [p("2026-12-18", -5, { who: "MAITO" }), p("2026-12-18", -5, { who: "BUSSI" })];
    for (const [came, other] of [[milk, bus], [bus, milk]] as const) {
      // A part of an answer can end between them, and so can the edge of a whole one
      expect(merge([milk, bus], covered, { booked: [came], from: undefined, today, complete: false }).payments).toEqual([other, came]);
      expect(merge([milk, bus], covered, { booked: [came, p("2026-12-22")], from: "2026-12-18", today, complete: true }).payments).toEqual([other, came, p("2026-12-22")]);
    }
  });

  test("an empty answer where there were payments is a failure", () => {
    const saved = [p("2026-12-01"), p("2026-12-18")];
    expect(merge(saved, covered, { booked: [], from: "2026-12-10", today, complete: true })).toEqual({ payments: saved, covered, fine: false });
    expect(merge([p("2026-12-01")], covered, { booked: [], from: "2026-12-10", today, complete: true })).toMatchObject({ fine: true, covered: [{ from: "2026-01-01", to: today }] });
  });

  test("a shorter answer than was asked for doesn't remove what's older", () => {
    const saved = [p("2026-10-01"), p("2026-11-01")];
    expect(days(merge(saved, covered, { booked: [p("2026-12-01"), p("2026-12-20")], from: "2026-09-25", today, complete: true }).payments)).toEqual(["10-01", "11-01", "12-01", "12-20"]);
  });

  test("a part of an answer only adds, and says nothing about which days are complete", () => {
    expect(merge([p("2026-12-18", -5)], [], { booked: [p("2026-12-20"), p("2026-12-18", -5)], from: undefined, today, complete: false })).toMatchObject({ payments: [p("2026-12-18", -5), p("2026-12-20")], covered: [], fine: true });
  });

  test("nothing at all, from as far back as there is, says nothing about any day", () => {
    const empty = { booked: [], from: undefined, today, complete: true };
    expect(merge([], [], empty)).toEqual({ payments: [], covered: [], fine: true });
    // Where there were payments, it can't be right
    expect(merge([p("2026-10-01")], covered, empty)).toEqual({ payments: [p("2026-10-01")], covered, fine: false });
  });

  test("history begins where the bank's does", () => {
    expect(merge([], [], { booked: [p("2025-02-03"), p("2026-12-20")], from: undefined, today, complete: true }).covered).toEqual([{ from: "2025-02-03", to: today }]);
  });
});

test("one that couldn't be read is missing until its day comes again", () => {
  const [old, new_] = ["2026-03-01", "2026-12-18"];
  const last = { booked: [p("2026-12-16"), p("2026-12-20")], from: "2026-12-10", complete: true };
  const whole = { booked: [p("2025-02-03"), p("2026-12-20")], from: undefined, complete: true };
  const part = { ...whole, complete: false };
  expect(stillUnread([old, new_], [], last)).toEqual([old]);
  expect(stillUnread([old], [new_], last)).toEqual([old, new_]);
  expect(stillUnread([old, ""], [], whole)).toEqual([]);
  expect(stillUnread(["2025-01-01", ""], [""], whole)).toEqual(["2025-01-01", ""]);
  // The same ones come again in a part of an answer, and those without a day can't be told apart
  expect(stillUnread([old, new_, ""], [new_, "", ""], part)).toEqual([old, new_, "", ""]);
  expect(stillUnread(["", ""], [""], last)).toEqual(["", ""]);
  // An answer that begins later than was asked for says nothing about the days before
  expect(stillUnread(["2026-12-12"], [], { ...last, booked: [p("2026-12-15")] })).toEqual(["2026-12-12"]);
  expect(stillUnread(["2026-12-15"], [], { ...last, booked: [p("2026-12-12")] })).toEqual([]);
  // Nor does one that begins earlier than was asked for
  expect(stillUnread(["2026-12-09"], [], { ...last, booked: [p("2026-12-08")] })).toEqual(["2026-12-09"]);
  // One on its way comes each time
  expect(stillUnread(["9999"], ["9999"], last)).toEqual(["9999"]);
  expect(stillUnread(["9999"], [], last)).toEqual([]);
});

test("periods join when they touch, and only then", () => {
  expect(cover([{ from: "2026-01-01", to: "2026-03-01" }], { from: "2026-03-02", to: "2026-04-01" })).toEqual([{ from: "2026-01-01", to: "2026-04-01" }]);
  expect(cover([{ from: "2026-06-01", to: "2026-07-01" }], { from: "2026-01-01", to: "2026-03-01" })).toHaveLength(2);
  expect(cover([{ from: "2026-01-01", to: "2026-07-01" }], { from: "2026-02-01", to: "2026-03-01" })).toEqual([{ from: "2026-01-01", to: "2026-07-01" }]);
});
