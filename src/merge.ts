/**
 * Joins newly fetched payments with those already saved. Banks give payments no
 * id that surely lasts, and change their texts until late. So a complete answer
 * replaces what was saved for its days, and only at its edge, where the bank may
 * count days in another way, payments are compared one by one.
 */
import type { Payment } from "./bank/read.js";
import type { Period } from "./store.js";
import { addDays } from "./units.js";

const EDGE_DAYS = 3;

/** Not by its text or the bank's own mark, since those can change. Two on one day with the same amount are told apart by how many there are. */
const same = (p: Payment): string => `${p.day} ${p.amount} ${p.currency}`;

/** All that came, and those saved that aren't among them. */
function union(saved: Payment[], came: Payment[]): Payment[] {
  const left = new Map<string, number>();
  for (const p of came) left.set(same(p), (left.get(same(p)) ?? 0) + 1);
  const more = saved.filter((p) => {
    const n = left.get(same(p)) ?? 0;
    left.set(same(p), n - 1);
    return n <= 0;
  });
  return [...more, ...came];
}

export interface Fetched {
  booked: Payment[];
  /** The first day that was asked for; undefined: as far back as the bank gives */
  from: string | undefined;
  today: string;
  /** Whether the last page came */
  complete: boolean;
}

export function merge(saved: Payment[], covered: Period[], { booked, from, today, complete }: Fetched): { payments: Payment[]; covered: Period[]; fine: boolean } {
  // Oldest first, so that payments of one day stay in their order
  const came = (booked[0]?.day ?? "") > (booked.at(-1)?.day ?? "") ? booked.toReversed() : booked;
  if (!complete) return { payments: union(saved, came), covered, fine: true };
  const first = came.reduce((min, p) => (p.day < min ? p.day : min), "9999");
  const start = from ?? (came.length ? first : today);
  const edge = addDays(start, EDGE_DAYS);
  // An empty answer for days that had payments is a failure that looks like an answer
  if (!came.length && saved.some((p) => p.day >= edge && p.day <= today)) return { payments: saved, covered, fine: false };
  // One that leaves out the first of them goes less far back than was asked for
  const cut = saved.some((p) => p.day >= edge && p.day < first) ? addDays(first, 1) : edge;
  const payments = [...union(saved.filter((p) => p.day < cut), came.filter((p) => p.day < cut)), ...came.filter((p) => p.day >= cut)];
  return { payments, covered: cover(covered, { from: start, to: today }), fine: true };
}

/** Adds a period, and joins those that touch. */
export function cover(periods: Period[], added: Period): Period[] {
  const all = [...periods, added].toSorted((a, b) => (a.from < b.from ? -1 : 1));
  const joined: Period[] = [];
  for (const p of all) {
    const last = joined.at(-1);
    if (last && p.from <= addDays(last.to, 1)) last.to = p.to > last.to ? p.to : last.to;
    else joined.push({ ...p });
  }
  return joined;
}
