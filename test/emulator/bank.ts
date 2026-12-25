/**
 * An imitation of Enable Banking and of one bank behind it, built from their
 * public documentation, and from how one real bank's answers were built
 * (payments.ts). Where those leave something open, it does the less helpful
 * thing: new account ids at each consent, an empty page with a key, long
 * history only just after a consent, and four answers a day when nobody says
 * that the person is there.
 */
import { generateKeyPairSync, randomBytes, randomUUID, verify } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { addDays, dayOf } from "../../src/units.js";
import { asTransaction, type FakePayment, SALARY_ACCOUNT, SAVINGS_ACCOUNT, twoYears, waiting } from "./payments.js";

export interface Heard {
  method: string;
  host: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, any>;
  at: number;
}
export interface Reply {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}
interface Application {
  key: string;
  redirect_urls: string[];
  environment: "PRODUCTION" | "SANDBOX";
  active: boolean;
}
export interface FakeAccount {
  hash: string;
  iban: string;
  type: string;
  details: string | null;
  product: string | null;
  usage: "PRIV" | "ORGA";
  currency?: string;
  /** The only bank that has it. Missing: whichever is asked */
  bank?: string;
  /** Whether the person linked it to the application */
  linked: boolean;
  balances: { type: string; amount: string; day?: string | null }[];
  payments: FakePayment[];
}
interface Session {
  id: string;
  bank: string;
  until: string;
  at: number;
  accounts: Map<string, FakeAccount>;
  ended?: "EXPIRED_SESSION" | "REVOKED_SESSION" | "CLOSED_SESSION";
}

const HOUR = 3_600_000;

/** Making one takes a second, so each is made once */
const pairs: { publicKey: string; privateKey: string }[] = [];
export const pair = (n = 0) => (pairs[n] ??= generateKeyPairSync("rsa", { modulusLength: 4096, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } }));
const json = (body: unknown, status = 200): Reply => ({ status, body: JSON.stringify(body) });
const refuse = (error: string, status = 400): Reply => json({ code: status, message: "A text that says something about somebody", error, detail: null }, status);

export class FakeBank {
  heard: Heard[] = [];
  applications = new Map<string, Application>();
  sessions = new Map<string, Session>();
  banks: Record<string, unknown>[] = ["Danske Bank", "Nordea", "OP", "S-Pankki"].map((name) => ({
    name,
    country: "FI",
    logo: `https://example.invalid/${name}`,
    psu_types: ["personal", "business"],
    auth_methods: [],
    maximum_consent_validity: 15_552_000,
    beta: false,
    bic: "XXXXFIHH",
    required_psu_headers: [],
  }));
  accounts: FakeAccount[];
  /** Whether the bank tells about scheduled payments */
  scheduled = true;
  /** Whether it says in words what kind of payment something is, and when it was bought */
  wordy = false;
  /** Payments on a page */
  size = 100;
  /** Answers a day, for each account and kind, without the person */
  perDay = 4;
  /** The bank's own clock, to look at how things are later */
  now = Date.now;
  /** An answer in place of the usual one; "hang up" breaks the connection */
  instead: (heard: Heard) => Reply | "hang up" | undefined | Promise<Reply | "hang up" | undefined> = () => undefined;
  private open = new Map<string, { app: string; bank: string; redirect: string; state: string; until: string }>();
  private codes = new Map<string, { bank: string; until: string; app: string }>();
  private asked: { what: string; at: number }[] = [];
  private server: Server | undefined;
  url = "";

  constructor() {
    const today = dayOf(Date.now());
    this.accounts = [
      { hash: "hash-salary", iban: SALARY_ACCOUNT, type: "CACC", details: "Käyttötili", product: "Danske Käyttötili", usage: "PRIV", linked: true, balances: [{ type: "ITBD", amount: "1834.56", day: today }, { type: "ITAV", amount: "1815.86", day: today }], payments: [...waiting(today), ...twoYears(today)] },
      { hash: "hash-savings", iban: SAVINGS_ACCOUNT, type: "SVGS", details: null, product: "Säästötili", usage: "PRIV", linked: true, balances: [{ type: "ITBD", amount: "7420.00", day: addDays(today, -1) }], payments: twoYears(today).filter((p) => p.account === SAVINGS_ACCOUNT).map((p) => ({ ...p, amount: p.amount.replace("-", ""), who: "TESTI TESTINEN", account: SALARY_ACCOUNT })) },
    ];
  }

  /**
   * What the person does on Enable Banking's page: fills in the form and presses
   * Register. Their page makes the key, and saves this file.
   */
  register(back: string, { active = true, environment = "PRODUCTION" as Application["environment"], key = 0 } = {}): { id: string; name: string; text: string } {
    const { publicKey, privateKey } = pair(key);
    const id = this.registerKey(publicKey, back, { active, environment });
    return { id, name: `${id}.pem`, text: privateKey.trim() };
  }
  /** The other choice on their form: a public key that was made elsewhere */
  registerKey(key: string, back: string, { active = true, environment = "PRODUCTION" as Application["environment"] } = {}): string {
    const id = randomUUID();
    this.applications.set(id, { key, redirect_urls: [back], environment, active });
    return id;
  }

