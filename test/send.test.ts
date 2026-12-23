/** One request from a person's own computer, and answers that aren't what they seem. The Worker's own way is tested in worker/assistants.test.ts. */
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "vitest";
import { send } from "../src/bank/http.js";
import { MOST_BYTES, NoAnswer } from "../src/bank/send.js";
import { later } from "./support/setup.js";

async function answering(answer: RequestListener) {
  const server = createServer(answer);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  process.env["FAKE_BANK"] = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  later(() => {
    delete process.env["FAKE_BANK"];
    server.closeAllConnections();
    server.close();
  });
  return () => send("GET", new URL("https://api.enablebanking.com/x"), {});
}

test("a whole answer arrives whole, up to the limit", async () => {
  const ask = await answering((_, res) => res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "60" }).end("x".repeat(MOST_BYTES)));
  const { body, ...rest } = await ask();
  expect(rest).toEqual({ status: 429, type: "application/json", retryAfter: "60" });
  expect(body).toHaveLength(MOST_BYTES);
});

test.each([
  ["at once", [MOST_BYTES + 1]],
  ["in its last piece", [MOST_BYTES - 10, 20]],
  ["by far", [MOST_BYTES, MOST_BYTES]],
])("an answer over the limit (%s) is refused, and never passes for a shorter one", async (_, pieces) => {
  const ask = await answering((_, res) => {
    for (const size of pieces) res.write("x".repeat(size));
    res.end();
  });
  await expect(ask()).rejects.toBeInstanceOf(NoAnswer);
});

test("an answer that breaks off is refused", async () => {
  const ask = await answering((_, res) => {
    res.writeHead(200, { "Content-Length": "100" });
    res.write("half");
    setTimeout(() => res.destroy(), 20);
  });
  await expect(ask()).rejects.toBeInstanceOf(NoAnswer);
});

test("isn't led elsewhere", async () => {
  const ask = await answering((_, res) => res.writeHead(302, { Location: "https://evil.example/" }).end());
  expect((await ask()).status).toBe(302);
});
