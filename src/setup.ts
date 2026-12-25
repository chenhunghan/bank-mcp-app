/**
 * Everything the person does on the pages (pages.ts): registering their own
 * application at Enable Banking, giving a bank's consent on the bank's own
 * page, and ending it. None of it can be done from a chat.
 *
 * A consent that nobody started here is refused: what comes back must have the
 * `state` of the one that's open, once, and only the person can open one.
 */
import { type App, idIn, type NotAKey, readKey } from "./bank/app.js";
import { type EnableBanking, type Known, Refused } from "./bank/client.js";
import { presenceOf, type Visitor } from "./bank/presence.js";
import { type BankChoice, readBanks, readSession } from "./bank/read.js";
import { randomId, same } from "./keys.js";
import type { Place } from "./place.js";
import type { Open, Store } from "./store.js";
import type { Sync } from "./sync.js";
import { Unexpected } from "./tell.js";

/** The bank's own page has to be done with in this time */
export const OPEN_MS = 20 * 60_000;
/** Only the Finnish market is looked at */
const COUNTRY = "FI";

/** How far the registration is. `not-yet`: there's a key, but not known for which application */
export type Registered = "no-key" | "not-yet" | "yes";
/** What Enable Banking says about an application. `address`: it's the right one, but doesn't list the address to come back to. `busy`: a bank is connected through another one */
export type Checked = "active" | "inactive" | "unknown" | "sandbox" | "address" | "not-an-id" | "silent" | "busy";
/** `none`: no account was linked. `business`: only a company's. `no`: the person said no at the bank. `other`: from another try. `nothing`: none is open */
export type Ended = "done" | "none" | "business" | "no" | "failed" | "silent" | "other" | "nothing";

const sameApp = (a: App | undefined, b: App): boolean => a?.key === b.key && a.id === b.id;

export class Setup {
  private finishing: Promise<Ended> | undefined;
  private choices: { at: number; list: BankChoice[] } | undefined;

  constructor(
    private store: Store,
    private bank: EnableBanking,
    private sync: Sync,
    private place: Place,
    private now: () => number = Date.now,
  ) {}

  // The application

  registered(): Registered {
    const app = this.store.note("app");
    return !app ? "no-key" : app.id ? "yes" : "not-yet";
  }
  /** A connected bank answers only through the application that it was connected with, so then it can't be changed */
  busy(): boolean {
    return this.store.banks().some((b) => b.session);
  }
  private known(): Known {
    const app = this.store.note("app");
    if (!app?.id) throw new Refused("app");
    return { ...app, id: app.id };
  }

  /**
   * Takes the file that Enable Banking's page saved. `name`: the file's, which
   * says for which application the key is. `which`: it doesn't, so the person
   * has to. `back`: where the bank's page can send people back to.
   */
  async take(text: string, name: string, back: string): Promise<Checked | NotAKey | "which"> {
    const still = this.round();
    const found = await readKey(text);
    if (typeof found === "string") return found;
    const id = idIn(name);
    return this.place.alone(async () => {
      if (id) return this.look({ ...found, back, id }, back, still);
      if (this.busy()) return "busy";
      this.store.whole(() => still() && this.store.setNote("app", { ...found, back }));
      return "which";
    });
  }
  /** Enable Banking doesn't take the application any more: makes room for a new one. What's saved stays. */
  restart(): void {
    this.store.whole(() => {
      for (const session of this.sessions()) this.mark("unended", session, true);
      for (const b of this.store.banks()) this.store.changeBank(b.n, (bank) => void delete bank.session);
      this.store.setNote("app", undefined);
      this.store.setNote("refused", undefined);
      this.store.setNote("round", undefined);
    });
  }
  /** Begins something that ends with saving. Says then whether everything was deleted meanwhile, maybe by another process. */
  private round(): () => boolean {
    const now = this.store.whole(() => {
      const round = this.store.note("round") ?? randomId();
      this.store.setNote("round", round);
      return round;
    });
    return () => this.store.note("round") === now;
  }
  /** Looks again at the application that we have; `typed`: the person says which one the key is for. */
  check(back: string, typed?: string): Promise<Checked> {
    return this.place.alone(async () => {
      const app = this.store.note("app");
      const id = typed === undefined ? app?.id : idIn(typed);
      return app && id ? this.look({ ...app, id }, back, this.round()) : "not-an-id";
    });
  }
  /** Asks Enable Banking about an application, and keeps it once they know it together with its key. */
  private async look(app: Known, back: string, still: () => boolean): Promise<Checked> {
    try {
      const said = await this.bank.application(app);
      const { active, environment, redirect_urls: listed } = said;
      if (typeof active !== "boolean" || typeof environment !== "string") throw new Unexpected("an application without its state");
      if (environment !== "PRODUCTION") return "sandbox";
      const fits = [back, app.back].find((url) => Array.isArray(listed) && listed.includes(url));
      const busy = this.store.whole(() => {
        if (this.busy() && !sameApp(this.store.note("app"), app)) return true;
        if (still()) {
          this.store.setNote("app", { ...app, back: fits ?? back });
          this.store.setNote("refused", undefined);
        }
        return false;
      });
      if (busy) return "busy";
      return !fits ? "address" : active ? "active" : "inactive";
    } catch (err) {
      if (err instanceof Refused) return err.why === "app" ? "unknown" : "silent";
      throw err;
    }
  }