  /** What the person does on the bank's own page. Gives the address that the browser is sent to. */
  allowAt(url: string, how: "yes" | "no" = "yes"): string {
    const id = new URL(url).searchParams.get("sessionid") ?? "";
    const open = this.open.get(id);
    if (!url.startsWith("https://auth.enablebanking.com/ais/start?") || !open) throw new Error(`Not the page of a bank: ${url}`);
    this.open.delete(id);
    const back = new URL(open.redirect);
    back.searchParams.set("state", open.state);
    if (how === "no") {
      back.searchParams.set("error", "access_denied");
      back.searchParams.set("error_description", "Denied data sharing consent");
      return back.href;
    }
    const code = randomUUID();
    this.codes.set(code, { bank: open.bank, until: open.until, app: open.app });
    back.searchParams.set("code", code);
    return back.href;
  }

  /** Answers one request, asked under Enable Banking's own name */
  handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const chunks: Buffer[] = [];
    for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
    const url = new URL(req.url ?? "/", `https://${req.headers.host}`);
    const text = Buffer.concat(chunks).toString();
    const heard: Heard = { method: req.method ?? "", host: url.host, path: url.pathname, query: url.searchParams, headers: req.headers, body: text ? JSON.parse(text) : {}, at: this.now() };
    const reply = await this.answer(heard);
    if (reply === "hang up") return void req.socket.destroy();
    res.writeHead(reply.status ?? 200, { "Content-Type": "application/json", ...reply.headers });
    res.end(reply.body ?? "");
  };

  async answer(heard: Heard): Promise<Reply | "hang up"> {
    this.heard.push(heard);
    return (await this.instead(heard)) ?? this.reply(heard);
  }

  async start(): Promise<this> {
    this.server = createServer(this.handle);
    await new Promise<void>((done) => this.server?.listen(0, "127.0.0.1", done));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  stop(): void {
    this.server?.closeAllConnections();
    this.server?.close();
  }

  /** Keeps back the answers to these requests until the test calls what this returns */
  hold(path: RegExp): () => void {
    const { instead } = this;
    let go = () => {};
    const open = new Promise<void>((done) => (go = done));
    this.instead = async (h) => {
      if (path.test(h.path)) await open;
      return instead(h);
    };
    return go;
  }

  /** As the list of payments begins once all are here. How many there are depends on the day */
  get all(): string {
    return `${this.accounts.flatMap((a) => a.payments).filter((p) => !p.status).length} payments`;
  }

  asks = (path: RegExp, method = "GET"): Heard[] => this.heard.filter((h) => h.method === method && path.test(h.path));

  /** Whether the pass is signed with the key that was registered, and for this */
  private application(h: Heard): [string, Application] | undefined {
    const [head = "", body = "", signature = ""] = String(h.headers.authorization).replace(/^Bearer /, "").split(".");
    const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString() || "{}");
    const [{ alg, kid, typ }, { iss, aud, iat, exp }] = [read(head), read(body)];
    const app = this.applications.get(kid);
    const now = Date.now() / 1000;
    if (!app || alg !== "RS256" || typ !== "JWT" || iss !== "enablebanking.com" || aud !== "api.enablebanking.com" || !(iat <= now && now < exp && exp - iat <= 86_400)) return undefined;
    return verify("sha256", Buffer.from(`${head}.${body}`), app.key, Buffer.from(signature, "base64url")) ? [kid, app] : undefined;
  }

  private reply(h: Heard): Reply {
    if (h.host !== "api.enablebanking.com") return json({}, 404);
    const found = this.application(h);
    if (!found) return refuse("UNAUTHORIZED_ACCESS", 401);
    const [id, app] = found;
    const what = `${h.method} ${h.path}`;
    if (what === "GET /application") return json({ name: "x", description: null, kid: id, environment: app.environment, redirect_urls: app.redirect_urls, active: app.active, countries: ["FI"], services: ["AIS"] });
    if (what === "GET /aspsps") return json({ aspsps: h.query.get("country") === "FI" ? this.banks : [] });
    if (!app.active) return refuse("ACCESS_DENIED", 403);
    if (what === "POST /auth") {
      const { access, aspsp, state, redirect_url, psu_type } = h.body;
      const bank = this.banks.find((b) => b["name"] === aspsp?.name && b["country"] === aspsp?.country);
      if (!bank) return refuse("WRONG_ASPSP_PROVIDED");
      if (!app.redirect_urls.includes(redirect_url)) return refuse("REDIRECT_URI_NOT_ALLOWED");
      const days = (Date.parse(access?.valid_until) - this.now()) / 1000;
      if (!/(Z|[+-]\d{2}:\d{2})$/.test(access?.valid_until) || !(days > 0 && days <= Number(bank["maximum_consent_validity"])) || !state || psu_type !== "personal") return refuse("WRONG_REQUEST_PARAMETERS", 422);
      const open = randomUUID();
      this.open.set(open, { app: id, bank: aspsp.name, redirect: redirect_url, state, until: access.valid_until });
      return json({ url: `https://auth.enablebanking.com/ais/start?sessionid=${open}`, authorization_id: randomUUID(), psu_id_hash: "x" });
    }
    if (what === "POST /sessions") {
      const code = this.codes.get(h.body["code"]);
      this.codes.delete(h.body["code"]);
      if (!code || code.app !== id) return refuse("WRONG_AUTHORIZATION_CODE");
      const session: Session = { id: randomUUID(), bank: code.bank, until: code.until, at: this.now(), accounts: new Map(this.accounts.filter((a) => a.linked && (a.bank ?? code.bank) === code.bank).map((a) => [randomUUID(), a])) };
      this.sessions.set(session.id, session);
      return json({
        session_id: session.id,
        accounts: [...session.accounts].map(([uid, a]) => ({ account_id: { iban: a.iban, other: null }, all_account_ids: [{ identification: a.iban, scheme_name: "IBAN", issuer: null }], account_servicer: { bic_fi: "XXXXFIHH" }, name: "Testi Testinen", details: a.details, usage: a.usage, cash_account_type: a.type, product: a.product, currency: a.currency ?? "EUR", psu_status: "Account Holder", credit_limit: null, uid, identification_hash: a.hash, identification_hashes: [a.hash] })),
        aspsp: { name: code.bank, country: "FI" },
        psu_type: "personal",
        access: { valid_until: code.until, balances: true, transactions: true },
      });
    }
    const ended = /^\/sessions\/([\w-]+)$/.exec(h.path);
    if (ended && h.method === "DELETE") {
      const session = this.sessions.get(ended[1] ?? "");
      if (!session) return refuse("SESSION_DOES_NOT_EXIST", 404);
      if (session.ended) return refuse(session.ended, 401);
      session.ended = "CLOSED_SESSION";
      return json({ message: "OK" });
    }
    const [, uid = "", kind = ""] = /^\/accounts\/([\w-]+)\/(balances|transactions)$/.exec(h.path) ?? [];
    const session = [...this.sessions.values()].find((s) => s.accounts.has(uid));
    const account = session?.accounts.get(uid);
    if (!session || !account || h.method !== "GET") return refuse("ACCOUNT_DOES_NOT_EXIST", 404);
    if (session.ended) return refuse(session.ended, 401);
    if (Date.parse(session.until) < this.now()) return refuse("EXPIRED_SESSION", 401);
    if (!Object.keys(h.headers).some((n) => n.startsWith("psu-")) && !h.query.has("continuation_key")) {
      const same = `${uid} ${kind}`;
      this.asked = this.asked.filter((a) => a.at > this.now() - 24 * HOUR);
      if (this.asked.filter((a) => a.what === same).length >= this.perDay) return refuse("ASPSP_RATE_LIMIT_EXCEEDED", 429);
      this.asked.push({ what: same, at: this.now() });
    }
    if (kind === "balances") return json({ balances: account.balances.map((b) => ({ name: b.type === "ITAV" ? "Available" : "Booked", balance_amount: { currency: account.currency ?? "EUR", amount: b.amount }, balance_type: b.type, last_change_date_time: null, reference_date: b.day ?? null, last_committed_transaction: null })) });

    const oldest = addDays(dayOf(this.now()), this.now() - session.at < HOUR ? -5000 : -90);
    const from = h.query.get("date_from");
    const longest = h.query.get("strategy") === "longest";
    if (!longest && from && from < oldest) return refuse("WRONG_TRANSACTIONS_PERIOD", 422);
    const first = longest || !from ? oldest : from;
    const status = h.query.get("transaction_status");
    const all = account.payments.map((p, n) => asTransaction(p, n, this.wordy)).filter((t) => String(t["value_date"]) >= first && (!status || t["status"] === status) && (this.scheduled || t["status"] !== "SCHD"));
    const at = Number(h.query.get("continuation_key")?.split("-")[1] ?? 0);
    // A page can be empty and still not be the last
    if (h.query.get("continuation_key") === null && all.length > this.size) return json({ transactions: [], continuation_key: `${randomBytes(4).toString("hex")}-0` });
    const more = at + this.size < all.length;
    return json({ transactions: all.slice(at, at + this.size), continuation_key: more ? `${randomBytes(4).toString("hex")}-${at + this.size}` : null });
  }
}
