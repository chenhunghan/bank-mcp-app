/**
 * Decides when a bank is asked, and fetches. Only when the person gave a
 * consent, pressed a button, or asked their assistant something: never on a
 * schedule. Without the person there, a bank may answer only four times a day,
 * so what was fetched is used for some hours, and every answer says how old it is.
 */
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { type EnableBanking, type Known, type Presence, Refused } from "./bank/client.js";
import { presenceOf, type Visitor } from "./bank/presence.js";
import { readBalances, readPayments } from "./bank/read.js";
import { merge } from "./merge.js";
import type { Place } from "./place.js";
import type { Account, Bank, Item, Job, Store } from "./store.js";
import { Tell } from "./tell.js";
import { addDays, dayOf } from "./units.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const LIMITS = {
  /** What was fetched is good for this long */
  freshMs: 3 * HOUR,
  /** And for this long when the person wants the newest */
  newestMs: 15 * MINUTE,
  /** The same for the button on our page, when the bank is told that the person is there */
  pressMs: MINUTE,
  /** How often an account is fetched in 24 hours without the person being there */
  perDay: 4,
  /** After a failure, before an assistant's question makes it ask again */
  failedMs: 10 * MINUTE,
  /** After the bank said that it's too often: Enable Banking's advice */
  pauseMs: 6 * HOUR,
  /** Long history comes only for about an hour after a consent */
  firstMs: 50 * MINUTE,
  refreshMs: 10 * MINUTE,
  /** Without a new consent, banks go back 90 days */
  backDays: 88,
  /** Banks still change payments that are some days old */
  againDays: 10,
  /** No account has this many pages: something goes round in circles */
  pages: 300,
  /** The person was at our page this lately */
  presentMs: 2 * MINUTE,
  /** How long an answer waits for the bank */
  waitMs: 25_000,
} as const;

export const nobody = "No bank is connected yet. bank_connect gives the person a page where they do it themselves.";

const is = (item: Item) => (i: Item): boolean => i.account === item.account && i.what === item.what;

export class Sync {
  private running: Promise<void> | undefined;
  private visitor: { who: Visitor; until: number } | undefined;
  private stopped = false;

  constructor(
    private store: Store,
    private bank: EnableBanking,
    private place: Place,
    private options: { now?: () => number; waitMs?: number; retryMs?: number } = {},
  ) {}

  private now = (): number => (this.options.now ?? Date.now)();
  stop(): void {
    this.stopped = true;
  }

  /** The application, once it's registered and checked. */
  private known(): Known | undefined {
    const app = this.store.note("app");
    return app?.id ? { ...app, id: app.id } : undefined;
  }

  /** Before an answer: fetches what's too old, and waits for it, but not for ever. `newest`: the person wants what's there right now. */
  async ready(newest = false): Promise<void> {
    if (!this.store.banks().length) throw new Tell(nobody);
    // What's being fetched already needn't be planned, nor waited for until the bank has answered
    if (!this.goesOn()) await this.place.alone(async () => this.plan(newest));
    const done = new AbortController();
    await Promise.race([this.run(), delay(this.options.waitMs ?? LIMITS.waitMs, undefined, { signal: done.signal }).catch(() => undefined)]);
    done.abort();
  }

  /** What has to be fetched for a question, without the person being there */
  private plan(newest: boolean): void {
    const now = this.now();
    if (!this.known() || this.job() || now - (this.store.note("refused") ?? 0) < LIMITS.failedMs) return;
    const items: Item[] = [];
    this.store.whole(() => {
      const banks = new Map(this.store.banks().map((b) => [b.n, b]));
      for (const a of this.store.accounts()) {
        const bank = banks.get(a.bank);
        if (!a.current || !bank?.session || bank.attended || (bank.pausedUntil ?? 0) > now) continue;
        const asked = a.asked.filter((at) => at > now - DAY);
        const oldest = Math.min(a.balancesAt ?? 0, a.paymentsAt ?? 0);
        if (asked.length >= LIMITS.perDay || now - oldest < (newest ? LIMITS.newestMs : LIMITS.freshMs) || (a.failed && now - a.failed.at < LIMITS.failedMs)) continue;
        this.store.changeAccount(a.n, (changed) => void (changed.asked = [...asked, now]));
        items.push(...this.itemsFor(a, false));
      }
      if (!items.length) return;
      // Whoever was at our page a minute ago isn't the one who asks now
      this.visitor = undefined;
      this.save(items);
    });
  }

