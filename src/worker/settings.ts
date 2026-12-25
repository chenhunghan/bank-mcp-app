/**
 * The owner's pages, behind the PIN: `/settings`, a short list where each line
 * opens one question, and `/bank` (../pages.ts). After the PIN a signed cookie
 * keeps them open until 15 minutes after they were last used, since registering
 * takes a while. It isn't sent along by other sites, and whatever changes
 * something is a form from our own page.
 */
import updateWorkflow from "../../docs/update-bank-mcp-app.yml";
import { prefilledUrl, TEMPLATE_PATH, WORKFLOW_PATH } from "../../scripts/update-link.mjs";
import { FROM_BROWSER } from "../bank/presence.js";
import { readForm } from "../form.js";
import { ask, escapeHtml, type Language, ONE_MOMENT, pick, TICK } from "../html.js";
import { assistantAt } from "./assistants.js";
import { forgotPin, pinInput, pinProblem } from "./authorize.js";
import { type Env, keysOf, mine } from "./env.js";
import type { PinAnswer } from "./vault.js";
import { addressOf, cookie, goLink, list, ours, quietLink, readCookie, type View, view, whoMade } from "./view.js";

const COOKIE = "settings";
const OPEN_MS = 15 * 60_000;
/** Then the PIN is asked for again, however much they were used */
const LONGEST_MS = 2 * 60 * 60_000;
interface Pass {
  round: number;
  pin: string;
  until: number;
  last: number;
}

export async function ownPages(request: Request, env: Env): Promise<Response> {
  const v = view(request, env);
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "POST") return new Response(null, { status: 405 });
  const form = request.method === "POST" ? await readForm(request.headers.get("Content-Type"), request.body) : undefined;
  if (form && !ours(request)) return v.show({ title: v.w.startAgain, status: 403, body: `<p>${v.w.nothingChanged}</p><div class="end">${goLink("/settings", v.w.openSettings)}</div>` });

  if (form?.has("pin")) return enter(request, v, form);
  const pass = await passOf(request, env);
  if (!pass) {
    // From the bank's page the browser doesn't send the cookie along. It does when this server's own page leads here, so only a browser without one is asked for the PIN again
    if (url.pathname === "/bank/back" && !form && url.search && !url.searchParams.has("again")) {
      const next = `${url.pathname}${url.search}&again=1`;
      return v.show({ title: ONE_MOMENT[v.language], next, body: `<div class="end">${goLink(escapeHtml(next), v.w.next)}</div>` });
    }
    return pinPage(v, `${url.pathname}${url.search}`);
  }
  const res = await (url.pathname === "/settings" ? settings(v, url.searchParams, form) : bank(request, v, form));
  // Used, so it stays open. Not when it was just closed
  if (form?.get("action") === "close") return res;
  const headers = new Headers(res.headers);
  headers.append("Set-Cookie", await openFor(env, pass));
  return new Response(res.body, { status: res.status, headers });
}

/** The pages about the bank, which the object makes. The person is there, so it gets what a bank may want to know of them. */
async function bank(request: Request, { env, language }: View, form: URLSearchParams | undefined): Promise<Response> {
  const { origin, pathname, search } = new URL(request.url);
  const headers = Object.fromEntries(FROM_BROWSER.flatMap((name) => (request.headers.has(name) ? [[name, request.headers.get(name) ?? ""]] : [])));
  // Only the page that ends it leads on to an assistant, when there's none
  const assistant = pathname === "/bank/back" && (await env.OAUTH_PROVIDER.listUserGrants("owner", { limit: 1 })).items.length > 0;
  return mine(env).bankPage({ origin, path: pathname.slice("/bank/".length), query: search, form: form?.toString(), language, assistant, visitor: { ip: request.headers.get("CF-Connecting-IP") ?? undefined, headers } });
}

// The PIN

