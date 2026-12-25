/**
 * What's kept, in one SQLite database (database.ts). Everything about the person
 * is sealed, each piece for its own place. What someone without the key can see:
 * how many accounts there are, which months have payments, and about how many.
 */
import type { App } from "./bank/app.js";
import type { Why } from "./bank/client.js";
import type { Balance, PageOfPayments, Payment } from "./bank/read.js";
import type { Database, Row } from "./database.js";
import type { Keys } from "./keys.js";
import { merge, stillUnread, union } from "./merge.js";
import { dayOf } from "./units.js";

/** A bank that the person gave a consent for */
export interface Bank {
  n: number;
  name: string;
  /** Enable Banking's id of the consent. Missing once it has ended */
  session?: string;
  /** When it ends, or ended */
  until: number;
  /** Headers it needs when it's told that the person is there */
  needs: string[];
  /** Asked too often: left alone until then */
  pausedUntil?: number;
  /** It has answered only while the person was there */
  attended?: boolean;
  /** Whether it has ever given a scheduled payment */
  scheduled?: boolean;
}

export interface Period {
  from: string;
  to: string;
}

export interface Account {
  n: number;
  bank: number;
  hash: string;
  uid: string;
  label: string;
  kind: string;
  iban?: string | undefined;
  currency?: string | undefined;
  /** Whether the newest consent has it */
  current: boolean;
  balances: Balance[];
  balancesAt?: number;
  /** Pending and scheduled ones, as they were at `paymentsAt` */
  waiting: Payment[];
  paymentsAt?: number;
  /** The days whose payments are all here, as far as the bank gave them. Oldest first, never touching */
  covered: Period[];
  /** The long history, which comes only right after a consent, isn't all here */
  cutOff?: true;
  /** The days of payments that couldn't be read, so that they aren't here. "" when that can't be read either */
  unread: string[];
  /** When it was fetched without the person being there, in the last 24 hours */
  asked: number[];
  /** Why the last fetch failed */
  failed?: { at: number; why: Why | "odd" };
}

/** One thing to fetch. */
export interface Item {
  account: number;
  what: "balances" | "payments";
  /** Payments since this day; missing: as far back as the bank gives */
  from?: string;
  key?: string;
  pages: number;
  tries: number;
  /** Too late for it after this. Missing in those from up to 0.2.0: then the job's */
  until?: number;
}
/** What's being fetched now. It's saved, so that it can go on after a stop. */
export interface Job {
  id: string;
  /** When it's too late for all of it */
  until: number;
  items: Item[];
}

/** A consent that the person is giving at the bank's page now */
export interface Open {
  bank: string;
  needs: string[];
  state: string;
  url: string;
  /** When the consent should end */
  ends: number;
  /** Until when the bank's page may come back */
  until: number;
  /** Whether something came back. It's good once, so it's noted before it's sent on */
  used?: true;
  outcome?: string;
  /** Enable Banking didn't confirm that the consent which this one replaces has ended */
  left?: true;
}

interface Notes {
  app: App;
  open: Open;
  job: Job;
  /** Enable Banking didn't accept the application, and when */
  refused: number;
  /** Goes when everything is deleted, or begun anew. What was on its way then isn't saved: setup.ts */
  round: string;
  /** Consents that Enable Banking hasn't said to have ended. Written before it's asked, as everything may be deleted meanwhile */
  unended: string[];
  /** Tries whose code was sent, and whose consent isn't known yet, or never will be: no answer came, or the program stopped */
  trying: string[];
}

/** Up to 0.2.0 it was only how many there are */
const unreadOf = ({ unread }: { unread: string[] | number }): string[] => (Array.isArray(unread) ? unread : Array<string>(Number(unread) || 0).fill(""));
const month = (day: string): string => day.slice(0, 7);

/** Which account each of a new consent's was before. By its number and currency too, as another one's history could take the place of the saved one. */
function knownAgain<F extends Pick<Account, "hash" | "iban" | "currency">>(known: Account[], found: F[]): Map<F, Account> {
  const again = new Map<F, Account>();
  const exact = (a: Account, f: F) => a.hash === f.hash && a.iban === f.iban && a.currency === f.currency;
  // A bank may leave out the one or the other
  const fits = (a: Account, f: F) => a.hash === f.hash && (["iban", "currency"] as const).every((key) => !a[key] || !f[key] || a[key] === f[key]);
  for (const alike of [exact, fits]) {
    const [accounts, others] = [known.filter((a) => ![...again.values()].includes(a)), found.filter((f) => !again.has(f))];
    for (const f of others) {
      const [a, ...more] = accounts.filter((a) => alike(a, f));
      if (a && !more.length && others.filter((o) => alike(a, o)).length === 1) again.set(f, a);
    }
  }
  return again;
}

