/** A person's browser on this program's pages, and whether everyone can use what it shows. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { LaunchOptions, Page } from "playwright";
import { expect } from "vitest";

/** It finds no other computer than this one, whatever a page or a test does: Playwright lets redirects past its routes */
export const OFFLINE: LaunchOptions = { args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] };

const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

export async function accessible(page: Page): Promise<void> {
  // Evaluated by the test, so the page's CSP doesn't apply to it
  await page.evaluate(AXE);
  const violations = await page.evaluate(async () => {
    const { axe } = globalThis as unknown as { axe: { run(d: unknown, o: object): Promise<{ violations: { id: string; nodes: { html: string }[] }[] }> } };
    const found = await axe.run((globalThis as unknown as { document: unknown }).document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] });
    return found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`);
  });
  expect(violations).toEqual([]);
}