async function passOf(request: Request, env: Env): Promise<Pass | undefined> {
  const keys = await keysOf(env);
  const pass = keys.verify<Pass>(COOKIE, readCookie(request, COOKIE));
  return pass && pass.until > Date.now() && pass.pin === keys.fingerprint(env.OWNER_PIN ?? "") && pass.round === (await mine(env).settingsRound()) ? pass : undefined;
}
/** `round`: the one that was looked at. The settings may have been closed since, in another browser */
async function openFor(env: Env, { round, last }: Pick<Pass, "round" | "last">): Promise<string> {
  const keys = await keysOf(env);
  const pass: Pass = { round, pin: keys.fingerprint(env.OWNER_PIN ?? ""), until: Math.min(Date.now() + OPEN_MS, last), last };
  return cookie(COOKIE, keys.sign(COOKIE, pass), Math.max(1, Math.floor((pass.until - Date.now()) / 1000)));
}

/** Only a page of these, never another site's */
const OWN = /^\/(?:settings|bank(?:\/back|\/go)?)(?:\?[\w.~%&=+:/!*(),;@$-]*)?$/;

/** After the PIN the browser goes to the page that was asked for: opening that again, or going back to it, then sends no form. */
async function enter(request: Request, v: View, form: URLSearchParams): Promise<Response> {
  const { env } = v;
  const to = String(form.get("to") ?? "");
  const answer = await mine(env).checkPin(String(form.get("pin") ?? ""), addressOf(request));
  if (!answer.ok) return pinPage(v, to, answer);
  return new Response(null, { status: 303, headers: { Location: OWN.test(to) ? to : "/settings", "Set-Cookie": await openFor(env, { round: await mine(env).settingsRound(), last: Date.now() + LONGEST_MS }), "Cache-Control": "no-store" } });
}

function pinPage(v: View, to: string, refused?: Exclude<PinAnswer, { ok: true }>): Response {
  const { env, w } = v;
  return v.show({
    title: w.enterPin,
    ...(refused && { error: pinProblem(v, refused), status: 400 }),
    body: `<p>${to.startsWith("/bank") ? w.thenBank : w.thenSettings}</p><form method="post" action="/settings"><input type="hidden" name="to" value="${escapeHtml(OWN.test(to) ? to : "/settings")}">${pinInput(env, w.pin, refused)}<div class="end"><button class="go">${w.next}</button>${refused ? forgotPin(v) : ""}</div></form>`,
  });
}

// The settings

const press = (path: string, action: string, label: string, look: "go" | "quiet", more = ""): string =>
  `<form method="post" action="${path}"><input type="hidden" name="action" value="${action}">${more}<button class="${look}">${escapeHtml(label)}</button></form>`;

async function settings(v: View, query: URLSearchParams, form: URLSearchParams | undefined): Promise<Response> {
  const { env, w } = v;
  switch (form?.get("action")) {
    case "close": {
      await mine(env).closeSettings();
      const res = v.show({ title: w.settingsClosed, body: `<p>${w.close}</p>` });
      res.headers.append("Set-Cookie", cookie(COOKIE, "", 0));
      return res;
    }
    case "disconnect":
      return disconnect(v, String(form?.get("app") ?? ""));
  }
  switch (query.get("show")) {
    case "assistants":
      return assistants(v, query.get("app") ?? "");
    case "updates":
      return env.UPDATES_OFF ? updates(v, env.UPDATES_OFF) : home(v);
    default:
      return home(v);
  }
}

async function home(v: View): Promise<Response> {
  const { env, w } = v;
  const [banks, apps] = await Promise.all([mine(env).banks(), connected(v)]);
  const names = [...new Set(apps.map((a) => a.name))].join(", ");
  return v.show({
    title: w.settings,
    body: `<div class="fields">${pick(w.bank, banks.map((b) => (b.ended ? `${b.name}: ${w.ended}` : b.name)).join(", ") || w.noneYet, "/bank")}${pick(w.assistants, names || w.noneYet, "/settings?show=assistants")}${env.UPDATES_OFF ? pick(w.updates, w.off, "/settings?show=updates") : ""}</div>
<div class="end">${press("/settings", "close", w.closeSettings, "quiet")}${whoMade(v)}</div>`,
  });
}