export class Store {
  constructor(
    private db: Database,
    private keys: Keys,
  ) {
    db.run("CREATE TABLE IF NOT EXISTS notes (key TEXT PRIMARY KEY, sealed TEXT NOT NULL) WITHOUT ROWID");
    db.run("CREATE TABLE IF NOT EXISTS banks (n INTEGER PRIMARY KEY, sealed TEXT NOT NULL)");
    db.run("CREATE TABLE IF NOT EXISTS accounts (n INTEGER PRIMARY KEY, sealed TEXT NOT NULL)");
    db.run("CREATE TABLE IF NOT EXISTS months (account INTEGER NOT NULL, month TEXT NOT NULL, sealed TEXT NOT NULL, PRIMARY KEY (account, month)) WITHOUT ROWID");
    db.run("CREATE TABLE IF NOT EXISTS pages (n INTEGER PRIMARY KEY, account INTEGER NOT NULL, sealed TEXT NOT NULL)");
    if (db.version < 2) this.whole(() => this.from1());
  }
  /** Up to 0.2.0 nothing said when a long history had broken off, and pages could be left where nothing looked for them again. */
  private from1(): void {
    const fetched = this.note("job")?.items.flatMap((i) => (i.what === "payments" ? i.account : [])) ?? [];
    for (const { n } of this.accounts()) {
      if (!fetched.includes(n)) this.settle(n, 0, false);
      const oldest = this.payments(n)[0]?.day;
      this.changeAccount(n, (a) => {
        // A whole one begins with a payment
        if (!a.covered[0] || (oldest && oldest !== a.covered[0].from)) a.cutOff = true;
      });
    }
    // Nor was it noted that a consent may have come that never got here
    const open = this.note("open");
    if (open?.used && (!open.outcome || open.outcome === "silent" || open.outcome === "failed")) this.setNote("trying", [open.state]);
    this.db.version = 2;
  }

  close(): void {
    this.db.close();
  }
  /** All of it, or nothing. One inside another belongs to the outer one. */
  whole<T>(work: () => T): T {
    if (this.inside) return work();
    this.inside = true;
    try {
      return this.db.whole(work);
    } finally {
      this.inside = false;
    }
  }
  private inside = false;

  private seal = (place: string, value: unknown): string => this.keys.box(place).seal(JSON.stringify(value));
  /** Undefined when it was sealed with another key: then it's as good as gone. */
  private open<T>(place: string, row: Row | undefined): T | undefined {
    const text = row && this.keys.box(place).open(String(row["sealed"]));
    return text === undefined ? undefined : (JSON.parse(text) as T);
  }

  note<K extends keyof Notes>(key: K): Notes[K] | undefined {
    return this.open<Notes[K]>(`note ${key}`, this.db.all("SELECT sealed FROM notes WHERE key = ?", key)[0]);
  }
  setNote<K extends keyof Notes>(key: K, value: Notes[K] | undefined): void {
    if (value === undefined) this.db.run("DELETE FROM notes WHERE key = ?", key);
    else this.db.run("INSERT OR REPLACE INTO notes VALUES (?, ?)", key, this.seal(`note ${key}`, value));
  }

  // Banks and accounts

  private list<T extends { n: number }>(table: "banks" | "accounts"): T[] {
    return this.db.all(`SELECT n, sealed FROM ${table} ORDER BY n`).flatMap((row) => this.open<T>(`${table} ${String(row["n"])}`, row) ?? []);
  }
  private save<T extends Bank | Account>(table: T extends Bank ? "banks" : "accounts", value: T): void {
    this.db.run(`INSERT OR REPLACE INTO ${table} VALUES (?, ?)`, value.n, this.seal(`${table} ${value.n}`, value));
  }
  private next = (table: "banks" | "accounts"): number => Number(this.db.all(`SELECT coalesce(max(n), 0) + 1 AS n FROM ${table}`)[0]?.["n"]);

  banks = (): Bank[] => this.list("banks");
  accounts = (): Account[] => this.list<Account>("accounts").map((a) => ({ ...a, unread: unreadOf(a) }));
  account = (n: number): Account | undefined => this.accounts().find((a) => a.n === n);

  /** Changes what's there now, and nothing when it's gone. */
  changeBank(n: number, change: (bank: Bank) => void): void {
    this.whole(() => {
      const bank = this.banks().find((b) => b.n === n);
      if (!bank) return;
      change(bank);
      this.save("banks", bank);
    });
  }
  changeAccount(n: number, change: (account: Account) => void): void {
    this.whole(() => {
      const account = this.account(n);
      if (!account) return;
      change(account);
      this.save("accounts", account);
    });
  }

  /**
   * Saves a new consent. An account that was there before is known again, and keeps
   * its history; one that the new consent leaves out keeps what was saved.
   * Gives the bank's number, and the consent that this one replaces.
   */
  connected(bank: Omit<Bank, "n" | "session"> & { session: string }, found: Pick<Account, "hash" | "uid" | "label" | "kind" | "iban" | "currency">[]): { n: number; before: string | undefined } {
    return this.whole(() => {
      const old = this.banks().find((b) => b.name === bank.name);
      const n = old?.n ?? this.next("banks");
      this.save("banks", { ...(old?.scheduled && { scheduled: true }), ...bank, n });
      const known = this.accounts().filter((a) => a.bank === n);
      for (const a of known) this.save("accounts", { ...a, current: false });
      const again = knownAgain(known, found);
      for (const f of found) {
        const before = again.get(f);
        const fresh: Omit<Account, keyof typeof f | "current"> = { n: this.next("accounts"), bank: n, balances: [], waiting: [], covered: [], cutOff: true, unread: [], asked: [] };
        const { failed: _, ...rest } = before ?? { ...fresh, failed: undefined };
        // What a bank leaves out this time still tells this account from another
        this.save("accounts", { ...rest, ...f, iban: f.iban ?? before?.iban, currency: f.currency ?? before?.currency, current: true });
      }
      return { n, before: old?.session };
    });
  }

