/**
 * Finds out what the documentation leaves open: how a bank's real answers are
 * built, which kinds of payments it gives, whether scheduled ones are among
 * them, and how far back its history goes. Few requests, one at a time. Prints
 * no value (shape.ts), and saves nothing.
 */
import { EnableBanking, isObject, type Json, type Known, Refused } from "./bank/client.js";
import { readBalances, readBanks, readPayments } from "./bank/read.js";
import type { Place } from "./place.js";
import { about, kindOfPayment, layoutOf, shapeOf } from "./shape.js";
import type { Store } from "./store.js";
import { Unexpected } from "./tell.js";
import { addDays, dayOf, daysBetween } from "./units.js";

/** Never an error's own message, except for what this program says about kinds of answers. */
const problem = (err: unknown): string => (err instanceof Refused ? `refused: ${err.why}` : err instanceof Unexpected ? `not understood: ${err.got}` : "a fault in this program");
const months = (days: number): string => (days < 45 ? "about a month" : `about ${Math.round(days / 30.4)} months`);

/** How the payments of one answer are built, as shares: which fields can be relied on. `iban`: the account they're from */
function payments(answer: Json, today: string, iban: string | undefined): string[] {
  const list = (Array.isArray(answer["transactions"]) ? answer["transactions"] : []).filter(isObject);
  const share = (of: Json[], what: string, is: (t: Json) => unknown) => {
    const n = of.filter(is).length;
    return `${what}: ${n === 0 ? "never" : n === of.length ? "always" : n * 2 >= of.length ? "mostly" : "sometimes"}`;
  };
  const text = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
  const of = (t: Json, party: string, field: string): string => (isObject(t[party]) && text((t[party] as Json)[field]) ? String((t[party] as Json)[field]).replace(/\s/g, "") : "");
  const lines = (t: Json): string[] => (Array.isArray(t["remittance_information"]) ? t["remittance_information"].filter(text) : []);
  const most = (values: string[]): string[] => {
    const times = new Map<string, number>();
    for (const v of values) times.set(v, (times.get(v) ?? 0) + 1);
    return [...times].sort(([, a], [, b]) => b - a).map(([v]) => v);
  };
  const statuses = new Map<string, Json[]>();
  for (const t of list) statuses.set(String(t["status"]), [...(statuses.get(String(t["status"])) ?? []), t]);
  const marks = list.flatMap((t) => (text(t["entry_reference"]) ? [t["entry_reference"]] : []));
  const kinds = new Set(list.flatMap((t) => (isObject(t["bank_transaction_code"]) && text(t["bank_transaction_code"]["description"]) ? [kindOfPayment(t["bank_transaction_code"]["description"])] : [])));
  const sides = ([["Out", "DBIT", "creditor"], ["In", "CRDT", "debtor"]] as const).flatMap(([way, sign, other]) => {
    const some = list.filter((t) => t["credit_debit_indicator"] === sign);
    const unnamed = some.filter((t) => !of(t, other, "name"));
    if (!some.length) return [];
    return [
      `  ${way}: ${[share(some, "the other side's name", (t) => of(t, other, "name")), share(some, "their account", (t) => of(t, `${other}_account`, "iban")), share(some, "this account in its place", (t) => iban && of(t, `${other}_account`, "iban") === iban)].join("; ")}`,
      ...(unnamed.length ? [`  Messages without a name, the most common first:`, ...most(unnamed.map((t) => layoutOf(lines(t)))).slice(0, 8).map((l) => `    ${l || "none"}`)] : []),
    ];
  });
  return [
    ...[...statuses].map(([status, some]) => `  Status ${/^[A-Z]{4}$/.test(status) ? status : "unknown"}: ${about(some.length)}${some.some((t) => String(t["booking_date"] ?? t["value_date"] ?? "") > today) ? ", also with a day in the future" : ""}`),
    `  ${[
      share(list, "message", (t) => lines(t).length),
      share(list, "reference", (t) => text(t["reference_number"])),
      share(list, "booking day", (t) => text(t["booking_date"])),
      share(list, "day of purchase", (t) => text(t["transaction_date"])),
      share(list, "lasting mark", (t) => text(t["entry_reference"])),
    ].join("; ")}`,
    ...sides,
    `  Lasting marks: ${marks.length ? (new Set(marks).size === marks.length ? "all different" : "some are the same") : "none"}`,
    `  Kinds of payments, as the bank names them: ${[...kinds].sort().slice(0, 40).join(" | ") || "none"}`,
    `  More pages: ${text(answer["continuation_key"]) ? "yes" : "no"}`,
  ];
}

