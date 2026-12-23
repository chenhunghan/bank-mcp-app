/** The program's own pages, for this computer only. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readForm } from "../form.js";

export interface Ask {
  method: string;
  url: URL;
  headers: Record<string, string>;
  /** Whether a form was sent from our own page */
  ours: boolean;
  form: URLSearchParams;
}
export type Pages = (ask: Ask) => Promise<Response>;

/** Serves them at an address that only this computer reaches. It doesn't keep the program running. */
export async function serve(pages: Pages): Promise<{ origin: string; close: () => void }> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const origin = `http://${host}`;
  server.on("request", (req, res) => {
    // Another name for this address means a website pointed its own domain here
    if (req.headers.host !== host) return void res.writeHead(403).end();
    answer(req, res, origin, pages).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end("Something went wrong. Ask your assistant to connect the bank again.");
    });
  });
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  return { origin, close };
}

async function answer(req: IncomingMessage, res: ServerResponse, origin: string, pages: Pages): Promise<void> {
  const form = await readForm(req.headers["content-type"], req);
  // Joined, not resolved: resolving "//evil.example/paste" gives another host
  const url = new URL(origin + (req.url?.startsWith("/") ? req.url : "/"));
  const response = await pages({
    method: req.method ?? "GET",
    url,
    headers: Object.fromEntries(Object.entries(req.headers).flatMap(([name, value]) => (typeof value === "string" ? [[name, value]] : []))),
    ours: req.method === "POST" && req.headers.origin === origin,
    form,
  });
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}
