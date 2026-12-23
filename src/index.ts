/**
 * The command. Without a word after it, it's an MCP server on stdio for the
 * assistant that started it. The others are for the person, in a terminal.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import packageJson from "../package.json" with { type: "json" };
import { EnableBanking } from "./bank/client.js";
import { Damaged, openFolder, openStore, thisComputer } from "./files.js";
import { Connect } from "./local/connect.js";
import { probe } from "./probe.js";
import { createServer } from "./server.js";
import { Setup } from "./setup.js";
import type { Store } from "./store.js";
import { Sync } from "./sync.js";
import { Tell } from "./tell.js";

const HELP = `${packageJson.name} ${packageJson.version}, unofficial, not from any bank

An assistant starts it without anything after its name. You can use:
  connect   connect your bank, renew or end it, in your browser
  probe     show how your bank's answers are built, without what they say
  reset     end the consents and delete everything saved
`;

const say = (line: string): void => void process.stdout.write(`${line}\n`);

/** What to do before the program ends */
const tidy: (() => Promise<void>)[] = [];
let ending: Promise<void> | undefined;
/** Ends the program, but not between the bank giving a consent and saving it. */
function end(): void {
  ending ??= (async () => {
    for (const step of tidy) await step().catch(() => undefined);
    setImmediate(() => process.exit());
  })();
}

function partsOf(store: Store, folder: string) {
  const place = thisComputer(folder);
  const bank = new EnableBanking(place.send);
  const sync = new Sync(store, bank, place);
  const setup = new Setup(store, bank, sync, place);
  const wayIn = new Connect(store, setup);
  tidy.push(async () => {
    sync.stop();
    await wayIn.close();
  });
  return { store, place, sync, setup, wayIn };
}

function runServer(folder: string): void {
  // Standard output belongs to MCP, and nothing is logged anywhere
  for (const way of ["log", "info", "debug", "warn", "error"] as const) console[way] = () => undefined;
  const parts = partsOf(openStore(folder), folder);
  // The assistant has gone
  process.stdin.once("end", end).once("close", end);
  process.stdout.once("error", end);
  serveStdio(() => createServer(parts));
}

async function connectHere(store: Store, folder: string): Promise<boolean> {
  const { wayIn, sync } = partsOf(store, folder);
  const url = await wayIn.start();
  say(`A page has opened in your browser. If it hasn't, open this address on this computer:\n${url}\n\nFinish on that page. This waits until you're done there.\n`);
  const done = await wayIn.ended();
  if (done) {
    say("Your bank is connected. Your payments are being fetched. This can take some minutes…");
    // The page that says so is still loading
    await Promise.all([sync.run(), new Promise((loaded) => setTimeout(loaded, 1000))]);
  }
  await wayIn.close();
  say(done ? "Done." : "No bank was connected.");
  return done;
}

async function main(command: string | undefined): Promise<void> {
  if (command === undefined) return runServer(openFolder());
  switch (command) {
    case "connect": {
      const folder = openFolder();
      process.exitCode = (await connectHere(openStore(folder), folder)) ? 0 : 1;
      break;
    }
    case "probe": {
      const folder = openFolder();
      const store = openStore(folder);
      const connected = store.banks().some((b) => b.session) || (await connectHere(store, folder));
      process.exitCode = connected && (await probe(store, thisComputer(folder), say)) ? 0 : 1;
      break;
    }
    case "reset": {
      const folder = openFolder();
      let fine = true;
      let app: string | undefined;
      try {
        const store = openStore(folder);
        app = store.note("app")?.id;
        fine = await partsOf(store, folder).setup.deleteAll();
        store.close();
      } catch (err) {
        if (!(err instanceof Damaged)) throw err;
        fine = false;
        for (const file of ["data.sqlite", "data.sqlite-journal"]) rmSync(join(folder, file), { force: true });
      }
      say(`Everything saved is deleted from ${folder}.`);
      if (!fine) say("It isn't certain that your bank's consent has ended. End it at https://enablebanking.com/data-sharing-consents/");
      say(`${app ? `Your application ${app} at Enable Banking` : "An application at Enable Banking"} stays until you remove it at https://enablebanking.com/cp/applications`);
      break;
    }
    default:
      say(HELP);
      process.exitCode = ["help", "--help", "-h", "--version", "-v"].includes(command) ? 0 : 1;
  }
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, end);
main(process.argv[2]).catch((err: unknown) => {
  // Its own words. The rest is a fault, and its text could hold personal data
  const known = err instanceof Tell || (err instanceof Error && err.constructor === Error && !("code" in err));
  process.stderr.write(`${known ? err.message : "Something in this program went wrong."}\n`);
  process.exit(1);
});
