/** The texts of the answers. Whatever others wrote stands in “ ”, which can't be in it (bank/read.ts). All adding up is done here. */
import { type Balance, type Payment, short } from "./bank/read.js";
import { byPayee, payeeOf, type Recurring, recurring } from "./recurring.js";
import type { Account, Bank, Period } from "./store.js";
import { addDays, change, dayOf, daysBetween, groupBy, inFinland, money, share } from "./units.js";

/** A payment, and the account it's from */
export type Line = Payment & { account: number };

export const quoted = (text: string): string => `“${text}”`;
const cut = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most).trimEnd()}…` : text);
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
export const periodOf = (from?: string, to?: string): string => (from && to ? `from ${from} to ${to}` : from ? `since ${from}` : to ? `up to ${to}` : "so far");

/** Sums for each currency, the euro first: "1,234.56 € and 20.00 SEK" */
export function sums(payments: Pick<Payment, "amount" | "currency">[]): string {
  const all = new Map<string, number>();
  for (const p of payments) all.set(p.currency, (all.get(p.currency) ?? 0) + p.amount);
  const parts = [...all].toSorted(([a], [b]) => Number(b === "EUR") - Number(a === "EUR")).map(([currency, amount]) => money(Math.abs(amount), currency));
  return parts.join(" and ") || money(0);
}

const plain = (text: string): string => text.toLocaleLowerCase("fi").normalize("NFD").replace(/\p{M}/gu, "");
/** Whether all the words are somewhere in it */
export function has(p: Payment, search: string | undefined): boolean {
  const text = plain([p.who, p.message, p.type, p.reference].join(" "));
  return plain(search ?? "").split(/\s+/).every((word) => text.includes(word) || (/^[\d.]+$/.test(word) && p.reference?.replace(/^0+/, "") === word.replace(/^0+/, "")));
}

/** How far apart a bank may book the two sides of one transfer */
export const SIDES_DAYS = 3;
/** A payment of this account. When the bank names the account itself as the other side, it says nothing. */
export const lineOf = (a: Account, { other, ...p }: Payment): Line => ({ ...p, ...(other && other !== a.iban && { other }), account: a.n });
/**
 * Money moved between the person's own accounts is neither spent nor earned. A
 * bank may say on one side only whose the other account is. Then the other side
 * is the same amount on that account, some days apart at most. Each has one, so
 * with equal transfers the sides are matched: first those that name each other,
 * then the rest, changing pairs where that leaves fewer without one.
 */
export function between(accounts: Account[], lines: Line[]): (p: Line) => boolean {
  // Accounts in different currencies can have one number
  const numbers = new Map(accounts.flatMap((a) => (a.iban ? [[a.n, a.iban] as const] : [])));
  const own = new Set(numbers.values());
  const said = lines.filter((p) => own.has(p.other ?? ""));
  const names = (p: Line, s: Line) => p.other !== undefined && numbers.get(s.account) === p.other;
  const fits = (p: Line, s: Line, both: boolean) => {
    const [there, back] = [names(p, s), names(s, p)];
    return both ? there && back : (there && (back || !s.other)) || (back && !p.other);
  };
  const equal = groupBy(lines, (p) => `${p.amount} ${p.currency}`);
  const sidesOf = (p: Line, both: boolean) => (equal.get(`${-p.amount} ${p.currency}`) ?? []).filter((s) => fits(p, s, both) && Math.abs(daysBetween(p.day, s.day)) <= SIDES_DAYS);
  const side = new Map<Line, Line>();
  const match = (p: Line, both: boolean, seen = new Set<Line>()): boolean =>
    sidesOf(p, both).some((s) => {
      if (seen.has(s)) return false;
      seen.add(s);
      const before = side.get(s);
      if (before && !match(before, both, seen)) return false;
      side.set(s, p).set(p, s);
      return true;
    });
  for (const both of [true, false]) for (const p of said) if (!side.has(p)) match(p, both);
  const found = new Set([...said, ...side.keys()]);
  return (p) => found.has(p);
}

// Accounts

const BOOKED = ["ITBD", "CLBD", "PRCD", "OPBD"];
const AVAILABLE = ["ITAV", "CLAV", "FWAV", "OPAV"];
const OTHERS: Record<string, string> = { XPCD: "expected", VALU: "by value date" };
const pick = (balances: Balance[], types: string[]): Balance | undefined => types.flatMap((t) => balances.filter((b) => b.type === t))[0];

function balanceOf(a: Account, today: string): string {
  const booked = pick(a.balances, BOOKED);
  const available = pick(a.balances, AVAILABLE);
  const main = booked ?? available ?? a.balances[0];
  if (!main) return a.balancesAt ? "the bank gave no balance" : "balance not fetched yet";
  const word = main === booked ? "booked" : main === available ? "available" : (OTHERS[main.type] ?? "balance of another kind");
  const old = main.day && main.day < today ? ` on ${main.day}` : "";
  return `${money(main.amount, main.currency)} ${word}${old}${booked && available && available.amount !== booked.amount ? `, ${money(available.amount, available.currency)} available` : ""}`;
}

export function accountList(banks: Bank[], accounts: Account[], today: string, numbers: boolean): string {
  const lines = banks.flatMap((b) => [
    b.name,
    ...accounts.filter((a) => a.bank === b.n).map((a) => `- #${a.n} ${quoted(a.label)}${a.iban ? ` ${numbers ? a.iban : short(a.iban)}` : ""}${a.label === a.kind ? "" : `, ${a.kind.toLowerCase()}`}: ${balanceOf(a, today)}${a.current ? "" : ". Not in the newest consent, so it isn't updated"}`),
  ]);
  const money_ = accounts.filter((a) => a.current && !/^(Card|Loan)$/.test(a.kind)).map((a) => pick(a.balances, BOOKED));
  // Only what's of one kind and one currency can be added up
  const currency = money_[0]?.currency;
  if (money_.length > 1 && currency && money_.every((b) => b?.currency === currency)) lines.push(`Together ${money(money_.reduce((sum, b) => sum + (b?.amount ?? 0), 0), currency)} booked, without cards and loans.`);
  return lines.join("\n");
}

