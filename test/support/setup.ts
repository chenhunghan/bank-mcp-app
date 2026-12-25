import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/client";
import { afterEach } from "vitest";
import { EnableBanking } from "../../src/bank/client.js";
import type { Visitor } from "../../src/bank/presence.js";
import { openStore as openFile, thisComputer } from "../../src/files.js";
import type { Place } from "../../src/place.js";
import { Setup } from "../../src/setup.js";
import type { Store } from "../../src/store.js";
import { Sync } from "../../src/sync.js";
import { FakeBank } from "../emulator/bank.js";

const undo: (() => unknown)[] = [];
/** Runs after the test, the latest first. */
export const later = (fn: () => unknown): void => void undo.push(fn);
afterEach(async () => {
  for (const fn of undo.splice(0).reverse()) await fn();
});

export function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "bank-test-"));
  later(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return folder;
}

/** An imitated Enable Banking that this process's requests are led to */
export async function fakeBank(): Promise<FakeBank> {
  const bank = await new FakeBank().start();
  process.env["FAKE_BANK"] = bank.url;
  later(() => {
    delete process.env["FAKE_BANK"];
    bank.stop();
  });
  return bank;
}

export function openStore(folder: string): Store {
  const store = openFile(folder);
  later(() => store.close());
  return store;
}

export const BACK = "https://localhost:52871/bank/back";
/** Nobody at our page, as far as is known */
export const UNKNOWN: Visitor = { ip: undefined, headers: {} };
export const AT_PAGE: Visitor = { ip: "192.0.2.7", headers: { "user-agent": "Mozilla/5.0 (test)", "accept-language": "fi" } };

/** All parts together, with a clock that the test sets. The bank goes by the same clock. */
export async function parts(o: { place?: Partial<Place>; folder?: string; bank?: FakeBank } = {}) {
  const bank = o.bank ?? (await fakeBank());
  const folder = o.folder ?? temporaryFolder();
  const store = openStore(folder);
  const clock = { ms: Date.now() };
  const now = () => clock.ms;
  bank.now = now;
  const place = { ...thisComputer(folder), turn: async () => undefined, ...o.place };
  const api = new EnableBanking(place.send);
  const sync = new Sync(store, api, place, { now, retryMs: 1 });
  const setup = new Setup(store, api, sync, place, now);
  return { bank, folder, store, place, api, sync, setup, clock, now, pass: (hours: number) => void (clock.ms += hours * 3_600_000) };
}

/** The person has registered an application and linked accounts */
export async function registered(o: Parameters<typeof parts>[0] = {}) {
  const all = await parts(o);
  const { id, name, text } = all.bank.register(BACK);
  if ((await all.setup.take(text, name, BACK)) !== "active") throw new Error("Not registered");
  return { ...all, id };
}

/** The person has given a bank's consent, and everything has been fetched */
export async function connected(o: Parameters<typeof parts>[0] & { before?: (bank: FakeBank) => void; visitor?: Visitor; name?: string } = {}) {
  const all = await registered(o);
  o.before?.(all.bank);
  const connect = async (visitor = o.visitor ?? AT_PAGE, name = o.name ?? "Danske Bank") => {
    await all.setup.start(name, "en", visitor);
    const ended = await all.setup.finish(new URL(all.bank.allowAt(all.setup.waiting()!.url)).searchParams, visitor);
    await all.sync.going();
    return ended;
  };
  if ((await connect()) !== "done") throw new Error("Not connected");
  return { ...all, connect };
}

/** The form with the file that Enable Banking's page saved, as a browser sends it */
export function fileForm({ name, text }: { name: string; text: string | Uint8Array<ArrayBuffer> }): FormData {
  const form = new FormData();
  form.set("action", "file");
  form.set("file", new File([text], name));
  return form;
}

/** Everything on the disk, as text */
export const onDisk = (folder: string): string =>
  readdirSync(folder, { recursive: true, encoding: "utf8", withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => readFileSync(join(f.parentPath, f.name), "latin1"))
    .join("\n");

/** Waits until something is true, however long this computer needs. */
export async function until<T>(what: string, look: () => T | Promise<T>, ms = 40_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    const found = await look();
    if (found) return found;
  }
  throw new Error(`Waited in vain: ${what}`);
}

/** What a tool answers */
export async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const { content } = (await client.callTool({ name, arguments: args })) as { content: { text: string }[] };
  return content[0]?.text ?? "";
}
