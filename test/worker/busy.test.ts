/** A pressed button until the next page comes (`BUSY_SCRIPT` in src/html.ts), in a browser. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ONE_MOMENT, page as pageOf, takesLong } from "../../src/html.js";
import { BANK_WORDS } from "../../src/words.js";
import { accessible, OFFLINE } from "../support/browser.js";

let server: Server;
let origin: string;
let browser: Browser;

/** `/en` and `/fi`: a form with a button that takes long, and one with a button that doesn't. Their answer comes from `/done`, and never from `/held`. */
function answer(url: URL): Response {
  const language = url.pathname === "/fi" ? "fi" : "en";
  const w = BANK_WORDS[language];
  if (url.pathname === "/done") return pageOf({ language, title: w.deleted });
  const action = url.searchParams.get("to") ?? "/held";
  const body = `<form method="post" action="${action}"><div class="end"><button class="go"${takesLong(w.checking, w.still)}>${w.addressSaved}</button></div></form>
<form method="post" action="${action}"><button class="quiet">${w.back}</button></form>`;
  return pageOf({ language, title: w.addressTitle, body });
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", origin);
    if (url.pathname === "/held") return;
    const page = answer(url);
    // Browsers keep no page that says "no-store" for their Back button, or only some do
    if (url.searchParams.has("keep")) page.headers.delete("Cache-Control");
    void page.text().then((html) => res.writeHead(page.status, Object.fromEntries(page.headers)).end(html));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch(OFFLINE);
});
afterAll(async () => {
  await browser?.close();
  server.closeAllConnections();
  server.close();
});

/** Tells the page that a form was sent, without sending it: a browser asks nothing of a page whose answer is on its way. False when the page holds it back. */
const sent = (page: Page, button: string): Promise<boolean> =>
  page.evaluate(`{ const submitter = document.querySelector("${button}"); submitter.focus(); submitter.form.dispatchEvent(new SubmitEvent("submit", { submitter, bubbles: true, cancelable: true })); }`);

/** What a screen reader finds: each thing's role and name. */
async function heard(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  await cdp.detach();
  return nodes.filter((n) => !n.ignored).map((n) => ({ role: n.role?.value as string, name: n.name?.value as string, is: Object.fromEntries((n.properties ?? []).map((p) => [p.name, p.value.value as unknown])) }));
}
/** How many times it says this. */
const says = async (page: Page, words: string) => (await heard(page)).filter((n) => n.role === "StaticText" && n.name === words).length;

/** Opens a page whose time stands still until the test moves it: by itself, Playwright's clock goes on. */
const stopped = async (page: Page, url: string) => {
  await page.clock.install({ time: 0 });
  await page.goto(url);
  await page.clock.pauseAt(3_600_000);
};

/** The contrast between a button's words and the button, as WCAG counts it. */
const CONTRAST = `(() => {
  const light = (color) => { const [r, g, b] = color.match(/[\\d.]+/g).map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05; };
  const words = document.querySelector(".busy");
  const [a, b] = [light(getComputedStyle(words).color), light(getComputedStyle(words.parentElement).backgroundColor)];
  return Math.max(a, b) / Math.min(a, b);
})()`;