// Payments

export interface ListOptions {
  limit: number;
  skip: number;
  details: boolean;
  numbers: boolean;
  /** Whether to say which account each is from */
  several: boolean;
}

const WAITING: Record<string, string> = { PDNG: "pending", HOLD: "on hold", SCHD: "scheduled" };
export const statusOf = (p: Payment): string => (p.status ? (WAITING[p.status] ?? "not booked yet") : "booked");

export function line(p: Line, o: Pick<ListOptions, "details" | "numbers" | "several">): string {
  // A payee from the message isn't said twice
  const rest = p.unnamed ? ` ${p.message ?? ""} `.replace(` ${p.who} `, " ").trim() : p.message;
  const message = rest && quoted(o.details ? rest : cut(rest, 40));
  const more = o.details
    ? [p.type && `kind ${quoted(p.type)}`, p.reference && `reference ${p.reference}`, p.other && `account ${o.numbers ? p.other : short(p.other)}`, p.bought && `bought ${p.bought}`].filter(Boolean).join(", ")
    : "";
  return `${p.day || "no date"} ${p.amount > 0 ? "+" : ""}${money(p.amount, p.currency)} ${quoted(p.who)}${message ? ` ${message}` : ""}${more ? ` (${more})` : ""}${o.several ? ` #${p.account}` : ""}`;
}

/** `payments`: newest first. */
export function paymentList(payments: Line[], own: (p: Line) => boolean, period: string, o: ListOptions): string {
  if (!payments.length) return `No payments were found ${period}.`;
  const shown = payments.slice(o.skip, o.skip + o.limit);
  const mine = payments.filter(own);
  const others = payments.filter((p) => !own(p));
  const head = `${count(payments.length, "payment")} ${period}: out ${sums(others.filter((p) => p.amount < 0))}, in ${sums(others.filter((p) => p.amount > 0))}${mine.length ? `; ${mine.length} between own accounts, not counted` : ""}.`;
  const left = payments.length - o.skip - shown.length;
  return [head, ...shown.map((p) => line(p, o)), ...(left > 0 ? [`… ${left} older. Next: skip ${o.skip + shown.length}.`] : [])].join("\n");
}

