/** Every page about the bank, in the order a person could meet them. The same ones on a person's own computer and on Cloudflare. */
import { expect } from "vitest";
import { BANK_WORDS } from "../../src/words.js";
import type { FakeBank } from "../emulator/bank.js";
import type { seePage } from "./pages.js";
import { heading } from "./server.js";
import { until } from "./setup.js";

export interface Walk {
  bank: FakeBank;
  language: "en" | "fi";
  /** Whether a bank's page can come back by itself, or the person carries the address over */
  returns: boolean;
  /** Where that is */
  back: string;
  get(path: string): Promise<Response>;
  send(form: Record<string, string>): Promise<Response>;
  /** Sees one page: its heading, and what's asked of all of them */
  see(res: Response | Promise<Response>, title: string, options?: Parameters<typeof seePage>[3], status?: number): Promise<string>;
}

/** Follows where a form leads. */
const leadsTo = async (walk: Walk, res: Response): Promise<Response> => {
  expect(res.status).toBe(303);
  const to = new URL(res.headers.get("Location")!, "http://here");
  to.searchParams.delete("t");
  return walk.get(`${to.pathname.replace(/^\/bank\/?/, "/").slice(1)}${to.search}`);
};

/** What went wrong, as it's read out */
const errorOn = (html: string): string | undefined => /role="alert">([^<]+)/.exec(html)?.[1]?.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));

export async function everyBankPage(walk: Walk): Promise<void> {
  const { bank, language, returns, back, get, send, see } = walk;
  const w = BANK_WORDS[language];
  const form = async (fields: Record<string, string>) => leadsTo(walk, await send(fields));
  /** The person comes back from the bank's page, one way or the other */
  const comes = (address: string) => (returns ? get(`back${new URL(address).search}`) : send({ action: "finish", address }));
  const toBank = async () => (await get("go")).headers.get("Location")!;

  // Registering
  await see(get(""), w.mayThey, { words: 45 });
  // Nothing of it works before the first step
  for (const show of ["fill", "key", "id", "link", "banks", "allow", "bank", "delete"]) await see(get(`?show=${show}`), w.mayThey, { words: 45 });
  await see(send({ action: "stop" }), w.stopped);
  await see(form({ action: "prepare" }), w.signUp);
  await see(get("?show=new"), w.startNew);
  const fill = await see(get("?show=fill"), w.fill);
  expect(fill).toContain(`data-copy="${back}"`);
  expect(fill.match(/data-copy=/g)).toHaveLength(5);
  const page = await see(get("?show=key"), w.keyTitle, { words: 60 });
  expect(page).not.toContain("PRIVATE");
  const key = /-----BEGIN PUBLIC KEY-----[^<]+-----END PUBLIC KEY-----/.exec(page)![0];
  await see(get("?show=id"), w.idTitle);
  const wrong = async (id: string, why: string) => expect(errorOn(await see(send({ action: "check", id }), w.idTitle, { words: 60, technical: true }, 400))).toBe(why);
  await wrong("Virtanen", w.notAnId);
  await wrong("11111111-2222-3333-4444-555555555555", w.unknownId);
  await wrong(bank.register(key, back, { environment: "SANDBOX" }), w.sandboxId);
  await wrong(bank.register(key, "https://another.example/back"), w.addressId);
  const id = bank.register(key, back, { active: false });
  bank.instead = () => ({ status: 503 });
  await wrong(id, w.silentId);
  bank.instead = () => undefined;

  // Linking
  await see(form({ action: "check", id: `New application ${id} has been added` }), w.linkTitle, { words: 45 });
  expect(errorOn(await see(send({ action: "linked" }), w.linkTitle, { words: 60 }, 400))).toBe(w.notActive);
  bank.applications.get(id)!.active = true;
  await see(form({ action: "linked" }), w.whichBank);

  // Allowing it at the bank, and all the ways that can end
  await see(get("go"), w.nothingTitle, {}, 409);
  await see(form({ action: "start", bank: "No such bank" }), w.whichBank);
  await see(form({ action: "start", bank: "Danske Bank" }), w.allowAt("Danske Bank"), { words: returns ? 40 : 50 });
  if (!returns) expect(errorOn(await see(send({ action: "finish", address: "https://www.danskebank.fi/" }), w.allowAt("Danske Bank"), { words: 65 }, 400))).toBe(w.notThat);
  await see(comes(bank.allowAt(await toBank(), "no")), w.stopped);
  await see(comes(`${back}?code=1&state=somebody-elses`), w.otherTitle, {}, 409);
  const again = async () => {
    await send({ action: "start", bank: "Danske Bank" });
    return comes(bank.allowAt(await toBank()));
  };
  for (const a of bank.accounts) a.linked = false;
  await see(again(), w.noneTitle, {}, 409);
  for (const a of bank.accounts) Object.assign(a, { linked: true, usage: "ORGA" });
  await see(again(), w.businessTitle, {}, 409);
  for (const a of bank.accounts) a.usage = "PRIV";
  bank.instead = (h) => (h.path === "/sessions" ? { status: 422, body: '{"error":"WRONG_AUTHORIZATION_CODE"}' } : undefined);
  await see(again(), w.failedTitle, {}, 409);
  bank.instead = (h) => (h.path === "/sessions" ? "hang up" : undefined);
  await see(again(), w.silentTitle, {}, 502);
  bank.instead = () => undefined;
  const go = bank.hold(/^\/accounts\//);
  await see(again(), w.done("Danske Bank"), { words: 45 });

  // Connected
  const all = await see(get(""), w.yourBanks);
  expect(all).toContain("Danske Bank");
  await see(get("?show=bank&n=1"), "Danske Bank", { words: 45 });
  await see(get("?show=bank&n=99"), w.yourBanks);
  await see(send({ action: "fetch", n: "1" }), w.fetching);
  go();
  await until("everything to be fetched", async () => heading(await (await send({ action: "fetch", n: "1" })).text()) === w.notNow);
  await see(send({ action: "fetch", n: "1" }), w.notNow);
  await see(get("?show=disconnect&n=1"), w.disconnectWho("Danske Bank"));
  // It can't be known that the consent has ended, and the page says so
  bank.instead = (h) => (h.method === "DELETE" ? { status: 500 } : undefined);
  expect(await see(send({ action: "disconnect", n: "1" }), w.disconnected("Danske Bank"))).toContain("https://enablebanking.com/data-sharing-consents/");
  bank.instead = () => undefined;
  await see(get(""), w.yourBanksNone);
  await again();

  // The application is gone
  bank.instead = () => ({ status: 401, body: '{"error":"UNAUTHORIZED_ACCESS"}' });
  await see(send({ action: "linked" }), w.refusedTitle, {}, 409);
  bank.instead = () => undefined;
  await see(form({ action: "restart" }), w.signUp);

  await see(get("?show=delete"), w.deleteTitle);
  const gone = await see(send({ action: "delete" }), w.deleted);
  expect(gone).toContain("https://enablebanking.com/cp/applications");
  await see(get(""), w.mayThey, { words: 45 });
}

/** The words of the other language that must not be on a page */
export const OTHER = { fi: /\b(the|your|you|and|sign|this)\b/i, en: /[äö]/i };
export const plain = (html: string): string => html.replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>|<[^>]+>/g, " ");
/** Other pages' own buttons and names, and what goes into their form, stay in English. */
export const ownWords = (html: string): string => plain(html.replace(/<b>[\s\S]*?<\/b>|<p class="say[^>]*>[\s\S]*?<\/p>|<dl[\s\S]*?<\/dl>/g, ""));
