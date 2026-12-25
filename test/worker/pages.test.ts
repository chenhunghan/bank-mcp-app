/** The pages of someone's own server, as fetched: what they say, and whom they keep out. */
import { describe, expect, test } from "vitest";
import { ONE_MOMENT } from "../../src/html.js";
import { Keys } from "../../src/keys.js";
import { BANK_WORDS } from "../../src/words.js";
import { WORDS } from "../../src/worker/words.js";
import { everyBankPage, OTHER, ownWords } from "../support/bank-pages.js";
import { CLAUDE, field, heading, pathOf, PIN, server } from "../support/server.js";
import { seePage } from "../support/pages.js";
import { call, fileForm, until } from "../support/setup.js";

type Server = Awaited<ReturnType<typeof server>>;

describe.each(["en", "fi"] as const)("every page, in %s", (language) => {
  const w = WORDS[language];
  const headers = { "Accept-Language": language === "fi" ? "fi-FI,en;q=0.5" : "en-GB" };
  /** Sees one page: its heading, and everything pages.ts asks of all of them */
  const see = async (res: Response | Promise<Response>, title: string, options: Parameters<typeof seePage>[3] = {}, status = 200) => {
    const html = await seePage(await res, `Server ${language}`, title, options);
    expect({ title: heading(html), status: (await res).status }).toEqual({ title, status });
    expect((await res).headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(OTHER[language].exec(ownWords(html))?.[0]).toBeUndefined();
    return html;
  };

  test("connecting an assistant", async () => {
    const at = await server();
    const get = (path: string) => at.get(path, { headers });
    await at.connectBank();
    await see(get("/"), w.which);
    for (const [key, name] of [["claude", "Claude"], ["chatgpt", "ChatGPT"]] as const) {
      expect(await see(get(`/?for=${key}`), w.copyAddress)).toContain(`data-copy="${at.origin}/mcp"`);
      await see(get(`/?for=${key}&then=add`), w.addIn(name));
    }
    await see(get("/?for=muse"), w.copyMessage);
    await see(get("/?for=muse&then=add"), w.pasteIn("Muse"));
    await see(get("/?for=other"), w.copyAddress);
    await see(get("/?for=other&then=add"), w.pasteIn(undefined));
    await see(get("/?for=constructor"), w.which);

    await see(get((await at.asking()).page), w.letUse("Claude"));
    await see(get((await at.asking("https://unknown.example/back", "Bank <b>Official</b>")).page), w.letUse("unknown.example"), { words: 50 });
    const own = await see(get((await at.asking("http://127.0.0.1:4000/back", "My app")).page), w.letUse(w.appHere));
    await see(at.send("/authorize", { id: field(own, "id"), pin: "wrong" }, headers), w.letUse(w.appHere), { words: 50 }, 400);
    const done = await see(at.send("/authorize", { id: field(own, "id"), pin: PIN }, headers), w.connected);
    expect(done).toContain(`http-equiv="refresh" content="0;url=http://127.0.0.1:4000/back?code=`);
    await see(at.send("/authorize", { id: field(own, "id"), pin: PIN }, headers), w.tooOld, {}, 400);
    await see(get("/no"), w.notConnected);
    await see(get("/authorize?client_id=none"), w.incomplete, {}, 400);
  });

  test("the settings", async () => {
    const at = await server({ bindings: { UPDATES_OFF: "someone/their-copy#main" } });
    const get = (path: string) => at.get(path, { headers });
    const send = (path: string, form: Record<string, string>) => at.send(path, form, headers);
    await see(get("/settings"), w.enterPin);
    await see(send("/settings", { pin: "0000", to: "/settings" }), w.enterPin, {}, 400);
    await at.open();
    await see(get("/settings"), w.settings);
    await see(get("/settings?show=assistants"), w.nobodyCan);
    await at.connect(CLAUDE);
    await at.connect("https://unknown.example/back", "Something");
    const all = await see(get("/settings?show=assistants"), w.whoCan);
    const idOf = (name: string) => new RegExp(`show=assistants&#38;app=([^"]+)"><span>${name}<`).exec(all)?.[1] ?? "";
    const [claude, unknown] = [idOf("Claude"), idOf("Something")];
    await see(get(`/settings?show=assistants&app=${claude}`), w.disconnectWho("Claude"));
    expect(await see(get(`/settings?show=assistants&app=${unknown}`), w.disconnectWho("Something"))).toContain("unknown.example");
    await see(send("/settings", { action: "disconnect", app: claude }), w.disconnected("Claude"));
    const updates = await see(get("/settings?show=updates"), w.updatesTitle);
    const github = new URL(/href="(https:\/\/github\.com\/[^"]+)"/.exec(updates)![1]!.replaceAll("&#38;", "&"));
    expect(github.pathname).toBe("/someone/their-copy/new/main");
    expect(github.searchParams.get("filename")).toBe(".github/workflows/update-bank-mcp-app.yml");
    await see(send("/settings", { action: "close" }), w.settingsClosed);
    await see(get("/settings"), w.enterPin);
  });

  test("the bank", async () => {
    const at = await server();
    await see(at.get("/bank", { headers }), w.enterPin);
    await at.send("/settings", { pin: PIN, to: "/bank" });
    await everyBankPage({
      bank: at.bank,
      language,
      returns: true,
      back: `${at.origin}/bank/back`,
      see,
      get: (path) => at.get(`/bank${path.startsWith("?") || !path ? path : `/${path}`}`, { headers }),
      send: (form) => at.send("/bank", form, headers),
    });
    // From the bank's page a browser brings no cookie: this page sends it on, with it
    at.cookies.clear();
    const moment = await see(at.get("/bank/back?code=1&state=2", { headers }), ONE_MOMENT[language]);
    expect(moment).toContain(`http-equiv="refresh" content="0;url=/bank/back?code=1&#38;state=2&#38;again=1"`);
    await see(at.get("/bank/back?code=1&state=2&again=1", { headers }), w.enterPin);
  });

  test("a server that isn't ready says what to do", async () => {
    const no = await server({ bindings: { OWNER_PIN: "" } });
    await see(no.get("/", { headers }), w.pinFirst, { technical: true }, 503);
    await see(no.send("/settings", { pin: "", to: "/settings" }, headers), w.enterPin, {}, 400);
    const short = await server({ bindings: { OWNER_PIN: "24681", TOKEN_ENCRYPTION_KEY: "short" } });
    await see(short.get("/", { headers }), w.pinTooShort, { technical: true }, 503);
    const easy = await server({ bindings: { OWNER_PIN: "123456" } });
    await see(easy.get("/", { headers }), w.pinTooEasy, { technical: true }, 503);
    expect((await easy.send("/settings", { pin: "123456", to: "/settings" })).status).toBe(400);
    const key = await server({ bindings: { TOKEN_ENCRYPTION_KEY: "short" } });
    await see(key.get("/", { headers }), w.keyTooShort, { technical: true }, 503);
  });
});

