/** Registering the application, giving a consent, and ending it. */
import { createPrivateKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { describe, expect, test } from "vitest";
import { type NotAKey, Passes, readKey } from "../src/bank/app.js";
import type { Known } from "../src/bank/client.js";
import type { Visitor } from "../src/bank/presence.js";
import { readSession } from "../src/bank/read.js";
import type { Database } from "../src/database.js";
import { OPEN_MS } from "../src/setup.js";
import type { Open, Store } from "../src/store.js";
import { type FakeBank, pair } from "./emulator/bank.js";
import { AT_PAGE, BACK, connected, onDisk, parts, registered, UNKNOWN, until } from "./support/setup.js";

const back = (address: string) => new URL(address).searchParams;

describe("the application", () => {
  test("its key comes from the file that Enable Banking's page saved, and the file's name says whose it is", async () => {
    const { bank, setup, store, folder } = await parts();
    expect(setup.registered()).toBe("no-key");
    const { id, name, text } = bank.register(BACK, { active: false });
    expect(await setup.take(text, name, BACK)).toBe("inactive");
    expect(setup.registered()).toBe("yes");
    const { key } = store.note("app")!;
    expect(store.note("app")).toEqual({ key, back: BACK, id });
    expect(createPrivateKey({ key: Buffer.from(key, "base64"), format: "der", type: "pkcs8" }).asymmetricKeyDetails?.modulusLength).toBe(4096);
    const disk = onDisk(folder);
    for (const secret of [key.slice(100, 140), text.slice(100, 140), id, "localhost:52871"]) expect(disk).not.toContain(secret);
    bank.applications.get(id)!.active = true;
    expect(await setup.check(BACK)).toBe("active");
    // Browsers and people change names, and files get other line ends and a byte order mark on their way
    for (const other of [name.replace(".pem", " (1).pem"), `${name}.txt`, id.toUpperCase(), `Copy of ${name}`]) expect(await setup.take(`\uFEFF${text.replaceAll("\n", "\r\n")}\r\n`, other, BACK)).toBe("active");
    expect(store.note("app")).toEqual({ key, back: BACK, id });
  });

  test("only when the file's name doesn't say, the person does", async () => {
    const { bank, setup, store } = await parts();
    const { id, text } = bank.register(BACK);
    expect(await setup.check(BACK, id)).toBe("not-an-id");
    expect(await setup.take(text, "key.pem", BACK)).toBe("which");
    expect(setup.registered()).toBe("not-yet");
    expect(bank.heard).toHaveLength(0);
    expect(await setup.check(BACK, "Virtanen")).toBe("not-an-id");
    expect(await setup.check(BACK, "11111111-2222-3333-4444-555555555555")).toBe("unknown");
    // A firewall says nothing about the key
    bank.instead = () => ({ status: 403, body: "<html></html>" });
    expect(await setup.check(BACK, id)).toBe("silent");
    bank.instead = () => undefined;
    expect(store.note("app")!.id).toBeUndefined();
    expect(await setup.check(BACK, ` bank-mcp-app (${id.toUpperCase()}) `)).toBe("active");
    expect(setup.registered()).toBe("yes");
  });

  test("is kept only once Enable Banking knows it with this key, and for real accounts", async () => {
    const { bank, setup } = await parts();
    const take = ({ name, text }: { name: string; text: string }) => setup.take(text, name, BACK);
    const good = bank.register(BACK);
    expect(await take({ name: bank.register(BACK, { key: 1 }).name, text: good.text })).toBe("unknown");
    expect(await take(bank.register(BACK, { environment: "SANDBOX" }))).toBe("sandbox");
    bank.instead = () => "hang up";
    expect(await take(good)).toBe("silent");
    expect(setup.registered()).toBe("no-key");
    bank.instead = () => undefined;
    expect(await take(good)).toBe("active");
    // One that was taken stays when the next file is wrong
    expect(await take({ ...good, text: pair(1).privateKey })).toBe("unknown");
    expect(await take({ ...good, text: "Virtanen" })).toBe("other");
    expect(await setup.check(BACK)).toBe("active");
  });

  test("made earlier for another address: the file is good, and it's told until the address is right", async () => {
    const { bank, setup, store } = await parts();
    const { id, name, text } = bank.register("https://localhost:1/x");
    expect(await setup.take(text, name, BACK)).toBe("address");
    expect(await setup.check(BACK)).toBe("address");
    bank.applications.get(id)!.redirect_urls.push(BACK);
    // Without the file, which may have been deleted by now
    expect(await setup.check(BACK)).toBe("active");
    expect(store.note("app")!.back).toBe(BACK);
  });

  test("isn't changed under a bank that gets connected meanwhile, whichever is first", async () => {
    const both = async () => {
      const all = await registered();
      await all.setup.start("Danske Bank", "en", UNKNOWN);
      const allowed = back(all.bank.allowAt(all.setup.waiting()!.url));
      const other = all.bank.register(BACK, { key: 1 });
      const heard = (path: RegExp, method?: string) => until("the first of them to ask", () => all.bank.asks(path, method).length > 0);
      return { ...all, other, heard, finish: () => all.setup.finish(allowed, UNKNOWN), take: (name = other.name) => all.setup.take(other.text, name, BACK) };
    };
    {
      const { bank, setup, store, id, finish, take, heard } = await both();
      const go = bank.hold(/^\/sessions$/);
      const finished = finish();
      await heard(/^\/sessions$/, "POST");
      const taken = take();
      go();
      expect([await finished, await taken]).toEqual(["done", "busy"]);
      expect(await take("no-id.pem")).toBe("busy");
      expect(store.note("app")!.id).toBe(id);
      // The one that it's connected with may be looked at again
      expect(await setup.check(BACK)).toBe("active");
      expect(await setup.take(pair().privateKey, `${id}.pem`, BACK)).toBe("active");
    }
    {
      const { bank, store, other, finish, take, heard } = await both();
      bank.heard.length = 0;
      const go = bank.hold(/^\/application$/);
      const taken = take();
      await heard(/^\/application$/);
      const finished = finish();
      go();
      expect([await finished, await taken]).toEqual(["failed", "active"]);
      expect(store.note("app")!.id).toBe(other.id);
      // What the bank allowed for the other one doesn't go on
      expect(store.banks()).toEqual([]);
      expect([...bank.sessions.values()].map((s) => s.ended)).toEqual(["CLOSED_SESSION"]);
    }
  });

  test("nothing that was on its way is saved after everything was deleted, also by another process", async () => {
    const { bank, setup, store, folder } = await parts();
    const good = bank.register(BACK);
    const deletedDuring = async (path: RegExp, action: () => Promise<unknown>) => {
      bank.heard.length = 0;
      const go = bank.hold(path);
      const going = action();
      await until("it to ask", () => bank.heard.some((h) => path.test(h.path)));
      await (await parts({ folder, bank })).setup.deleteAll();
      go();
      return going;
    };
    await deletedDuring(/^\/application$/, () => setup.take(good.text, good.name, BACK));
    expect(store.note("app")).toBeUndefined();
    // Before it's even its turn
    const taken = setup.take(good.text, "no-id.pem", BACK);
    await setup.deleteAll();
    await taken;
    expect(store.note("app")).toBeUndefined();
    expect(await setup.take(good.text, good.name, BACK)).toBe("active");
    expect(await deletedDuring(/^\/auth$/, () => setup.start("Danske Bank", "en", UNKNOWN))).toBe(false);
    expect(store.note("open")).toBeUndefined();
    expect(setup.registered()).toBe("no-key");
  });

  test("a file that isn't the key: said in one word, without what's in it", async () => {
    const rsa = (bits: number) => generateKeyPairSync("rsa", { modulusLength: bits }).privateKey;
    const { privateKey: ec } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const pem = (key: KeyObject, type: "pkcs8" | "pkcs1" = "pkcs8") => key.export({ type: type as "pkcs8", format: "pem" }).toString();
    const good = pair().privateKey;
    const wrong: [string, NotAKey][] = [
      ["-----BEGIN CERTIFICATE-----\nMIIC\n-----END CERTIFICATE-----", "certificate"],
      ["-----BEGIN TRUSTED CERTIFICATE-----\nMIIC\n-----END TRUSTED CERTIFICATE-----", "certificate"],
      [pair().publicKey, "public"],
      ["-----BEGIN RSA PUBLIC KEY-----\nMIIC\n-----END RSA PUBLIC KEY-----", "public"],
      [rsa(2048).export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: "invented" }).toString(), "locked"],
      [rsa(2048).export({ type: "pkcs1", format: "pem", cipher: "aes-256-cbc", passphrase: "invented" }).toString(), "locked"],
      [pem(rsa(2048), "pkcs1"), "other"],
      [pem(rsa(1024)), "other"],
      [pem(ec), "other"],
      ["", "other"],
      ["%PDF-1.7 \0\u0001", "other"],
      [good.replace(/\n[^\n]+\n/, "\n"), "other"],
      [`${good}${good}`, "other"],
      [good.slice(0, -40), "other"],
    ];
    for (const [text, why] of wrong) expect([text.slice(0, 40), await readKey(text)]).toEqual([text.slice(0, 40), why]);
    expect(await readKey(good)).toEqual({ key: expect.stringMatching(/^MII[A-Za-z0-9+/=]+$/) });
  });

  test("registered when the key was still made here: goes on working, finished or not", async () => {
    // What was kept then had the key's public half too
    const { publicKey, privateKey } = pair(1);
    const old = { key: privateKey.replace(/-----[^-]+-----|\s/g, ""), shown: publicKey.trim(), back: BACK };
    const { bank, setup, store } = await parts();
    const id = bank.registerKey(publicKey, BACK);
    store.setNote("app", { ...old, id });
    expect(setup.registered()).toBe("yes");
    expect(await setup.start("Danske Bank", "en", UNKNOWN)).toBe(true);
    expect(await setup.finish(back(bank.allowAt(setup.waiting()!.url)), UNKNOWN)).toBe("done");
    expect(await setup.check(BACK)).toBe("active");
    // Only the id was missing
    await setup.disconnect(1);
    store.setNote("app", old);
    expect(setup.registered()).toBe("not-yet");
    expect(await setup.check(BACK, id)).toBe("active");
  });

  test("each request carries a pass of ten minutes, and says honestly what asks", async () => {
    const { bank } = await registered();
    const { headers } = bank.heard.at(-1)!;
    const { iat, exp } = JSON.parse(Buffer.from(String(headers.authorization).split(".")[1]!, "base64url").toString());
    expect(exp - iat).toBeLessThanOrEqual(11 * 60);
    expect(headers["user-agent"]).toMatch(/^bank-mcp-app\/\d+\.\d+\.\d+$/);
    const passes = new Passes();
    const [one, other] = [pair(0), pair(1)].map(({ privateKey }) => ({ key: privateKey.replace(/-----[^-]+-----|\s/g, ""), back: BACK, id: "x" }));
    const first = await passes.for(one!, 1e12);
    expect(await passes.for(one!, 1e12 + 200_000)).toBe(first);
    expect(await passes.for(one!, 1e12 + 400_000)).not.toBe(first);
    // Nor with another key for the same application
    const last = await passes.for(one!, 2e12);
    expect(await passes.for(other!, 2e12)).not.toBe(last);
  });
});

