/** What assistants meet: OAuth, the tools, and the same answers as from a person's own computer. */
import { describe, expect, test } from "vitest";
import { MOST_BYTES } from "../../src/bank/send.js";
import { passOn } from "../../src/worker/pass-on.js";
import { SALARY_ACCOUNT } from "../emulator/payments.js";
import { computer } from "../support/computer.js";
import { field, heading, PIN, server } from "../support/server.js";
import { call, onDisk } from "../support/setup.js";

const mcp = (origin: string, headers: Record<string, string> = {}) =>
  fetch(`${origin}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });

describe("connecting", () => {
  test("nobody gets in without a token, and everyone hears where to get one", async () => {
    const at = await server();
    const res = await mcp(at.origin, { "X-Connected": "made-up" });
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain("resource_metadata");
    const metadata = (await (await fetch(`${at.origin}/.well-known/oauth-authorization-server`)).json()) as { registration_endpoint: string };
    expect(metadata.registration_endpoint).toBe(`${at.origin}/register`);
    expect((await at.get("/nothing")).status).toBe(404);
    const guide = await (await at.get("/muse.md")).text();
    expect(guide).toContain(`${at.origin}/mcp`);
    // Access lasts an hour, so an assistant that never refreshes it would be out
    expect(guide).toContain(`\`${at.origin}/token\`, for exchanging the code after sign-in and for refreshing access later, never for registering`);
  });

  test("another browser can't allow what this one was asked, and a second press connects nothing more", async () => {
    const at = await server();
    const app = await at.asking();
    const id = field(await (await at.get(app.page)).text(), "id");
    const cookies = new Map(at.cookies);
    at.cookies.clear();
    expect((await at.send("/authorize", { id, pin: PIN })).status).toBe(400);
    for (const [name, value] of cookies) at.cookies.set(name, value);
    const answers = await Promise.all([1, 2].map(async () => (await at.get("/authorize", { method: "POST", body: new URLSearchParams({ id, pin: PIN }), headers: { Cookie: [...cookies].map((c) => c.join("=")).join("; ") } })).status));
    expect(answers.sort()).toEqual([200, 409]);
    await at.open();
    expect([...(await (await at.get("/settings?show=assistants")).text()).matchAll(/class="pick"/g)]).toHaveLength(1);
  });

  test("a disconnected assistant is out at once, also with tokens it still has", async () => {
    const at = await server();
    const app = await at.connect();
    expect((await mcp(at.origin, { Authorization: `Bearer ${app.access_token}` })).status).toBe(200);
    await at.open();
    const id = /app=([^"]+)"/.exec(await (await at.get("/settings?show=assistants")).text())![1]!;
    await at.send("/settings", { action: "disconnect", app: id });
    expect((await mcp(at.origin, { Authorization: `Bearer ${app.access_token}` })).status).toBe(401);
    expect((await app.renew(app.refresh_token)).ok).toBe(false);
  });

  test("a renewal that brings a disconnected assistant back in the OAuth library's storage doesn't let it in", async () => {
    const at = await server();
    const [gone, other] = [await at.connect(), await at.connect()];
    // Only what the object remembers, as if the library's own deletion had been overwritten
    const namespace = await at.mf.getDurableObjectNamespace("BANK");
    const object = namespace.get(namespace.idFromName("owner")) as unknown as { disconnect(grant: string): Promise<void> };
    await object.disconnect(gone.access_token.split(":")[1]!);
    const status = async (app: typeof gone) => [(await mcp(at.origin, { Authorization: `Bearer ${app.access_token}`, "X-Connected": "another" })).status, (await app.renew(app.refresh_token)).status];
    expect([await status(gone), await status(other)]).toEqual([[401, 400], [200, 200]]);
  });

  test("few apps can register, and errors lead only to addresses that are known", async () => {
    const at = await server();
    for (let i = 0; i < 5; i++) await at.register();
    await expect(at.register()).rejects.toThrow("429");
    const odd = await at.get("/authorize?client_id=none&redirect_uri=https://evil.example/&response_type=code");
    expect([odd.status, odd.headers.get("Location")]).toEqual([400, null]);
  });

  test("plain HTTP is moved to HTTPS, except on the developer's own computer", async () => {
    const at = await server();
    const res = await at.mf.dispatchFetch("http://bank.example.workers.dev/settings?a=1", { redirect: "manual" });
    expect([res.status, res.headers.get("Location")]).toEqual([308, "https://bank.example.workers.dev/settings?a=1"]);
    expect((await at.mf.dispatchFetch("https://a_b.example/")).status).toBe(404);
  });
});

