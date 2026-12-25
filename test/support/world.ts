/** All parts in one process without files or a network, many times faster than those of setup.ts. The bank goes by the same clock. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect } from "vitest";
import { EnableBanking } from "../../src/bank/client.js";
import { NoAnswer, type Send } from "../../src/bank/send.js";
import type { Database, Row } from "../../src/database.js";
import { Keys } from "../../src/keys.js";
import type { Place } from "../../src/place.js";
import { missing } from "../../src/reports.js";
import { Setup } from "../../src/setup.js";
import { Store } from "../../src/store.js";
import { Sync } from "../../src/sync.js";
import { Tell } from "../../src/tell.js";
import { addDays, dayOf } from "../../src/units.js";
import { type FakeAccount, FakeBank, type Heard, type Reply } from "../emulator/bank.js";
import type { FakePayment } from "../emulator/payments.js";
import { AT_PAGE, BACK } from "./setup.js";

const PAYMENTS = /\/transactions$/;
export const [MINE, OTHER] = ["Danske Bank", "OP"];
export const MINUTE = 60_000;
const KEYS = new Keys("k".repeat(40));

/** Payments over a year and a half, newest first, each with a name of its own. A page ends between two that have the same day and amount. */
function payments(name: string, today: string, currency: string): FakePayment[] {
  const days = Array.from({ length: 12 }, (_, i) => addDays(today, -3 - i * 50));
  days.splice(5, 0, days[4]!);
  return days.map((day, i) => ({ day, amount: "-5.00", who: `${name} ${"ABCDEFGHIJKLM"[i]}`, currency }));
}
const account = (bank: string, name: string, hash: string, currency: string, today: string): FakeAccount => ({
  hash, bank, currency, iban: `FI00${hash.toUpperCase().padStart(14, "0")}`, type: "CACC", details: name, product: null, usage: "PRIV", linked: true,
  balances: [{ type: "ITBD", amount: "10.00" }],
  payments: payments(name, today, currency),
});

/** Not in a file, since there are many of them */
function memory(): Database {
  const db = new DatabaseSync(":memory:");
  const run = (sql: string) => db.exec(sql);
  let version = 0;
  return {
    all: (sql, ...values) => db.prepare(sql).all(...values) as Row[],
    run: (sql, ...values) => Number(db.prepare(sql).run(...values).changes),
    whole(work) {
      run("BEGIN");
      try {
        const result = work();
        run("COMMIT");
        return result;
      } catch (err) {
        run("ROLLBACK");
        throw err;
      }
    },
    get version() {
      return version;
    },
    set version(n) {
      version = n;
    },
    scrub: () => undefined,
    close: () => db.close(),
  };
}

/** As on Cloudflare: one at a time, in the order they came */
function queue(): Place["alone"] {
  let last: Promise<unknown> = Promise.resolve();
  return (run) => {
    const next = last.then(run);
    last = next.catch(() => undefined);
    return next;
  };
}

/** Storage as a released version's own code left it, going through a part of this world, and what the bank knew then: test/released */
export interface Released {
  at: number;
  app: { id: string; key: string };
  sessions: { id: string; bank: string; until: string; at: number; accounts: Record<string, string> }[];
  came: Record<string, string[]>;
  rows: Record<string, Row[]>;
}
export const released = (name: string): Released => JSON.parse(readFileSync(join(import.meta.dirname, "../released/0.2.0.json"), "utf8"))[name];

/** A bank, the program with its storage, and what came from the one to the other. The bank has three accounts, two of them at MINE. */
export class World {
  clock: number;
  now = () => this.clock;
  bank = new FakeBank();
  private db = memory();
  /** What came from the bank, while the program was there to hear it: the names of the payments */
  came = new Map<FakeAccount, Set<string>>();
  /** Runs before the answer to a request for payments of the bank that it's about */
  before: (nth: number) => void = () => undefined;
  /** Answers in place of the usual ones, for the next requests for payments of that bank */
  answers: ((h: Heard) => Reply | "hang up" | undefined)[] = [];
  /** What the person and the assistant do meanwhile, and what of that went wrong in the test itself */
  doing = new Set<Promise<unknown>>();
  wrong: unknown[] = [];
  /** How long the next answer takes to be heard: the computer slept, or Cloudflare had stopped the program */
  sleeps = 0;
  watched = false;
  nth = 0;
  at: ReturnType<World["start"]>;

  constructor(released?: Released) {
    this.clock = released?.at ?? Date.now();
    const today = dayOf(this.clock);
    this.bank.now = this.now;
    this.bank.size = 5;
    // 0.2.0 couldn't tell two of one number apart
    this.bank.accounts = [account(MINE, "ARKI", "one", "EUR", today), released ? account(MINE, "SÄÄSTÖ", "two", "EUR", today) : account(MINE, "SÄÄSTÖ", "one", "SEK", today), account(OTHER, "MUU", "one", "EUR", today)];
    this.bank.instead = (h) => {
      if (!this.watched || !PAYMENTS.test(h.path) || this.owner(h.path)?.bank !== MINE) return undefined;
      this.before(this.nth++);
      return this.answers.shift()?.(h);
    };
    if (released) this.load(released);
    this.at = this.start();
  }