describe.each(["en", "fi"] as const)("a pressed button, in %s", (language) => {
  const w = BANK_WORDS[language];

  test.each(["light", "dark"] as const)("says that its answer is on its way, for everyone, when it's %s", async (colorScheme) => {
    const context = await browser.newContext({ colorScheme, reducedMotion: "no-preference" });
    const page = await context.newPage();
    const moving = () => page.evaluate("document.getAnimations().length");
    await page.goto(`${origin}/${language}`);
    const button = page.locator("button.go");
    const size = await button.boundingBox();
    expect(await says(page, w.checking)).toBe(0);

    await sent(page, "button.go");
    expect(await page.locator(".busy").innerText()).toBe(w.checking);
    expect(await page.evaluate(`getComputedStyle(document.querySelector(".was")).opacity`)).toBe("0");
    expect(await button.boundingBox()).toEqual(size);
    expect(await page.evaluate("document.activeElement.className")).toBe("go");
    expect(await page.evaluate(CONTRAST)).toBeGreaterThan(4.5);
    // Read out once, from a status that was there before; the button keeps its name
    expect(await says(page, w.checking)).toBe(1);
    expect(await heard(page)).toContainEqual({ role: "button", name: w.addressSaved, is: expect.objectContaining({ disabled: true, focused: true }) });
    expect(await heard(page)).toContainEqual({ role: "status", name: "", is: expect.objectContaining({ live: "polite", atomic: true }) });

    // Something turns, unless the person wants nothing to move
    expect(await moving()).toBe(1);
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await moving()).toBe(0);

    // Last, as it takes a while: after 8 seconds the page says more
    await accessible(page);
    await context.close();
  });

  test("says after 8 seconds that it's still going on", async () => {
    const page = await browser.newPage();
    await stopped(page, `${origin}/${language}`);
    await sent(page, "button.go");
    await page.clock.runFor(7_999);
    expect(await says(page, w.still)).toBe(0);
    await page.clock.runFor(1);
    expect(await says(page, w.still)).toBe(1);
    expect(await says(page, w.checking)).toBe(0);
    expect((await page.getByText(w.still).boundingBox())!.width).toBeGreaterThan(100);
    expect(await page.locator(".busy").innerText()).toBe(w.checking);
    // The check itself needs time to go on
    await page.clock.resume();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await accessible(page);
    }
    await page.close();
  });

  test("has room for its words on a small phone with text twice as large", async () => {
    const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
    await page.goto(`${origin}/${language}`);
    // Fonts differ between systems: this is a wide one
    await page.evaluate(`document.documentElement.style.fontSize = "200%"; document.body.style.fontFamily = "Verdana, 'DejaVu Sans'"`);
    const size = await page.locator("button.go").boundingBox();
    for (const words of [w.checking, w.connecting, w.ending, w.deleting, ONE_MOMENT[language]]) {
      await page.evaluate(`document.querySelector("button.go").dataset.busy = ${JSON.stringify(words)}`);
      await sent(page, "button.go");
      expect(await page.locator("button.go").boundingBox()).toEqual(size);
      const over = await page.evaluate(`(({ scrollWidth, clientWidth, scrollHeight, clientHeight }) => [scrollWidth - clientWidth, scrollHeight - clientHeight])(document.querySelector(".busy"))`);
      expect({ words, over }).toEqual({ words, over: [0, 0] });
      await page.evaluate(`dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))`);
    }
    await page.close();
  });

  test("has words for every other button too", async () => {
    const page = await browser.newPage();
    await page.goto(`${origin}/${language}`);
    await sent(page, "button.quiet");
    expect(await page.locator(".busy").innerText()).toBe(ONE_MOMENT[language]);
    await accessible(page);
    await page.close();
  });
});

describe("a button like any other", () => {
  const w = BANK_WORDS.en;
  const normal = async (page: Page) => {
    await page.locator("button.go:not([aria-disabled])").waitFor();
    expect(await page.locator("button.go").innerHTML()).toBe(w.addressSaved);
    expect(await page.getByRole("status").allTextContents()).toEqual(["", ""]);
  };

  test("sends nothing more while an answer is on its way, by no button of the page, and does again once it's back", async () => {
    const page = await browser.newPage();
    await page.goto(`${origin}/en`);
    expect(await sent(page, "button.go")).toBe(true);
    expect([await sent(page, "button.go"), await sent(page, "button.quiet")]).toEqual([false, false]);
    // Only the first one says that it's working
    expect(await page.locator(".busy").allInnerTexts()).toEqual([w.checking]);
    await page.evaluate(`dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))`);
    await normal(page);
    expect(await sent(page, "button.quiet")).toBe(true);
    await page.close();
  });

  test("says nothing later, once it's back", async () => {
    const page = await browser.newPage();
    await stopped(page, `${origin}/en`);
    await sent(page, "button.go");
    await page.evaluate(`dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))`);
    await normal(page);
    await page.clock.runFor(9_000);
    await normal(page);
    await page.close();
  });

  test("comes back when the person stops the page", async () => {
    const page = await browser.newPage();
    const cdp = await page.context().newCDPSession(page);
    await page.goto(`${origin}/en`);
    const held = page.waitForRequest(`${origin}/held`);
    await page.locator("button.go").click({ noWaitAfter: true });
    await held;
    await cdp.send("Page.stopLoading");
    await normal(page);
    await page.close();
  });

  test.each([["never by itself in a browser that tells when it's stopped", false], ["after 30 seconds in one that doesn't", true]])("comes back %s", async (_, older) => {
    const page = await browser.newPage();
    if (older) await page.addInitScript({ content: `Object.defineProperty(window, "navigation", { value: undefined })` });
    await stopped(page, `${origin}/en`);
    await sent(page, "button.go");
    await page.clock.runFor(29_999);
    expect(await page.locator("button.go[aria-disabled]").count()).toBe(1);
    await page.clock.runFor(1);
    if (older) await normal(page);
    else expect(await page.locator("button.go[aria-disabled]").count()).toBe(1);
    await page.close();
  });

  test("comes back when the browser shows the page again as it was left", async () => {
    // Only the whole Chromium keeps pages, and Playwright turns that off
    const whole = await chromium.launch({ ...OFFLINE, channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] });
    try {
      const page = await whole.newPage();
      await page.addInitScript({ content: `addEventListener("pageshow", (event) => { window.kept = event.persisted; })` });
      await page.goto(`${origin}/en?keep&to=/done?keep`);
      await page.locator("button.go").click();
      await page.getByRole("heading", { name: w.deleted }).waitFor();
      // Playwright's own goBack waits for a page to load, and this one doesn't
      await page.evaluate("history.back()");
      await page.waitForFunction("window.kept");
      await normal(page);
    } finally {
      await whole.close();
    }
  });
});