/** True when everything was understood. */
export async function probe(store: Store, place: Place, print: (line: string) => void): Promise<boolean> {
  let [requests, fine] = [0, true];
  const bank = new EnableBanking(place.send, ({ what, status, error, body }) => {
    requests++;
    print(`\n[${what}] status ${status}${error ? `, ${error}` : ""}`);
    // The list of banks is long, and in their documentation
    if (what !== "banks") for (const line of shapeOf(body)) print(line);
  });
  const step = async <T>(what: string, ask: () => Promise<Json>, say: (answer: Json) => T | string[]): Promise<void> => {
    try {
      const lines = say(await place.alone(ask));
      if (Array.isArray(lines)) for (const line of lines) print(String(line));
    } catch (err) {
      fine = false;
      print(`=> ${what}: ${problem(err)}`);
    }
  };

  print("This asks Enable Banking for at most ten things, one at a time, and changes nothing.");
  print("It prints how the answers are built: names of fields, kinds of values, and codes such as");
  print("BOOK. No names, amounts, dates or numbers of yours. Banks count these requests, so run it");
  print("once a day at most.");

  const app = store.note("app");
  const connected = store.banks().filter((b) => b.session);
  if (!app?.id || !connected.length) {
    print("\nNo bank is connected.");
    return false;
  }
  const known: Known = { ...app, id: app.id };
  const today = dayOf(Date.now());

  await step("application", () => bank.application(known), (a) => [`  Services: ${Array.isArray(a["services"]) ? a["services"].map((s) => (s === "AIS" || s === "PIS" ? s : "?")).join(", ") : "not said"}. Active: ${a["active"] === true ? "yes" : "no"}`]);
  await step("banks", () => bank.banks(known, "FI"), (a) => {
    const list = readBanks(a);
    // About the banks, not about the person
    return connected.map((b) => {
      const its = list.find((c) => c.name === b.name);
      return its ? `  The connected bank: consents last up to ${Math.round(its.longest / 86_400)} days; needs for a person who's there: ${its.needs.join(", ") || "nothing said"}; a trial: ${its.trial ? "yes" : "no"}` : "  The connected bank isn't in the list";
    });
  });

  const accounts = store.accounts().filter((a) => a.current && connected.some((b) => b.n === a.bank));
  print(`\nAccounts: ${about(accounts.length)}. Looking at ${Math.min(accounts.length, 2)}.`);
  for (const [i, a] of accounts.slice(0, 2).entries()) {
    print(`\nAccount ${"AB"[i]}, a ${a.kind.toLowerCase()}`);
    store.changeAccount(a.n, (c) => void c.asked.push(Date.now()));
    await step("balances", () => bank.balances(known, a.uid), (answer) => [`  Balances of the types ${[...new Set(readBalances(answer).map((b) => b.type))].join(", ") || "none"}`]);
    await step("payments of the last 30 days", () => bank.transactions(known, a.uid, { from: addDays(today, -30) }), (answer) => {
      const { unread } = readPayments(answer);
      if (unread.length) fine = false;
      return [...payments(answer, today, a.iban), `  Couldn't be read: ${about(unread.length)}`];
    });
    if (i === 0) await step("scheduled payments of the next 60 days", () => bank.transactions(known, a.uid, { from: today, to: addDays(today, 60), status: "SCHD" }), (answer) => payments(answer, today, a.iban));
    const saved = store.payments(a.n);
    const [first, last] = [saved[0]?.day, saved.at(-1)?.day];
    print(`\n=> Saved history: ${first && last ? `${months(daysBetween(first, last))} long, ${months(Math.max(0, daysBetween(first, today)))} back from now` : "none"}`);
  }
  print(`\n${fine ? "Everything was understood." : "Not everything was understood."} Requests: ${requests}. You can show all of the text above to someone who helps.`);
  return fine;
}
