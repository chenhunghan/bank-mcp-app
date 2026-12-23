/**
 * Banks answer only about four times a day unless they're told that the person
 * is there. That's said with headers about the person's own browser, and it must
 * be true. So they're sent only for what the person does on this program's own
 * page: never for a question from an assistant, whose address would be that of
 * the company behind it, and never made up.
 */
import type { Presence } from "./client.js";

export interface Visitor {
  /** The person's own address, when it's known for certain */
  ip: string | undefined;
  /** What their browser says about itself, by lower-case name */
  headers: Record<string, string>;
}

export const FROM_BROWSER = ["user-agent", "accept", "accept-charset", "accept-encoding", "accept-language", "referer"];

/**
 * All that the bank needs, or nothing: a part of them would be refused, and on
 * a person's own computer their address isn't known. `needs`: the bank's list.
 */
export function presenceOf(visitor: Visitor, needs: string[]): Presence | undefined {
  if (!visitor.ip) return undefined;
  const found: Presence = { "Psu-Ip-Address": visitor.ip };
  // Not more about the person than the bank needs
  for (const name of new Set(["Psu-User-Agent", ...needs])) {
    if (name.toLowerCase() === "psu-ip-address") continue;
    const value = visitor.headers[name.toLowerCase().replace(/^psu-/, "")];
    if (!value || !/^[\x20-\x7e]{1,500}$/.test(value)) {
      if (needs.includes(name)) return undefined;
      continue;
    }
    found[name] = value;
  }
  return found;
}
