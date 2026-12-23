/** The pages on a person's own computer, as their browser gets them. Those on Cloudflare: worker/pages.test.ts */
import { describe, expect, test } from "vitest";
import { Connect, RETURN_ADDRESS } from "../src/local/connect.js";
import { BANK_WORDS } from "../src/words.js";
import { everyBankPage, OTHER, ownWords } from "./support/bank-pages.js";
import { seePage } from "./support/pages.js";
import { heading } from "./support/server.js";
import { later, parts } from "./support/setup.js";

async function opened(language: "en" | "fi" = "en") {
  const all = await parts();
  const urls: string[] = [];
  const connect = new Connect(all.store, all.setup, (url) => void urls.push(url));
  later(() => connect.close());
  const first = new URL(await connect.start());
  expect(urls).toEqual([first.href]);
  const headers = { "Accept-Language": language };
  const at = (path: string) => `${first.origin}/${path}${path.includes("?") ? "&" : "?"}t=${first.searchParams.get("t")}`;
  return {
    ...all,
    connect,
    first,
    get: (path: string) => fetch(at(path), { headers, redirect: "manual" }),
    send: (form: Record<string, string>, origin = first.origin) => fetch(first, { method: "POST", headers: { ...headers, Origin: origin }, body: new URLSearchParams(form), redirect: "manual" }),
  };
}

test.each(["en", "fi"] as const)("every page, in %s", async (language) => {
  const { bank, get, send } = await opened(language);
  await everyBankPage({
    bank,
    language,
    get,
    send,
    returns: false,
    back: RETURN_ADDRESS,
    async see(asked, title, options = {}, status = 200) {
      const res = await asked;
      const html = await seePage(res, `Computer ${language}`, title, options);
      expect({ title: heading(html), status: res.status }).toEqual({ title, status });
      expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
      expect(OTHER[language].exec(ownWords(html))?.[0]).toBeUndefined();
      return html;
    },
  });
});

describe("the bank's answer", () => {
  test("is taken once, only for the try that's open, and only in its 20 minutes", async () => {
    const { bank, get, send, setup, pass, store } = await opened();
    await send({ action: "prepare" });
    const key = store.note("app")!.shown;
    await send({ action: "check", id: bank.register(key, RETURN_ADDRESS) });
    const start = async () => {
      await send({ action: "start", bank: "Danske Bank" });
      return bank.allowAt((await get("go")).headers.get("Location")!);
    };
    const title = async (address: string) => heading(await (await send({ action: "finish", address })).text());
    const w = BANK_WORDS.en;
    const [old, latest] = [await start(), await start()];
    expect(await title(old)).toBe(w.otherTitle);
    expect(await title(` ${latest}\n`)).toBe(w.done("Danske Bank"));
    expect(await title(latest)).toBe(w.done("Danske Bank"));
    expect(bank.asks(/^\/sessions$/, "POST")).toHaveLength(1);
    const late = await start();
    pass(0.5);
    expect(await title(late)).toBe(w.nothingTitle);
    expect(setup.waiting()).toBeUndefined();
  });

  test("other sites can't send anything here, and never learn the page's address", async () => {
    const { send, store, first } = await opened();
    const res = await send({ action: "prepare" }, "https://evil.example");
    expect(store.note("app")).toBeUndefined();
    expect(res.headers.get("Referrer-Policy")).toBe("same-origin");
    // A domain of theirs that leads to this computer has another name
    const answer = await new Promise<number>((done) => {
      void import("node:http").then(({ get }) => get({ host: "127.0.0.1", port: first.port, path: `/${first.search}`, headers: { Host: `evil.example:${first.port}` } }, (r) => done(r.statusCode ?? 0)));
    });
    expect(answer).toBe(403);
  });
});
