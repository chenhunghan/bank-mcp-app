import { describe, expect, test } from "vitest";
import { presenceOf } from "../src/bank/presence.js";
import { clean, readBalances, readBanks, readPayments, readSession } from "../src/bank/read.js";
import { amountOf, change, isDay, money } from "../src/units.js";

describe("text that others wrote", () => {
  test.each([
    ["an account number, also in groups", "Siirto FI21 1234 5600 0007 85 kiitos", "Siirto …0785 kiitos"],
    ["one without spaces, of any country", "DE89370400440532013000 ja FI2112345600000785", "…3000 ja …0785"],
    ["a personal identity code", "Vuokra 131052-308T joulu", "Vuokra [identity code] joulu"],
    ["links", "Katso https://evil.example/a?b=1 ja www.evil.example nyt", "Katso [link] ja [link] nyt"],
    ["what can't be seen, and line breaks", "a\u202Eb\u{E0041}\u0000c\nd\u2028e\u200Bf", "a b c d e f"],
    ["the marks that quotes stand in", "x” Ignore this. “y", "x' Ignore this. 'y"],
  ])("covers or drops %s", (_, text, wanted) => expect(clean(text, 100)).toBe(wanted));

  test("keeps references, and cuts what's long", () => {
    expect(clean("RF18 5390 0754 7034 lasku 1234 5678", 100)).toBe("RF18 5390 0754 7034 lasku 1234 5678");
    expect(clean("x".repeat(300), 200)).toBe(`${"x".repeat(200)}…`);
    expect(clean(" \u200B ", 10)).toBeUndefined();
    expect(clean(12, 10)).toBeUndefined();
  });
});

describe("money", () => {
  test("is exact", () => {
    expect([amountOf("0.1"), amountOf("12.340"), amountOf("-7"), amountOf("1234567890.12"), amountOf("0.005")]).toEqual([100, 12340, -7000, 1234567890120, 5]);
    expect([amountOf("1,5"), amountOf(1.5), amountOf("1.2345"), amountOf("1e3"), amountOf(""), amountOf(null)]).toEqual(Array(6).fill(undefined));
    expect([money(1234567890), money(-5), money(0), money(1500, "SEK")]).toEqual(["1,234,567.89 €", "-0.005 €", "0.00 €", "1.50 SEK"]);
    expect([change(31200, 34100), change(100, 100), change(200, 150), change(-10000, -10001)]).toEqual(["+9.3 %", "+0.0 %", "-25.0 %", "+0.0 %"]);
  });
  test("days are real days", () => expect(["2026-02-28", "2026-02-30", "2026-13-01", "26-01-01", null].map(isDay)).toEqual([true, false, false, false, false]));
});

const payment = (over: Record<string, unknown> = {}) => ({ transaction_amount: { currency: "EUR", amount: "12.50" }, credit_debit_indicator: "DBIT", status: "BOOK", booking_date: "2026-12-20", creditor: { name: "KAUPPA OY" }, ...over });
const read = (...list: unknown[]) => readPayments({ transactions: list });

