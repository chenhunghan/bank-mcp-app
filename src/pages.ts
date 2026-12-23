/**
 * The pages where the person registers, connects a bank, and ends it again. The
 * same ones on a person's own computer and on Cloudflare: only who may open them
 * differs (local/, worker/settings.ts), and how the bank's page gets back here.
 */
import packageJson from "../package.json" with { type: "json" };
import { Refused } from "./bank/client.js";
import type { Visitor } from "./bank/presence.js";
import { ask as detail, choices, copyButton, copyRows, escapeHtml, field, type Language, page, type PageOptions, pick, TICK } from "./html.js";
import type { Checked, Ended, Setup } from "./setup.js";
import type { Bank, Store } from "./store.js";
import { BANK_WORDS, link } from "./words.js";

export interface Ask {
  /** Below these pages' own address: "", "go" or "back" */
  path: string;
  query: URLSearchParams;
  /** A form that came from one of these pages */
  form: URLSearchParams | undefined;
  language: Language;
  visitor: Visitor;
  /** The address of one of these pages */
  to: (path: string, query?: Record<string, string>) => string;
  /** Where a bank's page can send people back to */
  back: string;
  /** Whether that's one of these pages. If not, the person carries the address over */
  returns: boolean;
  /** Where to go from here, when there's more than these pages. `assistants`: when none is connected yet */
  home?: { settings: string; assistants: string | undefined; deletedMore: string } | undefined;
}

