/**
 * What a person's own computer gives: one folder with a SQLite file, the key
 * that seals it, and locks. Several processes use them at once, one for each assistant.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Database } from "./database.js";
import { send } from "./bank/http.js";
import { Keys } from "./keys.js";
import type { Place } from "./place.js";
import { Store } from "./store.js";
import { Tell } from "./tell.js";

export const DIRECTORY_VARIABLE = "BANK_MCP_APP_DIR";

/** Not imported at the top: older Node versions don't have it, and some that do print a warning when it loads. */
function sqlite(): typeof import("node:sqlite") {
  const warn = process.emitWarning;
  process.emitWarning = () => undefined;
  try {
    const found = process.getBuiltinModule?.("node:sqlite");
    if (found) return found;
  } finally {
    process.emitWarning = warn;
  }
  throw new Error(`It needs Node.js 22.13 or newer, and this is ${process.version}. Get the newest from https://nodejs.org.`);
}

/** The folder for everything this program keeps, readable by this user only. */
export function openFolder(): string {
  const folder = resolve(process.env[DIRECTORY_VARIABLE] ?? join(homedir(), ".bank-mcp-app"));
  process.umask(0o077);
  mkdirSync(folder, { recursive: true });
  if (process.platform !== "win32") chmodSync(folder, 0o700);
  return folder;
}

const isBusy = (err: unknown): boolean => (((err as { errcode?: number }).errcode ?? 0) & 0xff) === 5;
/** The file isn't a database any more */
const isBroken = (err: unknown): boolean => [11, 26].includes(((err as { errcode?: number }).errcode ?? 0) & 0xff);

export class Damaged extends Tell {}

/**
 * Something only one process on this computer may hold. The system lets go of it
 * when that process ends, however it ends. Undefined while another one has it.
 */
export function tryLock(file: string): { release(): void } | undefined {
  const db = new (sqlite().DatabaseSync)(file);
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch (err) {
    db.close();
    if (isBusy(err)) return undefined;
    throw err;
  }
  return { release: () => db.close() };
}

/** How long someone who waits looks away at most */
const LOOK_MS = 80;

/** Waits for the lock, runs, and lets go. */
export async function locked<T>(file: string, run: () => Promise<T>, waitMs = 60_000): Promise<T> {
  let lock = tryLock(file);
  for (const end = Date.now() + waitMs; !lock; lock = tryLock(file)) {
    if (Date.now() > end) throw new Tell("Another assistant on this computer has been asking the bank for a while. Try again in a minute.");
    await delay((LOOK_MS / 2) * (1 + Math.random()));
  }
  try {
    return await run();
  } finally {
    lock.release();
  }
}

/**
 * The key that seals the file. It's beside the file, so it protects a copy of the
 * file alone, and not against somebody who can read this whole folder.
 */
function keyIn(folder: string): string {
  const file = join(folder, "key");
  const read = () => {
    try {
      return readFileSync(file, "utf8").trim();
    } catch (err) {
      if ((err as { code?: string }).code === "ENOENT") return undefined;
      throw err;
    }
  };
  const made = read();
  if (made !== undefined) return made;
  // Written whole under another name first: another process never sees half of it, and only one of two gets its own in
  const mine = `${file}.${randomBytes(6).toString("hex")}`;
  writeFileSync(mine, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  try {
    linkSync(mine, file);
  } catch (err) {
    if ((err as { code?: string }).code !== "EEXIST") throw err;
  } finally {
    rmSync(mine, { force: true });
  }
  return read() ?? "";
}

export function openStore(folder: string): Store {
  const db = new (sqlite().DatabaseSync)(join(folder, "data.sqlite"));
  const database: Database = {
    all: (sql, ...values) => db.prepare(sql).all(...values) as Record<string, unknown>[],
    run: (sql, ...values) => Number(db.prepare(sql).run(...values).changes),
    whole(work) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = work();
        db.exec("COMMIT");
        return result;
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // SQLite has already done it
        }
        throw err;
      }
    },
    get version() {
      return Number(database.all("PRAGMA user_version")[0]?.["user_version"]);
    },
    set version(n) {
      db.exec(`PRAGMA user_version = ${n}`);
    },
    scrub: () => db.exec("VACUUM"),
    close: () => db.close(),
  };
  try {
    /*
     * secure_delete and TRUNCATE: what was removed doesn't stay in the file or
     * its journal, not even sealed.
     */
    db.exec("PRAGMA busy_timeout = 10000; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON; PRAGMA journal_mode = TRUNCATE");
    return new Store(database, new Keys(keyIn(folder)));
  } catch (err) {
    db.close();
    if (isBroken(err)) throw new Damaged("The file with the saved bank data is damaged. The person can delete it with the command reset, and connect the bank again.");
    throw err;
  }
}

export const thisComputer = (folder: string): Place => ({
  here: "on this computer",
  knowsVisitor: false,
  send,
  alone: (run) => locked(join(folder, "bank.lock"), run),
  turn: () => delay(LOOK_MS + 20),
});