describe("a consent", () => {
  test("asks for reading only, for as long as the bank allows, and for a private person", async () => {
    const { bank, setup } = await registered();
    expect((await setup.banks()).map((b) => b.name)).toEqual(["Danske Bank", "Nordea", "OP", "S-Pankki"]);
    expect(await setup.start("No Such Bank", "en", UNKNOWN)).toBe(false);
    expect(await setup.start("Danske Bank", "fi", UNKNOWN)).toBe(true);
    const { body } = bank.asks(/^\/auth$/, "POST")[0]!;
    expect(body).toMatchObject({ aspsp: { name: "Danske Bank", country: "FI" }, access: { balances: true, transactions: true }, redirect_url: BACK, psu_type: "personal", language: "fi" });
    expect(Date.parse(body["access"].valid_until) - Date.now()).toBeGreaterThan(179 * 86_400_000);
    expect(body["state"]).toMatch(/^[\w-]{22}$/);
  });

  test("counts only with the state of the one that's open", async () => {
    const { bank, setup, store } = await registered();
    expect(await setup.finish(back(`${BACK}?code=x&state=y`), UNKNOWN)).toBe("nothing");
    await setup.start("Danske Bank", "en", UNKNOWN);
    const good = back(bank.allowAt(setup.waiting()!.url));
    expect(await setup.finish(back(`${BACK}?code=${good.get("code")}`), UNKNOWN)).toBe("other");
    expect(await setup.finish(back(`${BACK}?code=${good.get("code")}&state=${"x".repeat(22)}`), UNKNOWN)).toBe("other");
    // None of these reached Enable Banking, and the right one still works
    expect(bank.asks(/^\/sessions$/, "POST")).toHaveLength(0);
    expect(await setup.finish(good, UNKNOWN)).toBe("done");
    expect(store.banks()).toHaveLength(1);
  });

  test("is good once, however often it comes back", async () => {
    const { bank, setup } = await registered();
    await setup.start("Danske Bank", "en", UNKNOWN);
    const good = back(bank.allowAt(setup.waiting()!.url));
    expect(await Promise.all([setup.finish(good, UNKNOWN), setup.finish(good, UNKNOWN)])).toEqual(["done", "done"]);
    expect(await setup.finish(good, UNKNOWN)).toBe("done");
    expect(bank.asks(/^\/sessions$/, "POST")).toHaveLength(1);
    expect(setup.waiting()).toBeUndefined();
  });

  test("not after twenty minutes, nor after another was started", async () => {
    const { bank, setup, clock } = await registered();
    await setup.start("Danske Bank", "en", UNKNOWN);
    const first = back(bank.allowAt(setup.waiting()!.url));
    await setup.start("OP", "en", UNKNOWN);
    expect(await setup.finish(first, UNKNOWN)).toBe("other");
    const second = back(bank.allowAt(setup.waiting()!.url));
    clock.ms += OPEN_MS + 1;
    expect(await setup.finish(second, UNKNOWN)).toBe("nothing");
  });

  test("the person says no, or the bank fails, or nobody answers: nothing is connected, and the code isn't sent again", async () => {
    const { bank, setup, store } = await registered();
    const start = async () => {
      await setup.start("Danske Bank", "en", UNKNOWN);
      return setup.waiting()!.url;
    };
    expect(await setup.finish(back(bank.allowAt(await start(), "no")), UNKNOWN)).toBe("no");
    const lost = back(bank.allowAt(await start()));
    bank.instead = (h) => (h.path === "/sessions" ? "hang up" : undefined);
    expect(await setup.finish(lost, UNKNOWN)).toBe("silent");
    expect(await setup.finish(lost, UNKNOWN)).toBe("silent");
    expect(bank.asks(/^\/sessions$/, "POST")).toHaveLength(1);
    bank.instead = (h) => (h.path === "/sessions" ? { status: 400, body: `{"error":"EXPIRED_AUTHORIZATION_CODE"}` } : undefined);
    expect(await setup.finish(back(bank.allowAt(await start())), UNKNOWN)).toBe("failed");
    expect(store.banks()).toEqual([]);
    // The bank may have given that one, unlike the one before
    const trying = store.note("trying")?.length ?? 0;
    bank.instead = (h) => (h.path === "/sessions" ? { status: 403, body: "<html></html>" } : undefined);
    expect(await setup.finish(back(bank.allowAt(await start())), UNKNOWN)).toBe("failed");
    expect(store.note("trying")).toHaveLength(trying + 1);
  });

  test("without a linked account, or with a company's only: ended again at once", async () => {
    const { bank, setup, store } = await registered();
    const go = async () => {
      await setup.start("Danske Bank", "en", UNKNOWN);
      return setup.finish(back(bank.allowAt(setup.waiting()!.url)), UNKNOWN);
    };
    for (const a of bank.accounts) a.linked = false;
    expect(await go()).toBe("none");
    bank.accounts[0]!.linked = true;
    bank.accounts[0]!.usage = "ORGA";
    expect(await go()).toBe("business");
    expect([...bank.sessions.values()].map((s) => s.ended)).toEqual(["CLOSED_SESSION", "CLOSED_SESSION"]);
    expect(store.banks()).toEqual([]);
    bank.accounts[1]!.linked = true;
    expect(await go()).toBe("done");
    expect(store.accounts().map((a) => a.label)).toEqual(["Säästötili"]);
  });

  test("a new one takes the old one's place: accounts keep their numbers and history, and the old consent is ended", async () => {
    const { bank, store, connect, pass } = await connected();
    const before = store.accounts();
    // 24 months of them, or 25 when today is their day
    const kept = store.payments(2).length;
    expect(kept).toBeGreaterThanOrEqual(24);
    pass(24 * 100);
    bank.accounts[1]!.linked = false;
    expect(await connect()).toBe("done");
    const after = store.accounts();
    expect(after.map((a) => [a.n, a.hash, a.current])).toEqual([[1, "hash-salary", true], [2, "hash-savings", false]]);
    expect(after[0]!.uid).not.toBe(before[0]!.uid);
    expect(store.payments(2)).toHaveLength(kept);
    expect([...bank.sessions.values()].map((s) => s.ended)).toEqual(["CLOSED_SESSION", undefined]);
    expect(store.banks()).toHaveLength(1);
  });

  test("two accounts with one number, in two currencies: each keeps its own payments, whichever comes first", async () => {
    const krona = (bank: FakeBank) => {
      const [first, second] = bank.accounts;
      Object.assign(second!, { hash: first!.hash, iban: first!.iban, currency: "SEK" });
    };
    const { bank, store, connect, pass } = await connected({ before: krona });
    const accounts = store.accounts().map((a) => [a.n, a.currency, store.payments(a.n).length]);
    expect(accounts).toEqual(["EUR", "SEK"].map((currency, i) => [i + 1, currency, bank.accounts[i]!.payments.filter((p) => !p.status).length]));
    const saved = [store.payments(1), store.payments(2)];
    for (const change of [() => bank.accounts.reverse(), () => (bank.accounts[1]!.linked = false), () => (bank.accounts[1]!.linked = true)]) {
      change();
      pass(1);
      expect(await connect()).toBe("done");
      expect(store.accounts().map((a) => [a.n, a.currency])).toEqual([[1, "EUR"], [2, "SEK"]]);
      expect([store.payments(1), store.payments(2)]).toEqual(saved);
    }
  });

  test("an account whose currency or number the bank leaves out is known again, unless it could be either of two", async () => {
    const { store } = await parts();
    const found = (uid: string, more: { iban?: string; currency?: string } = {}) => ({ hash: "h", uid, label: "Tili", kind: "Account", iban: undefined, currency: undefined, ...more });
    const connect = (...accounts: ReturnType<typeof found>[]) => {
      store.connected({ name: "OP", session: "s", until: 0, needs: [] }, accounts);
      return store.accounts().map((a) => `${a.n} ${a.current ? a.uid : "-"} ${a.currency}`);
    };
    expect(connect(found("a", { iban: "FI1" }))).toEqual(["1 a undefined"]);
    expect(connect(found("b", { iban: "FI1", currency: "EUR" }))).toEqual(["1 b EUR"]);
    expect(connect(found("c", { currency: "SEK" }), found("d", { currency: "EUR" }))).toEqual(["1 d EUR", "2 c SEK"]);
    expect(connect(found("e"))).toEqual(["1 - EUR", "2 - SEK", "3 e undefined"]);
  });

  test("what the bank leaves out once isn't forgotten, so another account never takes this one's place", async () => {
    const { store } = await parts();
    const connect = (uid: string, more: { iban?: string; currency?: string }) => {
      store.connected({ name: "OP", session: "s", until: 0, needs: [] }, [{ hash: "h", uid, label: "Tili", kind: "Account", iban: undefined, currency: undefined, ...more }]);
      return store.accounts().map((a) => `${a.n} ${a.current ? a.uid : "-"} ${a.iban} ${a.currency}`);
    };
    expect(connect("a", { iban: "FI1", currency: "EUR" })).toEqual(["1 a FI1 EUR"]);
    expect(connect("b", {})).toEqual(["1 b FI1 EUR"]);
    expect(connect("c", { iban: "FI1", currency: "SEK" })).toEqual(["1 - FI1 EUR", "2 c FI1 SEK"]);
  });

  test("disconnected while a new one is on its way: it stays away, and the new one is ended too", async () => {
    const { bank, setup, store } = await connected();
    await setup.start("Danske Bank", "en", AT_PAGE);
    const back = new URL(bank.allowAt(setup.waiting()!.url)).searchParams;
    const go = bank.hold(/^\/sessions$/);
    const renewing = setup.finish(back, AT_PAGE);
    await until("the bank to be asked", () => bank.asks(/^\/sessions$/, "POST").length === 2);
    const gone = setup.disconnect(1);
    go();
    expect([await renewing, await gone]).toEqual(["failed", true]);
    expect([store.banks(), store.accounts(), store.note("job")]).toEqual([[], [], undefined]);
    expect([...bank.sessions.values()].map((s) => s.ended)).toEqual(["CLOSED_SESSION", "CLOSED_SESSION"]);
    // But one that they're still giving at the bank's page is meant
    await setup.start("Danske Bank", "en", AT_PAGE);
    expect(await setup.finish(new URL(bank.allowAt(setup.waiting()!.url)).searchParams, AT_PAGE)).toBe("done");
    await setup.start("Danske Bank", "en", AT_PAGE);
    await setup.disconnect(1);
    expect(await setup.finish(new URL(bank.allowAt(setup.waiting()!.url)).searchParams, AT_PAGE)).toBe("done");
  });

  test("two banks beside each other", async () => {
    const { store, connect, setup } = await connected();
    expect(await connect(AT_PAGE, "OP")).toBe("done");
    expect(store.banks().map((b) => b.name)).toEqual(["Danske Bank", "OP"]);
    expect(store.accounts()).toHaveLength(4);
    await setup.disconnect(1);
    expect(store.accounts().map((a) => a.bank)).toEqual([2, 2]);
  });
});

