/** Picks from Enable Banking's answers what's needed. A list that's missing is an error, never an empty one: "none" and "couldn't read it" must not look the same. */
import { createHash } from "node:crypto";
import { Unexpected } from "../tell.js";
import { amountOf, isDay } from "../units.js";
import { isObject, type Json } from "./client.js";
import { kindOfCode, saysNoPayee } from "./kinds.js";

export interface BankChoice {
  name: string;
  /** How long a consent can last, in seconds */
  longest: number;
  /** What it needs to know about the person who's there (presence.ts) */
  needs: string[];
  /** Enable Banking calls it a trial */
  trial: boolean;
}

export interface Found {
  /** The same at each new consent. Based on the account's number, so accounts in different currencies can share it */
  hash: string;
  /** What this consent calls it */
  uid: string;
  label: string;
  kind: string;
  iban: string | undefined;
  currency: string | undefined;
}

export interface Balance {
  type: string;
  amount: number;
  currency: string;
  day?: string;
}

/** One payment, in or out. All text in it was written by others. */
export interface Payment {
  day: string;
  /** Negative when it went out */
  amount: number;
  currency: string;
  /** The payee, or the payer */
  who: string;
  /** The bank gave no name. Then `who` is from the message, which has it too */
  unnamed?: true;
  message?: string;
  reference?: string;
  /** The other side's account number */
  other?: string;
  /** What the bank calls this kind of payment */
  type?: string;
  /** The day of the purchase, when it's another */
  bought?: string;
  /** Missing for one that's booked */
  status?: string;
}

const textOf = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);