  private itemsFor(a: Account, first: boolean): Item[] {
    // Or the new pages would be taken for more of the old ones
    this.keep(a.n);
    const today = dayOf(this.now());
    const last = a.covered.at(-1)?.to;
    const back = addDays(today, -LIMITS.backDays);
    const again = last && addDays(last, -LIMITS.againDays);
    const from = first ? {} : { from: again && again > back ? again : back };
    const rest = { pages: 0, tries: 0, until: this.now() + (first ? LIMITS.firstMs : LIMITS.refreshMs) };
    return [
      { account: a.n, what: "balances", ...rest },
      { account: a.n, what: "payments", ...from, ...rest },
    ];
  }
  private save(items: Item[]): void {
    this.store.setNote("job", { id: randomBytes(8).toString("base64url"), until: Math.max(...items.map((i) => i.until ?? 0)), items });
  }
  private late = (job: Job, item: Item): boolean => (item.until ?? job.until) <= this.now();
  /** Whether something is being fetched, from this bank or from any */
  private goesOn(bank?: number): boolean {
    const job = this.store.note("job");
    return job?.items.some((i) => !this.late(job, i) && (bank === undefined || this.store.account(i.account)?.bank === bank)) ?? false;
  }

  /** The button that fetches the newest, with the person at our page. False when there's nothing to do. */
  async begin(n: number, visitor: Visitor): Promise<boolean> {
    this.visitor = { who: visitor, until: this.now() + LIMITS.presentMs };
    // It never starts over what's on its way: that could be the long history, which comes only once
    const begun = this.goesOn(n) || (await this.place.alone(async () => this.store.whole(() => this.goesOn(n) || this.want(n, false))));
    // Not waited for: the page says that it goes on
    if (begun) void this.run().catch(() => undefined);
    return begun;
  }
  /** All history of a bank, which comes only right after a consent. In the step that saves the consent: what's on its way goes by the old one. */
  first(n: number, visitor: Visitor): void {
    this.visitor = { who: visitor, until: this.now() + LIMITS.presentMs };
    this.want(n, true);
  }
  private want(n: number, first: boolean): boolean {
    const now = this.now();
    const there = this.presence(this.store.banks().find((b) => b.n === n));
    const mine = this.store.accounts().filter((a) => a.bank === n && a.current);
    // Without the person's address the bank counts it, so it counts here too
    const some = mine.filter((a) => first || (now - (a.paymentsAt ?? 0) > (there ? LIMITS.pressMs : LIMITS.newestMs) && (there || a.asked.filter((at) => at > now - DAY).length < LIMITS.perDay)));
    if (!there) for (const a of some) this.store.changeAccount(a.n, (c) => void (c.asked = [...c.asked.filter((at) => at > now - DAY), now]));
    if (!some.length) return false;
    const job = this.job();
    // Another bank's go on, and before these: their time is over sooner, and nobody knows how long the key for a next page is good
    const others = job?.items.filter((i) => !some.some((a) => a.n === i.account)).map((i) => ({ until: job.until, ...i })) ?? [];
    // Payments before balances: old ones come only for a while
    this.save([...others, ...some.flatMap((a) => this.itemsFor(a, first))].toSorted((a, b) => Number(a.what === "balances") - Number(b.what === "balances")));
    return true;
  }

  /** Goes on with what has to be fetched, also what another process or an earlier run began. */
  run(): Promise<void> {
    return (this.running ??= this.loop().finally(() => (this.running = undefined)));
  }
  /** Until what's running has ended */
  async going(): Promise<void> {
    await this.running?.catch(() => undefined);
  }
  private async loop(): Promise<void> {
    const { runs } = this.place;
    // Should this run end early, another one goes on
    if (this.store.note("job")) runs?.again(MINUTE);
    for (let asked = 0; !this.stopped && this.store.note("job"); asked++) {
      if (runs && asked >= runs.most) return runs.again(1000);
      const wait = await this.place.alone(() => this.step());
      if (wait) await delay(this.options.retryMs ?? wait);
    }
  }