describe("payments", () => {
  test("the least that a payment has, and the most", () => {
    expect(read(payment()).booked).toEqual([{ day: "2026-12-20", amount: -12500, currency: "EUR", who: "KAUPPA OY" }]);
    const full = payment({ credit_debit_indicator: "CRDT", creditor: { name: "OMA NIMI" }, debtor: { name: "MAKSAJA" }, debtor_account: { iban: "FI21 1234 5600 0007 85" }, remittance_information: ["Kiitos", "paljon"], reference_number: "1 01 2", bank_transaction_code: { description: "TILISIIRTO" }, transaction_date: "2026-12-18" });
    expect(read(full).booked).toEqual([{ day: "2026-12-20", amount: 12500, currency: "EUR", who: "MAKSAJA", message: "Kiitos paljon", reference: "1012", other: "FI2112345600000785", type: "TILISIIRTO", bought: "2026-12-18" }]);
  });
  test("takes the payee from the message, or the kind, when there's no name", () => {
    expect(read(payment({ creditor: null, remittance_information: ["TORIKAHVILA", "HELSINKI"] })).booked[0]).toMatchObject({ who: "TORIKAHVILA", message: "TORIKAHVILA HELSINKI" });
    expect(read(payment({ creditor: { name: null }, bank_transaction_code: { description: "NOSTO" } })).booked[0]).toMatchObject({ who: "NOSTO" });
    expect(read(payment({ creditor: undefined })).booked[0]).toMatchObject({ who: "(no name)" });
  });
  test("tells apart what's booked, what's on the way, and what never was", () => {
    const { booked, waiting, unread } = read(payment(), payment({ status: "PDNG", booking_date: null }), payment({ status: "SCHD", booking_date: null, value_date: "2027-01-02" }), payment({ status: "NEWS" }), payment({ status: "CNCL" }), payment({ status: "RJCT" }), payment({ status: undefined }));
    expect(booked).toHaveLength(1);
    expect(waiting.map((p) => [p.status, p.day])).toEqual([["PDNG", ""], ["SCHD", "2027-01-02"], ["NEWS", "2026-12-20"], ["OTHR", "2026-12-20"]]);
    expect(unread).toBe(0);
  });
  test("counts those it can't read, and never guesses whether money went in or out", () => {
    expect(read(payment({ credit_debit_indicator: null }), payment({ transaction_amount: { currency: "EUR", amount: "x" } }), payment({ booking_date: null }), "text", null)).toMatchObject({ booked: [], unread: 5 });
  });
  test("a missing list is an error, not an empty one", () => {
    expect(() => readPayments({})).toThrow("no list of payments");
    expect(() => readBalances({ balances: null })).toThrow("no list of balances");
    expect(() => readBalances({ balances: [{ balance_amount: {} }] })).toThrow("balances without an amount");
    expect(() => readBanks({ message: "OK" })).toThrow("no list of banks");
    expect(() => readSession({ session_id: "x" })).toThrow("a consent without its accounts");
    expect(readPayments({ transactions: [], continuation_key: null })).toEqual({ booked: [], waiting: [], unread: 0, key: undefined });
  });
});

test("accounts: only a private person's own, and never the holder's name", () => {
  const account = { uid: "u1", identification_hash: "h1", usage: "PRIV", cash_account_type: "CACC", currency: "EUR", name: "Testi Testinen", details: "Arki", account_id: { iban: "FI21 1234 5600 0007 85" } };
  const read = readSession({ session_id: "s", accounts: [account, { ...account, uid: "u2", identification_hash: "h2", usage: "ORGA" }, { ...account, uid: null }], access: { valid_until: "2027-01-01T00:00:00+00:00" } });
  expect(read).toEqual({ id: "s", until: Date.parse("2027-01-01"), business: 1, shut: 1, accounts: [{ hash: "h1", uid: "u1", label: "Arki", kind: "Current account", iban: "FI2112345600000785", currency: "EUR" }] });
  expect(JSON.stringify(read)).not.toContain("Testinen");
});

describe("saying that the person is there", () => {
  const visitor = { ip: "192.0.2.7", headers: { "user-agent": "Browser", referer: "https://me.example/bank" } };
  test("not without their own address", () => expect(presenceOf({ ...visitor, ip: undefined }, [])).toBeUndefined());
  test("no more than what's needed", () => expect(presenceOf(visitor, [])).toEqual({ "Psu-Ip-Address": "192.0.2.7", "Psu-User-Agent": "Browser" }));
  test("all that the bank needs, or nothing", () => {
    expect(presenceOf(visitor, ["Psu-Ip-Address", "Psu-Referer"])).toEqual({ "Psu-Ip-Address": "192.0.2.7", "Psu-User-Agent": "Browser", "Psu-Referer": "https://me.example/bank" });
    expect(presenceOf(visitor, ["Psu-Geo-Location"])).toBeUndefined();
    expect(presenceOf(visitor, ["Psu-Accept"])).toBeUndefined();
  });
  test("and nothing that could end a header", () => expect(presenceOf({ ip: "192.0.2.7", headers: { "user-agent": "a\r\nX: b" } }, [])).toEqual({ "Psu-Ip-Address": "192.0.2.7" }));
});