async function assistants(v: View, id: string): Promise<Response> {
  const { language, w } = v;
  const apps = await connected(v);
  const app = apps.find((a) => a.id === id);
  if (app) {
    return v.show({
      title: w.disconnectWho(app.name),
      body: `<p>${w.disconnectWhy}</p>${app.known ? "" : `<p>${escapeHtml(w.goesBackTo(app.host))}</p>`}<div class="end">${press("/settings", "disconnect", w.disconnect, "go", `<input type="hidden" name="app" value="${escapeHtml(app.id)}">`)}${quietLink("/settings?show=assistants", w.keep)}</div>`,
    });
  }
  return v.show({
    title: apps.length ? w.whoCan : w.nobodyCan,
    body: `<div class="fields">${apps.map((a) => pick(a.name, w.since(dayOf(a.since, language)), `/settings?show=assistants&app=${encodeURIComponent(a.id)}`)).join("")}</div><div class="end">${apps.length ? "" : goLink("/", w.connectOne)}${quietLink("/settings", w.back)}</div>`,
  });
}

async function disconnect(v: View, id: string): Promise<Response> {
  const { env, w } = v;
  const app = (await connected(v)).find((a) => a.id === id);
  if (!app) return assistants(v, "");
  // Refused from here on, whatever happens in the library after
  await mine(env).disconnect(id);
  await env.OAUTH_PROVIDER.revokeGrant(id, "owner");
  return v.show({ title: w.disconnected(app.name), above: TICK, body: `<div class="end">${goLink("/settings", w.back)}${ask(w.didntKnow, w.didntKnowMore)}</div>` });
}

interface App {
  id: string;
  name: string;
  /** Where it takes people back to */
  host: string;
  /** Whether the name is the one we know its address by */
  known: boolean;
  since: number;
}

async function connected({ env, w }: View): Promise<App[]> {
  const grants: Awaited<ReturnType<Env["OAUTH_PROVIDER"]["listUserGrants"]>>["items"] = [];
  let cursor: string | undefined;
  do {
    const found = await env.OAUTH_PROVIDER.listUserGrants("owner", { limit: 100, ...(cursor && { cursor }) });
    grants.push(...found.items);
    cursor = found.cursor;
  } while (cursor && grants.length < 500);
  // A renewal that was on its way can have written one back
  const gone = await mine(env).areDisconnected(grants.map((g) => g.id));
  await Promise.all(grants.filter((_, i) => gone[i]).map((g) => env.OAUTH_PROVIDER.revokeGrant(g.id, "owner").catch(() => undefined)));
  const apps = grants
    .filter((_, i) => !gone[i])
    .map(async (g): Promise<App> => {
      // The id of an app that has a document is its address: that's verified, the name in it isn't
      const itsOwn = g.clientId.startsWith("https://");
      const client = itsOwn ? undefined : await env.OAUTH_PROVIDER.lookupClient(g.clientId).catch(() => undefined);
      const back = g.redirectUri ?? client?.redirectUris[0] ?? "";
      const known = assistantAt(back);
      const name = known ?? ((itsOwn ? URL.parse(g.clientId)?.host : client?.clientName) || w.noName);
      return { id: g.id, name: name.slice(0, 60), host: URL.parse(back)?.host || w.unknownAddress, known: known !== undefined, since: g.createdAt };
    });
  return (await Promise.all(apps)).sort((a, b) => b.since - a.since);
}

/** "23 December 2026". The library's times are in seconds. */
const dayOf = (at: number, language: Language): string => new Intl.DateTimeFormat(language === "en" ? "en-GB" : "fi", { dateStyle: "long", timeZone: "Europe/Helsinki" }).format(at < 1e12 ? at * 1000 : at);

/** Cloudflare's Deploy button leaves the update job out of the copy it makes. Only the owner can add it. */
function updates({ show, w }: View, off: string): Response {
  const [, repo, branch] = /^([^#]*)#?(.*)$/.exec(off) ?? [];
  const github = prefilledUrl(repo, branch, updateWorkflow);
  return show({
    title: w.updatesTitle,
    body: `${list(github ? w.updatesSteps : w.updatesByHand(WORKFLOW_PATH, TEMPLATE_PATH))}<div class="end">${github ? `<a class="go" href="${escapeHtml(github)}" target="_blank" rel="noopener noreferrer">${w.openGitHub}</a>` : ""}${quietLink("/settings", w.back)}${ask(w.updatesWhat, w.updatesWhy)}</div>`,
  });
}
