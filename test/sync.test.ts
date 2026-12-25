/** When the bank is asked, and what's done with its answers and its refusals. */
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { locked, thisComputer } from "../src/files.js";
import { freshness, missing } from "../src/reports.js";
import { LIMITS } from "../src/sync.js";
import { addDays, dayOf } from "../src/units.js";
import type { FakeBank } from "./emulator/bank.js";
import { AT_PAGE, BACK, connected, onDisk, parts, registered, temporaryFolder, UNKNOWN, until } from "./support/setup.js";

const READS = /^\/accounts\//;
const PAYMENTS = /\/transactions$/;

describe("after a consent", () => {
  test("fetches the whole history at once, page by page, and knows where it begins", async () => {
    const { bank, store } = await connected();
    const [salary, savings] = store.accounts();
    const firsts = bank.asks(PAYMENTS).filter((h) => !h.query.has("continuation_key"));
    expect(firsts.map((h) => h.query.get("strategy"))).toEqual(["longest", "longest"]);
    expect(bank.asks(PAYMENTS).length).toBeGreaterThan(5);
    expect(store.payments(salary!.n)).toHaveLength(bank.accounts[0]!.payments.filter((p) => !p.status).length);
    expect(salary!.covered).toEqual([{ from: bank.accounts[0]!.payments.at(-1)!.day, to: dayOf(Date.now()) }]);
    expect(salary!.waiting.map((p) => p.status)).toEqual(["PDNG", "SCHD"]);
    expect(savings).toMatchObject({ label: "Säästötili", kind: "Savings account", balances: [{ amount: 7420000 }] });
    expect(store.banks()[0]).toMatchObject({ name: "Danske Bank", scheduled: true });
    expect(store.note("job")).toBeUndefined();
  });

  test("tells the bank that the person is there, truthfully, and keeps nothing of that", async () => {
    const { bank, folder, sync, pass } = await connected();
    const reads = bank.asks(READS);
    expect(new Set(reads.map((h) => h.headers["psu-ip-address"]))).toEqual(new Set(["192.0.2.7"]));
    expect(reads[0]!.headers["psu-user-agent"]).toBe("Mozilla/5.0 (test)");
    expect(onDisk(folder)).not.toContain("192.0.2.7");
    // A question from an assistant isn't the person at our page
    pass(4);
    await sync.ready();
    const later = bank.asks(READS).slice(reads.length);
    expect(later.length).toBeGreaterThan(0);
    expect(later.flatMap((h) => Object.keys(h.headers).filter((n) => n.startsWith("psu-")))).toEqual([]);
  });

  test("the button to fetch the newest doesn't start it over, and nor does another bank", async () => {
    const { bank, setup, store, sync } = await registered();
    const go = bank.hold(/^\/accounts\//);
    const connect = async (name: string) => {
      await setup.start(name, "en", AT_PAGE);
      return setup.finish(new URL(bank.allowAt(setup.waiting()!.url)).searchParams, AT_PAGE);
    };
    expect(await connect("Danske Bank")).toBe("done");
    const until = store.note("job")!.until;
    expect(await setup.refresh(1, AT_PAGE)).toBe(true);
    go();
    await sync.going();
    expect(store.payments(1).length).toBeGreaterThan(800);
    expect(bank.asks(PAYMENTS).filter((h) => h.query.has("date_from"))).toEqual([]);
    expect(until - Date.now()).toBeGreaterThan(LIMITS.refreshMs);
  });

  test("a question just after the person was at our page isn't theirs", async () => {
    const { bank, sync, setup, pass } = await connected();
    pass(4);
    await setup.refresh(1, AT_PAGE);
    await sync.going();
    const reads = bank.asks(READS).length;
    expect(bank.asks(READS).at(-1)!.headers["psu-ip-address"]).toBe("192.0.2.7");
    // Soon after, and with something to fetch
    pass(0.02);
    bank.instead = () => undefined;
    await sync.ready(true);
    expect(bank.asks(READS)).toHaveLength(reads);
  });

  test("a question meanwhile waits a little, and the answer says that more is coming", async () => {
    const { bank, setup, sync, store } = await registered();
    await setup.start("Danske Bank", "en", UNKNOWN);
    const go = bank.hold(PAYMENTS);
    await setup.finish(new URL(bank.allowAt(setup.waiting()!.url)).searchParams, UNKNOWN);
    expect(store.note("job")!.items).toHaveLength(4);
    go();
    await sync.ready();
    expect(store.note("job")).toBeUndefined();
  });

  test("what broke off goes on from the same page, also in another process", async () => {
    let hung = false;
    const { bank, store, folder } = await connected({
      place: { runs: { most: 3, again: () => undefined } },
    });
    // The first run has ended after three requests
    expect(store.note("job")!.items[0]).toMatchObject({ what: "payments", pages: 3 });
    bank.instead = (h) => {
      if (!PAYMENTS.test(h.path) || hung) return undefined;
      hung = true;
      return "hang up";
    };
    const other = await parts({ folder, bank });
    await other.sync.run();
    expect(hung).toBe(true);
    expect(other.store.note("job")).toBeUndefined();
    expect(other.store.payments(1)).toHaveLength(bank.accounts[0]!.payments.filter((p) => !p.status).length);
    const keys = bank.asks(PAYMENTS).map((h) => `${h.path} ${h.query.get("continuation_key")}`);
    // Only the one that broke off was asked again
    expect(keys.length - new Set(keys).size).toBe(1);
  });

  test("one that never finished keeps what came, and the next question fills in the last months", async () => {
    const { bank, store, sync, pass } = await connected({ place: { runs: { most: 3, again: () => undefined } } });
    pass(2);
    // Too late for long history, and `runs` no longer matters for the few that are left
    for (let i = 0; i < 4; i++) await sync.ready();
    const [salary] = store.accounts();
    const back = addDays(dayOf(Date.now()), -LIMITS.backDays);
    expect(salary!.covered[0]!.from).toBe(back);
    expect(store.payments(1).length).toBeGreaterThan(150);
    const recent = bank.accounts[0]!.payments.filter((p) => !p.status && p.day >= addDays(back, 5));
    expect(store.payments(1, addDays(back, 5))).toHaveLength(recent.length);
  });
});

describe("a long history that doesn't come whole", () => {
  const says = ({ store, now }: Awaited<ReturnType<typeof parts>>) => missing([store.account(1)!], undefined, dayOf(now()), false);

  test("the answers say so, and that a renewal can bring it, until it has", async () => {
    let asked = 0;
    const all = await connected({ before: (bank) => (bank.instead = (h) => (PAYMENTS.test(h.path) && ++asked > 3 ? { status: 500, body: '{"error":"ASPSP_ERROR"}' } : undefined)) });
    const { bank, store, sync, pass, connect } = all;
    expect(store.payments(1)).toHaveLength(200 - 2);
    expect(says(all)).toEqual(["Not all payments have been fetched yet."]);
    bank.instead = () => undefined;
    pass(2);
    await sync.ready();
    const [{ from } = { from: "" }] = store.account(1)!.covered;
    expect(says(all)).toEqual([`Payments from before ${from} aren't all here: the bank's long history broke off. Renewing the consent with bank_connect can bring them.`]);
    expect(await connect()).toBe("done");
    expect(says(all)).toEqual([`Payments begin on ${bank.accounts[0]!.payments.at(-1)!.day}: the bank gave none before.`]);
  });

  test("an empty one isn't believed: the next question asks for the last months", async () => {
    const empty = { body: JSON.stringify({ transactions: [], continuation_key: null }) };
    const all = await connected({ before: (bank) => (bank.instead = (h) => (PAYMENTS.test(h.path) ? empty : undefined)) });
    const { bank, store, sync, pass, connect } = all;
    expect(says(all)).toEqual(["Not all payments have been fetched yet."]);
    bank.instead = () => undefined;
    pass(4);
    await sync.ready();
    const back = addDays(dayOf(all.now()), -LIMITS.backDays);
    expect(store.account(1)!.covered).toEqual([{ from: back, to: dayOf(all.now()) }]);
    expect(says(all)[0]).toContain(`from before ${back} aren't all here`);
    // Nor is it after a renewal, where there were payments
    pass(24 * 40);
    bank.instead = (h) => (PAYMENTS.test(h.path) && h.query.has("strategy") ? empty : undefined);
    expect(await connect()).toBe("done");
    pass(1);
    await sync.ready();
    expect(store.account(1)!.covered).toEqual([{ from: back, to: dayOf(all.now()) }]);
  });

  test("the bank's hour ends while a page is on its way: a short end isn't taken for the whole", async () => {
    let asked = 0;
    const all = await registered();
    const { bank, setup, sync, store } = all;
    // The computer sleeps, say
    bank.instead = (h) => (PAYMENTS.test(h.path) && ++asked === 4 ? (all.pass(2), { body: JSON.stringify({ transactions: [], continuation_key: null }) }) : undefined);
    await setup.start("Danske Bank", "en", AT_PAGE);
    await setup.finish(new URL(bank.allowAt(setup.waiting()!.url)).searchParams, AT_PAGE);
    await sync.going();
    expect(store.payments(1)).toHaveLength(200 - 2);
    expect(says(all)).toEqual(["Not all payments have been fetched yet."]);
    await sync.ready();
    expect(says(all)[0]).toContain("aren't all here");
  });

  test("an account without any payments: nothing is said to be missing", async () => {
    const all = await connected({ before: (bank) => (bank.accounts[0]!.payments = []) });
    all.pass(4);
    await all.sync.ready();
    expect(says(all)[0]).toContain("the bank gave none before");
  });
});

test("payments that can't be read are said to be missing until they can, also when the rest of a history doesn't come", async () => {
  const unreadable = (b: FakeBank) => b.accounts[0]!.payments.filter((p) => !p.status && p.day < addDays(dayOf(Date.now()), -60) && p.day > addDays(dayOf(Date.now()), -70));
  let amounts: string[] = [];
  let asked = 0;
  const { bank, store, sync, connect, pass, now } = await connected({
    before: (b) => {
      amounts = unreadable(b).map((p) => p.amount);
      for (const p of unreadable(b)) p.amount = "?";
      b.instead = (h) => (PAYMENTS.test(h.path) && ++asked > 3 ? { status: 500, body: '{"error":"ASPSP_ERROR"}' } : undefined);
    },
  });
  const says = () => freshness(store.banks(), store.accounts(), now(), { fetching: false, refused: false, knowsVisitor: true }).filter((t) => t.includes("couldn't be read and"));
  const told = [`${amounts.length} payments couldn't be read and are left out.`];
  expect(amounts.length).toBeGreaterThan(1);
  expect(says()).toEqual(told);
  bank.instead = () => undefined;
  // All months, then all of it, then the last days only
  for (const again of [() => sync.ready(), connect, () => sync.ready()]) {
    pass(4);
    await again();
    expect(says()).toEqual(told);
  }
  unreadable(bank).forEach((p, i) => (p.amount = amounts[i]!));
  await connect();
  expect(says()).toEqual([]);
});

test("on a computer, whoever else wants something from the bank gets a turn between two pages", async () => {
  const folder = temporaryFolder();
  // With two seconds of patience in place of a minute
  const { bank, setup, store, sync } = await registered({ folder, place: { alone: (run) => locked(join(folder, "bank.lock"), run, 2000), turn: thisComputer(folder).turn! } });
  bank.instead = async (h) => (PAYMENTS.test(h.path) ? void (await new Promise((r) => setTimeout(r, 300))) : undefined);
  await setup.start("Danske Bank", "en", UNKNOWN);
  await setup.finish(new URL(bank.allowAt(setup.waiting()!.url)).searchParams, UNKNOWN);
  await until("two pages", () => (store.note("job")?.items[0]?.pages ?? 0) >= 2);
  expect(await setup.start("OP", "en", UNKNOWN)).toBe(true);
  expect(store.note("job")).toBeDefined();
  sync.stop();
  await sync.going();
});

describe("while a long history is on its way", () => {
  /** The first pages have come, and the rest waits */
  async function halfway() {
    const all = await connected({ place: { runs: { most: 4, again: () => undefined } } });
    const { bank, store, setup, sync } = all;
    expect(store.note("job")!.items[0]).toMatchObject({ account: 1, what: "payments", pages: 4 });
    /** Those of a bank's first account */
    const whole = bank.accounts[0]!.payments.filter((p) => !p.status).length;
    const rest = async () => {
      while (store.note("job")) await sync.run();
    };
    const connect = async (name: string) => {
      await setup.start(name, "en", AT_PAGE);
      const ended = await setup.finish(new URL(bank.allowAt(setup.waiting()!.url)).searchParams, AT_PAGE);
      await sync.going();
      return ended;
    };
    return { ...all, whole, rest, connect, asked: () => bank.asks(PAYMENTS).map((h) => `${h.path} ${h.query.get("date_from")} ${h.query.get("continuation_key")}`) };
  }

  test("another bank is connected: it goes on from the same page", async () => {
    const { store, connect, rest, whole, asked } = await halfway();
    expect(await connect("OP")).toBe("done");
    await rest();
    expect(store.accounts().map((a) => [a.bank, a.covered.length])).toEqual([[1, 1], [1, 1], [2, 1], [2, 1]]);
    expect(store.payments(1)).toHaveLength(whole);
    expect(store.payments(3)).toHaveLength(whole);
    expect(asked()).toHaveLength(new Set(asked()).size);
  });

  test("another bank's newest is wanted: it goes on from the same page", async () => {
    const { store, setup, connect, rest, whole, asked, pass } = await halfway();
    await connect("OP");
    await rest();
    pass(1);
    await connect("Danske Bank");
    expect(store.note("job")!.items.map((i) => store.account(i.account)!.bank)).toEqual([1, 1, 1, 1]);
    const before = store.note("job")!.items[0]!;
    expect(before.pages).toBeGreaterThan(0);
    expect(await setup.refresh(2, AT_PAGE)).toBe(true);
    expect(store.note("job")!.items.find((i) => i.account === before.account)).toMatchObject({ key: before.key, pages: before.pages });
    await rest();
    expect(store.payments(1)).toHaveLength(whole);
    expect(asked()).toHaveLength(new Set(asked()).size);
  });

  test("it's given anew without the account, and the other ones are refused: what came of it stays", async () => {
    const { bank, store, connect, rest } = await halfway();
    bank.accounts[0]!.linked = false;
    bank.instead = (h) => (PAYMENTS.test(h.path) ? { status: 429, body: JSON.stringify({ error: "ASPSP_RATE_LIMIT_EXCEEDED" }) } : undefined);
    expect(await connect("Danske Bank")).toBe("done");
    await rest();
    expect(store.account(1)).toMatchObject({ current: false });
    expect(store.payments(1)).toHaveLength(300 - 2);
  });

  test("it's given anew, and refused: what came stays", async () => {
    const { bank, store, connect, rest } = await halfway();
    bank.instead = (h) => (PAYMENTS.test(h.path) ? { status: 429, body: JSON.stringify({ error: "ASPSP_RATE_LIMIT_EXCEEDED" }) } : undefined);
    expect(await connect("Danske Bank")).toBe("done");
    await rest();
    expect(store.payments(1)).toHaveLength(300 - 2);
  });

  test("the person registers anew: what came stays, also after the next consent", async () => {
    const { bank, store, setup, connect, rest } = await halfway();
    setup.restart();
    const { name, text } = bank.register(BACK);
    await setup.take(text, name, BACK);
    bank.instead = (h) => (PAYMENTS.test(h.path) ? { status: 429, body: JSON.stringify({ error: "ASPSP_RATE_LIMIT_EXCEEDED" }) } : undefined);
    expect(await connect("Danske Bank")).toBe("done");
    await rest();
    expect(store.payments(1)).toHaveLength(300 - 2);
  });
});

describe("a question", () => {
  test("uses what was fetched for three hours, then asks for the last days only", async () => {
    const { bank, sync, store, pass } = await connected();
    const count = bank.asks(READS).length;
    pass(2.9);
    await sync.ready();
    expect(bank.asks(READS)).toHaveLength(count);
    pass(0.2);
    bank.accounts[0]!.payments.unshift({ day: dayOf(Date.now()), amount: "-5.00", who: "UUSI" });
    await sync.ready();
    const asked = bank.asks(READS).slice(count);
    expect(asked.map((h) => h.path.split("/").at(-1))).toEqual(["balances", "transactions", "balances", "transactions"]);
    expect(asked[1]!.query.get("date_from")).toBe(addDays(dayOf(Date.now()), -10));
    expect(store.payments(1).at(-1)).toMatchObject({ who: "UUSI", amount: -5000 });
    expect(store.payments(1)).toHaveLength(bank.accounts[0]!.payments.filter((p) => !p.status).length);
  });

  test("never makes the bank answer more than four times a day without the person", async () => {
    const { bank, sync, pass } = await connected({ visitor: UNKNOWN });
    for (let hour = 0; hour < 23.5; hour += 0.5) {
      pass(0.5);
      await sync.ready(true);
    }
    // Once after the consent, and three times more
    const firsts = bank.asks(PAYMENTS).filter((h) => !h.query.has("continuation_key") && h.path === bank.asks(PAYMENTS)[0]!.path);
    expect(firsts).toHaveLength(4);
    pass(1);
    await sync.ready(true);
    expect(bank.asks(PAYMENTS).filter((h) => !h.query.has("continuation_key") && h.path === bank.asks(PAYMENTS)[0]!.path)).toHaveLength(5);
  });

  test("the newest: not again within 15 minutes", async () => {
    const { bank, sync, pass } = await connected();
    const count = bank.asks(READS).length;
    pass(0.2);
    await sync.ready(true);
    expect(bank.asks(READS)).toHaveLength(count);
    pass(0.1);
    await sync.ready(true);
    expect(bank.asks(READS).length).toBeGreaterThan(count);
  });

  test("nothing is asked while nobody asks", async () => {
    const { bank, pass } = await connected();
    const count = bank.heard.length;
    pass(48);
    await new Promise((done) => setTimeout(done, 200));
    expect(bank.heard).toHaveLength(count);
  });

  test("after months away: fetches 88 days, and knows what's missing", async () => {
    const { store, sync, pass, now } = await connected();
    const last = dayOf(now());
    pass(24 * 120);
    await sync.ready();
    const today = dayOf(now());
    expect(store.accounts()[0]!.covered).toEqual([{ from: expect.any(String), to: last }, { from: addDays(today, -88), to: today }]);
  });
});

describe("a bank that says no", () => {
  const answers = (error: string, status = 400) => ({ status, body: JSON.stringify({ message: "Testi Testinen FI2112345600000785", error }) });

  test("too often: left alone for six hours, or longer when it says so", async () => {
    const { bank, sync, store, pass } = await connected();
    pass(4);
    bank.instead = (h) => (READS.test(h.path) ? answers("ASPSP_RATE_LIMIT_EXCEEDED", 429) : undefined);
    const count = bank.asks(READS).length;
    await sync.ready();
    expect(bank.asks(READS)).toHaveLength(count + 1);
    for (let i = 0; i < 5; i++, pass(1)) await sync.ready(true);
    expect(bank.asks(READS)).toHaveLength(count + 1);
    bank.instead = (h) => (READS.test(h.path) ? { ...answers("ASPSP_RATE_LIMIT_EXCEEDED", 429), headers: { "Retry-After": "36000" } } : undefined);
    pass(2);
    await sync.ready();
    pass(9);
    await sync.ready();
    expect(bank.asks(READS)).toHaveLength(count + 2);
    expect(store.payments(1).length).toBeGreaterThan(100);
  });

  test.each(["EXPIRED_SESSION", "REVOKED_SESSION", "CLOSED_SESSION"] as const)("the consent has ended (%s): asks no more, and keeps what's saved", async (error) => {
    const { bank, sync, store, pass } = await connected();
    pass(4);
    for (const s of bank.sessions.values()) s.ended = error;
    const count = bank.asks(READS).length;
    await sync.ready();
    pass(4);
    await sync.ready();
    expect(bank.asks(READS)).toHaveLength(count + 1);
    expect(store.banks()[0]!.session).toBeUndefined();
    expect(store.payments(1).length).toBeGreaterThan(100);
  });

  test("the application isn't accepted: asks once, and again after a while", async () => {
    const { bank, sync, store, pass } = await connected();
    pass(4);
    const app = [...bank.applications];
    bank.applications.clear();
    const count = bank.asks(READS).length;
    await sync.ready();
    await sync.ready(true);
    expect(bank.asks(READS)).toHaveLength(count + 1);
    expect(store.note("refused")).toBeDefined();
    bank.applications = new Map(app);
    pass(1);
    await sync.ready(true);
    expect(store.note("refused")).toBeUndefined();
  });

  test("only for the person: doesn't ask again until they're at our page", async () => {
    const { bank, sync, setup, store, pass } = await connected();
    bank.instead = (h) => (READS.test(h.path) && !h.headers["psu-ip-address"] ? answers("PSU_HEADER_NOT_PROVIDED", 422) : undefined);
    pass(4);
    await sync.ready();
    expect(store.banks()[0]!.attended).toBe(true);
    const count = bank.asks(READS).length;
    pass(4);
    await sync.ready();
    expect(bank.asks(READS)).toHaveLength(count);
    expect(await setup.refresh(1, AT_PAGE)).toBe(true);
    await sync.going();
    expect(store.accounts()[0]!.paymentsAt).toBeGreaterThan(Date.now() + 7 * 3_600_000);
  });

  test("not that far back: asks for thirty days instead", async () => {
    const { bank, sync, store, pass, now } = await connected();
    pass(24 * 60);
    bank.instead = (h) => (PAYMENTS.test(h.path) && (h.query.get("date_from") ?? "") < addDays(dayOf(now()), -40) ? answers("WRONG_TRANSACTIONS_PERIOD", 422) : undefined);
    await sync.ready();
    expect(store.accounts()[0]!.covered.at(-1)).toEqual({ from: addDays(dayOf(now()), -30), to: dayOf(now()) });
    expect(store.accounts()[0]!.failed).toBeUndefined();
  });

  test("it fails: one more try, then not before ten minutes", async () => {
    const { bank, sync, store, pass } = await connected();
    pass(4);
    bank.instead = (h) => (READS.test(h.path) ? answers("ASPSP_ERROR", 500) : undefined);
    const count = bank.asks(READS).length;
    await sync.ready();
    await sync.ready();
    // Two accounts, twice each
    expect(bank.asks(READS)).toHaveLength(count + 4);
    expect(store.accounts()[0]).toMatchObject({ failed: { why: "bank" } });
    expect(store.payments(1).length).toBeGreaterThan(100);
  });

  test("an answer that's something else saves nothing", async () => {
    const { bank, sync, store, pass } = await connected();
    pass(4);
    const before = store.payments(1);
    bank.instead = (h) => (PAYMENTS.test(h.path) ? { body: "{}" } : undefined);
    await sync.ready();
    expect(store.accounts()[0]).toMatchObject({ failed: { why: "odd" } });
    expect(store.payments(1)).toEqual(before);
  });

  test("an empty list where payments were isn't believed", async () => {
    const { bank, sync, store, pass } = await connected();
    pass(4);
    const before = store.payments(1);
    bank.instead = (h) => (PAYMENTS.test(h.path) ? { body: JSON.stringify({ transactions: [], continuation_key: null }) } : undefined);
    await sync.ready();
    expect(store.payments(1)).toEqual(before);
    expect(store.accounts()[0]).toMatchObject({ failed: { why: "odd" } });
  });

  test("pages that go round in circles end", async () => {
    const { bank, sync, store, pass } = await connected();
    pass(4);
    bank.instead = (h) => (PAYMENTS.test(h.path) ? { body: JSON.stringify({ transactions: [], continuation_key: "again" }) } : undefined);
    const count = bank.asks(PAYMENTS).length;
    await sync.ready();
    expect(bank.asks(PAYMENTS).length - count).toBe(4);
    expect(store.note("job")).toBeUndefined();
  });
});

test("the person disconnects while the bank answers: nothing is saved", async () => {
  const { bank, sync, setup, store, pass } = await connected();
  pass(4);
  const go = bank.hold(READS);
  const asking = sync.ready();
  while (bank.asks(READS).at(-1)?.headers["psu-ip-address"]) await new Promise((done) => setTimeout(done, 10));
  const gone = setup.disconnect(1);
  go();
  await Promise.all([asking, gone]);
  expect([store.accounts(), store.banks(), store.payments(1), store.note("job")]).toEqual([[], [], [], undefined]);
});

test("a renewal that brings less than an interrupted history had: older payments aren't said not to exist", async () => {
  const { store } = await parts();
  store.connected({ name: "OP", session: "s", until: 0, needs: [] }, [{ hash: "h", uid: "u", label: "Tili", kind: "Account", iban: undefined, currency: "EUR" }]);
  const p = (day: string) => ({ day, amount: -1000, currency: "EUR", who: "KAUPPA" });
  const came = (complete: boolean, ...days: string[]) => {
    store.addPage(1, { booked: days.map(p), waiting: [], unread: [] });
    return store.settle(1, Date.parse("2026-12-20T12:00:00Z"), complete);
  };
  const says = () => missing(store.accounts(), undefined, "2026-12-20", false).join();
  came(false, "2026-06-10", "2026-03-10");
  came(true, "2026-06-10");
  expect(store.payments(1).map((x) => x.day)).toEqual(["2026-03-10", "2026-06-10"]);
  expect(says()).toContain("from before 2026-06-10 aren't all here");
  came(true, "2026-06-10", "2026-03-10");
  expect(says()).toBe("Payments begin on 2026-03-10: the bank gave none before.");
});

test("those that couldn't be read are told also when the answer they came in isn't taken", async () => {
  const { store } = await connected();
  const [account] = store.accounts();
  const today = dayOf(Date.now());
  const saved = store.payments(account!.n);
  const old = addDays(today, -200);
  store.changeAccount(account!.n, (a) => void (a.unread = [old]));
  const come = () => {
    store.addPage(account!.n, { booked: [], waiting: [], unread: [addDays(today, -20)] });
    return store.settle(account!.n, Date.now(), true, addDays(today, -90));
  };
  for (const _ of [1, 2]) {
    expect(come()).toBe(false);
    expect(store.account(account!.n)!.unread).toEqual([old, addDays(today, -20)]);
  }
  expect(store.payments(account!.n)).toEqual(saved);
});
