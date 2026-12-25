/** Every page about the bank, in the order a person could meet them. The same ones on a person's own computer and on Cloudflare. */
import { expect } from "vitest";
import { escapeHtml, ONE_MOMENT } from "../../src/html.js";
import { BANK_WORDS } from "../../src/words.js";
import { type FakeBank, pair } from "../emulator/bank.js";
import type { seePage } from "./pages.js";
import { heading } from "./server.js";
import { fileForm, until } from "./setup.js";

export interface Walk {
  bank: FakeBank;
  language: "en" | "fi";
  /** Whether a bank's page can come back by itself, or the person carries the address over */
  returns: boolean;
  /** Where that is */
  back: string;
  get(path: string): Promise<Response>;
  send(form: Record<string, string> | FormData): Promise<Response>;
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
  const form = async (fields: Record<string, string> | FormData) => leadsTo(walk, await send(fields));
  /** The person comes back from the bank's page, one way or the other */
  const comes = (address: string) => (returns ? get(`back${new URL(address).search}`) : send({ action: "finish", address }));
  const toBank = async () => (await get("go")).headers.get("Location")!;

  // Registering
  await see(get(""), w.mayThey, { words: 45 });
  // Nothing of it works before there's a key
  for (const show of ["which", "address", "link", "banks", "allow", "paste", "bank", "delete"]) await see(get(`?show=${show}`), w.mayThey, { words: 45 });
  await see(send({ action: "stop" }), w.stopped);
  await see(get("?show=sign-in"), w.signIn, { words: 45 });
  const fill = await see(get("?show=form"), w.form, { words: 45 });
  expect(fill).toContain(`data-copy="${back}"`);
  // Signing in there may leave them on a page that says nothing of a form
  const there = 'href="https://enablebanking.com/cp/applications"';
  expect(fill).toContain(there);
  // Two applications of one person have names that differ in Enable Banking's list
  expect(fill).toContain(`data-copy="bank-mcp-app ${returns ? "server" : "computer"}"`);
  // Their email is the one that this program doesn't know
  expect(fill.match(/data-copy=/g)).toHaveLength(5);
  /** Its button says that Enable Banking is being asked, in these words */
  const waits = (html: string, words: string) => expect(html).toContain(`data-busy="${words}" data-still="${escapeHtml(w.still)}"`);
  waits(await see(get("?show=file"), w.fileTitle), w.checking);

  // What isn't the key is said in plain words, and never shown
  const refuses = async (sent: Promise<Response>, title: string, why: string, status = 400) => {
    const html = await see(sent, title, { words: 65, technical: true }, status);
    expect([errorOn(html), /MII|BEGIN|Virtanen/.exec(html)]).toEqual([why, null]);
  };
  const good = bank.register(back, { active: false });
  const wrong = (text: string | Uint8Array<ArrayBuffer>, why: string, name = good.name) => refuses(send(fileForm({ name, text })), w.fileTitle, why);
  await wrong("Virtanen", w.notTheKey);
  await wrong("", w.notTheKey);
  await wrong(new Uint8Array([0, 255, 13, 10, 0]), w.notTheKey);
  await wrong("-----BEGIN CERTIFICATE-----\nMIICVirtanen\n-----END CERTIFICATE-----", w.isCertificate);
  await wrong(pair().publicKey, w.isPublic);
  await wrong("-----BEGIN ENCRYPTED PRIVATE KEY-----\nMIICVirtanen\n-----END ENCRYPTED PRIVATE KEY-----", w.isLocked);
  await wrong("Virtanen ".repeat(200_000), w.tooLarge);
  await wrong(good.text, w.unknown("11111111"), "11111111-2222-3333-4444-555555555555.pem");
  await wrong(good.text, w.sandbox, bank.register(back, { environment: "SANDBOX" }).name);
  bank.instead = () => ({ status: 503 });
  await wrong(good.text, w.silent);
  bank.instead = () => undefined;
  await see(get(""), w.mayThey, { words: 45 });

  // Its name doesn't say which application it's for
  expect(await see(form(fileForm({ ...good, name: "Virtanen.pem" })), w.whichTitle)).toContain(there);
  waits(await see(get(""), w.whichTitle), w.checking);
  await see(form({ action: "look" }), w.whichTitle);
  await refuses(send({ action: "id", id: "Virtanen" }), w.whichTitle, w.notAnId);
  await refuses(send({ action: "id", id: "11111111-2222-3333-4444-555555555555" }), w.whichTitle, w.unknownId);
  await see(form({ action: "id", id: ` ${good.id} ` }), w.linkTitle, { words: 70 });

  // One that was made earlier, for another address
  const { redirect_urls: listed } = bank.applications.get(good.id)!;
  listed.splice(0, 1, "https://another.example/back");
  const asked = await see(form(fileForm(good)), w.addressTitle, { words: 60 });
  expect(asked).toContain(`data-copy="${back}"`);
  expect(asked).toContain(w.deleteFile);
  waits(asked, w.checking);
  // Which of the person's applications: it's named, and opened itself
  const which = `<b>${good.id.slice(0, 8)}</b>`;
  expect(asked).toContain(`href="https://enablebanking.com/cp/applications/${good.id}/edit"`);
  expect(asked).toContain(which);
  await refuses(send({ action: "look", from: "address" }), w.addressTitle, w.addressNotYet(good.id));
  listed.push(back);

