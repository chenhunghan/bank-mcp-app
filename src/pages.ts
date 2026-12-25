/**
 * The pages where the person registers, connects a bank, and ends it again. The
 * same ones on a person's own computer and on Cloudflare: only who may open them
 * differs (local/, worker/settings.ts), and how the bank's page gets back here.
 */
import packageJson from "../package.json" with { type: "json" };
import { idIn, type NotAKey } from "./bank/app.js";
import { Refused } from "./bank/client.js";
import type { Visitor } from "./bank/presence.js";
import { ask as detail, choices, copyRows, escapeHtml, field, fileField, goOut, type Language, ONE_MOMENT, page, type PageOptions, pick, takesLong, TICK } from "./html.js";
import type { Checked, Ended, Setup } from "./setup.js";
import type { Bank, Store } from "./store.js";
import { BANK_WORDS, PANEL } from "./words.js";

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
const STEPS = 4;

const list = (items: readonly string[]): string => `<ol>${items.map((i) => `<li>${i}</li>`).join("")}</ol>`;
const go = (href: string, text: string): string => `<a class="go" href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
const quiet = (href: string, text: string): string => `<a class="quiet" href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
const end = (...parts: string[]): string => `<div class="end">${parts.join("")}</div>`;
const fields = (...parts: string[]): string => `<div class="fields">${parts.join("")}</div>`;

