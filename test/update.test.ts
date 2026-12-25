/** What a released version has saved, its own code having written it (test/released), is all there after an update, whatever it was doing. */
import { expect, test } from "vitest";
import { missing } from "../src/reports.js";
import { dayOf } from "../src/units.js";
import { MINE, MINUTE, released, World } from "./support/world.js";

const world = (name: string): World => new World(released(name));
const account = (w: World, label: string) => w.at.store.accounts().find((a) => a.label === label)!;
const names = (w: World, label: string): string[] => w.at.store.payments(account(w, label).n).map((p) => p.who).toSorted();
const all = (w: World, label: string): string[] => w.bank.accounts.find((a) => a.details === label)!.payments.map((p) => p.who!).toSorted();
const says = (w: World, label: string): string => missing([account(w, label)], undefined, dayOf(w.clock), false).join(" ");
async function renew(w: World): Promise<void> {
  expect(await w.connect()).toBe("done");
  await w.rest();
  w.check("after a renewal");
  for (const label of ["ARKI", "SÄÄSTÖ"]) {
    expect(names(w, label)).toEqual(all(w, label));
    expect(says(w, label)).toMatch(/^Payments begin on [\d-]+: the bank gave none before\.$/);
  }
}

test("a whole history: nothing changes", async () => {
  const w = world("whole");
  const accounts = w.at.store.accounts();
  expect(accounts.map((a) => [a.label, a.current, a.cutOff, a.covered.length])).toEqual([["MUU", true, undefined, 1], ["ARKI", true, undefined, 1], ["SÄÄSTÖ", true, undefined, 1]]);
  for (const { label } of accounts) expect(names(w, label)).toEqual(all(w, label));
  w.check("after the update");
  w.clock += 4 * 60 * MINUTE;
  await w.ask();
  await w.rest();
  w.check("at the next question");
  await renew(w);
  expect(w.at.store.accounts().map((a) => [a.n, a.label])).toEqual(accounts.map((a) => [a.n, a.label]));
});

test("a history on its way goes on from its page", async () => {
  const w = world("halfway");
  expect(says(w, "ARKI")).toBe("Not all payments have been fetched yet.");
  w.clock += 10 * MINUTE;
  await w.rest();
  w.check("after the update");
  for (const label of ["MUU", "ARKI", "SÄÄSTÖ"]) expect(names(w, label)).toEqual(all(w, label));
  expect(w.bank.asks(/\/transactions$/)[0]!.query.get("continuation_key")).toMatch(/-10$/);
  expect(says(w, "ARKI")).toContain("the bank gave none before");
});

test("a history on its way, and it's too late to go on: what came is kept, and the answers say that there's more", async () => {
  const w = world("halfway");
  w.clock += 60 * MINUTE;
  await w.ask();
  await w.rest();
  w.check("after the update");
  expect(says(w, "ARKI")).toContain("the bank's long history broke off");
  await renew(w);
});

test("a history that broke off: the answers say so until a renewal brings it", async () => {
  const w = world("broken");
  w.check("after the update");
  expect(says(w, "ARKI")).toMatch(/^Payments from before [\d-]+ aren't all here: the bank's long history broke off\. Renewing/);
  expect(says(w, "SÄÄSTÖ")).toContain("the bank gave none before");
  await renew(w);
});

test("the person had registered anew in the middle: what had come is saved", async () => {
  const w = world("anew");
  w.check("after the update");
  expect(names(w, "ARKI")).toHaveLength(10);
  expect(says(w, "ARKI")).toBe("Not all payments have been fetched yet.");
  await w.register();
  w.bank.accounts[0]!.linked = false;
  expect(await w.connect(MINE)).toBe("done");
  await w.rest();
  expect(names(w, "ARKI")).toHaveLength(10);
  w.bank.accounts[0]!.linked = true;
  await renew(w);
});

test("one that couldn't be read is still said to be missing, until a renewal brings it", async () => {
  const w = world("unreadable");
  const unread = () => w.at.store.accounts().reduce((sum, a) => sum + a.unread.length, 0);
  await w.rest();
  expect(unread()).toBe(1);
  w.clock += 4 * 60 * MINUTE;
  await w.ask();
  await w.rest();
  expect(unread()).toBe(1);
  expect(names(w, "ARKI")).toHaveLength(12);
  await renew(w);
  expect(unread()).toBe(0);
});

test("a permission that 0.2.0 was just getting when it stopped: deleting everything doesn't say that all have ended", async () => {
  for (const [how, sure] of [[{ used: true }, false], [{ used: true, outcome: "silent" }, false], [{ used: true, outcome: "failed" }, false], [{ used: true, outcome: "done" }, true], [{}, true]] as const) {
    const w = world("whole");
    // As 0.2.0 wrote it
    w.at.store.setNote("open", { bank: MINE, needs: [], state: "s", url: "https://bank.example/", ends: w.clock, until: w.clock, ...how });
    (w as unknown as { db: { version: number } }).db.version = 1;
    w.at = w.start();
    expect(await w.at.setup.deleteAll(), JSON.stringify(how)).toBe(sure);
  }
});
