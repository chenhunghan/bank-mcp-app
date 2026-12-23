/** What the Deploy to Cloudflare button, the releases and people's copies read. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { parse } from "../../scripts/merge-wrangler.mjs";
import { BANK_WORDS } from "../../src/words.js";
import { LIMITS } from "../../src/worker/vault.js";
import { WORDS } from "../../src/worker/words.js";

const read = (path: string) => readFileSync(path, "utf8");
const NAME = "bank-mcp-app";
const wrangler = parse(read("wrangler.jsonc"));
const pkg = JSON.parse(read("package.json"));

describe("the Deploy to Cloudflare button", () => {
  test("asks for OWNER_PIN only, prefills nothing, and says what each field is", () => {
    const asked = read(".dev.vars.example").split("\n").filter((l) => /^\s*[A-Z_]+\s*=/.test(l));
    expect(asked).toEqual(["OWNER_PIN="]);
    expect(Object.keys(pkg.cloudflare.bindings).sort()).toEqual(["OAUTH_KV", "OWNER_PIN"]);
    expect(pkg.cloudflare.bindings.OWNER_PIN.description).toContain(`at least ${LIMITS.leastPin} characters`);
    expect(LIMITS.leastPin).toBeLessThanOrEqual(6);
    expect(wrangler.vars).toBeUndefined();
  });

  // Never change these: a copy would lose its payments and consents, or not deploy any more
  test("makes the storage under the names that copies have", () => {
    expect(wrangler.kv_namespaces).toEqual([{ binding: "OAUTH_KV" }]);
    expect(wrangler.durable_objects.bindings).toEqual([{ name: "BANK", class_name: "BankServer" }]);
    expect(wrangler.migrations).toEqual([{ tag: "v1", new_sqlite_classes: ["BankServer"] }]);
  });

  test("gives an address, and keeps no logs", () => {
    expect(wrangler.workers_dev).toBe(true);
    expect(wrangler.observability).toEqual({ enabled: false, logs: { enabled: false, invocation_logs: false } });
    expect(wrangler.upload_source_maps).toBe(false);
  });

  test("runs no build of its own: Cloudflare runs a script named build before each deploy", () => {
    expect(pkg.scripts.build).toBeUndefined();
    expect(pkg.scripts.deploy).toMatch(/^node scripts\/update-bootstrap\.mjs && wrangler deploy /);
  });
});

describe("releases", () => {
  const config = JSON.parse(read("release-please-config.json"));

  test("are tagged as the update workflow looks for them", () => {
    expect(pkg.name).toBe(NAME);
    expect(config["release-type"]).toBe("node");
    expect(Object.keys(config.packages)).toEqual(["."]);
    expect(config["include-component-in-tag"]).not.toBe(false);
    expect(read(`docs/update-${NAME}.yml`)).toContain(`refs/tags/${NAME}-v$1`);
    expect(JSON.parse(read(".release-please-manifest.json"))).toEqual({ ".": pkg.version });
  });

  // People's copies have no .github/ of this repository
  test.skipIf(!existsSync(".github/workflows/release-please.yml"))("are made only here, and not published to npm", () => {
    const workflow = read(".github/workflows/release-please.yml");
    expect(workflow).toContain(`if: github.repository == 'chenhunghan/${NAME}'`);
    expect(workflow).not.toContain("npm publish");
    expect(pkg.private).toBe(true);
  });
});

describe("README.md", () => {
  const text = read("README.md");
  const links = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!);

  test("says before how to get it whose it is and isn't, what the terms say, and what wasn't tried", () => {
    expect(text.slice(0, text.indexOf("\n## "))).toMatch(/\*\*Unofficial\.\*\*.*isn't made by Enable Banking or by any bank/);
    const before = text.slice(0, text.indexOf("deploy.workers.cloudflare.com"));
    for (const said of ["solely for evaluation purposes or for the personal use of private individuals", "bots, spiders, web crawlers, indexing agents, or other automated devices or mechanisms", "run your own copy, for your own accounts", "Not tried yet", "can't pay"]) expect(before).toContain(said);
  });

  test("never promises e-invoices", () => {
    expect(text).toContain("**E-invoices that wait for your approval can't be seen**");
  });

  test("has the button for this repository, and links only to what's there", () => {
    expect(links).toContain(`https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/${NAME}`);
    const headings = [...text.matchAll(/^#+ (.+)$/gm)].map((m) => `#${m[1]!.toLowerCase().replace(/[^\p{L}\d -]/gu, "").replaceAll(" ", "-")}`);
    for (const link of links.filter((l) => !l.startsWith("https://"))) expect(link.startsWith("#") ? headings.includes(link) : existsSync(link), link).toBe(true);
  });

  test("names the pages and buttons as they are", () => {
    for (const name of [WORDS.en.settings, WORDS.en.updates, WORDS.en.bank, BANK_WORDS.en.deleteAll, BANK_WORDS.en.fetchNow, BANK_WORDS.en.renew]) expect(text).toContain(`**${name}**`);
    expect(text).toMatch(new RegExp(`OWNER_PIN\\*\\*.*at least ${LIMITS.leastPin} characters`));
    // Until the name on npm is ours, anyone could take it
    expect(text).not.toMatch(/npx (-y )?bank/);
    // The server's plain address is all that anyone types
    expect(text).not.toMatch(/workers\.dev\/|\/(bank|settings|authorize)\b(?!-)/);
  });
});

describe("the code", () => {
  const files = (folder: string): string[] => readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((f) => /\.(ts|mjs)$/.test(f)).map((f) => join(folder, f));
  const source = files("src").map((f) => [f, read(f)] as const);

  test("can't pay: asks Enable Banking only for what reads, and for starting and ending a consent", () => {
    const client = read("src/bank/client.ts");
    const asked = [...client.matchAll(/"(GET|POST|DELETE|PUT|PATCH)", ["`](\/[^"`]*)["`]/g)].map((m) => `${m[1]} ${m[2]!.replace(/\$\{[^}]*\}/g, "…")}`);
    expect(asked.sort()).toEqual(["DELETE /sessions/…", "GET /accounts/…/balances", "GET /accounts/…/transactions", "GET /application", "GET /aspsps", "POST /auth", "POST /sessions"]);
    for (const [file, text] of source) {
      expect(text, file).not.toMatch(/["'`]\/payments\b|payment_request|debtor_account.*creditor_account/i);
      // Nobody else asks it for something
      if (!/bank\/client\.ts$/.test(file)) expect(text, file).not.toContain("//api.enablebanking.com");
    }
  });

  test("asks nobody else for anything", () => {
    const hosts = new Set(source.flatMap(([, text]) => [...text.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/g)].map((m) => m[1]!)));
    expect([...hosts].sort()).toEqual(["agent.meta.ai", "api.enablebanking.com", "chatgpt.com", "claude.ai", "claude.com", "dash.cloudflare.com", "enablebanking.com", "github.com", "nodejs.org"]);
  });
});

// It could be seen by anyone who clones this. The licence has the maintainer's name, and nothing else does
test("instructions for agents are in one file only", () => {
  for (const file of ["CLAUDE.md", "CLAUDE.local.md"]) expect(existsSync(file), file).toBe(false);
  expect(existsSync("AGENTS.md")).toBe(true);
});
