import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { RETURN_ADDRESS } from "../src/local/connect.js";
import { SALARY_ACCOUNT } from "./emulator/payments.js";
import { computer } from "./support/computer.js";
import { call, fileForm, onDisk, openStore, until } from "./support/setup.js";

const ended = (child: { once(event: "exit", fn: (code: number | null) => void): unknown }) => new Promise<number | null>((done) => child.once("exit", done));

describe("the command", () => {
  test("registers, connects a bank and answers, all from an assistant", async () => {
    const pc = await computer({ ready: false });
    const client = await pc.assistant();
    expect(await call(client, "bank_accounts")).toContain("No bank is connected yet");
    expect(await call(client, "bank_connect")).toContain("A page has opened in the person's browser");
    const person = await pc.person();
    expect(await person.registers()).toContain("Which bank?");
    expect(await person.connects()).toContain("Danske Bank is connected");
    expect(await call(client, "bank_accounts")).toContain("1,834.56 €");
    // Nobody's address or browser was made up for the bank
    expect(pc.bank.heard.flatMap((h) => Object.keys(h.headers)).filter((name) => name.startsWith("psu-"))).toEqual([]);
    if (process.platform !== "win32") {
      expect(statSync(pc.folder).mode & 0o777).toBe(0o700);
      for (const file of readdirSync(pc.folder)) expect(statSync(join(pc.folder, file)).mode & 0o077, file).toBe(0);
    }
    const disk = onDisk(pc.folder);
    for (const secret of [SALARY_ACCOUNT, "KOTIPESÄ", "Käyttötili", "PRIVATE KEY", [...pc.bank.sessions.keys()][0]!]) expect(disk, secret).not.toContain(secret);
  });

  test("the page belongs to the browser that the program opened, and to nobody else", async () => {
    const pc = await computer({ ready: false });
    await call(await pc.assistant(), "bank_connect");
    const { first, send } = await pc.person();
    for (const t of ["", "?t=", "?t=wrong"]) expect((await fetch(`${first.origin}/${t}`)).status).toBe(404);
    // Another website's form, and one that points its own name here
    const away = await fetch(first, { method: "POST", headers: { Origin: "https://evil.example" }, body: fileForm(pc.bank.register(RETURN_ADDRESS)) });
    expect(await away.text()).toContain("<h1>");
    expect(openStore(pc.folder).note("app")).toBeUndefined();
    await send(fileForm(pc.bank.register(RETURN_ADDRESS)));
    expect(openStore(pc.folder).note("app")).toBeDefined();
  });

  test("two assistants at once ask the bank once", async () => {
    const pc = await computer();
    // The answers of an hour ago are fresh enough; older ones aren't
    const store = openStore(pc.folder);
    for (const a of store.accounts()) store.changeAccount(a.n, (c) => void ((c.balancesAt = 1), (c.paymentsAt = 1)));
    const [one, two] = await Promise.all([pc.assistant(), pc.assistant()]);
    const answers = await Promise.all([call(one, "bank_accounts"), call(two, "bank_accounts"), call(one, "bank_recurring"), call(two, "bank_recurring")]);
    expect(answers[1]).toBe(answers[0]);
    expect(answers[3]).toBe(answers[2]);
    expect(answers[0]).toContain("As of today");
    expect(pc.bank.asks(/\/balances$/)).toHaveLength(2);
    expect(pc.bank.asks(/\/transactions$/).filter((h) => !h.query.has("continuation_key"))).toHaveLength(2);
  });

  test("ends with its assistant, also while it fetches", async () => {
    const pc = await computer();
    const store = openStore(pc.folder);
    for (const a of store.accounts()) store.changeAccount(a.n, (c) => void ((c.balancesAt = 1), (c.paymentsAt = 1)));
    pc.bank.hold(/transactions/);
    const child = pc.start();
    const end = ended(child);
    const say = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    say({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
    say({ method: "notifications/initialized" });
    say({ id: 2, method: "tools/call", params: { name: "bank_payments", arguments: {} } });
    await until("a question to the bank", () => pc.bank.asks(/transactions/).length > 0);
    const from = Date.now();
    child.stdin.end();
    expect(await end).toBe(0);
    expect(Date.now() - from).toBeLessThan(3000);
  });

  test("isn't stopped between the bank's consent and saving it", async () => {
    const pc = await computer({ ready: false });
    const child = pc.start(["connect"]);
    const end = ended(child);
    const person = await pc.person();
    await person.registers();
    pc.bank.instead = async (h) => {
      if (h.method === "POST" && h.path === "/sessions") {
        child.kill("SIGTERM");
        await new Promise((r) => setTimeout(r, 500));
      }
      return undefined;
    };
    await person.connects().catch(() => undefined);
    await end;
    const [session] = pc.bank.sessions.keys();
    expect(session).toBeDefined();
    expect(openStore(pc.folder).banks()[0]?.session).toBe(session);
  });

  test("connecting in a terminal, and then the probe", async () => {
    const pc = await computer({ ready: false });
    const run = pc.run(["connect"]);
    const person = await pc.person();
    await person.registers();
    await person.connects();
    expect(await run).toEqual({ code: 0, stderr: "", stdout: expect.stringMatching(/^A page has opened in your browser[^]*\nFinish on that page\. This waits until you're done there\.\n[^]*Your bank is connected\.[^]*\nDone\.\n$/) });
    expect(await pc.run(["probe"])).toMatchObject({ code: 0, stderr: "", stdout: expect.stringContaining("Everything was understood") });
    expect(pc.opened()).toHaveLength(1);
  });

  test("the person who doesn't want to gets their terminal back", async () => {
    const pc = await computer({ ready: false });
    const run = pc.run(["connect"]);
    await (await pc.person()).send({ action: "stop" });
    expect(await run).toMatchObject({ code: 1, stdout: expect.stringMatching(/No bank was connected\.\n$/) });
  });

  test("reset ends the consent and deletes everything, also a damaged file", async () => {
    const pc = await computer();
    const run = await pc.run(["reset"]);
    expect(run).toMatchObject({ code: 0, stdout: expect.stringContaining("Everything saved is deleted from") });
    expect(run.stdout).not.toContain("It isn't certain");
    // Which of the person's applications is left there
    expect(run.stdout).toContain(`Your application ${[...pc.bank.applications.keys()][0]} at Enable Banking stays`);
    expect([...pc.bank.sessions.values()].map((s) => s.ended)).toEqual(["CLOSED_SESSION"]);
    expect(openStore(pc.folder).accounts()).toEqual([]);
    writeFileSync(join(pc.folder, "data.sqlite"), "x".repeat(8192));
    expect(await pc.run(["connect"])).toMatchObject({ code: 1, stderr: expect.stringContaining("is damaged. The person can delete it with the command reset") });
    expect(await pc.run(["reset"])).toMatchObject({ code: 0, stdout: expect.stringContaining("It isn't certain that your bank's consent has ended") });
    expect(existsSync(join(pc.folder, "data.sqlite"))).toBe(false);
  });

  test("an unknown word explains what there is, and touches nothing", async () => {
    const pc = await computer({ ready: false });
    expect(await pc.run(["setup"])).toMatchObject({ code: 1, stdout: expect.stringContaining("connect   connect your bank") });
    expect(existsSync(pc.folder)).toBe(false);
  });
});