// Spending

export function spending(payments: Line[], own: (p: Line) => boolean, from: string, to: string, period: string, limit: number): string {
  const counted = payments.filter((p) => !own(p));
  const mine = payments.filter((p) => own(p) && p.amount < 0);
  if (!counted.length) return `No payments were found ${period}.`;
  const out = counted.filter((p) => p.amount < 0);
  const back = counted.filter((p) => p.amount > 0);
  const lines = [`Out ${sums(out)}, in ${sums(back)} ${period}.`];

  const months = [...new Set(counted.map((p) => p.day.slice(0, 7)))].toSorted().reverse();
  if (months.length > 1) {
    lines.push("By month:");
    for (const m of months.slice(0, 24)) {
      const of = (list: Line[]) => sums(list.filter((p) => p.day.startsWith(m)));
      const part = m === to.slice(0, 7) && addDays(to, 1).startsWith(m) ? ` until ${to}` : m === from.slice(0, 7) && !from.endsWith("-01") ? ` since ${from}` : "";
      lines.push(`- ${m}${part}: out ${of(out)}, in ${of(back)}`);
    }
    if (months.length > 24) lines.push(`… ${months.length - 24} earlier months.`);
  }
  const total = ({ payments }: { payments: Line[] }) => payments.reduce((sum, p) => sum - p.amount, 0);
  const most = byPayee(out).toSorted((a, b) => total(b) - total(a));
  if (most.length > 1) {
    lines.push("Most went to:");
    for (const { who, payments } of most.slice(0, limit)) lines.push(`- ${quoted(who)} ${sums(payments)}, ${count(payments.length, "time")}`);
    if (most.length > limit) lines.push(`… ${count(most.length - limit, "other")}, ${sums(most.slice(limit).flatMap((m) => m.payments))}.`);
  }
  if (mine.length) lines.push(`Not counted: ${sums(mine)} moved between own accounts.`);
  return lines.join("\n");
}

// Recurring payments

function recurringLine(r: Recurring): string {
  const { last, prices } = r;
  const now = money(-last.amount, r.currency);
  const cost = (() => {
    if (!prices) {
      const amounts = r.payments.slice(-12).map((p) => -p.amount);
      return `${r.every}, from ${money(Math.min(...amounts), r.currency)} to ${money(Math.max(...amounts), r.currency)}, average ${money(share(amounts.reduce((sum, a) => sum + a, 0), amounts.length), r.currency)}, last ${now}`;
    }
    const [before, since] = [prices.at(-2), prices.at(-1)];
    const first = prices[0];
    const changed = before && since ? ` since ${since.since}, ${money(-before.amount, r.currency)} before (${change(before.amount, since.amount)})` : "";
    const all = prices.length > 2 && first ? `, ${money(-first.amount, r.currency)} on ${first.since} (${change(first.amount, last.amount)} in all)` : "";
    return `${now} ${r.every}${changed}${all}`;
  })();
  return `- ${quoted(r.who)} ${cost}. Last ${last.day}${r.ended ? "" : `, next about ${r.next}`}.`;
}

const dearer = (r: Recurring): boolean => r.prices !== undefined && r.prices.length > 1 && Math.abs(r.last.amount) > Math.abs(r.prices[0]?.amount ?? 0);