const dates = (language: Language, more: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(language === "en" ? "en-GB" : "fi", { dateStyle: "long", timeZone: "Europe/Helsinki", ...more });

export async function bankPages(setup: Setup, store: Store, ask: Ask): Promise<Response> {
  const w = BANK_WORDS[ask.language];
  const show = (o: Omit<PageOptions, "language">): Response => page({ language: ask.language, ...o });
  const at = (name: string, more: Record<string, string> = {}): string => ask.to("", { show: name, ...more });
  const to = (address: string): Response => new Response(null, { status: 303, headers: { Location: address, "Cache-Control": "no-store" } });
  /** What a button says while Enable Banking is asked. The others need only a moment */
  const waits: Record<string, string> = { file: w.checking, id: w.checking, look: w.checking, start: ONE_MOMENT[ask.language], finish: w.connecting, disconnect: w.ending, delete: w.deleting };
  const working = (action: string): string => (waits[action] ? takesLong(waits[action], w.still) : "");
  const press = (action: string, label: string, look: "go" | "quiet" | "pick", more: Record<string, string> = {}): string =>
    `<form method="post" action="${escapeHtml(ask.to(""))}"><input type="hidden" name="action" value="${action}">${Object.entries(more).map(([k, v]) => `<input type="hidden" name="${k}" value="${escapeHtml(v)}">`).join("")}<button class="${look}"${working(action)}>${escapeHtml(label)}</button></form>`;
  const step = (n: number): { step: [number, number] } => ({ step: [n, STEPS] });
  const settings = ask.home ? quiet(ask.home.settings, w.back) : "";

  const { form: sent } = ask;
  /** Which of the person's applications at Enable Banking is meant */
  const id = () => store.note("app")?.id ?? "";

  const intro = () =>
    show({
      title: w.mayThey,
      body: `<p>${w.what}</p>${end(go(at("sign-in"), w.goOn), press("stop", w.dont, "quiet"), detail(w.nextQuestion, w.nextAnswer), detail(w.whoQuestion, w.whoAnswer))}`,
    });

  // Registering, in the order of Enable Banking's own pages. Their address for applications asks people to sign in first, and then goes on to the form
  const signIn = () => show({ ...step(1), title: w.signIn, script: true, body: `${list(w.signInSteps)}${end(goOut(PANEL, w.openThem, at("form")), quiet(at("form"), w.next), quiet(at("file"), w.before))}` });
  const form = () =>
    show({
      ...step(2),
      title: w.form,
      script: true,
      body: `${list(w.formSteps)}${copyRows(w, [
        // Nothing goes by it, but it tells two of them apart in their list
        ["Application name", `${packageJson.name} ${ask.home ? "server" : "computer"}`],
        ["Allowed redirect URLs", ask.back],
        ["Application description", w.description],
        ["Email for data protection matters", w.formEmail, "typed"],
        ["Privacy URL of the application", `${SITE}/blob/main/SECURITY.md`],
        ["Terms URL of the application", `${SITE}/blob/main/LICENSE`],
      ])}<p>${w.formThen}</p>${end(go(at("file"), w.registered), quiet(at("sign-in"), w.back))}`,
    });
  const file = (error?: string) =>
    show({
      ...step(3),
      title: w.fileTitle,
      ...(error && { error, status: 400 }),
      body: `<p>${w.fileDo}</p><form method="post" enctype="multipart/form-data" action="${escapeHtml(at("file"))}"><input type="hidden" name="action" value="file">${fileField("file", w.file, error !== undefined)}${end(`<button class="go"${working("file")}>${w.next}</button>`, detail(w.fileLost, w.fileLostMore.replace("LINK", `<a href="${escapeHtml(at("form"))}">${w.fileAgain}</a>`)), detail(w.fileSafe, w.fileSafeMore(ask.home !== undefined)))}</form>`,
    });
  const which = (error?: string) =>
    show({
      title: w.whichTitle,
      ...(error && { error, status: 400 }),
      body: `<p>${w.whichDo}</p><form method="post" action="${escapeHtml(ask.to(""))}"><input type="hidden" name="action" value="id">${field("id", w.id, error !== undefined)}${end(`<button class="go"${working("id")}>${w.next}</button>`, quiet(at("file"), w.otherFile))}</form>`,
    });
  /** Right after the file was taken. Not before: it may still be needed */
  const taken = ask.query.has("taken") ? `<p class="warn">${w.deleteFile}</p>` : "";
  const address = (error?: string) =>
    show({
      title: w.addressTitle,
      script: true,
      ...(error && { error, status: 400 }),
      body: `${taken}${copyRows(w, [["Allowed redirect URLs", ask.back]])}${list(w.addressSteps(id()))}${end(press("look", w.addressSaved, "go", { from: "address" }), detail(w.addressWhy, w.addressWhyMore), quiet(at("file"), w.otherFile))}`,
    });
  const linking = (error?: string) =>
    show({ ...step(4), title: w.linkTitle, ...(error && { error, status: 400 }), body: `${taken}${list(w.linkSteps(id()))}${end(press("look", w.linked, "go"), detail(w.linkSame, w.linkSameMore), settings)}` });

  /** `from`: the page that asks for it, to say there what's wrong */
  const checked = (is: Checked | NotAKey | "which", from: (error: string) => Response): Response => {
    const before = from === linking || from === address;
    const more: Record<string, string> = before ? {} : { taken: "yes" };
    switch (is) {
      case "active":
        return to(at("banks", more));
      case "inactive":
        return from === linking ? linking(w.notActive(id())) : to(at("link", more));
      case "address":
        return from === address ? address(w.addressNotYet(id())) : to(at("address", more));
      case "which":
        return to(at("which"));
      case "busy":
        return to(ask.to(""));
      case "unknown":
        return before ? refused() : from(from === which ? w.unknownId : w.unknown(idIn(sent?.get("file name") ?? "") ?? ""));
      default:
        return from({ sandbox: w.sandbox, silent: w.silent, "not-an-id": w.notAnId, certificate: w.isCertificate, public: w.isPublic, locked: w.isLocked, other: w.notTheKey }[is]);
    }
  };
  const refused = () => show({ title: w.refusedTitle, status: 409, body: `<p>${w.refusedMore}</p>${end(press("restart", w.registerAgain, "go"), quiet(at("delete"), w.deleteAll), settings)}` });

  const banks = async () => {
    const names = (await setup.banks()).map((b) => b.name);
    if (!names.length) return show({ title: w.noBanks, status: 503, body: `<p>${w.trouble}</p>${end(go(at("banks"), w.tryAgain))}` });
    return show({
      title: w.whichBank,
      body: `${taken}<p>${w.whichMore}</p><form method="post" action="${escapeHtml(ask.to(""))}"><input type="hidden" name="action" value="start">${fields(choices("bank", names, working("start")))}</form>${end(quiet(at("link"), w.notLinkedYet))}`,
    });
  };
  const allow = () => {
    const open = setup.waiting();
    if (!open) return ended("nothing");
    const title = w.allowAt(open.bank);
    if (ask.returns) return show({ title, body: `<p>${w.allowSame}</p>${end(go(ask.to("go"), w.goToBank(open.bank)), quiet(at("banks"), w.back))}` });
    return show({ title, script: true, body: `${list(w.handSteps)}${end(goOut(ask.to("go"), w.goToBank(open.bank), at("paste")), quiet(at("paste"), w.next), detail(w.handWhy, w.handWhyMore))}` });
  };
  const paste = (error?: string) =>
    setup.waiting()
      ? show({
          title: w.pasteTitle,
          ...(error && { error, status: 400 }),
          body: `<p>${w.pasteDo}</p><form method="post" action="${escapeHtml(ask.to(""))}"><input type="hidden" name="action" value="finish">${field("address", w.handAddress, error !== undefined)}${end(`<button class="go"${working("finish")}>${w.finish}</button>`, quiet(at("allow"), w.openAgain))}</form>`,
        })
      : ended("nothing");
  const ended = (how: Ended): Response => {
    const again = end(go(at("banks"), w.startAgain));
    switch (how) {
      case "done": {
        const open = store.note("open");
        return show({
          title: w.done(open?.bank ?? ""),
          above: TICK,
          body: `${open?.left ? `<p class="warn">${w.oldNotEnded}</p>` : ""}${ask.home?.assistants ? `<p>${w.doneFetching} ${w.doneNext}</p>${end(go(ask.home.assistants, w.connectOne))}` : `<p>${w.doneFetching} ${w.doneAsk}</p><p class="say">${w.example}</p>${settings ? end(settings) : ""}`}`,
        });
      }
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

    switch (sent?.get("action")) {
      case "stop":
        return show({ title: w.stopped, body: `<p>${w.close}</p>` });
      case "restart":
        setup.restart();
        return to(at("sign-in"));
      case "file":
        if (setup.busy()) return to(ask.to(""));
        return sent.has("large") ? file(w.tooLarge) : checked(await setup.take(sent.get("file") ?? "", sent.get("file name") ?? "", ask.back), file);
      case "id":
        return checked(await setup.check(ask.back, sent.get("id") ?? ""), which);
      case "look":
        if (setup.registered() !== "yes") return to(ask.to(""));
        return checked(await setup.check(ask.back), sent.get("from") === "address" ? address : linking);
      case "start":
        return to((await setup.start(sent.get("bank") ?? "", ask.language, ask.visitor)) ? at("allow") : at("banks"));
      case "finish": {
        const back = new URLSearchParams(/\?([^\s#]*)/.exec(sent.get("address") ?? "")?.[1] ?? "");
        if (!back.has("state")) return paste(w.notThat);
        return ended(await setup.finish(back, ask.visitor));
      }
      case "fetch": {
        const begun = await setup.refresh(Number(sent.get("n")), ask.visitor);
        return show({ title: begun ? w.fetching : w.notNow, ...(begun && { above: TICK }), body: `<p>${begun ? w.fetchingMore : w.notNowMore}</p>${end(quiet(ask.to(""), w.back))}` });
      }
      case "disconnect": {
        const bank = bankOf(sent.get("n"));
        // A number is used again: on a page that was open for long, it can be another bank's by now
        return bank && bank.name === sent.get("bank") ? gone(w.disconnected(bank.name), await setup.disconnect(bank.n, bank.name)) : to(ask.to(""));
      }
      case "delete": {
        const app = id();
        const confirmed = await setup.deleteAll();
        return gone(w.deleted, confirmed, detail(w.alsoThere, `${w.alsoThereMore(confirmed, app)}${ask.home ? ` ${ask.home.deletedMore}` : ""}`));
      }
    }

    const wanted = ask.query.get("show");
    if (wanted === "delete" && setup.registered() !== "no-key") return sure(w.deleteTitle, w.deleteWhy, "delete", w.deleteAll, ask.to(""));
    if (!setup.busy()) {
      if (wanted === "sign-in") return signIn();
      if (wanted === "form") return form();
      if (wanted === "file") return file();
    }
    if (setup.registered() === "no-key") return intro();
    if (setup.registered() === "not-yet") return which();
    if (store.note("refused") !== undefined && wanted !== "bank" && wanted !== "disconnect") return refused();
    switch (wanted) {
      case "address":
        return address();
      case "link":
        return linking();
      case "banks":
        return await banks();
      case "allow":
        return allow();
      case "paste":
        return paste();
    }
    const bank = bankOf(ask.query.get("n"));
    if (bank && wanted === "bank") return one(bank);
    if (bank && wanted === "disconnect") return sure(w.disconnectWho(bank.name), w.disconnectWhy, "disconnect", w.disconnect, at("bank", { n: String(bank.n) }), { n: String(bank.n), bank: bank.name });
    return all();
  } catch (err) {
    if (err instanceof Refused && err.why === "app") return refused();
    if (err instanceof Refused && err.why === "address") return address();
    // Its message could hold anything: only our own words are shown
    return show({ title: w.troubleTitle, status: 502, body: `<p>${w.trouble}</p>${end(go(ask.to(""), w.back))}` });
  }
}
