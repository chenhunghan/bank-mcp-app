/** Someone's own server: the built Worker with its settings from wrangler.jsonc, whose requests all go to an imitated Enable Banking. */
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Miniflare, type MiniflareOptions } from "miniflare";
import { unstable_readConfig } from "wrangler";
import { FakeBank } from "../emulator/bank.js";
import { WORKER } from "./build.js";
import { later, temporaryFolder } from "./setup.js";

export const PIN = "246813";
export const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";

export async function server({ bindings = {}, folder = temporaryFolder() }: { bindings?: Record<string, string>; folder?: string } = {}) {
  const bank = new FakeBank();
  /** Whatever it writes to its log */
  const logs: string[] = [];
  const config = unstable_readConfig({ config: "wrangler.jsonc" });
  const options = {
    host: "127.0.0.1",
    port: 0,
    resourcePersistencePath: folder,
    handleStructuredLogs: (log: { message: string }) => logs.push(log.message),
    workers: [
      {
        config: {
          name: config.name!,
          compatibilityDate: config.compatibility_date!,
          compatibilityFlags: config.compatibility_flags,
          manifest: { mainModule: "index.js", modulesRoot: WORKER, modules: Object.fromEntries(readdirSync(WORKER).flatMap((f) => (/\.(js|yml)$/.test(f) ? [[f, { type: f.endsWith(".js") ? "esm" : "text", contents: readFileSync(join(WORKER, f), "utf8") }]] : []))) },
          env: {
            ...Object.fromEntries(Object.entries({ OWNER_PIN: PIN, ...bindings }).map(([name, value]) => [name, { type: "text", value }])),
            ...Object.fromEntries(config.kv_namespaces.map((k) => [k.binding, { type: "kv", id: k.binding }])),
            ...Object.fromEntries(config.durable_objects.bindings.map((b) => [b.name, { type: "durable-object", worker: config.name, exportName: b.class_name }])),
          },
          exports: Object.fromEntries(config.durable_objects.bindings.map((b) => [b.class_name, { type: "durable-object", storage: "sqlite" }])),
        },
        // Real connections, so that one that breaks off does so here too
        dev: { outboundService: { type: "node-handler", handler: bank.handle } },
      },
    ],
  } as unknown as MiniflareOptions;
  let mf = new Miniflare(options);
  later(() => mf.dispose().catch(() => undefined));
  let { origin } = await mf.ready;

  /** A browser's cookies */
  const cookies = new Map<string, string>();
  const get = async (path: string, init: RequestInit = {}) => {
    const headers = { "User-Agent": MAC, "Accept-Language": "en", Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "), ...(init.headers as Record<string, string>) };
    const res = await fetch(new URL(path, origin), { redirect: "manual", ...init, headers });
    for (const c of res.headers.getSetCookie()) {
      const [pair = "", ...rest] = c.split("; ");
      const cut = pair.indexOf("=");
      if (rest.includes("Max-Age=0")) cookies.delete(pair.slice(0, cut));
      else cookies.set(pair.slice(0, cut), pair.slice(cut + 1));
    }
    return res;
  };
  const send = (path: string, form: Record<string, string>, headers: Record<string, string> = {}) => get(path, { method: "POST", body: new URLSearchParams(form), headers: { Origin: origin, ...headers } });

  const register = async (back = CLAUDE, name = "Test") => {
    const res = await fetch(`${origin}/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: name, redirect_uris: [back], token_endpoint_auth_method: "none" }) });
    if (res.status !== 201) throw new Error(`Not registered: ${res.status}`);
    return ((await res.json()) as { client_id: string }).client_id;
  };
  /** An assistant asks to be connected */
  const asking = async (back = CLAUDE, name = "Test") => {
    const client = await register(back, name);
    const verifier = randomBytes(32).toString("base64url");
    const query = new URLSearchParams({ response_type: "code", client_id: client, redirect_uri: back, state: "st", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
    const token = (form: Record<string, string>) => fetch(`${origin}/token`, { method: "POST", body: new URLSearchParams({ client_id: client, ...form }) });
    return {
      page: `/authorize?${query}`,
      exchange: async (code: string) => (await (await token({ grant_type: "authorization_code", code, redirect_uri: back, code_verifier: verifier })).json()) as { access_token: string; refresh_token: string },
      renew: (refresh: string) => token({ grant_type: "refresh_token", refresh_token: refresh }),
    };
  };
  /** The person allows it, and it gets its tokens */
  const connect = async (back = CLAUDE, name = "Test") => {
    const app = await asking(back, name);
    const html = await (await get(app.page)).text();
    const done = await (await send("/authorize", { id: field(html, "id"), pin: PIN })).text();
    const code = new URL(/url=([^"]+)"/.exec(done)![1]!.replaceAll("&#38;", "&")).searchParams.get("code")!;
    return { ...(await app.exchange(code)), renew: app.renew };
  };
  const assistant = async (token?: string) => {
    const access = token ?? (await connect()).access_token;
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), { requestInit: { headers: { Authorization: `Bearer ${access}` } } }));
    later(() => client.close().catch(() => undefined));
    return client;
  };

  return {
    bank,
    logs,
    folder,
    get origin() {
      return origin;
    },
    get mf() {
      return mf;
    },
    cookies,
    get,
    send,
    register,
    asking,
    connect,
    assistant,
    /** The person enters the PIN for the settings */
    open: () => send("/settings", { pin: PIN, to: "/settings" }),
    /** The person registers an application at Enable Banking and links accounts, with the settings open */
    async registers(): Promise<Response> {
      await send("/settings", { pin: PIN, to: "/bank" });
      await send("/bank", { action: "prepare" });
      const key = /-----BEGIN PUBLIC KEY-----[^<]+-----END PUBLIC KEY-----/.exec(await (await get("/bank?show=key")).text())?.[0] ?? "";
      return send("/bank", { action: "check", id: bank.register(key, `${origin}/bank/back`) });
    },
    /** The bank's page, which the person is sent to */
    async starts(name = "Danske Bank"): Promise<string> {
      await send("/bank", { action: "start", bank: name });
      return (await get("/bank/go")).headers.get("Location") ?? "";
    },
    /** Everything up to a connected bank */
    async connectBank(): Promise<Response> {
      await this.registers();
      return get(pathOf(bank.allowAt(await this.starts())));
    },
    /** The object ends, as Cloudflare may do at any time */
    evict: () => mf.unsafeEvictDurableObject("bank-mcp-app", "BankServer", { name: "owner" }),
    /** Everything ends at once, and starts again from what was saved */
    async restart(): Promise<void> {
      await mf.dispose();
      // At the same address, which the assistants' tokens are for
      mf = new Miniflare({ ...options, port: Number(new URL(origin).port) });
      origin = (await mf.ready).origin;
    },
  };
}

/** The value of a page's hidden field */
export const field = (html: string, name: string): string => new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1] ?? "";
export const heading = (html: string): string => /<h1>([^<]*)<\/h1>/.exec(html)?.[1]?.replaceAll("&#39;", "'") ?? "";
/** The way back from a bank's page, as a browser without this server's cookie from there takes it: the page that comes first leads to this */
export const pathOf = (address: string): string => `${new URL(address).pathname}${new URL(address).search}`;
