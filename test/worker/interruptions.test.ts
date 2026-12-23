/** Cloudflare may end the server at any moment, and people close their browser: what's lost then, and what isn't. */
import { expect, test } from "vitest";
import { heading, pathOf, server } from "../support/server.js";
import { call, until } from "../support/setup.js";

const PAYMENTS = /\/transactions$/;
type Server = Awaited<ReturnType<typeof server>>;
/** An assistant that stays connected, whatever happens to the server */
async function assistant(at: Server) {
  const { access_token } = await at.connect();
  return async (name: string) => call(await at.assistant(access_token), name);
}

test("a consent is saved at once: it's still there when the server ends right after", async () => {
  const at = await server();
  const ask = await assistant(at);
  await at.registers();
  const address = at.bank.allowAt(await at.starts());
  const go = at.bank.hold(/^\/accounts\//);
  expect(heading(await (await at.get(pathOf(address))).text())).toBe("Done, Danske Bank is connected");
  await at.restart();
  go();
  expect(await ask("bank_connect")).toMatch(/^“Danske Bank” is connected until /);
  await until("all payments, though the person did nothing more", async () => (await ask("bank_payments")).startsWith(at.bank.all));
  expect(at.bank.sessions.size).toBe(1);
});

test("a long history that was interrupted goes on by itself, and doesn't begin again", async () => {
  const at = await server();
  let ended: Promise<void> | undefined;
  at.bank.instead = async (h) => {
    if (!PAYMENTS.test(h.path) || ended || at.bank.asks(PAYMENTS).length < 5) return undefined;
    // The answer comes when it's gone
    await (ended = at.restart());
    return "hang up";
  };
  expect((await at.connectBank()).status).toBe(200);
  await until("the server to end", () => ended !== undefined);
  await ended;
  // Nobody asks anything here: it's what the person's own press began. The alarm is a minute later at most
  const before = at.bank.asks(PAYMENTS).length;
  await until("the bank to be asked again", () => at.bank.asks(PAYMENTS).length > before, 90_000);
  // Each account's pages, an empty one before many, and the one that was cut off
  const pages = at.bank.accounts.map((a) => a.payments.length / at.bank.size).reduce((sum, n) => sum + Math.ceil(n) + (n > 1 ? 1 : 0), 1);
  await until("the last page", () => at.bank.asks(PAYMENTS).length >= pages, 30_000);
  expect(await (await assistant(at))("bank_payments")).toContain(at.bank.all);
  // The first pages weren't asked for again
  expect(at.bank.asks(PAYMENTS).filter((h) => !h.query.has("continuation_key"))).toHaveLength(2);
}, 150_000);

test("the browser that hangs up while the bank's answer is on its way loses nothing", async () => {
  const at = await server();
  const ask = await assistant(at);
  await at.registers();
  const address = at.bank.allowAt(await at.starts());
  const gone = new AbortController();
  at.bank.instead = async (h) => {
    if (h.path !== "/sessions" || gone.signal.aborted) return undefined;
    gone.abort();
    await new Promise((r) => setTimeout(r, 800));
    return undefined;
  };
  await expect(at.get(pathOf(address), { signal: gone.signal })).rejects.toThrow("abort");
  await until("the bank to be connected", async () => /is connected until/.test(await ask("bank_connect")));
  // Opened once more, it says how it ended and uses nothing twice
  expect(heading(await (await at.get(pathOf(address))).text())).toBe("Done, Danske Bank is connected");
  expect(at.bank.asks(/^\/sessions$/, "POST")).toHaveLength(1);
});

test("nothing goes on by itself: without a question, the bank isn't asked", async () => {
  const at = await server();
  const ask = await assistant(at);
  await at.connectBank();
  await until("everything to be fetched", async () => (await ask("bank_payments")).startsWith(at.bank.all));
  const heard = at.bank.heard.length;
  await at.restart();
  await new Promise((r) => setTimeout(r, 4000));
  expect(at.bank.heard).toHaveLength(heard);
});