  /** Forgets one bank and everything from it, also a new consent that's just coming. `first` runs in the same step, before that: another process could change something in between. */
  forgetBank<T>(n: number, name: string | undefined, first: (bank: Bank) => T): T | undefined {
    const result = this.whole(() => {
      const bank = this.banks().find((b) => b.n === n);
      if (!bank || (name !== undefined && bank.name !== name)) return undefined;
      const result = first(bank);
      const open = this.note("open");
      // One that the person is still giving at the bank's page is meant for later
      if (open?.used && bank.name === open.bank) this.setNote("open", undefined);
      const gone = this.accounts().filter((a) => a.bank === n);
      for (const a of gone) {
        for (const [table, column] of [["accounts", "n"], ["months", "account"], ["pages", "account"]]) this.db.run(`DELETE FROM ${table} WHERE ${column} = ?`, a.n);
      }
      this.db.run("DELETE FROM banks WHERE n = ?", n);
      const job = this.note("job");
      const items = job?.items.filter((i) => !gone.some((a) => a.n === i.account)) ?? [];
      this.setNote("job", job && items.length ? { ...job, items } : undefined);
      return result;
    });
    this.db.scrub();
    return result;
  }
  forgetAll<T>(first: () => T): T {
    const result = this.whole(() => {
      const result = first();
      for (const table of ["notes", "banks", "accounts", "months", "pages"]) this.db.run(`DELETE FROM ${table}`);
      return result;
    });
    this.db.scrub();
    return result;
  }

  // Payments

  /** The booked ones of an account, oldest first. Both days included. */
  payments(account: number, from = "", to = "9999"): Payment[] {
    return this.db
      .all("SELECT month, sealed FROM months WHERE account = ? AND month >= ? AND month <= ? ORDER BY month", account, month(from), month(to))
      .flatMap((row) => this.open<Payment[]>(`month ${account} ${String(row["month"])}`, row) ?? [])
      .filter((p) => p.day >= from && p.day <= to);
  }
  private savePayments(account: number, all: Payment[]): void {
    this.db.run("DELETE FROM months WHERE account = ?", account);
    const months = new Map<string, Payment[]>();
    for (const p of all.toSorted((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))) months.set(month(p.day), [...(months.get(month(p.day)) ?? []), p]);
    for (const [name, payments] of months) this.db.run("INSERT INTO months VALUES (?, ?, ?)", account, name, this.seal(`month ${account} ${name}`, payments));
  }

  /** Pages of a fetch that isn't finished yet */
  addPage(account: number, page: Omit<PageOfPayments, "key">): void {
    this.db.run("INSERT INTO pages (account, sealed) VALUES (?, ?)", account, this.seal(`page ${account}`, page));
  }

  /**
   * Puts the fetched pages in their place (merge.ts), and says whether all is well.
   * `from`: the first day that was asked for, missing for the long history. Nothing
   * else takes a page away, but for the person: a bank may give it only once.
   */
  settle(account: number, at: number, complete: boolean, from?: string): boolean {
    return this.whole(() => {
      const pages = this.db.all("SELECT sealed FROM pages WHERE account = ? ORDER BY n", account).flatMap((row) => this.open<Omit<PageOfPayments, "key">>(`page ${account}`, row) ?? []);
      if (!complete && !pages.length) return true;
      this.db.run("DELETE FROM pages WHERE account = ?", account);
      const now = this.account(account);
      if (!now) return true;
      const came = { booked: pages.flatMap((p) => p.booked), waiting: pages.flatMap((p) => p.waiting), unread: pages.flatMap(unreadOf) };
      const fetched = { booked: came.booked, from, today: dayOf(at), complete };
      const { payments, covered, fine } = merge(this.payments(account), now.covered, fetched);
      this.savePayments(account, payments);
      this.changeAccount(account, (a) => {
        if (complete && fine) {
          // Some that an earlier one brought are older than this one goes, or there were some after all
          if (from === undefined ? payments.some((p) => p.day < (covered[0]?.from ?? "")) : !a.covered.length && came.booked.length > 0) a.cutOff = true;
          else if (from === undefined) delete a.cutOff;
        }
        a.covered = covered;
        a.unread = stillUnread(a.unread, came.unread, { ...fetched, complete: complete && fine });
        if (!complete) a.waiting = union(a.waiting, came.waiting);
        if (!complete || !fine) return;
        a.waiting = came.waiting;
        a.paymentsAt = at;
      });
      if (came.waiting.some((p) => p.status === "SCHD")) this.changeBank(now.bank, (b) => void (b.scheduled = true));
      return fine;
    });
  }
}
