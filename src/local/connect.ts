/**
 * The pages (pages.ts) on a person's own computer: at an address that only this
 * computer reaches, with a secret in it that only this program and the browser
 * it opened know. The bank's page can't come back here, since it needs HTTPS: it
 * sends the person to an address that nothing answers, and they paste it here.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { languageOf, page } from "../html.js";
import { same } from "../keys.js";
import { bankPages } from "../pages.js";
import type { WayIn } from "../server.js";
import type { Setup } from "../setup.js";
import type { Store } from "../store.js";
import { BANK_WORDS } from "../words.js";
import { type Ask, serve } from "./web.js";

/** Nothing listens there. It's registered at Enable Banking, so it never changes */
export const RETURN_ADDRESS = "https://localhost:52871/bank/back";
/** Registering takes a while, and the pages stay open as long as they're used */
const OPEN_MS = 60 * 60_000;

/** Shows an address in the person's usual browser. */
export function openInBrowser(url: string): void {
  const [command = "", ...args] = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : ["xdg-open", url];
  spawn(command, args, { stdio: "ignore", detached: true })
    // The answer names the address too, for when this doesn't work
    .once("error", () => undefined)
    .unref();
}

export class Connect implements WayIn {
  readonly does = "Opens a page in the browser on this computer, where the person connects their bank themselves.";
  readonly reads = false;
  private web: Promise<{ origin: string; close: () => void }> | undefined;
  private secret = "";
  private until = 0;
  private stopped = false;

  constructor(
    private store: Store,
    private setup: Setup,
    private open: (url: string) => void = openInBrowser,
  ) {}

  async tell(): Promise<string> {
    return `A page has opened in the person's browser. They do it there, and it says when it's done. If no page opened, they can open this address on this computer: ${await this.start()}`;
  }

  /** Opens the first page, and says its address. Doesn't wait for the person. */
  async start(): Promise<string> {
    const { origin } = await (this.web ??= serve((ask) => this.page(ask)));
    if (Date.now() > this.until) this.secret = randomBytes(16).toString("base64url");
    this.until = Date.now() + OPEN_MS;
    this.stopped = false;
    const url = `${origin}/?t=${this.secret}`;
    this.open(url);
    return url;
  }

  /** Waits until a bank has been connected, or the person doesn't want to. */
  async ended(): Promise<boolean> {
    const before = this.store.note("open")?.state;
    for (; Date.now() < this.until && !this.stopped; await delay(300)) {
      const open = this.store.note("open");
      if (open?.outcome === "done" && open.state !== before) return true;
    }
    return false;
  }

  async close(): Promise<void> {
    await this.setup.idle();
    this.until = 0;
    (await this.web)?.close();
  }

  private async page(ask: Ask): Promise<Response> {
    const language = languageOf(ask.headers["accept-language"] ?? null);
    const { pathname, searchParams, origin } = ask.url;
    if (Date.now() > this.until || !same(searchParams.get("t") ?? "", this.secret)) {
      const w = BANK_WORDS[language];
      return page({ language, title: w.old, status: 404, body: `<p>${w.oldMore}</p>` });
    }
    this.until = Date.now() + OPEN_MS;
    if (ask.ours && ask.form.get("action") === "stop") this.stopped = true;
    return bankPages(this.setup, this.store, {
      path: pathname.slice(1),
      query: searchParams,
      form: ask.ours ? ask.form : undefined,
      language,
      // This computer's address on the internet isn't known here, and it isn't made up
      visitor: { ip: undefined, headers: {} },
      to: (path, query = {}) => `${origin}/${path}?${new URLSearchParams({ ...query, t: this.secret })}`,
      back: RETURN_ADDRESS,
      returns: false,
    });
  }
}