describe("a bank is connected only by the owner", () => {
  const w = BANK_WORDS.en;
  /** Allowed at the bank, and on the way back */
  const allowed = async (at: Server) => pathOf(at.bank.allowAt(await at.starts()));
  const title = async (res: Response | Promise<Response>) => heading(await (await res).text());
  const names = async (at: Server) => /<small>([^<]*)<\/small>/.exec(await (await at.get("/settings")).text())?.[1];

  test("without the PIN there's nothing to see, to start or to finish", async () => {
    const at = await server();
    await at.registers();
    const back = await allowed(at);
    const heard = at.bank.heard.length;
    const cookies = new Map(at.cookies);
    at.cookies.clear();
    for (const res of [at.get("/bank"), at.get("/bank?show=file"), at.get("/bank/go"), at.get(`${back}&again=1`), ...["look", "restart", "delete", "disconnect", "fetch"].map((action) => at.send("/bank", { action, n: "1" })), at.send("/bank", { action: "start", bank: "Danske Bank" }), at.send("/bank", fileForm(at.bank.register(`${at.origin}/bank/back`)))]) expect(await title(res)).toBe("Enter your PIN");
    // Neither does what the bank's page sent, before the PIN
    expect(await title(at.get(back))).toBe("One moment…");
    expect(at.bank.heard).toHaveLength(heard);
    // A file that came too late isn't kept, and after the PIN the person is where they choose it
    expect(field(await (await at.send("/bank?show=file", fileForm(at.bank.register(`${at.origin}/bank/back`)))).text(), "to")).toBe("/bank?show=file");
    // The owner's own browser, whose settings have closed: the PIN, and it goes on where it was
    const html = await (await at.get(`${back}&again=1`)).text();
    const res = await at.send("/settings", { pin: PIN, to: field(html, "to").replaceAll("&#38;", "&") });
    expect(res.headers.get("Location")).toBe(`${back}&again=1`);
    expect(await title(at.get(res.headers.get("Location")!))).toBe(w.done("Danske Bank"));
    expect(cookies.size).toBeGreaterThan(0);
  });

  test("a file that's too large is refused, also when nobody said how large it is", async () => {
    const at = await server();
    await at.send("/settings", { pin: PIN, to: "/bank" });
    let left = 100;
    const body = new ReadableStream<Uint8Array>({ pull: (c) => (left-- ? c.enqueue(new Uint8Array(100_000)) : c.close()) });
    const res = await at.get("/bank?show=file", { method: "POST", headers: { Origin: at.origin, "Content-Type": "multipart/form-data; boundary=x" }, body, duplex: "half" } as RequestInit);
    expect(await res.text()).toContain(BANK_WORDS.en.tooLarge);
    expect(left).toBe(-1);
  });

  test("somebody else's consent isn't taken, and doesn't spoil the one that's open", async () => {
    const at = await server();
    await at.registers();
    const mine = await allowed(at);
    const { state } = Object.fromEntries(new URLSearchParams(mine.split("?")[1]));
    // Someone allows it at the bank for their own accounts, and leads the owner's browser here with it
    for (const query of ["code=theirs&state=theirs", "code=theirs", "", `code=theirs&state=${state!.slice(0, -1)}`, `code=theirs&state=x&state=${state}`]) expect(await title(at.get(`/bank/back?${query}`)), query).toBe(w.otherTitle);
    expect(at.bank.asks(/^\/sessions/, "POST")).toHaveLength(0);
    expect(await names(at)).toBe("None yet");
    expect(await title(at.get(mine))).toBe(w.done("Danske Bank"));
    expect(await names(at)).toBe("Danske Bank");
  });

  test("other sites can't press the buttons", async () => {
    const at = await server();
    await at.connectBank();
    const theirs: Record<string, string>[] = [{ Origin: "https://evil.example" }, { Origin: "null" }, { Origin: "https://evil.example", "Sec-Fetch-Site": "same-origin" }];
    for (const headers of theirs) {
      for (const action of ["delete", "disconnect", "start", "restart"]) expect((await at.send("/bank", { action, n: "1", bank: "Danske Bank" }, headers)).status).toBe(403);
      expect((await at.send("/settings", { action: "close" }, headers)).status).toBe(403);
      expect((await at.send("/settings", { pin: PIN, to: "/settings" }, headers)).status).toBe(403);
    }
    // A link of theirs changes nothing either
    for (const query of ["action=delete", "show=delete", "action=disconnect&n=1"]) await at.get(`/bank?${query}`);
    expect(await names(at)).toBe("Danske Bank");
    // And the cookie isn't theirs to use: never sent along, never read by a script
    const cookie = (await at.open()).headers.get("Set-Cookie")!;
    expect(cookie).toMatch(/^__Host-settings=.+; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=(900|899)$/);
  });

  test("an answer that comes several times is used once", async () => {
    const at = await server();
    await at.registers();
    const back = await allowed(at);
    const pages = await Promise.all([at.get(back), at.get(back), at.get(back)]);
    for (const p of [...pages, await at.get(back)]) expect(await title(p)).toBe(w.done("Danske Bank"));
    expect(at.bank.asks(/^\/sessions$/, "POST")).toHaveLength(1);
  });

  test("one that failed isn't sent again, not even after the server was started again", async () => {
    const at = await server();
    await at.registers();
    const back = await allowed(at);
    let answer = () => {};
    at.bank.instead = (h) => (h.path === "/sessions" ? new Promise((done) => (answer = () => done({ status: 503 }))) : undefined);
    const first = at.get(back).catch(() => undefined);
    await until("the bank to be asked", () => at.bank.asks(/^\/sessions$/, "POST").length === 1);
    await at.restart();
    at.bank.instead = () => undefined;
    expect(await title(at.get(back))).toBe(w.failedTitle);
    expect(at.bank.asks(/^\/sessions$/, "POST")).toHaveLength(1);
    answer();
    await first;
  });

  test("deleting everything while the bank answers isn't undone by the answer, and the consent is ended", async () => {
    const at = await server();
    await at.registers();
    const back = await allowed(at);
    at.bank.instead = async (h) => {
      if (h.path === "/sessions") await at.send("/bank", { action: "delete" });
      return undefined;
    };
    expect(await title(at.get(back))).toBe(w.failedTitle);
    expect(await names(at)).toBe("None yet");
    expect([...at.bank.sessions.values()].map((s) => s.ended)).toEqual(["CLOSED_SESSION"]);
  });

  test("a new consent that fails leaves the old one as it was; one that works ends the old one", async () => {
    const at = await server();
    await at.connectBank();
    at.bank.instead = (h) => (h.path === "/sessions" ? { status: 422, body: '{"error":"WRONG_AUTHORIZATION_CODE"}' } : undefined);
    expect(await title(at.get(await allowed(at)))).toBe(w.failedTitle);
    expect(await call(await at.assistant(), "bank_accounts")).toContain("1,834.56 €");
    at.bank.instead = () => undefined;
    expect(await title(at.get(await allowed(at)))).toBe(w.done("Danske Bank"));
    expect([...at.bank.sessions.values()].map((s) => s.ended)).toEqual(["CLOSED_SESSION", undefined]);
    expect(await call(await at.assistant(), "bank_payments")).toContain(at.bank.all);
  });

  test("disconnecting ends the consent and deletes the payments; deleting everything takes the key too", async () => {
    const at = await server();
    await at.connectBank();
    const client = await at.assistant();
    await until("everything to be fetched", async () => (await call(client, "bank_payments")).startsWith(at.bank.all));
    await at.send("/bank", { action: "disconnect", n: "1", bank: "Danske Bank" });
    expect(await call(client, "bank_payments")).toContain("No bank is connected yet");
    expect(await title(at.get("/bank"))).toBe(w.yourBanksNone);
    await at.send("/bank", { action: "delete" });
    expect(await title(at.get("/bank"))).toBe(w.mayThey);
    expect([...at.bank.sessions.values()].map((s) => s.ended)).toEqual(["CLOSED_SESSION"]);
  });
});

