/** A person's computer: the built command, with a home folder of its own, an imitated Enable Banking, and a browser that only writes down what it's told to open. */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { later, connected, fakeBank, temporaryFolder, until } from "./setup.js";

export const COMMAND = resolve("dist/index.js");

/** With `ready`, the person has connected a bank before. */
export async function computer({ ready = true }: { ready?: boolean } = {}) {
  const bank = await fakeBank();
  const home = temporaryFolder();
  const folder = join(home, ".bank-mcp-app");
  const [bin, log] = [join(home, "bin"), join(home, "opened.txt")];
  mkdirSync(bin);
  for (const name of ["open", "xdg-open"]) {
    writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${log}'\n`);
    chmodSync(join(bin, name), 0o755);
  }
  if (ready) {
    mkdirSync(folder);
    await connected({ folder, bank });
    bank.heard = [];
  }
  const env: Record<string, string> = {
    PATH: `${bin}:${process.env["PATH"]}`,
    HOME: home,
    TMPDIR: home,
    NODE_OPTIONS: `--import=${resolve("test/support/offline.mjs")}`,
    FAKE_BANK: bank.url,
  };
  const opened = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
  const start = (args: string[] = []): ChildProcessWithoutNullStreams => {
    const child = spawn(process.execPath, [COMMAND, ...args], { env });
    later(() => child.kill("SIGKILL"));
    return child;
  };
  return {
    bank,
    home,
    folder,
    opened,
    start,
    /** As in a terminal */
    run: (args: string[]) =>
      new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
        const child = start(args);
        let [stdout, stderr] = ["", ""];
        child.stdout.on("data", (d) => (stdout += d));
        child.stderr.on("data", (d) => (stderr += d));
        child.once("close", (code) => done({ code, stdout, stderr }));
      }),
    async assistant(): Promise<Client> {
      const client = new Client({ name: "test", version: "1" });
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [COMMAND], env, stderr: "pipe" }));
      later(() => client.close().catch(() => undefined));
      return client;
    },
    /** The person's browser, at the page that has opened */
    async person() {
      const first = new URL(await until("a page to open", () => opened().at(-1)));
      const get = async (show: string) => (await fetch(`${first.origin}/${show}${show.includes("?") ? "&" : "?"}t=${first.searchParams.get("t")}`, { redirect: "manual" }));
      const send = (form: Record<string, string>) => fetch(first, { method: "POST", headers: { Origin: first.origin }, body: new URLSearchParams(form) });
      return {
        first,
        get,
        send,
        /** Registers, as the person does on Enable Banking's pages, and types the id */
        async registers(): Promise<string> {
          await send({ action: "prepare" });
          const key = /-----BEGIN PUBLIC KEY-----[^<]+-----END PUBLIC KEY-----/.exec(await (await get("?show=key")).text())?.[0] ?? "";
          const back = /https:\/\/localhost:\d+\/bank\/back/.exec(await (await get("?show=fill")).text())?.[0] ?? "";
          return (await send({ action: "check", id: bank.register(key, back) })).text();
        },
        /** Chooses the bank, allows it there, and pastes the address that didn't open */
        async connects(name = "Danske Bank"): Promise<string> {
          await send({ action: "start", bank: name });
          const to = (await get("go")).headers.get("location") ?? "";
          return (await send({ action: "finish", address: bank.allowAt(to) })).text();
        },
      };
    },
  };
}
