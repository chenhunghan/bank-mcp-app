/**
 * The only code that asks Enable Banking for something. Everything it can do is
 * in this file: it reads accounts, balances and transactions, and starts and
 * ends consents. There's nothing here that could pay.
 */
import packageJson from "../../package.json" with { type: "json" };
import { Tell, Unexpected } from "../tell.js";
import { type App, Passes } from "./app.js";
import { type Method, NoAnswer, type Send } from "./send.js";

const API = "https://api.enablebanking.com";
/** Says what this is. Nobody's name is in it */
export const USER_AGENT = `${packageJson.name}/${packageJson.version}`;

/**
 * What went wrong, for deciding what to do next:
 * - `app`: the application or its key isn't accepted
 * - `ended`: the consent has ended
 * - `limit`: asked too often
 * - `presence`: the bank answers only while the person is at a page of ours
 * - `confirm`: the bank wants the person to do something first
 * - `period`: the bank doesn't go that far back
 * - `unlinked`: no account is linked to the application
 * - `code`: what the bank's page gave is used, wrong or too old
 * - `address`: the return address isn't registered
 * - `name`: no such bank any more
 * - `bank`: the bank failed; `silent`: no answer came
 */
export type Why = "app" | "ended" | "limit" | "presence" | "confirm" | "period" | "unlinked" | "code" | "address" | "name" | "bank" | "silent";

const WHY: Record<string, Why> = {
  EXPIRED_SESSION: "ended",
  REVOKED_SESSION: "ended",
  CLOSED_SESSION: "ended",
  SESSION_DOES_NOT_EXIST: "ended",
  WRONG_SESSION_STATUS: "ended",
  ASPSP_RATE_LIMIT_EXCEEDED: "limit",
  PSU_HEADER_NOT_PROVIDED: "presence",
  ASPSP_PSU_ACTION_REQUIRED: "confirm",
  WRONG_TRANSACTIONS_PERIOD: "period",
  NO_ACCOUNTS_ADDED: "unlinked",
  WRONG_AUTHORIZATION_CODE: "code",
  EXPIRED_AUTHORIZATION_CODE: "code",
  ALREADY_AUTHORIZED: "code",
  REDIRECT_URI_NOT_ALLOWED: "address",
  WRONG_ASPSP_PROVIDED: "name",
  ASPSP_ERROR: "bank",
  ASPSP_TIMEOUT: "bank",
  ASPSP_ACCOUNT_NOT_ACCESSIBLE: "bank",
  ACCOUNT_DOES_NOT_EXIST: "bank",
  ACCESS_DENIED: "app",
  AUTHORIZATION_NOT_PROVIDED: "app",
  UNAUTHORIZED_ACCESS: "app",
  WRONG_CREDENTIALS_PROVIDED: "app",
};

const SAID: Record<Why, string> = {
  app: "Enable Banking doesn't accept this program's key any more. The person can look at their application there, or start over with bank_connect.",
  ended: "The bank's consent has ended. The person can give a new one with bank_connect.",
  limit: "The bank has been asked too often. Try again in some hours.",
  presence: "This bank answers only while the person is there. They can press “Fetch the newest now” on the page that bank_connect gives.",
  confirm: "The bank wants the person to confirm something. Giving the consent again with bank_connect does that.",
  period: "The bank doesn't give payments from that far back.",
  unlinked: "No bank account is linked to the person's application at Enable Banking.",
  code: "What the bank's page gave was used already, or is too old.",
  address: "The return address isn't registered at Enable Banking.",
  name: "Enable Banking doesn't have a bank with that name any more.",
  bank: "The bank couldn't answer. Try again later.",
  silent: "No answer came from Enable Banking. Try again in a few minutes.",
};

export class Refused extends Tell {
  constructor(
    readonly why: Why,
    /** How long it asked to wait */
    readonly waitMs?: number,
  ) {
    super(SAID[why]);
  }
}