  // Linking
  const link = await see(form({ action: "look", from: "address" }), w.linkTitle, { words: 55 });
  expect(link).not.toContain(w.deleteFile);
  expect(link).toContain(there);
  expect(link).toContain(which);
  waits(link, w.checking);
  expect(await see(form(fileForm({ ...good, name: good.name.replace(".", " (1).") })), w.linkTitle, { words: 70 })).toContain(w.deleteFile);
  await refuses(send({ action: "look" }), w.linkTitle, w.notActive(good.id));
  bank.applications.get(good.id)!.active = true;
  waits(await see(form({ action: "look" }), w.whichBank), ONE_MOMENT[language]);

  // Allowing it at the bank, and all the ways that can end
  await see(get("go"), w.nothingTitle, {}, 409);
  await see(form({ action: "start", bank: "No such bank" }), w.whichBank);
  await see(form({ action: "start", bank: "Danske Bank" }), w.allowAt("Danske Bank"), { words: returns ? 40 : 55 });
  if (!returns) {
    waits(await see(get("?show=paste"), w.pasteTitle), w.connecting);
    await refuses(send({ action: "finish", address: "https://www.danskebank.fi/" }), w.pasteTitle, w.notThat);
  }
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
  waits(await see(get("?show=bank&n=1"), "Danske Bank", { words: 45 }), ONE_MOMENT[language]);
  await see(get("?show=bank&n=99"), w.yourBanks);
  // Another key would cut it off, so there's no way to give one
  for (const show of ["sign-in", "form", "file"]) await see(get(`?show=${show}`), w.yourBanks);
  await see(form(fileForm({ ...good, name: "another.pem" })), w.yourBanks);
  await see(send({ action: "fetch", n: "1" }), w.fetching);
  go();
  await until("everything to be fetched", async () => heading(await (await send({ action: "fetch", n: "1" })).text()) === w.notNow);
  await see(send({ action: "fetch", n: "1" }), w.notNow);
  waits(await see(get("?show=disconnect&n=1"), w.disconnectWho("Danske Bank")), w.ending);
  // It can't be known that the consent has ended, and the page says so
  bank.instead = (h) => (h.method === "DELETE" ? { status: 500 } : undefined);
  expect(await see(send({ action: "disconnect", n: "1", bank: "Danske Bank" }), w.disconnected("Danske Bank"))).toContain("https://enablebanking.com/data-sharing-consents/");
  bank.instead = () => undefined;
  await see(get(""), w.yourBanksNone);
  await again();
  // The same for the one that a renewal replaces
  bank.instead = (h) => (h.method === "DELETE" ? { status: 500 } : undefined);
  expect(await see(again(), w.done("Danske Bank"), { words: 60 })).toContain(w.oldNotEnded);
  bank.instead = () => undefined;
  expect(await see(again(), w.done("Danske Bank"), { words: 45 })).not.toContain(w.oldNotEnded);

  // The application is gone
  bank.instead = () => ({ status: 401, body: '{"error":"UNAUTHORIZED_ACCESS"}' });
  await see(send({ action: "look" }), w.refusedTitle, {}, 409);
  bank.instead = () => undefined;
  await see(form({ action: "restart" }), w.signIn, { words: 45 });
  await see(form(fileForm(good)), w.whichBank, { words: 60 });

  waits(await see(get("?show=delete"), w.deleteTitle), w.deleting);
  const gone = await see(send({ action: "delete" }), w.deleted);
  expect(gone).toContain(`https://enablebanking.com/cp/applications/${good.id}/remove`);
  expect(gone).toContain(which);
  // One of the tries above got no answer, so the bank may have given one that nobody here knows of
  expect(gone).toContain(w.notEnded);
  expect(gone).toContain(w.alsoThereMore(false, good.id));
  // A page that was still open has nothing left to look at
  await see(form({ action: "look" }), w.mayThey, { words: 45 });
  await see(get(""), w.mayThey, { words: 45 });

  // It says that the permissions are gone only when that was confirmed
  await form(fileForm(good));
  await again();
  const sure = await see(send({ action: "delete" }), w.deleted);
  expect(sure).toContain(w.alsoThereMore(true, good.id));
  expect(sure).not.toContain(w.notEnded);
  await form(fileForm(good));
  await again();
  bank.instead = (h) => (h.method === "DELETE" ? { status: 500 } : undefined);
  const unsure = await see(send({ action: "delete" }), w.deleted);
  expect(unsure).toContain(w.notEnded);
  expect(unsure).toContain(w.alsoThereMore(false, good.id));
  expect(unsure).not.toContain(w.alsoThereMore(true, good.id));
  bank.instead = () => undefined;
}

/** The words of the other language that must not be on a page */
export const OTHER = { fi: /\b(the|your|you|and|sign|this)\b/i, en: /[äö]/i };
export const plain = (html: string): string => html.replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>|<[^>]+>/g, " ");
/** Other pages' own buttons and names, and what goes into their form, stay in English. */
export const ownWords = (html: string): string => plain(html.replace(/<b>[\s\S]*?<\/b>|<p class="say[^>]*>[\s\S]*?<\/p>|<dl[\s\S]*?<\/dl>/g, ""));
