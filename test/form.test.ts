import { expect, test } from "vitest";
import { readForm } from "../src/form.js";
import { fileForm } from "./support/setup.js";

/** A form as a browser sends it, in pieces of this size */
async function sent(form: FormData, piece: number) {
  const whole = new Response(form);
  const bytes = new Uint8Array(await whole.arrayBuffer());
  const seen = { bytes: 0 };
  const body = (async function* () {
    for (let i = 0; i < bytes.length; i += piece) {
      const part = bytes.subarray(i, i + piece);
      seen.bytes += part.length;
      yield part;
    }
  })();
  return { type: whole.headers.get("Content-Type"), body, bytes, seen };
}

test("a file comes with its name, however it's cut into pieces", async () => {
  const { type, body } = await sent(fileForm({ name: "ä (1).pem", text: "Yö\r\n1" }), 7);
  expect(Object.fromEntries(await readForm(type, body))).toEqual({ action: "file", file: "Yö\r\n1", "file name": "ä (1).pem" });
});

test("one that's too large is known by what came, read to its end, and not kept", async () => {
  const { type, body, bytes, seen } = await sent(fileForm({ name: "holiday.mov", text: "x".repeat(5_000_000) }), 100_000);
  expect(Object.fromEntries(await readForm(type, body))).toEqual({ action: "file", large: "yes" });
  expect(seen.bytes).toBe(bytes.length);
});

test("what isn't a form has no fields", async () => {
  for (const type of ["text/plain", "multipart/form-data; boundary=x", null]) expect([...(await readForm(type, new Response("not a form").body))]).toEqual([]);
  expect([...(await readForm(null, null))]).toEqual([]);
});
