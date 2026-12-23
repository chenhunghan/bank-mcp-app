/**
 * One request to Enable Banking from Cloudflare. With "manual", fetch() doesn't
 * follow an answer elsewhere. When a connection that was used before breaks off,
 * it sends a request again only if it has no body and isn't a POST: here those
 * read something, or end a consent, and doing either twice does no harm.
 */
import { ANSWER_MS, MOST_BYTES, NoAnswer, type Send } from "../bank/send.js";

export const fetchOnce: Send = async (method, url, headers, body) => {
  // Not AbortSignal.timeout(): that would keep the object awake for all this time, also after the answer
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), ANSWER_MS);
  try {
    const res = await fetch(url, { method, headers, ...(body !== undefined && { body }), redirect: "manual", signal: late.signal });
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body ?? []) {
      if ((size += chunk.length) > MOST_BYTES) throw new NoAnswer();
      chunks.push(chunk);
    }
    return { status: res.status, type: res.headers.get("Content-Type") ?? "", retryAfter: res.headers.get("Retry-After") ?? undefined, body: Buffer.concat(chunks).toString("utf8") };
  } catch {
    throw new NoAnswer();
  } finally {
    clearTimeout(timer);
  }
};
