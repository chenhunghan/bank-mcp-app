/**
 * The person's own application at Enable Banking: its key, from the file that
 * Enable Banking's page made and saved, and the pass each request carries,
 * signed with it.
 */

export interface App {
  /** The private key, PKCS #8 in base64 */
  key: string;
  /** Where the bank's page sends people back to. It has to be listed at Enable Banking */
  back: string;
  /** What Enable Banking calls the application. Missing when the file's name didn't say, until the person has */
  id?: string;
}

const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };

/** Their page names the file after the application. A browser may have added " (1)" or ".txt" */
export const idIn = (text: string): string | undefined => /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.exec(text)?.[0].toLowerCase();

/** What was given instead of the key. `locked`: a key with a password */
export type NotAKey = "certificate" | "public" | "locked" | "other";

/** Reads the file. What's in a wrong one isn't kept, shown or told. */
export async function readKey(text: string): Promise<{ key: string } | NotAKey> {
  const label = /-----BEGIN ([A-Z0-9 ]+)-----/.exec(text)?.[1] ?? "";
  if (label.endsWith("CERTIFICATE")) return "certificate";
  if (label.endsWith("PUBLIC KEY")) return "public";
  if (label.startsWith("ENCRYPTED") || text.includes("Proc-Type: 4,ENCRYPTED")) return "locked";
  const key = /^-----BEGIN PRIVATE KEY-----([A-Za-z0-9+/=\s]+)-----END PRIVATE KEY-----$/.exec(text.trim())?.[1]?.replace(/\s/g, "");
  if (!key) return "other";
  try {
    const { algorithm } = await crypto.subtle.importKey("pkcs8", Buffer.from(key, "base64"), RSA, false, ["sign"]);
    const bits = "modulusLength" in algorithm ? Number(algorithm.modulusLength) : 0;
    // Theirs has 4096. Signing with a huge one would take minutes
    return bits >= 2048 && bits <= 8192 ? { key } : "other";
  } catch {
    return "other";
  }
}

const PASS_SECONDS = 600;
/** For a computer whose clock is a little fast */
const EARLIER_SECONDS = 60;

/** One pass is used for some minutes: signing is the heaviest thing this program does. It's kept in memory only. */
export class Passes {
  private last: { id: string; key: string; pass: string; until: number } | undefined;

  async for(app: App & { id: string }, now = Date.now()): Promise<string> {
    if (this.last?.id === app.id && this.last.key === app.key && this.last.until > now) return this.last.pass;
    const iat = Math.floor(now / 1000) - EARLIER_SECONDS;
    const text = [
      { typ: "JWT", alg: "RS256", kid: app.id },
      { iss: "enablebanking.com", aud: "api.enablebanking.com", iat, exp: iat + EARLIER_SECONDS + PASS_SECONDS },
    ]
      .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
      .join(".");
    const key = await crypto.subtle.importKey("pkcs8", Buffer.from(app.key, "base64"), RSA, false, ["sign"]);
    const pass = `${text}.${Buffer.from(await crypto.subtle.sign(RSA.name, key, Buffer.from(text))).toString("base64url")}`;
    this.last = { id: app.id, key: app.key, pass, until: now + (PASS_SECONDS / 2) * 1000 };
    return pass;
  }
}
