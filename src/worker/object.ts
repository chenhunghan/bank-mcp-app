/**
 * The one object that does everything: it keeps the bank data and the keys,
 * asks Enable Banking one thing at a time, and answers the assistants. There's
 * one named "owner", and a second one, "keyring", that only keeps the key.
 */
import { DurableObject } from "cloudflare:workers";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { EnableBanking } from "../bank/client.js";
import type { Visitor } from "../bank/presence.js";
import type { Database } from "../database.js";
import type { Language } from "../html.js";
import { bankPages } from "../pages.js";
import type { Place } from "../place.js";
import { createServer } from "../server.js";
import { Setup } from "../setup.js";
import { Store } from "../store.js";
import { Sync } from "../sync.js";
import { type Env, keysOf, newKey } from "./env.js";
import { fetchOnce } from "./fetch-once.js";
import { type Connecting, Vault } from "./vault.js";
import { WORDS } from "./words.js";

/** Which assistant asks, added by index.ts once the sign-in was checked */
export const GRANT = "X-Connected";

/** The free plan allows 50 requests a run */
const MOST_REQUESTS = 40;

/** The SDK's own logger writes to the console */
const QUIET = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };

export function databaseOf(storage: DurableObjectStorage): Database {
  const all: Database["all"] = (sql, ...values) => storage.sql.exec(sql, ...values).toArray();
  all("CREATE TABLE IF NOT EXISTS version (one INTEGER PRIMARY KEY CHECK (one = 1), n INTEGER NOT NULL)");
  return {
    all,
    run(sql, ...values) {
      all(sql, ...values);
      return Number(all("SELECT changes() AS n")[0]?.["n"]);
    },
    whole: (work) => storage.transactionSync(work),
    get version() {
      return Number(all("SELECT n FROM version")[0]?.["n"] ?? 0);
    },
    set version(n) {
      all("INSERT OR REPLACE INTO version VALUES (1, ?)", n);
    },
    // Cloudflare keeps what was deleted for up to 30 days, to be able to restore it. Nothing here can shorten that
    scrub: () => undefined,
    close: () => undefined,
  };
}

/** One at a time, in the order they came. */
function queue(): Place["alone"] {
  let last: Promise<unknown> = Promise.resolve();
  return (run) => {
    const next = last.then(run);
    last = next.catch(() => undefined);
    return next;
  };
}

/** What a page of the person's asks for, as it can be passed between Worker and object */
export interface Asked {
  origin: string;
  path: string;
  query: string;
  form: string | undefined;
  language: Language;
  visitor: Visitor;
  /** Whether an assistant is connected */
  assistant: boolean;
}

interface Parts {
  store: Store;
  vault: Vault;
  sync: Sync;
  setup: Setup;
  place: Place;
}

export class BankServer extends DurableObject<Env> {
  private parts: Promise<Parts> | undefined;

  /** Only asked of the object "keyring". */
  madeKey(): string {
    const database = databaseOf(this.ctx.storage);
    database.run("CREATE TABLE IF NOT EXISTS made (one INTEGER PRIMARY KEY CHECK (one = 1), key TEXT NOT NULL)");
    database.run("INSERT OR IGNORE INTO made VALUES (1, ?)", newKey());
    return String(database.all("SELECT key FROM made")[0]?.["key"]);
  }

  private open(): Promise<Parts> {
    this.parts ??= keysOf(this.env).then((keys) => {
      const database = databaseOf(this.ctx.storage);
      const store = new Store(database, keys);
      const again = (ms: number) => void this.ctx.storage.setAlarm(Date.now() + ms);
      const place: Place = { here: "on this server", knowsVisitor: true, send: fetchOnce, alone: queue(), runs: { most: MOST_REQUESTS, again } };
      const bank = new EnableBanking(place.send);
      const sync = new Sync(store, bank, place);
      return { store, vault: new Vault(database, keys, this.env.OWNER_PIN), sync, setup: new Setup(store, bank, sync, place), place };
    });
    this.parts.catch(() => (this.parts = undefined));
    return this.parts;
  }

  /** What was begun is finished, also when the one who asked has gone. */
  private finish<T>(work: Promise<T>): Promise<T> {
    this.ctx.waitUntil(work.catch(() => undefined));
    return work;
  }

  /** An assistant's request, already checked by index.ts. */
  override async fetch(request: Request): Promise<Response> {
    const { vault, sync, ...parts } = await this.open();
    if (vault.isDisconnected(request.headers.get(GRANT) ?? "")) return new Response(null, { status: 401 });
    const { origin } = new URL(request.url);
    const wayIn = {
      does: "Gives the address of a page on this server, where the person connects their bank themselves.",
      reads: true,
      tell: async () => `The person has to open their server's address: ${origin}\n${parts.store.banks().length ? "There they choose Settings, enter their server's PIN, and choose Bank." : "They enter their server's PIN there, and it leads them on."}`,
    };
    const answer = await this.finish(createMcpHandler(() => createServer({ ...parts, sync, wayIn }), { logger: QUIET }).fetch(request));
    this.ctx.waitUntil(sync.going());
    return answer;
  }

  /** Goes on with a fetch that the person or their question began, when it was too much for one run. Nothing else sets an alarm. */
  override async alarm(): Promise<void> {
    await (await this.open()).sync.run();
  }

  /** One of the bank's pages (pages.ts). settings.ts has checked the PIN, and that a form is from here. */
  async bankPage({ origin, path, query, form, language, visitor, assistant }: Asked): Promise<Response> {
    const { setup, store, sync } = await this.open();
    const answer = await this.finish(
      bankPages(setup, store, {
        path,
        query: new URLSearchParams(query),
        form: form === undefined ? undefined : new URLSearchParams(form),
        language,
        visitor,
        to: (below, more = {}) => {
          const search = new URLSearchParams(more).toString();
          return `/bank${below && `/${below}`}${search && `?${search}`}`;
        },
        back: `${origin}/bank/back`,
        returns: true,
        home: { settings: "/settings", assistants: assistant ? undefined : "/", deletedMore: WORDS[language].deletedMore },
      }),
    );
    // What a page began goes on after it
    this.ctx.waitUntil(sync.going());
    return answer;
  }

  // For the other pages

  async checkPin(typed: string, address: string) {
    return (await this.open()).vault.checkPin(typed, address);
  }
  async allow(...limits: Parameters<Vault["allow"]>) {
    return (await this.open()).vault.allow(...limits);
  }
  async settingsRound() {
    return (await this.open()).vault.settingsRound();
  }
  async closeSettings() {
    (await this.open()).vault.closeSettings();
  }
  async connecting(what: Connecting) {
    return (await this.open()).vault.connecting(what);
  }
  async connection(id: string, browser: string) {
    return (await this.open()).vault.connection(id, browser);
  }
  async connected(id: string) {
    return (await this.open()).vault.connected(id);
  }
  async disconnect(grant: string) {
    (await this.open()).vault.disconnect(grant);
  }
  async areDisconnected(grants: string[]) {
    const { vault } = await this.open();
    return grants.map(vault.isDisconnected);
  }
  /** The connected banks' names, and whether each still answers. */
  async banks(): Promise<{ name: string; ended: boolean }[]> {
    return (await this.open()).store.banks().map((b) => ({ name: b.name, ended: !b.session }));
  }
}
