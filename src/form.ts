/** Forms from our own pages, read the same way on a person's own computer and on Cloudflare. */

/** The key's file has about 3,300 bytes, and nothing else comes near this */
const MOST_BYTES = 64 * 1024;

/**
 * All as text. A file becomes two fields: what's in it, and under "… name" what
 * it's called. Read to its end, or the browser shows no answer; what's too much
 * isn't kept, and then it's `large`: only a form with a file can be.
 */
export async function readForm(type: string | null | undefined, body: AsyncIterable<Uint8Array> | null): Promise<URLSearchParams> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) if ((size += chunk.length) <= MOST_BYTES) chunks.push(chunk);
  if (size > MOST_BYTES) return new URLSearchParams({ action: "file", large: "yes" });
  const form = await new Response(Buffer.concat(chunks), { headers: { "Content-Type": type ?? "" } }).formData().catch(() => undefined);
  const fields = new URLSearchParams();
  for (const [name, value] of form ?? []) {
    fields.append(name, typeof value === "string" ? value : await value.text());
    if (typeof value !== "string") fields.append(`${name} name`, value.name);
  }
  return fields;
}