describe("the PIN", () => {
  test("five wrong ones close the door for 15 minutes, for that address and not for others", async () => {
    const at = await server();
    const error = async (pin: string) => /role="alert">([^<]+)/.exec(await (await at.send("/settings", { pin, to: "/settings" })).text())?.[1];
    for (let i = 0; i < 4; i++) expect(await error("0000")).toContain("isn&#39;t right");
    expect(await error("0000")).toContain("in 15 minutes");
    expect(await error(PIN)).toContain("in 15 minutes");
    expect((await at.send("/settings", { pin: PIN, to: "/settings" }, { "CF-Connecting-IP": "192.0.2.1" })).status).toBe(303);
    // The same for connecting an assistant
    const html = await (await at.get((await at.asking()).page)).text();
    expect((await at.send("/authorize", { id: field(html, "id"), pin: PIN })).status).toBe(400);
  });

  test("the settings close 15 minutes after their last use, or two hours after the PIN, also for a browser that keeps the cookie", async () => {
    const key = "k".repeat(40);
    const at = await server({ bindings: { TOKEN_ENCRYPTION_KEY: key } });
    const keys = new Keys(key);
    const [minute, now] = [60_000, Date.now()];
    /** The page that comes, and for how many minutes from now it stays open after that */
    const then = async (until: number, last: number) => {
      at.cookies.set("__Host-settings", keys.sign("settings", { round: 0, pin: keys.fingerprint(PIN), until, last }));
      const title = heading(await (await at.get("/settings")).text());
      return [title, Math.round((keys.verify<{ until: number }>("settings", at.cookies.get("__Host-settings")!)!.until - now) / minute)];
    };
    expect(await then(now + minute, now + 60 * minute)).toEqual([WORDS.en.settings, 15]);
    expect(await then(now + minute, now + 5 * minute)).toEqual([WORDS.en.settings, 5]);
    expect((await then(now - 1, now + 60 * minute))[0]).toBe(WORDS.en.enterPin);
  });

  test("a new PIN closes settings that were open with the old one", async () => {
    const at = await server();
    await at.open();
    expect(heading(await (await at.get("/settings")).text())).toBe("Settings");
    const same = await server({ bindings: { OWNER_PIN: "135792" }, folder: at.folder });
    for (const [name, value] of at.cookies) same.cookies.set(name, value);
    expect(heading(await (await same.get("/settings")).text())).toBe("Enter your PIN");
  });

  test("closing the settings closes them in every browser", async () => {
    const at = await server();
    await at.open();
    const elsewhere = new Map(at.cookies);
    await at.send("/settings", { action: "close" });
    for (const [name, value] of elsewhere) at.cookies.set(name, value);
    expect(heading(await (await at.get("/settings")).text())).toBe("Enter your PIN");
  });

  test("nor does a page that was on its way when they were closed open them again", async () => {
    const at = await server();
    await at.registers();
    const go = at.bank.hold(/^\/application$/);
    const asked = at.bank.asks(/^\/application$/).length;
    const page = at.send("/bank", { action: "look" });
    await until("Enable Banking to be asked", () => at.bank.asks(/^\/application$/).length > asked);
    // In another browser
    const post = (form: Record<string, string>, cookie = "") => fetch(`${at.origin}/settings`, { method: "POST", redirect: "manual", headers: { Origin: at.origin, Cookie: cookie, "Accept-Language": "en" }, body: new URLSearchParams(form) });
    const cookie = (await post({ pin: PIN, to: "/settings" })).headers.getSetCookie()[0]!.split(";")[0]!;
    expect(heading(await (await post({ action: "close" }, cookie)).text())).toBe(WORDS.en.settingsClosed);
    go();
    await page;
    expect(heading(await (await at.get("/settings")).text())).toBe("Enter your PIN");
  });

  test("leads only to a page of this server", async () => {
    const at = await server();
    for (const to of ["https://evil.example/", "//evil.example/bank", "/bank/../x", "/bank\\@evil.example", "/settings\r\nX: 1", "/authorize", "/bank/back/x"]) {
      expect((await at.send("/settings", { pin: PIN, to })).headers.get("Location")).toBe("/settings");
    }
    expect((await at.send("/settings", { pin: PIN, to: "/bank?show=banks" })).headers.get("Location")).toBe("/bank?show=banks");
  });
});
