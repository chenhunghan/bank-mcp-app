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
  test("takes the payee from the message when there's no name, past numbers, days and the kind of payment", () => {
    const from = (...remittance_information: unknown[]) => read(payment({ creditor: null, remittance_information })).booked[0]!;
    expect(from("TORIKAHVILA", "HELSINKI")).toMatchObject({ who: "TORIKAHVILA", unnamed: true, message: "TORIKAHVILA HELSINKI" });
    expect(from("KORTTIOSTO 23.12.", "00012345", "TORIKAHVILA 12", "HELSINKI").who).toBe("TORIKAHVILA 12");
    expect(from("Osto TORIKAHVILA").who).toBe("Osto TORIKAHVILA");
    expect([from("KORTTIOSTO 23.12.", "Q&X", "HELSINKI").who, from("Q & X 12").who, from("E 12", "TORI").who]).toEqual(["Q&X", "Q & X 12", "TORI"]);
    // Nothing better: what kind of payment it is, or its number
    expect(from("000123", "TILISIIRTO").who).toBe("TILISIIRTO");
    expect(from("000123").who).toBe("000123");
    expect(from()).toMatchObject({ who: "(no name)" });
    // A name that the bank gave isn't kept twice, and is known from one that's from the message
    const named = (...remittance_information: string[]) => read(payment({ creditor: { name: "VUOKRA" }, remittance_information })).booked[0]!;
    expect(from("VUOKRA")).toMatchObject({ unnamed: true, message: "VUOKRA" });
    expect([named("VUOKRA").message, named("VUOKRA 12").message]).toEqual([undefined, "VUOKRA 12"]);
    for (const p of [named("VUOKRA"), named("VUOKRA 12")]) expect(p).not.toHaveProperty("unnamed");
  });
  test("a message of tens of lines is kept in a sensible length", () => {
    const { message } = read(payment({ remittance_information: Array.from({ length: 60 }, (_, i) => `Rivi numero ${i}`) })).booked[0]!;
    expect(message).toMatch(/^Rivi numero 0 Rivi numero 1 .*…$/);
    expect(message!.length).toBeLessThanOrEqual(501);
  });
  test("the kind: in the bank's words, else by an international code that says something", () => {
    const type = (bank_transaction_code: unknown) => read(payment({ bank_transaction_code })).booked[0]!.type;
    expect(type({ description: "NOSTO", code: "CCRD", sub_code: "POSD" })).toBe("NOSTO");
    expect(type({ description: null, code: "ICDT", sub_code: "STDO" })).toBe("standing order");
    for (const none of [{ description: null, code: "ICDT", sub_code: "NTAV" }, { code: "12", sub_code: "32" }, { sub_code: "constructor" }, null]) expect(type(none)).toBeUndefined();
    expect(read(payment({ creditor: null, bank_transaction_code: { sub_code: "CWDL" } })).booked[0]!.who).toBe("cash withdrawal");
  });
  test("tells apart what's booked, what's on the way, and what never was", () => {
    const { booked, waiting, unread } = read(payment(), payment({ status: "PDNG", booking_date: null }), payment({ status: "SCHD", booking_date: null, value_date: "2027-01-02" }), payment({ status: "NEWS" }), payment({ status: "CNCL" }), payment({ status: "RJCT" }), payment({ status: undefined }));
    expect(booked).toHaveLength(1);
    expect(waiting.map((p) => [p.status, p.day])).toEqual([["PDNG", ""], ["SCHD", "2027-01-02"], ["NEWS", "2026-12-20"], ["OTHR", "2026-12-20"]]);
    expect(unread).toEqual([]);
  });
  test("counts those it can't read, and never guesses whether money went in or out", () => {
    expect(read(payment({ credit_debit_indicator: null }), payment({ transaction_amount: { currency: "EUR", amount: "x" } }), payment({ booking_date: null }), "text", null)).toMatchObject({ booked: [], unread: ["2026-12-20", "2026-12-20", "", "", ""] });
  });
  test("a missing list is an error, not an empty one", () => {
    expect(() => readPayments({})).toThrow("no list of payments");
    expect(() => readBalances({ balances: null })).toThrow("no list of balances");
    expect(() => readBalances({ balances: [{ balance_amount: {} }] })).toThrow("balances without an amount");
    expect(() => readBanks({ message: "OK" })).toThrow("no list of banks");
    expect(() => readSession({ session_id: "x" })).toThrow("a consent without its accounts");
    expect(readPayments({ transactions: [], continuation_key: null })).toEqual({ booked: [], waiting: [], unread: [], key: undefined });
  });
});

test("accounts: only a private person's own, and never the holder's name", () => {
  const account = { uid: "u1", identification_hash: "h1", usage: "PRIV", cash_account_type: "CACC", currency: "EUR", name: "Testi Testinen", details: "Arki", account_id: { iban: "FI21 1234 5600 0007 85" } };
  const read = readSession({ session_id: "s", accounts: [account, { ...account, uid: "u2", identification_hash: "h2", usage: "ORGA" }, { ...account, uid: null }], access: { valid_until: "2027-01-01T00:00:00+00:00" } });
  expect(read).toEqual({ id: "s", until: Date.parse("2027-01-01"), business: 1, shut: 1, accounts: [{ hash: "h1", uid: "u1", label: "Arki", kind: "Current account", iban: "FI2112345600000785", currency: "EUR" }] });
  expect(JSON.stringify(read)).not.toContain("Testinen");
  // One number in two currencies is two accounts
  const two = readSession({ session_id: "s", accounts: [account, { ...account, uid: "u2", currency: "SEK" }, { ...account, uid: "u3" }] }).accounts;
  expect(two.map((a) => [a.uid, a.hash, a.currency])).toEqual([["u3", "h1", "EUR"], ["u2", "h1", "SEK"]]);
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