const SITE = packageJson.homepage.replace(/#.*$/, "");
const SIGN_IN = "https://enablebanking.com/sign-in/";
const STEPS = 6;

const list = (items: readonly string[]): string => `<ol>${items.map((i) => `<li>${i}</li>`).join("")}</ol>`;
const go = (href: string, text: string): string => `<a class="go" href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
const goOut = (href: string, text: string): string => `<a class="go" href="${href}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`;
const quiet = (href: string, text: string): string => `<a class="quiet" href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
const end = (...parts: string[]): string => `<div class="end">${parts.join("")}</div>`;
const fields = (...parts: string[]): string => `<div class="fields">${parts.join("")}</div>`;

const dates = (language: Language, more: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(language === "en" ? "en-GB" : "fi", { dateStyle: "long", timeZone: "Europe/Helsinki", ...more });

export async function bankPages(setup: Setup, store: Store, ask: Ask): Promise<Response> {
  const w = BANK_WORDS[ask.language];
  const show = (o: Omit<PageOptions, "language">): Response => page({ language: ask.language, ...o });
  const at = (name: string, more: Record<string, string> = {}): string => ask.to("", { show: name, ...more });
  const to = (address: string): Response => new Response(null, { status: 303, headers: { Location: address, "Cache-Control": "no-store" } });
  const press = (action: string, label: string, look: "go" | "quiet" | "pick", more: Record<string, string> = {}): string =>
    `<form method="post" action="${escapeHtml(ask.to(""))}"><input type="hidden" name="action" value="${action}">${Object.entries(more).map(([k, v]) => `<input type="hidden" name="${k}" value="${escapeHtml(v)}">`).join("")}<button class="${look}">${escapeHtml(label)}</button></form>`;
  const step = (n: number): { step: [number, number] } => ({ step: [n, STEPS] });
  const settings = ask.home ? quiet(ask.home.settings, w.back) : "";

  const intro = () =>
    show({
      title: w.mayThey,
      body: `<p>${w.what}</p>${end(press("prepare", w.goOn, "go"), press("stop", w.dont, "quiet"), detail(w.nextQuestion, w.nextAnswer), detail(w.whoQuestion, w.whoAnswer))}`,
    });
  const signUp = () => show({ ...step(1), title: w.signUp, body: `${list(w.signUpSteps)}${end(goOut(SIGN_IN, w.openThem), quiet(at("new"), w.signedIn))}` });
  const startNew = () => show({ ...step(2), title: w.startNew, body: `${list(w.startNewSteps)}${end(go(at("fill"), w.next), quiet(at("sign-up"), w.back))}` });

  const form = setup.form();
  const fill = (shown: NonNullable<typeof form>) =>
    show({
      ...step(3),
      title: w.fill,
      copies: true,
      body: `${copyRows(w, [
        ["Application name", packageJson.name],
        ["Allowed redirect URLs", shown.back],
        ["Application description", w.description],
        ["Privacy URL", `${SITE}/blob/main/SECURITY.md`],
        ["Terms URL", `${SITE}/blob/main/LICENSE`],
      ])}<p><b>Email for data protection matters</b>: ${w.fillEmail}</p>${end(go(at("key"), w.next), quiet(at("new"), w.back))}`,
    });
  const key = (shown: NonNullable<typeof form>) =>
    show({ ...step(4), title: w.keyTitle, copies: true, body: `<p>${w.keyDo}</p><p class="say key">${shown.shown}</p>${end(copyButton(w, shown.shown, at("id")), detail(w.keyQuestion, w.keyAnswer), quiet(at("fill"), w.back))}` });
  const id = (error?: string) =>
    show({
      ...step(5),
      title: w.idTitle,
      ...(error && { error, status: 400 }),
      body: `<p>${w.idDo}</p><form method="post" action="${escapeHtml(ask.to(""))}"><input type="hidden" name="action" value="check">${field("id", w.id, error !== undefined)}${end(`<button class="go">${w.check}</button>`, quiet(at("new"), w.fromForm))}</form>`,
    });
  const linking = (error?: string) =>
    show({ ...step(6), title: w.linkTitle, ...(error && { error, status: 400 }), body: `${list(w.linkSteps)}${end(press("linked", w.linked, "go"), detail(w.linkSame, w.linkSameMore), settings)}` });
  const checked = (is: Checked, typed: boolean): Response => {
    const problem = { unknown: w.unknownId, sandbox: w.sandboxId, address: w.addressId, silent: w.silentId, "not-an-id": w.notAnId };
    if (is === "active") return to(at("banks"));
    if (is === "inactive") return typed ? to(at("link")) : linking(w.notActive);
    if (typed) return id(problem[is]);
    return is === "silent" ? linking(w.silentId) : is === "unknown" ? refused() : id(problem[is]);
  };
  const refused = () => show({ title: w.refusedTitle, status: 409, body: `<p>${w.refusedMore}</p>${end(press("restart", w.newKey, "go"), quiet(at("delete"), w.deleteAll), settings)}` });

  const banks = async () => {
    const names = (await setup.banks()).map((b) => b.name);
    if (!names.length) return show({ title: w.noBanks, status: 503, body: `<p>${w.trouble}</p>${end(go(at("banks"), w.tryAgain))}` });
    return show({
      title: w.whichBank,
      body: `<p>${w.whichMore}</p><form method="post" action="${escapeHtml(ask.to(""))}"><input type="hidden" name="action" value="start">${fields(choices("bank", names))}</form>${end(quiet(at("link"), w.notLinkedYet))}`,
    });
  };
  const allow = (error?: string) => {
    const open = setup.waiting();
    if (!open) return ended("nothing");
    if (ask.returns) return show({ title: w.allowAt(open.bank), body: `<p>${w.allowSame}</p>${end(go(ask.to("go"), w.goToBank(open.bank)), quiet(at("banks"), w.back))}` });
    const steps = w.handSteps.map((s) => s.replace("LINK", link(escapeHtml(ask.to("go")), w.handLink)));
    return show({
      title: w.allowAt(open.bank),
      ...(error && { error, status: 400 }),
      body: `${list(steps)}<form method="post" action="${escapeHtml(ask.to(""))}"><input type="hidden" name="action" value="finish">${field("address", w.handAddress, error !== undefined)}${end(`<button class="go">${w.finish}</button>`, detail(w.handWhy, w.handWhyMore))}</form>`,
    });
  };
  const ended = (how: Ended): Response => {
    const again = end(go(at("banks"), w.startAgain));
    switch (how) {
      case "done":
        return show({
          title: w.done(store.note("open")?.bank ?? ""),
          above: TICK,
          body: ask.home?.assistants ? `<p>${w.doneFetching} ${w.doneNext}</p>${end(go(ask.home.assistants, w.connectOne))}` : `<p>${w.doneFetching} ${w.doneAsk}</p><p class="say">${w.example}</p>${settings ? end(settings) : ""}`,
        });
      case "none":
        return show({ title: w.noneTitle, status: 409, body: `<p>${w.noneMore}</p>${end(go(at("link"), w.linkMore), quiet(at("banks"), w.startAgain))}` });
      case "business":
        return show({ title: w.businessTitle, status: 409, body: `<p>${w.businessMore}</p>${again}` });
      case "no":
        return show({ title: w.stopped, body: again });
      case "failed":
        return show({ title: w.failedTitle, status: 409, body: `<p>${w.failedMore}</p>${again}` });
      case "silent":
        return show({ title: w.silentTitle, status: 502, body: `<p>${w.silentMore}</p>${again}` });
      case "other":
        return show({ title: w.otherTitle, status: 409, body: again });
      case "nothing":
        return show({ title: w.nothingTitle, status: 409, body: `<p>${w.nothingMore}</p>${again}` });
    }
  };

  const one = (b: Bank) => {
    const times = store.accounts().flatMap((a) => (a.bank === b.n && a.current ? [Math.min(a.balancesAt ?? 0, a.paymentsAt ?? 0)] : []));
    const last = Math.min(...times);
    const n = String(b.n);
    return show({
      title: b.name,
      body: `<p>${b.session ? w.bankUntil(dates(ask.language, {}).format(b.until)) : w.bankEnded} ${last > 0 && last < Infinity ? w.asOf(dates(ask.language, { timeStyle: "short" }).format(last)) : w.notFetched}</p>${fields(b.session ? press("fetch", w.fetchNow, "pick", { n }) : "", press("start", w.renew, "pick", { bank: b.name }), pick(w.disconnect, undefined, at("disconnect", { n })))}${end(quiet(ask.to(""), w.back))}`,
    });
  };
  const all = () => {
    const some = store.banks();
    return show({
      title: some.length ? w.yourBanks : w.yourBanksNone,
      body: `${fields(...some.map((b) => pick(b.name, b.session ? w.until(dates(ask.language, {}).format(b.until)) : w.ended, at("bank", { n: String(b.n) }))), pick(some.length ? w.another : w.connectFirst, undefined, at("link")), pick(w.deleteAll, undefined, at("delete")))}${settings ? end(settings) : ""}`,
    });
  };
  const sure = (title: string, why: string, action: string, label: string, back: string, more: Record<string, string> = {}) => show({ title, body: `<p>${why}</p>${end(press(action, label, "go", more), quiet(back, w.keep))}` });
  const gone = (title: string, confirmed: boolean, ...more: string[]) => show({ title, above: TICK, body: `${confirmed ? "" : `<p class="warn">${w.notEnded}</p>`}${end(ask.home || store.banks().length ? go(ask.home?.settings ?? ask.to(""), w.back) : "", ...more)}` });
  const bankOf = (n: string | null) => store.banks().find((b) => String(b.n) === n);

  try {
    if (ask.path === "go") {
      const open = setup.waiting();
      return open ? new Response(null, { status: 302, headers: { Location: open.url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } }) : ended("nothing");
    }
    if (ask.path === "back" && ask.returns) return ended(await setup.finish(ask.query, ask.visitor));
    if (ask.path !== "") return new Response("Not found", { status: 404 });

    const { form: sent } = ask;
    switch (sent?.get("action")) {
      case "stop":
        return show({ title: w.stopped, body: `<p>${w.close}</p>` });
      case "restart":
        setup.restart();
        await setup.prepare(ask.back);
        return to(at("sign-up"));
      case "prepare":
        await setup.prepare(ask.back);
        return to(at("sign-up"));
      case "check":
        return checked(await setup.check(sent.get("id") ?? ""), true);
      case "linked":
        return checked(await setup.check(), false);
      case "start":
        return to((await setup.start(sent.get("bank") ?? "", ask.language, ask.visitor)) ? at("allow") : at("banks"));
      case "finish": {
        const back = new URLSearchParams(/\?([^\s#]*)/.exec(sent.get("address") ?? "")?.[1] ?? "");
        if (!back.has("state")) return allow(w.notThat);
        return ended(await setup.finish(back, ask.visitor));
      }
      case "fetch": {
        const begun = await setup.refresh(Number(sent.get("n")), ask.visitor);
        return show({ title: begun ? w.fetching : w.notNow, ...(begun && { above: TICK }), body: `<p>${begun ? w.fetchingMore : w.notNowMore}</p>${end(quiet(ask.to(""), w.back))}` });
      }
      case "disconnect": {
        const bank = bankOf(sent.get("n"));
        return bank ? gone(w.disconnected(bank.name), await setup.disconnect(bank.n)) : to(ask.to(""));
      }
      case "delete":
        return gone(w.deleted, await setup.deleteAll(), detail(w.alsoThere, `${w.alsoThereMore}${ask.home ? ` ${ask.home.deletedMore}` : ""}`));
    }

    const wanted = ask.query.get("show");
    if (wanted === "delete" && setup.registered() !== "no-key") return sure(w.deleteTitle, w.deleteWhy, "delete", w.deleteAll, ask.to(""));
    if (setup.registered() === "no-key" || !form) return intro();
    switch (wanted) {
      case "sign-up":
        return signUp();
      case "new":
        return startNew();
      case "fill":
        return fill(form);
      case "key":
        return key(form);
      case "id":
        return id();
    }
    if (setup.registered() === "not-yet") return intro();
    if (store.note("refused") !== undefined && wanted !== "bank" && wanted !== "disconnect") return refused();
    switch (wanted) {
      case "link":
        return linking();
      case "banks":
        return await banks();
      case "allow":
        return allow();
    }
    const bank = bankOf(ask.query.get("n"));
    if (bank && wanted === "bank") return one(bank);
    if (bank && wanted === "disconnect") return sure(w.disconnectWho(bank.name), w.disconnectWhy, "disconnect", w.disconnect, at("bank", { n: String(bank.n) }), { n: String(bank.n) });
    return all();
  } catch (err) {
    if (err instanceof Refused && err.why === "app") return refused();
    // Its message could hold anything: only our own words are shown
    return show({ title: w.troubleTitle, status: 502, body: `<p>${w.trouble}</p>${end(go(ask.to(""), w.back))}` });
  }
}