  // A bank

  async banks(): Promise<BankChoice[]> {
    if (!this.choices || this.now() - this.choices.at > 3_600_000) this.choices = { at: this.now(), list: readBanks(await this.place.alone(() => this.bank.banks(this.known(), COUNTRY))) };
    return this.choices.list;
  }

  /** Asks for the bank's page. False when there's no such bank. */
  async start(name: string, language: string, visitor: Visitor): Promise<boolean> {
    const still = this.round();
    const choice = (await this.banks()).find((b) => b.name === name);
    if (!choice) return false;
    const state = randomId();
    // An hour less than the longest: both clocks needn't agree
    const ends = this.now() + Math.max(choice.longest * 1000 - 3_600_000, 3_600_000);
    const answer = await this.place.alone(() =>
      this.bank.authorize(this.known(), { bank: name, country: COUNTRY, state, until: new Date(ends).toISOString().replace("Z", "+00:00"), language, presence: presenceOf(visitor, choice.needs) }),
    );
    const url = URL.parse(String(answer["url"]));
    // The person's browser is sent there, so it must be a real address
    if (url?.protocol !== "https:") throw new Unexpected("no address of the bank's page");
    return this.store.whole(() => {
      if (!still()) return false;
      this.store.setNote("open", { bank: name, needs: choice.needs, state, url: url.href, ends, until: this.now() + OPEN_MS });
      return true;
    });
  }

  private open(): Open | undefined {
    const open = this.store.note("open");
    return open && open.until > this.now() ? open : undefined;
  }
  /** The one that's open: which bank, and the address of its page */
  waiting(): { bank: string; url: string } | undefined {
    const open = this.open();
    return open && !open.used ? { bank: open.bank, url: open.url } : undefined;
  }

  /** Ends it with what the bank's page gave. The same again only says how it went. */
  async finish(back: URLSearchParams, visitor: Visitor): Promise<Ended> {
    const code = back.get("code");
    const { open, app } = this.claim(back.get("state") ?? "", code);
    if (!open) return "nothing";
    if (!same(back.get("state") ?? "", open.state)) return "other";
    if (open.used) return (await this.finishing) ?? (open.outcome as Ended | undefined) ?? "failed";
    if (!code || !app) return this.outcome(open.state, back.get("error") === "access_denied" ? "no" : "failed");
    this.finishing = this.trade(open, app, code, visitor).then((ended) => this.outcome(open.state, ended));
    return this.finishing.finally(() => (this.finishing = undefined));
  }
  /** The one that's open, as it was before: used now, if it's this one. With the application, when a code goes out: that's noted in the same step, so whoever deletes everything knows of it. */
  private claim(state: string, code: string | null): { open?: Open; app?: Known } {
    return this.store.whole(() => {
      const open = this.open();
      if (!open || open.used || !same(state, open.state)) return { open };
      this.store.setNote("open", { ...open, used: true });
      if (!code || this.registered() !== "yes") return { open };
      this.mark("trying", open.state, true);
      return { open, app: this.known() };
    });
  }
  private outcome(state: string, outcome: Ended): Ended {
    this.note(state, { outcome });
    return outcome;
  }
  private note(state: string, more: Pick<Open, "outcome" | "left">): void {
    this.store.whole(() => {
      const now = this.store.note("open");
      if (now?.state === state) this.store.setNote("open", { ...now, ...more });
    });
  }

