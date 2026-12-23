/** The whole way in a real browser, as a person goes it. Each page is checked against WCAG 2.2 AA, and on a narrow screen. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { type Browser, type BrowserContextOptions, chromium, type Page } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Connect } from "../../src/local/connect.js";
import { BANK_WORDS } from "../../src/words.js";
import { WORDS } from "../../src/worker/words.js";
import type { FakeBank } from "../emulator/bank.js";
import { PIN, server } from "../support/server.js";
import { call, later, parts } from "../support/setup.js";

const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

let browser: Browser;
// It finds no other computer than this one, whatever a page or a test does: Playwright lets redirects past its routes
beforeAll(async () => void (browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] })));
afterAll(() => browser?.close());

/** A person with their browser. Everything outside our own pages is imitated in it. */
async function person(bank: FakeBank, options: BrowserContextOptions) {
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"], ...options });
  later(() => context.close());
  const errors: string[] = [];
  context.on("console", (m) => m.type() === "error" && !/status of 400|ERR_/.test(m.text()) && errors.push(m.text()));
  const html = (body: string) => ({ contentType: "text/html", body: `<title>x</title>${body}` });
  await context.route("https://enablebanking.com/**", (route) => route.fulfill(html("<h1>Enable Banking</h1>")));
  // The bank's own page, at an address of its own: from there a browser brings no cookie of ours along
  await context.route("**/go*", async (route) => {
    if (new URL(route.request().url()).hostname !== "127.0.0.1") return route.fallback();
    const to = (await route.fetch({ maxRedirects: 0 })).headers()["location"]!;
    return route.fulfill(html(`<script>location.href=${JSON.stringify(to)}</script>`));
  });
  await context.route("https://auth.enablebanking.com/**", (route) => route.fulfill(html(`<h1>The bank</h1><a href="${bank.allowAt(route.request().url()).replaceAll("&", "&amp;")}">Allow</a>`)));
  /** On the page with this heading, which everyone can use */
  const on = async (page: Page, title: string) => {
    await page.getByRole("heading", { level: 1, name: title, exact: true }).waitFor();
    // Evaluated by the test, so the page's CSP doesn't hold it back
    await page.evaluate(AXE);
    const problems = await page.evaluate(async () => {
      const { axe, document } = globalThis as unknown as { document: unknown; axe: { run(d: unknown, o: object): Promise<{ violations: { id: string; nodes: { html: string }[] }[] }> } };
      return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`);
    });
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 640 });
    const wide = (await page.evaluate("document.documentElement.scrollWidth")) as number;
    await page.setViewportSize(size);
    expect({ title, problems, wide }).toEqual({ title, problems: [], wide: 320 });
  };
  const press = (page: Page, name: string) => page.getByRole("link", { name, exact: true }).or(page.getByRole("button", { name, exact: true })).click();
  const clipboard = (page: Page) => page.evaluate("navigator.clipboard.readText()") as Promise<string>;

  /** From the first page about the bank to the one where the bank is allowed */
  const registers = async (page: Page, language: "en" | "fi") => {
    const w = BANK_WORDS[language];
    await on(page, w.mayThey);
    for (const more of await page.locator("summary").all()) await more.click();
    await on(page, w.mayThey);
    await press(page, w.goOn);
    await on(page, w.signIn);
    // Enable Banking opens beside it, and this tab is on the next page when the person comes back
    const [panel] = await Promise.all([context.waitForEvent("page"), press(page, w.openThem)]);
    await panel.getByRole("heading", { name: "Enable Banking" }).waitFor();
    expect(await panel.evaluate("[location.href, document.referrer, window.opener]")).toEqual(["https://enablebanking.com/cp/applications", "", null]);
    await on(page, w.form);
    const copied: Record<string, string> = {};
    for (const name of ["Application name", "Allowed redirect URLs", "Application description", "Privacy URL of the application", "Terms URL of the application"]) {
      await press(page, `${w.copy}: ${name}`);
      await page.getByRole("button", { name: w.copied }).nth(Object.keys(copied).length).waitFor();
      copied[name] = await clipboard(page);
    }
    expect(copied["Application name"]).toMatch(/^bank-mcp-app (server|computer)$/);
    // Registering there saves the key's file
    const { id, name, text } = bank.register(copied["Allowed redirect URLs"]!, { active: false });
    await panel.close();
    await press(page, w.registered);
    await on(page, w.fileTitle);
    for (const more of await page.locator("summary").all()) await more.click();
    await on(page, w.fileTitle);
    const gives = async (name: string, content: string) => {
      await page.getByLabel(w.file, { exact: true }).setInputFiles({ name, mimeType: "application/x-x509-ca-cert", buffer: Buffer.from(content) });
      await press(page, w.next);
    };
    await gives("holiday.txt", "x".repeat(100_000));
    await page.getByText(w.tooLarge).waitFor();
    await on(page, w.fileTitle);
    await gives("holiday.txt", "Sun and sea");
    await page.getByText(w.notTheKey).waitFor();
    await gives(name.replace(".pem", " (1).pem"), text);
    await on(page, w.linkTitle);
    await page.getByText(w.deleteFile).waitFor();
    bank.applications.get(id)!.active = true;
    await press(page, w.linked);
    await page.getByRole("heading", { name: w.whichBank }).waitFor();
    await on(page, w.whichBank);
    await press(page, "Danske Bank");
    await on(page, w.allowAt("Danske Bank"));
  };
  return { context, errors, on, press, clipboard, registers };
}

test.each([
  ["fi", "fi-FI", "dark"],
  ["en", "en-GB", "light"],
] as const)("from the server's plain address to an answer, by the pages' own links and buttons, in %s", async (language, locale, colorScheme) => {
  const [w, b] = [WORDS[language], BANK_WORDS[language]];
  const at = await server();
  const { context, errors, on, press, clipboard, registers } = await person(at.bank, { locale, colorScheme });
  const page = await context.newPage();
  /** What the person types into the address bar: this, once, and nothing else */
  await page.goto(at.origin);
  await on(page, w.enterPin);
  await page.getByLabel(w.pin).fill("000000");
  await page.keyboard.press("Enter");
  await page.getByText(w.wrongPin).waitFor();
  await on(page, w.enterPin);
  await page.keyboard.type(PIN);
  await page.keyboard.press("Enter");
  await registers(page, language);

  // The bank, and back from there
  await press(page, b.goToBank("Danske Bank"));
  await page.getByRole("heading", { name: "The bank" }).waitFor();
  await page.getByRole("link", { name: "Allow" }).click();
  await on(page, b.done("Danske Bank"));
  // Loading it again only says it again
  await page.reload();
  await on(page, b.done("Danske Bank"));
  expect(at.bank.asks(/^\/sessions$/, "POST")).toHaveLength(1);

  // On to an assistant
  await press(page, b.connectOne);
  await on(page, w.which);
  await press(page, "Claude");
  await on(page, w.copyAddress);
  await press(page, w.copy);
  await on(page, w.addIn("Claude"));
  const address = await clipboard(page);

  // What Claude does with that address
  let back = "";
  await context.route("https://claude.ai/**", (route) => {
    back = route.request().url();
    return route.fulfill({ body: "back" });
  });
  expect(address).toBe(`${at.origin}/mcp`);
  const app = await at.asking();
  await page.goto(at.origin + app.page);
  await on(page, w.letUse("Claude"));
  await page.getByLabel(w.pin).fill(PIN);
  await press(page, w.allow);
  await page.waitForURL("https://claude.ai/**");
  const client = await at.assistant((await app.exchange(new URL(back).searchParams.get("code")!)).access_token);
  expect(await call(client, "bank_accounts")).toContain("1,834.56 €");

  // Later: the same address again, and everything can be reached from it
  const said = /https?:\/\/\S+/.exec(await call(client, "bank_connect"))![0];
  expect(said).toBe(at.origin);
  await page.goto(said);
  await on(page, w.which);
  await press(page, w.settings);
  await on(page, w.settings);
  await page.getByRole("link", { name: w.assistants }).click();
  await on(page, w.whoCan);
  await press(page, w.back);
  await page.getByRole("link", { name: w.bank }).click();
  await on(page, b.yourBanks);
  await page.getByRole("link", { name: "Danske Bank" }).click();
  await on(page, "Danske Bank");
  await press(page, b.disconnect);
  await on(page, b.disconnectWho("Danske Bank"));
  await press(page, b.disconnect);
  await on(page, b.disconnected("Danske Bank"));
  expect([...at.bank.sessions.values()].map((s) => s.ended)).toEqual(["CLOSED_SESSION"]);
  expect(errors).toEqual([]);
});

test("on a person's own computer: they carry the bank's address over", async () => {
  const b = BANK_WORDS.en;
  const all = await parts();
  const connect = new Connect(all.store, all.setup, () => undefined);
  later(() => connect.close());
  const { context, errors, on, press, registers } = await person(all.bank, { locale: "en-US" });
  const page = await context.newPage();
  await page.goto(await connect.start());
  await registers(page, "en");
  const [bank] = await Promise.all([context.waitForEvent("page"), press(page, b.goToBank("Danske Bank"))]);
  await on(page, b.pasteTitle);
  const link = bank.getByRole("link", { name: "Allow" });
  const address = (await link.getAttribute("href"))!;
  // Nothing answers there, and nothing has to
  const failed = bank.waitForEvent("requestfailed");
  await link.click();
  expect((await failed).url()).toBe(address);
  await page.getByLabel(b.handAddress).fill("https://enablebanking.com/");
  await page.keyboard.press("Enter");
  await page.getByText(b.notThat).waitFor();
  await on(page, b.pasteTitle);
  // The cursor is in the field that was wrong
  await page.keyboard.type(address);
  await page.keyboard.press("Enter");
  await on(page, b.done("Danske Bank"));
  expect(errors).toEqual([]);
});