  private load({ app, sessions, came, rows }: Released): void {
    const named = (name: string) => this.bank.accounts.find((a) => a.details === name)!;
    this.bank.applications.set(app.id, { key: app.key, redirect_urls: [BACK], environment: "PRODUCTION", active: true });
    for (const s of sessions) this.bank.sessions.set(s.id, { ...s, accounts: new Map(Object.entries(s.accounts).map(([uid, name]) => [uid, named(name)])) });
    for (const [name, payments] of Object.entries(came)) this.came.set(named(name), new Set(payments));
    // It makes the tables
    new Store(this.db, KEYS);
    for (const [table, all] of Object.entries(rows)) {
      for (const row of all) this.db.run(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, ...(Object.values(row) as (string | number)[]));
    }
    this.db.version = 1;
  }

  /** The bank's account that a request is about, or one that's saved here */
  owner(path: string): FakeAccount | undefined {
    const uid = path.split("/")[2] ?? "";
    return [...this.bank.sessions.values()].flatMap((s) => s.accounts.get(uid) ?? [])[0];
  }

  /** The program starts, with what's saved */
  start() {
    const store = new Store(this.db, KEYS);
    const life = { ended: false };
    const send: Send = async (method, url, headers, body) => {
      const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
      const reply = await this.bank.answer({ method, host: url.host, path: url.pathname, query: url.searchParams, headers: lower, body: body ? JSON.parse(body) : {}, at: this.clock });
      this.clock += this.sleeps;
      this.sleeps = 0;
      // It's gone, and hears nothing any more
      if (life.ended) return new Promise(() => undefined);
      if (reply === "hang up") throw new NoAnswer();
      const from = PAYMENTS.test(url.pathname) && this.owner(url.pathname);
      // What the person has disconnected isn't kept, as they asked
      if (from && store.banks().some((b) => b.name === from.bank)) {
        const all: { creditor?: { name: string } }[] = JSON.parse(reply.body ?? "{}").transactions ?? [];
        this.came.set(from, new Set([...(this.came.get(from) ?? []), ...all.map((t) => t.creditor?.name ?? "")]));
      }
      return { status: reply.status ?? 200, type: "application/json", retryAfter: undefined, body: reply.body ?? "" };
    };
    const place: Place = { here: "", knowsVisitor: true, send, alone: queue() };
    const api = new EnableBanking(send);
    const sync = new Sync(store, api, place, { now: this.now, retryMs: 0 });
    const setup = new Setup(store, api, sync, place, this.now);
    return { store, sync, setup, life };
  }

  async register(): Promise<void> {
    const { name, text } = this.bank.register(BACK);
    expect(await this.at.setup.take(text, name, BACK)).toBe("active");
  }
  async connect(name = MINE): Promise<string> {
    const { setup } = this.at;
    await setup.start(name, "en", AT_PAGE);
    const url = setup.waiting()?.url;
    return url ? setup.finish(new URL(this.bank.allowAt(url)).searchParams, AT_PAGE) : "not started";
  }
  n = (name: string): number => this.at.store.banks().find((b) => b.name === name)?.n ?? 0;

  does(what: unknown): void {
    if (!(what instanceof Promise)) return;
    // Without a key or a bank there's nothing to do, and the person is told so
    const done = what.catch((err: unknown) => void (err instanceof Tell || this.wrong.push(err))).finally(() => this.doing.delete(done));
    this.doing.add(done);
  }
  /** Until nothing is on its way any more */
  async rest(): Promise<void> {
    // By the clock: reading a key takes real time, and more of it on a busy computer
    for (const end = Date.now() + 20_000; this.doing.size || this.at.store.note("job"); ) {
      if (Date.now() > end) throw new Error("It never ends");
      void this.at.sync.run();
      await new Promise((turn) => setImmediate(turn));
    }
    expect(this.wrong).toEqual([]);
  }
  async ask(): Promise<void> {
    if (this.at.store.banks().length) await this.at.sync.ready();
  }

  check(when: string): void {
    const { store } = this.at;
    const today = dayOf(this.clock);
    const found = new Set<FakeAccount>();
    for (const a of store.accounts()) {
      const real = this.owner(`//${a.uid}`)!;
      found.add(real);
      const saved = store.payments(a.n);
      const names = saved.map((p) => p.who);
      const its = real.payments.map((p) => p.who);
      const what = `${when}, ${a.label} #${a.n}`;
      expect(names.length, `${what}: twice`).toBe(new Set(names).size);
      expect(names.filter((n) => !its.includes(n)), `${what}: another account's`).toEqual([]);
      expect([...(this.came.get(real) ?? [])].filter((n) => !names.includes(n)), `${what}: came, and isn't there`).toEqual([]);
      // Whatever is said to be here is
      const lacks = real.payments.filter((p) => !names.includes(p.who!));
      expect(lacks.filter((p) => a.covered.some((c) => c.from <= p.day && p.day <= c.to)), `${what}: said to be there`).toEqual([]);
      if (missing([a], undefined, today, false).some((t) => t.includes("gave none before"))) expect(lacks.filter((p) => p.day < a.covered[0]!.from), `${what}: said not to exist`).toEqual([]);
    }
    for (const [real, names] of this.came) if (names.size && store.banks().some((b) => b.name === real.bank)) expect(found, `${when}: an account that isn't there`).toContain(real);
  }
}
