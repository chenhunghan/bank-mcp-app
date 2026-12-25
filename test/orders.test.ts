/**
 * Whatever happens while a bank's long history is on its way, in whichever
 * order: each payment that has come from a bank is there afterwards, once, and
 * with the account that it belongs to. Nor does an answer say that a history is
 * whole when it isn't.
 */
import { expect, test } from "vitest";
import { addDays, dayOf } from "../src/units.js";
import { AT_PAGE } from "./support/setup.js";
import { MINE, MINUTE, OTHER, released, World } from "./support/world.js";

const refuse = (error: string, status: number, times = 1) => (w: World) => {
  w.answers.unshift(...Array.from({ length: times }, () => () => ({ status, body: JSON.stringify({ error }) })));
};
/** What can happen while a page is on its way */
const EVENTS: Record<string, (w: World) => unknown> = {
  "another bank is connected": (w) => w.connect(OTHER),
  "the other bank's newest is wanted": (w) => w.at.setup.refresh(w.n(OTHER), AT_PAGE),
  "this bank's newest is wanted": (w) => w.at.setup.refresh(w.n(MINE), AT_PAGE),
  "it's renewed": (w) => w.connect(),
  "it's renewed without the first account": (w) => {
    w.bank.accounts[0]!.linked = false;
    return w.connect();
  },
  "it's renewed, with its accounts in another order": (w) => {
    w.bank.accounts.reverse();
    return w.connect();
  },
  "the person registers anew": (w) => w.at.setup.restart(),
  "the person registers anew, and connects it again": async (w) => {
    w.at.setup.restart();
    await w.register();
    return w.connect();
  },
  "the other bank is disconnected": async (w) => {
    for (const a of w.came.keys()) if (a.bank === OTHER) w.came.delete(a);
    if (w.n(OTHER)) await w.at.setup.disconnect(w.n(OTHER));
  },
  "it's disconnected, and another is connected": async (w) => {
    for (const a of w.came.keys()) if (a.bank === MINE) w.came.delete(a);
    if (w.n(MINE)) await w.at.setup.disconnect(w.n(MINE));
    return w.connect(OTHER);
  },
  "the program ends, and starts again": (w) => {
    w.at.life.ended = true;
    // Nor does what was going on there ever end
    w.doing.clear();
    w.at = w.start();
    void w.at.sync.run();
  },
  "the program is told to stop, and starts again": async (w) => {
    const { sync } = w.at;
    sync.stop();
    await sync.going();
    w.at = w.start();
  },
  "half an hour passes": (w) => void (w.sleeps += 30 * MINUTE),
  "an hour passes": (w) => void (w.sleeps += 61 * MINUTE),
  "an assistant asks": (w) => w.ask(),
  "the bank says that it's too often": refuse("ASPSP_RATE_LIMIT_EXCEEDED", 429),
  "the bank fails once": refuse("ASPSP_ERROR", 500),
  "the bank fails twice": refuse("ASPSP_ERROR", 500, 2),
  "the permission has ended": refuse("EXPIRED_SESSION", 401),
  "the key isn't accepted": refuse("UNAUTHORIZED_ACCESS", 401),
  "an answer makes no sense": (w) => void w.answers.unshift(() => ({ body: "{}" })),
};

/** How the bank's history begins to come */
const BEGINNINGS: Record<string, (w: World) => Promise<unknown>> = {
  "a first bank": (w) => w.connect(),
  "a second bank": async (w) => {
    await w.connect(OTHER);
    await w.rest();
    w.clock += 20 * MINUTE;
    w.watched = true;
    await w.connect();
  },
  "a renewal after two months": async (w) => {
    await w.connect();
    await w.rest();
    w.clock += 60 * 24 * 60 * MINUTE;
    const today = dayOf(w.clock);
    for (const a of w.bank.accounts) a.payments.unshift(...Array.from({ length: 6 }, (_, i) => ({ day: addDays(today, -i * 9), amount: "-7.00", who: `${a.details} NEW${"ABCDEF"[i]}` })));
    w.watched = true;
    await w.connect();
  },
};

/** 0.2.0 had both banks, and stopped in the middle of the second one's history (update.test.ts) */
const UPDATE = "an update in the middle";
BEGINNINGS[UPDATE] = async (w) => {
  w.watched = true;
  void w.at.sync.run();
};

async function run(beginning: string, events: [number, string][]): Promise<void> {
  const w = beginning === UPDATE ? new World(released("halfway")) : new World();
  if (beginning !== UPDATE) await w.register();
  w.before = (nth) => {
    for (const [at, name] of events) {
      if (at !== nth) continue;
      w.does(EVENTS[name]!(w));
    }
  };
  w.watched = beginning === "a first bank";
  await BEGINNINGS[beginning]!(w);
  await w.rest();
  w.check("after it");
  // Later questions fill in what they can
  w.clock += 7 * 60 * MINUTE;
  w.does(w.ask());
  await w.rest();
  w.check("seven hours later");
  // And a new permission brings all of it
  w.watched = false;
  w.answers = [];
  if (w.at.setup.registered() === "no-key") await w.register();
  w.bank.accounts.forEach((a) => (a.linked = true));
  expect(await w.connect()).toBe("done");
  await w.rest();
  w.check("after a renewal");
  for (const a of w.at.store.accounts().filter((a) => a.current && a.bank === w.n(MINE))) expect(w.at.store.payments(a.n), a.label).toHaveLength(w.owner(`//${a.uid}`)!.payments.length);
}

/** Runs them one after the other, and says in which it went wrong */
async function all(beginning: string, runs: [number, string][][]): Promise<void> {
  for (const events of runs) await run(beginning, events).catch((err: Error) => Promise.reject(new Error(`${events.map(([at, name]) => `${name}, at page ${at}`).join("; ")}: ${err.message}`)));
}
const NAMES = Object.keys(EVENTS);
/** As many as there are, and one more */
const PAGES = [0, 1, 2, 3, 4, 5, 6, 7, 8];
for (const beginning of Object.keys(BEGINNINGS)) {
  test(`${beginning}, and something happens at any page`, () => all(beginning, NAMES.flatMap((name) => PAGES.map((at): [number, string][] => [[at, name]]))));
}
for (const beginning of ["a second bank", "a renewal after two months"]) {
  test(`${beginning}, and two things happen one soon after the other`, () => all(beginning, NAMES.flatMap((one) => NAMES.map((other): [number, string][] => [[2, one], [3, other]]))));
}