export function recurringList(found: Recurring[], o: { limit: number; dearer: boolean }): string {
  const list = (o.dearer ? found.filter(dearer) : found).toSorted((a, b) => a.monthly - b.monthly);
  const [on, ended] = [list.filter((r) => !r.ended), list.filter((r) => r.ended)];
  if (!list.length) return o.dearer ? "No recurring payment has become dearer, as far as these payments show." : "No recurring payments were found.";
  const each = (months: number) => sums(on.map((r) => ({ amount: r.monthly * months, currency: r.currency })));
  return [
    `${count(on.length, "recurring payment")}${o.dearer ? " that became dearer" : ""}, judged by their rhythm${on.length ? `: about ${each(1)} a month, ${each(12)} a year` : ""}.`,
    ...on.slice(0, o.limit).map(recurringLine),
    ...(on.length > o.limit ? [`… ${on.length - o.limit} smaller ones.`] : []),
    ...(ended.length ? ["Didn't come when they were due, so they may have ended:", ...ended.slice(0, 5).map(recurringLine), ...(ended.length > 5 ? [`… ${ended.length - 5} more.`] : [])] : []),
  ].join("\n");
}

// What's coming

/** What nobody can see here. Said whenever someone could believe that nothing is due. */
export const UNSEEN = "Not visible here: e-invoices that wait for approval, and the invoices themselves. The bank's own app shows them.";
export function unseen(banks: Bank[]): string {
  const never = banks.filter((b) => b.session && !b.scheduled).map((b) => b.name);
  return never.length ? `${UNSEEN}\n${never.join(" and ")} ${never.length > 1 ? "have" : "has"} never given a scheduled payment so far, so approved ones may be missing here too.` : UNSEEN;
}

export function upcoming(waiting: Line[], booked: Line[], own: (p: Line) => boolean, today: string, days: number, o: Pick<ListOptions, "several" | "numbers"> & { covered?: (p: Line) => Period[]; unfetched?: boolean }): string {
  const until = addDays(today, days);
  const ahead = [...waiting, ...booked.filter((p) => p.day > today)].filter((p) => !p.day || p.day <= until || p.status === "PDNG").toSorted((a, b) => (a.day < b.day ? -1 : 1));
  const expected = recurring(booked.filter((p) => p.amount < 0 && p.day <= today && !own(p)), today, o.covered)
    .filter((r) => !r.ended && r.next <= until && !ahead.some((p) => r.has(p) || payeeOf(p.who) === payeeOf(r.who)))
    .toSorted((a, b) => (a.next < b.next ? -1 : 1));
  const out = ahead.filter((p) => p.amount < 0 && !own(p));
  return [
    ahead.length ? `The bank knows of ${count(ahead.length, "payment")} on the way${out.length ? `, out ${sums(out)}` : ""}:` : o.unfetched ? "Which payments are on the way isn't known yet." : "The bank gave no payments that are on the way.",
    ...ahead.slice(0, 30).map((p) => `${line(p, { ...o, details: false })}, ${statusOf(p)}`),
    ...(ahead.length > 30 ? [`… ${ahead.length - 30} more.`] : []),
    ...(expected.length
      ? [`Expected in ${days} days, a guess from earlier payments:`, ...expected.slice(0, 20).map((r) => `- about ${r.next < today ? "now" : r.next}: ${quoted(r.who)} ${r.prices ? money(-r.last.amount, r.currency) : `about ${money(-share(r.payments.slice(-12).reduce((sum, p) => sum + p.amount, 0), r.payments.slice(-12).length), r.currency)}`}`), ...(expected.length > 20 ? [`… ${expected.length - 20} more.`] : [])]
      : []),
  ].join("\n");
}

// Was it paid?

export function paid(found: Line[], near: Line[], asked: string, period: string, o: Pick<ListOptions, "several">): string {
  const show = (list: Line[]) => list.slice(0, 10).map((p) => `${line(p, { ...o, details: true, numbers: false })}, ${statusOf(p)}`);
  const more = found.length > 10 ? [`… ${found.length - 10} more.`] : [];
  if (found.some((p) => !p.status)) return [`Yes, there's a booked payment ${asked} ${period}:`, ...show(found), ...more].join("\n");
  if (found.length) return [`Not booked yet, but on the way ${asked}:`, ...show(found), ...more].join("\n");
  return [`No payment ${asked} was found ${period}. That doesn't prove that it's unpaid: it could be from an account that isn't connected.`, ...(near.length ? ["Closest:", ...show(near.slice(0, 5))] : [])].join("\n");
}

