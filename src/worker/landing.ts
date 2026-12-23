/**
 * `/`: the only address a person needs. It leads to whatever comes next: the
 * PIN, then a bank, then how to connect an assistant. Anyone can open it, and all
 * it tells them is whether this server has been set up.
 */
import { copyButton, escapeHtml, pick } from "../html.js";
import { type Env, mine } from "./env.js";
import { LEAST_KEY } from "../keys.js";
import { musePrompt } from "./muse.js";
import { goodPin, LIMITS } from "./vault.js";
import { goLink, list, quietLink, type View, view, whoMade } from "./view.js";

const ASSISTANTS = {
  chatgpt: { name: "ChatGPT", at: "https://chatgpt.com/plugins" },
  claude: { name: "Claude", at: "https://claude.ai/customize/connectors" },
  muse: { name: "Muse" },
  other: {},
} as const;

export async function landing(request: Request, env: Env): Promise<Response> {
  const v = view(request, env);
  const { w, show } = v;
  const missing = notReady(v);
  if (missing) return missing;
  // settings.ts asks for the PIN there
  if (!(await mine(env).banks()).length) return new Response(null, { status: 303, headers: { Location: "/bank", "Cache-Control": "no-store" } });
  const { origin, searchParams } = new URL(request.url);
  const key = searchParams.get("for") ?? "";
  if (!Object.hasOwn(ASSISTANTS, key)) {
    const lines = Object.entries(ASSISTANTS).map(([id, a]) => pick("name" in a ? a.name : w.another, undefined, `/?for=${id}`));
    return show({ title: w.which, body: `<div class="fields">${lines.join("")}</div><div class="end">${quietLink("/settings", w.settings)}${whoMade(v)}</div>` });
  }
  const assistant: { name?: string; at?: string } = ASSISTANTS[key as keyof typeof ASSISTANTS];
  const isMuse = key === "muse";
  if (searchParams.get("then") !== "add") {
    const text = isMuse ? musePrompt(origin) : `${origin}/mcp`;
    return show({
      title: isMuse ? w.copyMessage : w.copyAddress,
      copies: true,
      body: `<p>${w.needsNext(assistant.name ?? w.yourAssistant)}</p><p class="say">${escapeHtml(text)}</p><div class="end">${copyButton(w, text, `/?for=${key}&then=add`)}</div>`,
    });
  }
  const again = quietLink(`/?for=${key}`, w.copyAgain);
  if (key === "claude" || key === "chatgpt") {
    const { name, at } = ASSISTANTS[key];
    return show({ title: w.addIn(name), body: `${list(w.steps[key])}<div class="end"><a class="go" href="${at}" target="_blank" rel="noopener noreferrer">${w.open(name)}</a>${again}</div>` });
  }
  return show({ title: w.pasteIn(assistant.name), body: `<p>${isMuse ? w.sendIt : w.lookFor}</p><div class="end">${again}</div>` });
}

/** What whoever deployed it still has to do before anyone can connect. */
function notReady({ env, w, show }: View): Response | undefined {
  const steps = (title: string, what: string[]) => show({ title, status: 503, body: `${list(what)}<div class="end">${goLink("/", w.didIt)}</div>` });
  const pin = env.OWNER_PIN ?? "";
  if (!goodPin(pin)) return steps(!pin ? w.pinFirst : pin.length < LIMITS.leastPin ? w.pinTooShort : w.pinTooEasy, w.setPin(LIMITS.leastPin));
  const key = env.TOKEN_ENCRYPTION_KEY?.trim();
  return key && key.length < LEAST_KEY ? steps(w.keyTooShort, w.setKey) : undefined;
}