  /** The job, without what it's too late for. */
  private job(): Job | undefined {
    const job = this.store.note("job");
    if (!job?.items.some((i) => this.late(job, i))) return job;
    this.drop((i) => this.late(job, i));
    return this.store.note("job");
  }
  /** Makes one request, and saves what came. Gives how long to wait before the next. */
  private async step(): Promise<number | undefined> {
    const job = this.job();
    if (!job) return undefined;
    const item = job.items[0];
    if (!item) return void this.store.setNote("job", undefined);
    const account = this.store.account(item.account);
    const bank = account && this.store.banks().find((b) => b.n === account.bank);
    const app = this.known();
    if (!account?.current || !bank?.session || !app) return void this.drop(is(item));
    const there = this.presence(bank);
    /** The person may have disconnected the bank meanwhile: then nothing is saved */
    const still = () => this.store.note("job")?.id === job.id && this.store.account(account.n)?.uid === account.uid;
    const heard = () => this.store.setNote("refused", undefined);
    try {
      if (item.what === "balances") {
        const balances = readBalances(await this.bank.balances(app, account.uid, there));
        this.store.whole(() => {
          if (!still()) return;
          heard();
          this.store.changeAccount(account.n, (a) => {
            a.balances = balances;
            a.balancesAt = this.now();
            delete a.failed;
          });
          this.next(item);
        });
      } else {
        const { key, ...page } = readPayments(await this.bank.transactions(app, account.uid, { from: item.from, longest: item.from === undefined, key: item.key }, there));
        this.store.whole(() => {
          if (!still()) return;
          heard();
          this.store.addPage(account.n, page);
          const goesOn = key !== undefined && key !== item.key && item.pages + 1 < LIMITS.pages;
          if (goesOn) return this.next(item, { ...item, key, pages: item.pages + 1, tries: 0 });
          if (!this.settle(item, key === undefined)) this.fail(account.n, "odd");
          this.next(item);
        });
      }
      return undefined;
    } catch (err) {
      return this.store.whole(() => (still() ? this.failed(err, item, account, bank) : undefined));
    }
  }

  private presence(bank: Bank | undefined): Presence | undefined {
    return bank && this.visitor && this.visitor.until > this.now() ? presenceOf(this.visitor.who, bank.needs) : undefined;
  }
  private settle(item: Pick<Item, "account" | "from">, complete: boolean): boolean {
    const at = this.now();
    return this.store.settle(item.account, at, (saved, { booked }, covered) => merge(saved, covered, { booked, from: item.from, today: dayOf(at), complete }), complete);
  }
  /** What has come of an account's payments is kept, though the rest doesn't come: a bank may not give it again. */
  private keep(account: number): void {
    this.settle({ account, from: undefined }, false);
  }
  /** Takes an item off the job, or puts another one in its place. As the job is now: a bank may have been disconnected meanwhile. */
  private next(item: Item, instead?: Item): void {
    const job = this.store.note("job");
    if (!job) return;
    const items = job.items.flatMap((i) => (is(item)(i) ? (instead ?? []) : i));
    this.store.setNote("job", items.length ? { ...job, items } : undefined);
  }
  /** Gives up on some of the job's items. */
  private drop(which: (item: Item) => boolean): void {
    this.store.whole(() => {
      for (const i of this.store.note("job")?.items.filter(which) ?? []) {
        if (i.what === "payments") this.keep(i.account);
        this.next(i);
      }
    });
  }
  private fail(account: number, why: NonNullable<Account["failed"]>["why"]): void {
    this.store.changeAccount(account, (a) => void (a.failed = { at: this.now(), why }));
  }

  private failed(err: unknown, item: Item, account: Account, bank: Bank): number | undefined {
    const now = this.now();
    const why = err instanceof Refused ? err.why : "odd";
    const ofBank = (i: Item) => this.store.account(i.account)?.bank === bank.n;
    switch (why) {
      case "ended":
        this.store.changeBank(bank.n, (b) => {
          delete b.session;
          b.until = Math.min(b.until, now);
        });
        return void this.drop(ofBank);
      case "app":
        this.store.setNote("refused", now);
        return void this.drop(() => true);
      case "limit": {
        const wait = Math.min(Math.max((err as Refused).waitMs ?? 0, LIMITS.pauseMs), DAY);
        this.store.changeBank(bank.n, (b) => void (b.pausedUntil = now + wait));
        return void this.drop(ofBank);
      }
      case "presence":
        this.store.changeBank(bank.n, (b) => void (b.attended = true));
        return void this.drop(ofBank);
      case "period": {
        const nearer = addDays(dayOf(now), -30);
        if (item.from !== undefined && item.from < nearer) {
          this.keep(account.n);
          return void this.next(item, { ...item, from: nearer, key: undefined, pages: 0, tries: 0 });
        }
        break;
      }
      case "bank":
      case "silent":
        // Reading again does no harm, but only a few times
        if (item.tries < 1) {
          this.next(item, { ...item, tries: item.tries + 1 });
          return 3000;
        }
    }
    this.fail(account.n, why);
    return void this.drop((i) => i.account === account.n);
  }
}