describe("two processes on one computer, the other one always just before a step of the first", () => {
  /** Runs `other` before the nth time that this one looks at what's saved or changes it. False when it doesn't come to that */
  function before(store: Store, nth: number, other: () => void): () => boolean {
    const db = (store as unknown as { db: Database }).db;
    const { all, run, whole } = db;
    let [left, inside] = [nth, false];
    const step = () => {
      if (!inside && left-- === 0) other();
    };
    db.all = (...args) => (step(), all(...args));
    db.run = (...args) => (step(), run(...args));
    db.whole = (work) => {
      step();
      const was = inside;
      inside = true;
      try {
        return whole(work);
      } finally {
        inside = was;
      }
    };
    return () => left < 0;
  }
  const alive = (bank: FakeBank) => [...bank.sessions].filter(([, s]) => !s.ended).map(([id]) => id);
  const kept = (store: Store) => [...store.banks().flatMap((b) => b.session ?? []), ...(store.note("unended") ?? [])];
  /** Whether Enable Banking confirms that a consent has ended */
  for (const confirms of [true, false]) {
    const world = async () => {
      const all = await connected({ before: (b) => b.accounts.forEach((a) => (a.payments = a.payments.slice(0, 2))) });
      const other = await parts({ folder: all.folder, bank: all.bank });
      // What's fetched afterwards makes no difference here
      all.sync.run = other.sync.run = async () => undefined;
      await all.setup.start("Danske Bank", "en", UNKNOWN);
      const allowed = back(all.bank.allowAt(all.setup.waiting()!.url));
      if (!confirms) all.bank.instead = (h) => (h.method === "DELETE" ? { status: 500 } : undefined);
      return { ...all, other, allowed };
    };

    test(`a renewal comes in, and the other disconnects or deletes${confirms ? "" : ", and nothing is confirmed"}`, async () => {
      for (const what of ["disconnect", "deleteAll"] as const) {
        for (let nth = 0; ; nth++) {
          const { bank, setup, store, other, allowed } = await world();
          let gone: Promise<boolean> | undefined;
          let used = false;
          const did = before(store, nth, () => {
            used = other.store.note("open")?.used === true;
            gone = what === "disconnect" ? other.setup.disconnect(1) : other.setup.deleteAll();
          });
          const ended = await setup.finish(allowed, UNKNOWN);
          const [came, sure] = [did(), await gone];
          if (!came) break;
          const at = `${what}, step ${nth}: ${ended}`;
          if (what === "deleteAll") {
            expect([other.store.note("app"), other.store.banks(), other.store.note("open"), other.store.note("trying"), other.store.note("unended")], at).toEqual([undefined, [], undefined, undefined, undefined]);
            if (sure) expect(alive(bank), at).toEqual([]);
          } else {
            // One that comes back after that is the person's latest word
            if (used) expect(other.store.banks(), at).toEqual([]);
            expect(alive(bank).filter((id) => !kept(other.store).includes(id)), at).toEqual([]);
            if (sure && used) expect(alive(bank).filter((id) => !other.store.note("unended")?.includes(id)), at).toEqual([]);
          }
          expect(other.store.note("trying"), at).toBeUndefined();
        }
      }
    });

    test(`the person disconnects or deletes, and the other saves a renewal${confirms ? "" : ", and nothing is confirmed"}`, async () => {
      for (const what of ["disconnect", "deleteAll"] as const) {
        for (let nth = 0; ; nth++) {
          const { bank, setup, store, other, allowed } = await world();
          // The bank has answered the other one, which has only to save it
          const steps = other.setup as unknown as { claim: (state: string, code: string) => { open: Open; app: Known }; came: (open: Open, app: Known, session: ReturnType<typeof readSession>, visitor: Visitor) => { saved?: object } };
          const { open, app } = steps.claim(allowed.get("state")!, allowed.get("code")!);
          const session = readSession(await other.api.session(app, allowed.get("code")!, undefined));
          let saved: object | undefined;
          const did = before(store, nth, () => ({ saved } = steps.came(open, app, session, UNKNOWN)));
          const sure = await (what === "disconnect" ? setup.disconnect(1) : setup.deleteAll());
          if (!did()) break;
          const at = `${what}, step ${nth}, ${saved ? "saved" : "not saved"}`;
          expect(other.store.banks(), at).toEqual([]);
          // What wasn't saved is ended by the other one, which goes on after this
          const left = alive(bank).filter((id) => saved || id !== session.id);
          if (what === "disconnect") expect(left.filter((id) => !kept(other.store).includes(id)), at).toEqual([]);
          else {
            if (sure) expect(alive(bank), at).toEqual([]);
            expect([other.store.note("open"), other.store.note("trying"), other.store.note("unended")], at).toEqual([undefined, undefined, undefined]);
          }
        }
      }
    });
  }

  test("the person disconnects one, and the other puts another bank in its place: that one stays", async () => {
    for (let nth = 0; ; nth++) {
      const { bank, setup, store, folder } = await connected({ before: (b) => b.accounts.forEach((a) => (a.payments = a.payments.slice(0, 2))) });
      const other = await parts({ folder, bank });
      const did = before(store, nth, () => {
        void other.setup.disconnect(1);
        other.store.connected({ name: "OP", session: "op", until: Date.now() + 86_400_000, needs: [] }, []);
      });
      await setup.disconnect(1, "Danske Bank");
      if (!did()) break;
      expect(other.store.banks(), `step ${nth}`).toMatchObject([{ n: 1, name: "OP", session: "op" }]);
      expect(bank.asks(/^\/sessions\/op$/, "DELETE"), `step ${nth}`).toEqual([]);
    }
  });

  test("everything is deleted, and registered anew: what the first one still ends isn't noted there", async () => {
    const { bank, setup, store, other, allowed, good } = await (async () => {
      const all = await registered();
      await all.setup.start("Danske Bank", "en", UNKNOWN);
      return { ...all, good: all.bank.register(BACK, { key: 1 }), other: await parts({ folder: all.folder, bank: all.bank }), allowed: back(all.bank.allowAt(all.setup.waiting()!.url)) };
    })();
    let go = () => {};
    const open = new Promise<void>((done) => (go = done));
    bank.instead = async (h) => {
      if (h.path === "/sessions") await open;
      return h.method === "DELETE" ? { status: 500 } : undefined;
    };
    const finishing = setup.finish(allowed, UNKNOWN);
    await until("the bank to be asked", () => bank.asks(/^\/sessions$/, "POST").length === 1);
    expect(await other.setup.deleteAll()).toBe(false);
    const taken = other.setup.take(good.text, good.name, BACK);
    go();
    expect([await finishing, await taken]).toEqual(["failed", "active"]);
    expect([store.note("trying"), store.note("unended")]).toEqual([undefined, undefined]);
    expect(await other.setup.deleteAll()).toBe(true);
  });
});