export type Json = Record<string, unknown>;
export const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** Headers that tell the bank that the person is there now (presence.ts) */
export type Presence = Record<string, string>;
export type Known = App & { id: string };

export interface Heard {
  what: string;
  status: number;
  error: string | undefined;
  body: unknown;
}

export class EnableBanking {
  private passes = new Passes();

  constructor(
    private send: Send,
    /** For the probe */
    private heard?: (answer: Heard) => void,
  ) {}

  private async ask(app: Known, what: string, method: Method, path: string, o: { query?: Record<string, string | undefined>; body?: Json; presence?: Presence | undefined } = {}): Promise<Json> {
    const url = new URL(API + path);
    for (const [name, value] of Object.entries(o.query ?? {})) if (value !== undefined) url.searchParams.set(name, value);
    const headers = {
      ...o.presence,
      Accept: "application/json",
      Authorization: `Bearer ${await this.passes.for(app)}`,
      "User-Agent": USER_AGENT,
      ...(o.body && { "Content-Type": "application/json" }),
    };
    const answer = await this.send(method, url, headers, o.body && JSON.stringify(o.body)).catch((err: unknown) => {
      throw err instanceof NoAnswer ? new Refused("silent") : err;
    });
    let body: unknown;
    try {
      body = JSON.parse(answer.body);
    } catch {
      body = undefined;
    }
    const said = isObject(body) && typeof body["error"] === "string" && /^[A-Z][A-Z_]{2,60}$/.test(body["error"]) ? body["error"] : undefined;
    this.heard?.({ what, status: answer.status, error: said, body });
    // Their docs: go by the name of the error, not by the status
    if (answer.status >= 200 && answer.status < 300 && isObject(body) && !said) return body;
    const { status } = answer;
    // A web page isn't Enable Banking's answer: something before it stopped the question
    const why = WHY[said ?? ""] ?? (status === 401 || status === 403 ? (isObject(body) ? "app" : "bank") : status === 429 ? "limit" : status >= 500 ? "bank" : undefined);
    const wait = Number(answer.retryAfter);
    if (why) throw new Refused(why, wait > 0 ? wait * 1000 : undefined);
    throw new Unexpected(`status ${status}${said ? `, ${said}` : isObject(body) ? "" : ", not JSON"}`);
  }

  application = (app: Known) => this.ask(app, "application", "GET", "/application");

  banks = (app: Known, country: string) => this.ask(app, "banks", "GET", "/aspsps", { query: { country, psu_type: "personal", service: "AIS" } });

  /** Asks for the address of the bank's page. `until`: when the consent should end. */
  authorize = (app: Known, o: { bank: string; country: string; state: string; until: string; language: string; presence?: Presence | undefined }) =>
    this.ask(app, "start of a consent", "POST", "/auth", {
      body: {
        access: { valid_until: o.until, balances: true, transactions: true },
        aspsp: { name: o.bank, country: o.country },
        state: o.state,
        redirect_url: app.back,
        psu_type: "personal",
        language: o.language,
      },
      presence: o.presence,
    });

  /** Trades what the bank's page gave for the consent itself. It works once. */
  session = (app: Known, code: string, presence?: Presence) => this.ask(app, "consent", "POST", "/sessions", { body: { code }, presence });

  end = (app: Known, session: string) => this.ask(app, "end of a consent", "DELETE", `/sessions/${encodeURIComponent(session)}`);

  balances = (app: Known, account: string, presence?: Presence) => this.ask(app, "balances", "GET", `/accounts/${encodeURIComponent(account)}/balances`, { presence });

  transactions = (app: Known, account: string, o: { from?: string | undefined; to?: string; longest?: boolean; status?: string; key?: string | undefined }, presence?: Presence) =>
    this.ask(app, "transactions", "GET", `/accounts/${encodeURIComponent(account)}/transactions`, {
      query: { date_from: o.from, date_to: o.to, strategy: o.longest ? "longest" : undefined, transaction_status: o.status, continuation_key: o.key },
      presence,
    });
}
