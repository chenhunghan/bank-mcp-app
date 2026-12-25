/** Finds payments that come again and again: subscriptions, insurance, rent, electricity. It's judged from the payments alone, so it can be wrong. */
import { saysNoPayee } from "./bank/kinds.js";
import type { Payment } from "./bank/read.js";
import type { Period } from "./store.js";
import { addDays, addMonths, daysBetween, groupBy, share } from "./units.js";

interface Rhythm {
  name: string;
  /** Days from one payment to the next */
  days: [number, number];
  /** Times in a year */
  times: number;
  /** Fewer payments than this could be chance */
  least: number;
}
const RHYTHMS: Rhythm[] = [
  { name: "every week", days: [6, 8], times: 52, least: 5 },
  { name: "every 2 weeks", days: [13, 15], times: 26, least: 5 },
  { name: "every month", days: [25, 37], times: 12, least: 3 },
  { name: "every 2 months", days: [54, 68], times: 6, least: 3 },
  { name: "every 3 months", days: [82, 100], times: 4, least: 3 },
  { name: "every 6 months", days: [170, 196], times: 2, least: 3 },
  { name: "every year", days: [350, 381], times: 1, least: 2 },
];

export interface Recurring {
  who: string;
  /** Whether another payment, such as one that's on its way, goes to the same payee */
  has: (p: Payment) => boolean;
  currency: string;
  every: string;
  /** Oldest first */
  payments: Payment[];
  /** Each price and the day it began; missing when every payment differs */
  prices: { since: string; amount: number }[] | undefined;
  last: Payment;
  /** When the next one is due, if it goes on as before */
  next: string;
  /** The next one should have come already */
  ended: boolean;
  /** What it costs in a month, spread out */
  monthly: number;
}

/** "K-Market Töölö 1234" and "K-MARKET TÖÖLÖ" are one payee. */
export const payeeOf = (who: string): string => {
  const plain = who.toLocaleUpperCase("fi").replace(/[^\p{L}]+/gu, " ").trim();
  return plain || who;
};

function rhythmOf(payments: Payment[]): Rhythm | undefined {
  const gaps = payments.slice(1).map((p, i) => daysBetween(payments[i]?.day ?? "", p.day));
  const middle = gaps.toSorted((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0;
  const found = RHYTHMS.find(({ days }) => middle >= days[0] && middle <= days[1]);
  if (!found || payments.length < found.least) return undefined;
  const [from, to] = found.days;
  const regular = gaps.filter((g) => g >= from && g <= to).length;
  return regular >= gaps.length * 0.75 ? found : undefined;
}

/**
 * The payments of each payee together, in the order they came. Without a name,
 * "VUOKRA TAMMIKUU" and "VUOKRA HELMIKUU" are known to be one payee by the
 * account they went to, but only when it's paid regularly: other accounts
 * collect the payments of many shops. One that the bank names belongs to them
 * only when it's the same account and the same name. `has`: whether another
 * payment is that payee's.
 */
export function byPayee<T extends Payment>(payments: T[]): { who: string; payments: T[]; has: (p: Payment) => boolean }[] {
  const accounts = groupBy(payments.filter((p) => p.unnamed && p.other), (p) => p.other ?? "");
  // Two payments a year apart could be chance, unless they also have a word in common
  const regular = new Map([...accounts].flatMap(([account, list]) => (rhythmOf(list) && (list.length > 2 || !saysNoPayee(inCommon(list))) ? [[account, new Set(list.map((p) => payeeOf(p.who)))] as const] : [])));
  const keyOf = (p: Payment): string => {
    const names = regular.get(p.other ?? "");
    return `${names && (p.unnamed || names.has(payeeOf(p.who))) ? p.other : payeeOf(p.who)} ${p.currency}`;
  };
  return [...groupBy(payments, keyOf)].map(([key, list]) => ({ who: nameOf(list), payments: list, has: (p) => keyOf(p) === key }));
}
/** The words that all of them have: "VUOKRA" */
function inCommon(payments: Payment[]): string {
  const words = payments.map((p) => new Set(payeeOf(p.who).split(" ")));
  return (payments.at(-1)?.who ?? "").split(" ").filter((word) => words.every((w) => w.has(payeeOf(word)))).join(" ");
}
/** The same name in different ways: the newest one's. In different words: those in common, if any */
function nameOf(payments: Payment[]): string {
  const last = payments.at(-1)?.who ?? "";
  return payments.every((p) => payeeOf(p.who) === payeeOf(last)) ? last : inCommon(payments) || last;
}

/** One payee can have several contracts: told apart by their reference, or by their price. */
function contracts<T extends Payment>(payments: T[]): T[][] {
  if (rhythmOf(payments)) return [payments];
  const times = new Map<string, number>();
  for (const { reference } of payments) if (reference) times.set(reference, (times.get(reference) ?? 0) + 1);
  const groups = new Map<string, T[]>();
  const rest: T[][] = [];
  for (const p of payments) {
    if (p.reference && (times.get(p.reference) ?? 0) > 1) {
      groups.set(p.reference, [...(groups.get(p.reference) ?? []), p]);
      continue;
    }
    const near = (group: Payment[]) => Math.abs(p.amount / (group.at(-1)?.amount ?? 1) - 1);
    const best = rest.filter((g) => (g.at(-1)?.day ?? "") < p.day && near(g) <= 0.25).toSorted((a, b) => near(a) - near(b))[0];
    if (best) best.push(p);
    else rest.push([p]);
  }
  return [...groups.values(), ...rest];
}

/** `payments`: those that went out, oldest first. `covered`: the days whose payments are known, of a payment's account. */
export function recurring<T extends Payment>(payments: T[], today: string, covered: (p: T) => Period[] = () => [{ from: "", to: today }]): Recurring[] {
  const all = byPayee(payments).flatMap(({ who, payments, has }) => contracts(payments).map((group) => ({ who, group, has })));
  return all.flatMap(({ who, group, has }) => {
    const rhythm = rhythmOf(group);
    const last = group.at(-1);
    if (!rhythm || !last) return [];
    const prices: { since: string; amount: number }[] = [];
    for (const p of group) if (prices.at(-1)?.amount !== p.amount) prices.push({ since: p.day, amount: p.amount });
    const fixed = rhythm.times <= 4 || prices.length - 1 <= Math.ceil((group.length - 1) / 3);
    // Shopping at the same place now and then isn't a contract
    if (!fixed && (rhythm.times > 12 || group.length < 5)) return [];
    const lately = group.slice(-rhythm.times);
    const each = fixed ? last.amount : lately.reduce((sum, p) => sum + p.amount, 0) / lately.length;
    const nth = (n: number) => (rhythm.times > 12 ? addDays(last.day, n * (rhythm.times === 52 ? 7 : 14)) : addMonths(last.day, (n * 12) / rhythm.times));
    let next = nth(1);
    // Those since then may have come: nobody has looked
    const known = covered(last);
    for (let n = 2; next < today && !known.some((c) => c.from <= next && next <= c.to); n++) next = nth(n);
    return [
      {
        who,
        has,
        currency: last.currency,
        every: rhythm.name,
        payments: group,
        prices: fixed ? prices : undefined,
        last,
        next,
        // So many days in a row, all of them known, would have had one
        ended: known.some((c) => daysBetween(c.from > last.day ? c.from : last.day, c.to) > rhythm.days[1] * 1.5),
        monthly: share(each * rhythm.times, 12),
      },
    ];
  });
}
