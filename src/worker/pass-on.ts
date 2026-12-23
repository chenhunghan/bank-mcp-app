/** What the object hears of an assistant's request besides its body. */

/** Which assistant asks, added by index.ts once its token was checked */
export const GRANT = "X-Connected";

/** The protocol's own headers, and none of the others: least of all the token or a cookie */
export function passOn(from: Headers, grant: string): Headers {
  const headers = new Headers({ [GRANT]: grant });
  for (const [name, value] of from) if (/^(accept|content-type|last-event-id|mcp-.+)$/i.test(name)) headers.set(name, value);
  return headers;
}