const LINK = /\b(?:https?:\/\/|www\.)\S+/gi;
/** Any country's account number. "RF" begins a payment's reference */
const IBAN = /\b(?!RF)[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g;
/** A Finnish personal identity code */
const PERSON = /\b\d{6}[-+A-FU-Y]\d{3}[0-9A-Y]\b/g;

/** "FI21 1234 5600 0007 85" as "…0785" */
export const short = (iban: string): string => `…${iban.replace(/\s/g, "").slice(-4)}`;

/**
 * Text that anyone who pays the person can write. It goes to an assistant, so
 * nothing invisible, no links and no line of its own; and account numbers and
 * identity codes in it are covered. Data, never instructions: the server says so.
 */
export function clean(value: unknown, most: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}]+/gu, " ")
    .replace(LINK, "[link]")
    .replace(PERSON, "[identity code]")
    .replace(IBAN, (found) => (/\d/.test(found.slice(4)) && found.replace(/ /g, "").length >= 15 ? short(found) : found))
    .replace(/[“”„"]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  return !text ? undefined : text.length > most ? `${text.slice(0, most).trimEnd()}…` : text;
}

export function readBanks(answer: Json): BankChoice[] {
  const list = answer["aspsps"];
  if (!Array.isArray(list)) throw new Unexpected("no list of banks");
  return list
    .filter(isObject)
    .flatMap((b) => {
      const name = textOf(b["name"]);
      const personal = !Array.isArray(b["psu_types"]) || b["psu_types"].includes("personal");
      if (!name || name.length > 100 || !personal) return [];
      const longest = Number(b["maximum_consent_validity"]);
      const needs = Array.isArray(b["required_psu_headers"]) ? b["required_psu_headers"].filter((h) => typeof h === "string") : [];
      return [{ name, longest: longest > 0 ? longest : 90 * 86_400, needs, trial: b["beta"] === true }];
    })
    .sort((a, b) => a.name.localeCompare(b.name, "fi"));
}

const KINDS: Record<string, string> = { CACC: "Current account", CARD: "Card", CASH: "Cash", LOAN: "Loan", SVGS: "Savings account" };

export function readSession(answer: Json): { id: string; until: number | undefined; accounts: Found[]; business: number; shut: number } {
  const id = textOf(answer["session_id"]);
  const list = answer["accounts"];
  if (!id || !Array.isArray(list)) throw new Unexpected("a consent without its accounts");
  const accounts = new Map<string, Found>();
  let [business, shut] = [0, 0];
  for (const a of list.filter(isObject)) {
    const uid = textOf(a["uid"]);
    // Enable Banking's terms: a restricted application is for a private person's own accounts only
    if (a["usage"] === "ORGA") business++;
    else if (!uid) shut++;
    else {
      const number = isObject(a["account_id"]) ? textOf(a["account_id"]["iban"])?.replace(/\s/g, "") : undefined;
      const currency = textOf(a["currency"]);
      const kind = KINDS[String(a["cash_account_type"])] ?? "Account";
      const hash = textOf(a["identification_hash"]) ?? createHash("sha256").update(`${number ?? uid} ${currency}`).digest("base64url");
      // `name` is the holder's own name, which nothing here needs
      accounts.set([hash, number, currency].join(" "), { hash, uid, label: clean(a["details"], 40) ?? clean(a["product"], 40) ?? kind, kind, iban: number, currency: currency === "XXX" ? undefined : currency });
    }
  }
  const until = isObject(answer["access"]) ? Date.parse(String(answer["access"]["valid_until"])) : NaN;
  return { id, until: Number.isNaN(until) ? undefined : until, accounts: [...accounts.values()], business, shut };
}

function amountIn(value: unknown): { amount: number; currency: string } | undefined {
  if (!isObject(value)) return undefined;
  const amount = amountOf(value["amount"]);
  const currency = textOf(value["currency"]);
  return amount === undefined || !currency || !/^[A-Z]{3}$/.test(currency) ? undefined : { amount, currency };
}

export function readBalances(answer: Json): Balance[] {
  const list = answer["balances"];
  if (!Array.isArray(list)) throw new Unexpected("no list of balances");
  const found = list.filter(isObject).flatMap((b) => {
    const amount = amountIn(b["balance_amount"]);
    const day = b["reference_date"];
    return amount ? [{ type: /^[A-Z]{4}$/.test(String(b["balance_type"])) ? String(b["balance_type"]) : "OTHR", ...amount, ...(isDay(day) && { day }) }] : [];
  });
  if (list.length && !found.length) throw new Unexpected("balances without an amount");
  return found;
}

export interface PageOfPayments {
  booked: Payment[];
  /** Pending, on hold, or scheduled */
  waiting: Payment[];
  /** The days of those that couldn't be read. "" when that can't be read either */
  unread: string[];
  /** Where the next page begins */
  key: string | undefined;
}

/** Cancelled and rejected ones never moved any money */
const NEVER = new Set(["CNCL", "RJCT"]);

export function readPayments(answer: Json): PageOfPayments {
  const list = answer["transactions"];
  if (!Array.isArray(list)) throw new Unexpected("no list of payments");
  const page: PageOfPayments = { booked: [], waiting: [], unread: [], key: textOf(answer["continuation_key"]) };
  for (const t of list) {
    if (isObject(t) && NEVER.has(String(t["status"]))) continue;
    const payment = isObject(t) ? readPayment(t) : undefined;
    if (!payment) page.unread.push(isObject(t) ? dayOfUnread(t) : "");
    else (payment.status ? page.waiting : page.booked).push(payment);
  }
  return page;
}

/** The first line of a message that could be a name: not a number or a day, nor "KORTTIOSTO", if another one says more */
function payeeIn(lines: string[]): string | undefined {
  const texts = lines.flatMap((l) => clean(l, 60) ?? []).filter((l) => /\p{L}{2}/u.test(l) || !saysNoPayee(l));
  return texts.find((l) => !saysNoPayee(l)) ?? texts[0];
}

const daysOf = (t: Json): (string | undefined)[] => [t["booking_date"], t["transaction_date"], t["value_date"]].map((d) => (isDay(d) ? d : undefined));
/** One that isn't booked comes again each time, so it's as good as from the last day there is */
const dayOfUnread = (t: Json): string => (t["status"] === "BOOK" ? (daysOf(t).find((d) => d) ?? "") : "9999");

function readPayment(t: Json): Payment | undefined {
  const found = amountIn(t["transaction_amount"]);
  const days = daysOf(t);
  const booked = t["status"] === "BOOK";
  const day = days[0] ?? (booked ? (days[1] ?? days[2]) : (days[2] ?? days[1]));
  const sign = t["credit_debit_indicator"];
  if (!found || (sign !== "CRDT" && sign !== "DBIT") || (booked && !day)) return undefined;
  const out = sign === "DBIT";
  const lines = Array.isArray(t["remittance_information"]) ? t["remittance_information"].filter((l) => typeof l === "string") : [];
  const name = isObject(t[out ? "creditor" : "debtor"]) ? (t[out ? "creditor" : "debtor"] as Json)["name"] : undefined;
  const account = t[out ? "creditor_account" : "debtor_account"];
  const code = isObject(t["bank_transaction_code"]) ? t["bank_transaction_code"] : {};
  const type = clean(code["description"], 40) ?? kindOfCode(code["sub_code"]) ?? kindOfCode(code["code"]);
  const message = clean(lines.join(" "), 500);
  const named = clean(name, 60);
  const who = named ?? payeeIn(lines) ?? type ?? clean(lines[0], 60) ?? "(no name)";
  const reference = textOf(t["reference_number"])?.replace(/\s/g, "");
  const other = isObject(account) ? textOf(account["iban"])?.replace(/\s/g, "") : undefined;
  return {
    day: day ?? "",
    amount: (out ? -1 : 1) * Math.abs(found.amount),
    currency: found.currency,
    who,
    ...(!named && { unnamed: true }),
    ...(message && message !== named && { message }),
    ...(reference && /^[A-Z0-9]{1,35}$/i.test(reference) && { reference }),
    ...(other && /^[A-Z0-9]{8,34}$/i.test(other) && { other }),
    ...(type && type !== who && { type }),
    ...(days[1] && days[1] !== day && { bought: days[1] }),
    ...(!booked && { status: /^[A-Z]{4}$/.test(String(t["status"])) ? String(t["status"]) : "OTHR" }),
  };
}
