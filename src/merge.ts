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

/** Those of the list that have none among the others, each of which stands for one. */
function without<T>(list: T[], others: T[], keyOf: (item: T) => string): T[] {
  const left = new Map<string, number>();
  for (const o of others) left.set(keyOf(o), (left.get(keyOf(o)) ?? 0) + 1);
  return list.filter((item) => {
    const n = left.get(keyOf(item)) ?? 0;
    left.set(keyOf(item), n - 1);
    return n <= 0;
  });
}
/** All that came, and those saved that aren't among them. First goes what's the same in every word: of two payments with one day and amount, only one may have come. */
export function union(saved: Payment[], came: Payment[]): Payment[] {
  const [others, changed] = [without(saved, came, JSON.stringify), without(came, saved, JSON.stringify)];
  return [...without(others, changed, same), ...came];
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
  // Nothing at all says nothing about any day. Where there were payments, it's a failure that looks like an answer
  if (from === undefined && !came.length) return { payments: saved, covered, fine: !saved.length };
  const start = from ?? first;
  const edge = addDays(start, EDGE_DAYS);
  // So it is for days that had some
  if (!came.length && saved.some((p) => p.day >= edge && p.day <= today)) return { payments: saved, covered, fine: false };
  // One that leaves out the first of them goes less far back than was asked for
  const cut = saved.some((p) => p.day >= edge && p.day < first) ? addDays(first, 1) : edge;
  const payments = [...union(saved.filter((p) => p.day < cut), came.filter((p) => p.day < cut)), ...came.filter((p) => p.day >= cut)];
  return { payments, covered: cover(covered, { from: start, to: today }), fine: true };
}

/** The days of those that couldn't be read, before and now. They're missing until their days come again, which may be fewer than were asked for. One without a day is, until all of them do. */
export function stillUnread(before: string[], came: string[], { booked, from, complete }: Omit<Fetched, "today">): string[] {
  const first = booked.reduce((min, p) => (p.day < min ? p.day : min), "9999");
  const start = from && from > first ? from : first;
  const kept = before.filter((day) => !complete || (day < start && (day || from !== undefined)));
  return [...without(kept, came, (day) => day), ...came];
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
