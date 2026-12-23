/** Registering the application, giving a consent, and ending it. */
import { createPrivateKey } from "node:crypto";
import { describe, expect, test } from "vitest";
import { newKeyPair, Passes } from "../src/bank/app.js";
import { OPEN_MS } from "../src/setup.js";
import { AT_PAGE, BACK, connected, onDisk, parts, registered, UNKNOWN } from "./support/setup.js";

const back = (address: string) => new URL(address).searchParams;

describe("the application", () => {
  test("its key pair is made here, and only the public half is shown", async () => {
    const { setup, store, folder } = await parts();
    expect(setup.registered()).toBe("no-key");
    await setup.prepare(BACK);
    const { key, shown } = store.note("app")!;
    expect(setup.form()).toEqual({ shown, back: BACK });
    expect(shown).toMatch(/^-----BEGIN PUBLIC KEY-----\n([A-Za-z0-9+/=]{1,64}\n)+-----END PUBLIC KEY-----$/);
    expect(createPrivateKey({ key: Buffer.from(key, "base64"), format: "der", type: "pkcs8" }).asymmetricKeyDetails?.modulusLength).toBe(2048);
    const disk = onDisk(folder);
    for (const secret of [key.slice(100, 140), shown.slice(60, 100), "localhost:52871"]) expect(disk).not.toContain(secret);
    // Opening the page again doesn't make another one: the person may have registered this one already
    await setup.prepare(BACK);
    expect(store.note("app")!.key).toBe(key);
  });

  test("its id is kept only once Enable Banking knows it with this key, this address, and for real accounts", async () => {
    const { bank, setup, store } = await parts();
    await setup.prepare(BACK);
    const { shown } = setup.form()!;
    expect(await setup.check("not an id")).toBe("not-an-id");
    expect(await setup.check(bank.register((await newKeyPair()).shown, BACK))).toBe("unknown");
    expect(await setup.check(bank.register(shown, BACK, { environment: "SANDBOX" }))).toBe("sandbox");
    expect(await setup.check(bank.register(shown, "https://localhost:1/x"))).toBe("address");
    bank.instead = () => "hang up";
    expect(await setup.check(bank.register(shown, BACK))).toBe("silent");
    expect(store.note("app")!.id).toBeUndefined();
    bank.instead = () => undefined;
    const id = bank.register(shown, BACK, { active: false });
    expect(await setup.check(` New application ${id.toUpperCase()} has been added. `)).toBe("inactive");
    expect(setup.registered()).toBe("yes");
    bank.applications.get(id)!.active = true;
    expect(await setup.check()).toBe("active");
  });

  test("each request carries a pass of ten minutes, and says honestly what asks", async () => {
    const { bank } = await registered();
    const { headers } = bank.heard.at(-1)!;
    const { iat, exp } = JSON.parse(Buffer.from(String(headers.authorization).split(".")[1]!, "base64url").toString());
    expect(exp - iat).toBeLessThanOrEqual(11 * 60);
    expect(headers["user-agent"]).toMatch(/^bank-mcp-app\/\d+\.\d+\.\d+$/);
    const passes = new Passes();
    const app = { ...(await newKeyPair()), back: BACK, id: "x" };
    const first = await passes.for(app, 1e12);
    expect(await passes.for(app, 1e12 + 200_000)).toBe(first);
    expect(await passes.for(app, 1e12 + 400_000)).not.toBe(first);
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
    pass(24 * 100);
    bank.accounts[1]!.linked = false;
    expect(await connect()).toBe("done");
    const after = store.accounts();
    expect(after.map((a) => [a.n, a.hash, a.current])).toEqual([[1, "hash-salary", true], [2, "hash-savings", false]]);
    expect(after[0]!.uid).not.toBe(before[0]!.uid);
    expect(store.payments(2)).toHaveLength(24);
    expect([...bank.sessions.values()].map((s) => s.ended)).toEqual(["CLOSED_SESSION", undefined]);
    expect(store.banks()).toHaveLength(1);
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

describe("what's kept", () => {
  test("nothing readable on the disk: no key, consent, account, name, amount or bank", async () => {
    const { folder, store, bank } = await connected();
    const disk = onDisk(folder);
    for (const text of ["Danske", "PILVI", "KULMAKAUPPA", "FI21", "0785", "Käyttötili", "890000", "hash-salary", "BEGIN PUBLIC", store.banks()[0]!.session!, store.accounts()[0]!.uid, [...bank.applications.keys()][0]!]) expect(disk).not.toContain(text);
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

  test("a bank is forgotten at once, also when Enable Banking doesn't answer", async () => {
    const { bank, store, setup } = await connected();
    bank.instead = (h) => (h.method === "DELETE" ? "hang up" : undefined);
    expect(await setup.disconnect(1)).toBe(false);
    expect(store.banks()).toEqual([]);
    expect(bank.asks(/^\/sessions\//, "DELETE")).toHaveLength(1);
  });
});