/** Every tool with what matters about its arguments. */
const QUESTIONS: [name: string, args?: Record<string, unknown>][] = [
  ["bank_accounts"],
  ["bank_accounts", { numbers: true }],
  ["bank_accounts", { newest: true }],
  ["bank_payments"],
  ["bank_payments", { search: "pilvi", details: true, limit: 3 }],
  ["bank_payments", { account: 2, direction: "in", limit: 2 }],
  ["bank_payments", { account: 9 }],
  ["bank_payments", { from: "yesterday" }],
  ["bank_spending"],
  ["bank_spending", { search: "kulmakauppa" }],
  ["bank_recurring"],
  ["bank_recurring", { dearer: true }],
  ["bank_paid", { search: "hammas" }],
  ["bank_paid", { search: "404", amount: 34.1 }],
  ["bank_upcoming"],
  ["bank_upcoming", { days: 7 }],
];

describe("the same as on a person's own computer", () => {
  test("all tools, with the same answers", async () => {
    const [here, there] = [await computer(), await server()];
    await there.connectBank();
    const [mine, theirs] = [await here.assistant(), await there.assistant()];
    expect(theirs.getInstructions()).toBe(mine.getInstructions());
    const tools = async (client: typeof mine) => (await client.listTools()).tools.map((t) => ({ ...t, description: t.description?.replace(/^(Opens a page|Gives the address of a page) .+? themselves\./, "PAGE"), annotations: t.name === "bank_connect" ? {} : t.annotations }));
    expect(await tools(theirs)).toEqual(await tools(mine));
    expect(new Set(QUESTIONS.map(([name]) => name))).toEqual(new Set((await mine.listTools()).tools.map((t) => t.name).filter((n) => n !== "bank_connect")));
    // The clock may have moved on a minute between the two
    const same = (answer: unknown) => JSON.parse(JSON.stringify(answer).replace(/today \d\d:\d\d/g, "TODAY"));
    for (const [name, args] of QUESTIONS) {
      const [a, b] = await Promise.all([mine, theirs].map((client) => client.callTool({ name, arguments: args ?? {} })));
      expect({ name, args, ...same(b) }).toEqual({ name, args, ...same(a) });
    }
  });

  test("an assistant that speaks the newest protocol gets it", async () => {
    const at = await server();
    await at.connectBank();
    // Without this the client asks for the old one, and with it goes back to that when the server refuses the new one
    const client = await at.assistant(undefined, { versionNegotiation: { mode: "auto" } });
    expect(client.getNegotiatedProtocolVersion()).toBe("2026-07-28");
    expect((await client.listTools()).tools.length).toBeGreaterThan(5);
    expect(await call(client, "bank_payments", { search: "pilvi" })).toContain("PILVI VAKUUTUS OY");
  });

  test("what's passed on of a request is the protocol's, never the token or a cookie", () => {
    const sent = { Accept: "application/json", "Content-Type": "application/json", "Last-Event-ID": "7", "Mcp-Method": "tools/call", "Mcp-Name": "bank_paid", "MCP-Protocol-Version": "2026-07-28" };
    const others = { Authorization: "Bearer a:b:c", Cookie: "session=1", "X-Connected": "made-up", "X-Mcp-Other": "1", "CF-Connecting-IP": "192.0.2.7", "User-Agent": "Test" };
    expect(Object.fromEntries(passOn(new Headers({ ...sent, ...others }), "b"))).toEqual(Object.fromEntries(new Headers({ ...sent, "X-Connected": "b" })));
  });

  test("connecting a bank: an address, and no way around the PIN", async () => {
    const at = await server();
    const client = await at.assistant();
    expect(await call(client, "bank_accounts")).toContain("No bank is connected yet");
    expect(await call(client, "bank_connect")).toContain(`The person has to open their server's address: ${at.origin}\nThey enter their server's PIN there`);
    at.cookies.clear();
    expect(heading(await (await at.get("/bank")).text())).toBe("Enter your PIN");
    expect(at.bank.heard).toEqual([]);
    // Once there's a bank, that address shows how to connect assistants, and the way to the bank is in its settings
    await at.connectBank();
    expect(await call(client, "bank_connect")).toContain(`${at.origin}\nThere they choose Settings, enter their server's PIN, and choose Bank.`);
  });

  test("the bank hears of a person only when one is there, and then what's true of them", async () => {
    const at = await server();
    await at.registers();
    const address = at.bank.allowAt(await at.starts());
    const person = { "CF-Connecting-IP": "192.0.2.7", "User-Agent": "Mozilla/5.0 (test)", "Accept-Language": "fi", Accept: "text/html" };
    await at.get(`${new URL(address).pathname}${new URL(address).search}`, { headers: person });
    const client = await at.assistant();
    expect(await call(client, "bank_payments")).toContain(at.bank.all);
    const psu = (heard: typeof at.bank.heard) => heard.map((h) => Object.fromEntries(Object.entries(h.headers).filter(([name]) => name.startsWith("psu-"))));
    const first = psu(at.bank.asks(/^\/accounts\//));
    expect(first.length).toBeGreaterThan(3);
    for (const headers of first) expect(headers).toEqual({ "psu-ip-address": "192.0.2.7", "psu-user-agent": "Mozilla/5.0 (test)" });
    // An assistant's question isn't the person: nothing is said about anyone, also not that it came from the assistant's computers
    at.bank.heard = [];
    expect(await call(client, "bank_accounts", { newest: true })).toContain("As of today");
    for (const h of at.bank.heard) expect(Object.keys(h.headers).filter((n) => /^psu-|forwarded|real-ip|connecting/i.test(n))).toEqual([]);
  });
});

test("writes nothing to a log, and no key, id, name or number to the storage as it is", async () => {
  const at = await server();
  await at.connectBank();
  const { access_token } = await at.connect();
  const client = await at.assistant(access_token);
  expect(await call(client, "bank_payments", { limit: 60 })).toContain(at.bank.all);
  // What usually makes programs write to a log: a wrong token, a wrong PIN, wrong questions, and answers that nobody understands
  await mcp(at.origin, { Authorization: "Bearer wrong" });
  await fetch(`${at.origin}/token`, { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "a:b:c" }) });
  await fetch(`${at.origin}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{" });
  await at.send("/settings", { pin: "0000", to: "/settings" });
  await call(client, "bank_payments", { account: 99 });
  at.bank.instead = () => ({ status: 200, body: "<html>" });
  await call(client, "bank_accounts", { newest: true });
  expect(at.logs).toEqual([]);

  await at.mf.dispose();
  const saved = onDisk(at.folder);
  expect(saved.length).toBeGreaterThan(10_000);
  const [session] = at.bank.sessions.keys();
  for (const secret of [access_token, `"${PIN}"`, session!, SALARY_ACCOUNT, "PRIVATE KEY", "KOTIPESÄ", "KOTIPES", "Käyttötili", "1834.56", "Danske"]) expect(saved, secret).not.toContain(secret);
});

describe("an answer that isn't one", () => {
  const withBalances = async (reply: { status?: number; body?: string; headers?: Record<string, string> }) => {
    const at = await server();
    at.bank.instead = (h) => (h.path.endsWith("/balances") ? reply : undefined);
    await at.connectBank();
    return { at, answer: await call(await at.assistant(), "bank_accounts") };
  };
  test("isn't followed elsewhere", async () => {
    const { at, answer } = await withBalances({ status: 302, headers: { Location: "https://elsewhere.example/balances" } });
    expect(answer).toContain("balance not fetched yet");
    expect(at.bank.heard.map((h) => h.host)).not.toContain("elsewhere.example");
  });
  test("over the limit it's refused: what came before the limit doesn't pass for all of it", async () => {
    const body = '{"balances":[{"name":"","balance_amount":{"currency":"EUR","amount":"5.00"},"balance_type":"CLBD"}]}';
    expect((await withBalances({ body: `${body}${" ".repeat(1000)}` })).answer).toContain("5.00 €");
    const { answer } = await withBalances({ body: `${body}${" ".repeat(MOST_BYTES)}` });
    expect(answer).toContain("balance not fetched yet");
    expect(answer).not.toContain("5.00 €");
  });
});