describe("what's kept", () => {
  test("nothing readable on the disk: no key, consent, account, name, amount or bank", async () => {
    const { folder, store, bank } = await connected();
    const disk = onDisk(folder);
    // Four characters can come up in what's sealed by chance, but hardly in two of them
    const another = onDisk((await connected()).folder);
    for (const text of ["FI21", "0785"]) expect(disk.includes(text) && another.includes(text), text).toBe(false);
    for (const text of ["Danske", "PILVI", "KULMAKAUPPA", "FI2112345600000785", "Käyttötili", "890000", "hash-salary", "PRIVATE KEY", store.banks()[0]!.session!, store.accounts()[0]!.uid, [...bank.applications.keys()][0]!]) expect(disk).not.toContain(text);
    expect(disk).toContain("sealed");
  });

  test("with another key it's gone, and the person starts anew", async () => {
    const { folder } = await connected();
    const { rmSync } = await import("node:fs");
    rmSync(`${folder}/key`);
    const again = await parts({ folder });
    expect([again.store.banks(), again.store.accounts(), again.setup.registered()]).toEqual([[], [], "no-key"]);
  });

  test("a sealed piece can't be put in another's place", async () => {
    const { folder, store } = await connected();
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(`${folder}/data.sqlite`);
    db.exec("UPDATE accounts SET sealed = (SELECT sealed FROM accounts WHERE n = 1) WHERE n = 2");
    db.close();
    expect(store.accounts().map((a) => a.n)).toEqual([1]);
  });

  test("deleting everything ends the consents, and says so when that isn't certain", async () => {
    const { bank, store, setup, folder } = await connected();
    expect(onDisk(folder)).toMatch(/[\w-]{100}/);
    expect(await setup.deleteAll()).toBe(true);
    expect([...bank.sessions.values()][0]!.ended).toBe("CLOSED_SESSION");
    expect([store.banks(), store.accounts(), store.payments(1), store.note("app"), setup.registered()]).toEqual([[], [], [], undefined, "no-key"]);
    // Nor is anything sealed left in the file
    expect(onDisk(folder)).not.toMatch(/[\w-]{100}/);
  });

  test("deleting everything asks again for an earlier consent that wasn't confirmed, and says so when it still isn't", async () => {
    const earlier: ((all: Awaited<ReturnType<typeof connected>>) => Promise<unknown>)[] = [
      // The one that a renewal took the place of
      ({ connect }) => connect(),
      ({ setup }) => setup.disconnect(1),
    ];
    for (const happens of earlier) {
      for (const answers of [true, false]) {
        const all = await connected();
        const [first] = all.bank.sessions.keys();
        const silent = (h: { path: string }) => (h.path === `/sessions/${first}` ? ("hang up" as const) : undefined);
        all.bank.instead = silent;
        await happens(all);
        if (answers) all.bank.instead = () => undefined;
        expect(await all.setup.deleteAll()).toBe(answers);
        expect([...all.bank.sessions.values()].every((s) => s.ended)).toBe(answers);
        expect(all.store.note("unended")).toBeUndefined();
      }
    }
    // Without the key it can't ask
    const { setup } = await connected();
    setup.restart();
    expect(await setup.deleteAll()).toBe(false);
    expect(await setup.deleteAll()).toBe(true);
  });

  test("deleting everything while an earlier consent is just being ended: that one is ended too, and nothing is left here", async () => {
    const { bank, connect, setup, store } = await connected();
    const ends = () => bank.asks(/^\/sessions\//, "DELETE").length;
    let go = () => {};
    const open = new Promise<void>((done) => (go = done));
    // Only the first request isn't answered
    bank.instead = async (h) => {
      if (h.method !== "DELETE" || ends() > 1) return undefined;
      await open;
      return "hang up";
    };
    const renewing = connect();
    await until("the earlier one to be ended", () => ends() === 1);
    const deleting = setup.deleteAll();
    go();
    await renewing;
    expect(await deleting).toBe(true);
    expect([...bank.sessions.values()].map((s) => s.ended)).toEqual(["CLOSED_SESSION", "CLOSED_SESSION"]);
    expect(store.note("unended")).toBeUndefined();
  });

  test("the earlier consent is noted together with its renewal, so it's known of even if the program stops right then", async () => {
    const { bank, connect, store, sync } = await connected();
    const before = store.banks()[0]!.session;
    const { first } = sync;
    let noted: unknown;
    sync.first = (...args) => {
      first.apply(sync, args);
      // As soon as that's saved, before anything else goes on
      queueMicrotask(() => (noted = [store.note("unended"), bank.asks(/^\/sessions\//, "DELETE").length]));
    };
    expect(await connect()).toBe("done");
    expect(noted).toEqual([[before], 0]);
    expect(store.note("unended")).toBeUndefined();
  });

  test("deleting everything while the bank is still giving a consent doesn't say that all have ended, also in another process", async () => {
    const { bank, setup, store, folder } = await registered();
    await setup.start("Danske Bank", "en", UNKNOWN);
    const allowed = back(bank.allowAt(setup.waiting()!.url));
    let go = () => {};
    const open = new Promise<void>((done) => (go = done));
    bank.instead = async (h) => {
      if (h.method === "DELETE") return "hang up";
      if (h.path === "/sessions") await open;
      return undefined;
    };
    const finishing = setup.finish(allowed, UNKNOWN);
    await until("the bank to be asked", () => bank.asks(/^\/sessions$/, "POST").length === 1);
    expect(await (await parts({ folder, bank })).setup.deleteAll()).toBe(false);
    go();
    expect(await finishing).toBe("failed");
    expect([...bank.sessions.values()].map((s) => s.ended)).toEqual([undefined]);
    expect([store.note("trying"), store.note("unended")]).toEqual([undefined, undefined]);
  });

  test("deleting everything goes by how each try ended", async () => {
    const { bank, setup, store, connect } = await connected();
    bank.instead = (h) => (h.path === "/sessions" ? { status: 400, body: `{"error":"EXPIRED_AUTHORIZATION_CODE"}` } : undefined);
    expect(await connect()).toBe("failed");
    bank.instead = () => undefined;
    expect(await connect()).toBe("done");
    expect(store.note("trying")).toBeUndefined();
    expect(await setup.deleteAll()).toBe(true);
    // No answer isn't a no: the bank may have given one
    const lost = await connected();
    lost.bank.instead = (h) => (h.path === "/sessions" ? "hang up" : undefined);
    expect(await lost.connect()).toBe("silent");
    lost.bank.instead = () => undefined;
    expect(await lost.connect()).toBe("done");
    expect(await lost.setup.deleteAll()).toBe(false);
  });

  test("a bank is forgotten at once, also when Enable Banking doesn't answer", async () => {
    const { bank, store, setup } = await connected();
    bank.instead = (h) => (h.method === "DELETE" ? "hang up" : undefined);
    expect(await setup.disconnect(1)).toBe(false);
    expect(store.banks()).toEqual([]);
    expect(bank.asks(/^\/sessions\//, "DELETE")).toHaveLength(1);
  });
});
