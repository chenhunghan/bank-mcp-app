/** The one frame of every page, src/html.ts, and what it lets a page run. */
import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { page } from "../src/html.js";

test("a page allows exactly the scripts that it has, by their hashes, and has none without a form or a need", async () => {
  const form = `<form method="post"><button>Next</button></form>`;
  for (const [body, script, count] of [["<p>Hello</p>", false, 0], [form, false, 1], ["", true, 1], [form, true, 2]] as const) {
    const res = page({ language: "en", title: "Title", body, script });
    const scripts = [...(await res.text()).matchAll(/<script>([^]*?)<\/script>/g)].map(([, source]) => `'sha256-${createHash("sha256").update(source!).digest("base64")}'`);
    expect(new Set(scripts).size).toBe(count);
    expect(res.headers.get("Content-Security-Policy")).toBe(`default-src 'none';${count ? ` script-src ${scripts.join(" ")};` : ""} style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
  }
});
