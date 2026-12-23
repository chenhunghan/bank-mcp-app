import { expect, test } from "vitest";
import { probe } from "../src/probe.js";
import { connected, parts } from "./support/setup.js";

async function printed(o: Parameters<typeof connected>[0] = {}) {
  const all = await connected(o);
  all.bank.heard = [];
  const lines: string[] = [];
  const fine = await probe(all.store, all.place, (line) => lines.push(line));
  return { ...all, fine, text: lines.join("\n") };
}

test("says how the answers are built, and nothing that they say", async () => {
  const { bank, text, fine } = await printed({
    before: (bank) => {
      bank.wordy = true;
      // A field nobody expects, whose name says something about the person
      bank.accounts[0]!.payments[4]!.message = ["Maksu 131052-308T Virtanen", "IBAN FI21 1234 5600 0007 85"];
      bank.accounts[0]!.payments[4]!.kind = "Korttiosto Virtanen 77";
    },
  });
  if (process.env["PROBE"]) console.log(text);
  expect(fine).toBe(true);
  for (const line of ["Status SCHD: ", "Status PDNG: ", "Status BOOK: ", "Everything was understood.", "about 24 months long", "E-LASKU", "Korttiosto Xxxxxxxx 00", "A trial: no", "all different", "Out: the other side's name: sometimes; their account: sometimes; this account in its place: never", "In: the other side's name: always", "\n    KORTTIOSTO 0.0. | X X | X\n"]) expect(text.toLowerCase(), line).toContain(line.toLowerCase());
  const secret = bank.accounts.flatMap((a) => [a.iban, a.details, a.hash, ...a.balances.map((b) => b.amount), ...a.payments.flatMap((p) => [p.who, p.amount.replace("-", ""), p.day, p.message?.[0], p.account])]).filter((s) => s && s !== "PALKKA"); // which is also a kind of payment
  expect(secret.length).toBeGreaterThan(1000);
  for (const s of new Set(secret)) expect(text, s!).not.toContain(s!);
  expect(text).not.toMatch(/Virtanen|Testi|131052|FI\d\d/);
  // Digits are only in what it says itself
  expect(text.replace(/\b(0+|status 200|about \d+ months?|last 30 days|next 60 days|Requests: \d+|up to 180 days|at most ten)\b|psd2|at 2\b|Looking at \d/gi, "")).not.toMatch(/[1-9]/);
  expect(bank.heard.length).toBeLessThanOrEqual(10);
  expect(bank.heard.every((h) => h.method === "GET")).toBe(true);
});

test("tells when a bank names the account itself as the other side, and of a message only its layout", async () => {
  const { text } = await printed({
    before: (bank) => {
      for (const p of bank.accounts[0]!.payments) if (p.unnamed) Object.assign(p, { account: bank.accounts[0]!.iban, message: ["ELÄKE Virtanen 12 345", ...Array.from({ length: 20 }, () => "77")] });
    },
  });
  expect(text).toContain("this account in its place: mostly");
  // ELÄKE is a kind of payment, but here it would say something about the person
  expect(text).toContain("    KORTTIOSTO 0.0. | X X | X | X X 0 0 | 0 | 0 | 0 | 0 | …\n");
});

test("a bank without scheduled payments, an answer of another kind, and a refusal", async () => {
  const { text } = await printed({ before: (bank) => (bank.scheduled = false) });
  expect(text).not.toContain("Status SCHD");

  const all = await connected();
  all.bank.instead = (h) => (h.path.endsWith("/balances") ? { body: JSON.stringify({ message: "Testi Testinen 1834.56" }) } : h.path.endsWith("/transactions") ? { status: 429, body: JSON.stringify({ error: "ASPSP_RATE_LIMIT_EXCEEDED", message: "Testi Testinen" }) } : undefined);
  const lines: string[] = [];
  expect(await probe(all.store, all.place, (line) => lines.push(line))).toBe(false);
  expect(lines.join("\n")).toMatch(/=> balances: not understood[^]*=> payments of the last 30 days: refused: /);
  expect(lines.join("\n")).not.toMatch(/Testi|1834/);
});

test("without a bank it asks nothing", async () => {
  const all = await parts();
  const lines: string[] = [];
  expect(await probe(all.store, all.place, (line) => lines.push(line))).toBe(false);
  expect(lines.at(-1)).toContain("No bank is connected.");
  expect(all.bank.heard).toEqual([]);
});