  private async trade(open: Open, app: Known, code: string, visitor: Visitor): Promise<Ended> {
    try {
      const { session, wanted, saved } = await this.place.alone(async () => {
        const session = readSession(await this.bank.session(app, code, presenceOf(visitor, open.needs)));
        return { session, ...this.came(open, app, session, visitor) };
      });
      if (!saved) {
        await this.end(app, session.id);
        return !wanted ? "failed" : session.business ? "business" : "none";
      }
      // One consent for each bank is enough
      if (saved.before && !(await this.end(app, saved.before))) this.note(open.state, { left: true });
      void this.sync.run().catch(() => undefined);
      return "done";
    } catch (err) {
      // Without a clear no, the bank may have given one that never got here
      if (err instanceof Refused && err.why !== "silent" && err.why !== "bank") this.mark("trying", open.state, false);
      // Sending the code again could only fail: the person starts again
      return err instanceof Refused && err.why === "unlinked" ? "none" : err instanceof Refused && err.why === "silent" ? "silent" : "failed";
    }
  }

  /**
   * Saves a consent, if it's still wanted, together with the plan to fetch all
   * history, so that no page is asked for or taken in between: what was on its
   * way belongs to the old one. Otherwise it has to be ended.
   */
  private came(open: Open, app: Known, session: ReturnType<typeof readSession>, visitor: Visitor): { wanted: boolean; saved?: { before: string | undefined } } {
    return this.store.whole(() => {
      // Everything was deleted, or another one was started, or another key was given, while the bank answered
      const wanted = this.store.note("open")?.state === open.state && sameApp(this.store.note("app"), app);
      const deleted = !this.store.note("trying")?.includes(open.state);
      this.mark("trying", open.state, false);
      if (!wanted || !session.accounts.length) {
        if (!deleted) this.mark("unended", session.id, true);
        return { wanted };
      }
      const { n, before } = this.store.connected({ name: open.bank, session: session.id, until: session.until ?? open.ends, needs: open.needs }, session.accounts);
      // Before anyone else can delete everything, who then has to know of it
      if (before) this.mark("unended", before, true);
      this.sync.first(n, visitor);
      return { wanted, saved: { before } };
    });
  }

  /** The person wants the newest, at our page. */
  refresh = (n: number, visitor: Visitor): Promise<boolean> => this.sync.begin(n, visitor);

  /** Until nothing is on its way that would be lost */
  async idle(): Promise<void> {
    await this.finishing;
  }

  // The end

  /** True when Enable Banking says that the consent has ended. It's asked once. */
  private async end(app: Known, session: string): Promise<boolean> {
    const ended = await this.place.alone(() => this.bank.end(app, session)).then(() => true, (err: unknown) => err instanceof Refused && err.why === "ended");
    if (ended) this.mark("unended", session, false);
    return ended;
  }
  /** Notes which consents may go on at Enable Banking though nothing here uses them: always in the step that stops using them. */
  private mark(what: "unended" | "trying", id: string, on: boolean): void {
    this.store.whole(() => {
      const ids = [...(this.store.note(what) ?? []).filter((other) => other !== id), ...(on ? [id] : [])];
      this.store.setNote(what, ids.length ? ids : undefined);
    });
  }
  private sessions = (): string[] => this.store.banks().flatMap((b) => b.session ?? []);
  /** Ends a bank's consent, and forgets everything from it: that at once, whatever Enable Banking says. Not when another bank has the number by now: `name` says which one is meant. */
  async disconnect(n: number, name?: string): Promise<boolean> {
    const gone = this.store.forgetBank(n, name, ({ session }) => {
      if (!session) return undefined;
      this.mark("unended", session, true);
      return { session, app: this.known() };
    });
    return !gone || this.end(gone.app, gone.session);
  }
  /** Ends every consent, and deletes everything, the key too. Also those that weren't confirmed before: they're asked for once more. False when it isn't certain that all have ended. */
  async deleteAll(): Promise<boolean> {
    const { sessions, app, trying } = this.store.forgetAll(() => ({
      sessions: new Set([...(this.store.note("unended") ?? []), ...this.sessions()]),
      app: this.registered() === "yes" ? this.known() : undefined,
      trying: this.store.note("trying"),
    }));
    // One that's just coming can't be ended yet, and only its own try will know of it
    let fine = !trying;
    for (const session of sessions) if (!app || !(await this.end(app, session))) fine = false;
    return fine;
  }
}