// How old it is, and what's missing

export function freshness(banks: Bank[], accounts: Account[], now: number, o: { fetching: boolean; refused: boolean; knowsVisitor: boolean }): string[] {
  const notes: string[] = [];
  const clock = (at: number) => (dayOf(at) === dayOf(now) ? `today ${inFinland(at).slice(11)}` : inFinland(at));
  for (const b of banks) {
    const mine = accounts.filter((a) => a.bank === b.n && a.current);
    const oldest = Math.min(...mine.map((a) => Math.min(a.balancesAt ?? 0, a.paymentsAt ?? 0)));
    const whose = banks.length > 1 ? `${b.name}: ` : "";
    if (mine.length) notes.push(oldest ? `${whose}As of ${clock(oldest)}.` : `${whose}Not everything has been fetched yet.`);
    const failed = mine.map((a) => a.failed).find((f) => f && f.at > oldest);
    if (!b.session) notes.push(`${b.name}'s consent has ended, so nothing newer comes. The person can renew it with bank_connect.`);
    else if (o.refused) notes.push("Enable Banking doesn't accept the application's key any more, so nothing newer comes. bank_connect shows the person what to do.");
    else if ((b.pausedUntil ?? 0) > now) notes.push(`${b.name} was asked as often as it allows. It's asked again after ${clock(b.pausedUntil ?? 0)}.`);
    else if (b.attended) notes.push(o.knowsVisitor ? `${b.name} answers only while the person is there: “Fetch the newest now” on the page that bank_connect gives does that.` : `${b.name} answers only when it's told the person's internet address, which this version doesn't know.`);
    else if (failed) notes.push(failed.why === "confirm" ? `${b.name} wants the person to confirm something. Renewing the consent with bank_connect does that.` : `${b.name} couldn't be read at ${clock(failed.at)}.`);
    if (b.session && b.until - now < 14 * 86_400_000) notes.push(`${b.name}'s consent ends on ${dayOf(b.until)}. The person can renew it with bank_connect.`);
  }
  if (o.fetching) notes.push("Payments are still being fetched, so this isn't complete. Ask again in a minute.");
  const unread = accounts.reduce((sum, a) => sum + a.unread.length, 0);
  if (unread) notes.push(`${count(unread, "payment")} couldn't be read and ${unread === 1 ? "is" : "are"} left out.`);
  return notes;
}

/** The days of which it can be said that no other payment came. One that couldn't be read could be any payment of its day, and without a day of any. */
export const knownDays = (a: Account): Period[] =>
  a.unread.includes("") ? [] : a.unread.reduce((days, day) => days.flatMap((d) => (day < d.from || day > d.to ? [d] : [{ from: d.from, to: addDays(day, -1) }, { from: addDays(day, 1), to: d.to }].filter((d) => d.from <= d.to))), a.covered);

/** Days of the period whose payments aren't here */
export function missing(accounts: Account[], from: string | undefined, to: string, several: boolean): string[] {
  return accounts.flatMap((a) => {
    const whose = several ? ` of #${a.n}` : "";
    const [first] = a.covered;
    if (!first) return [`Not all payments${whose} have been fetched${a.current ? " yet" : ""}.`];
    const notes: string[] = [];
    if (from === undefined || from < first.from) notes.push(a.cutOff ? `Payments${whose} from before ${first.from} aren't all here: the bank's long history broke off. Renewing the consent with bank_connect can bring them.` : `Payments${whose} begin on ${first.from}: the bank gave none before${a.unread.some((day) => day < first.from) ? " that could be read" : ""}.`);
    a.covered.slice(1).forEach((period, i) => {
      const gap = { from: addDays(a.covered[i]?.to ?? "", 1), to: addDays(period.from, -1) };
      if (gap.from <= to && gap.to >= (from ?? "")) notes.push(`Payments${whose} from ${gap.from} to ${gap.to} are missing.`);
    });
    const last = a.covered.at(-1)?.to ?? "";
    if (last < to && !a.current) notes.push(`Payments${whose} end on ${last}.`);
    return notes;
  });
}
