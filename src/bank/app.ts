/**
 * The person's own application at Enable Banking: a key pair made here, and the
 * pass each request carries, signed with it. Only the public half is ever shown,
 * so no key goes through a browser's download folder.
 */

export interface App {
  /** The private key, PKCS #8 in base64 */
  key: string;
  /** The public key, as the registration form takes it */
  shown: string;
  /** Where the bank's page sends people back to. It's registered, so it doesn't change */
  back: string;
  /** What Enable Banking calls the application. Missing until it has been registered and checked */
  id?: string;
}

const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
/** 2048 bits: enough until 2030 and later, and quick on Cloudflare's free plan */
const BITS = 2048;

const base64 = (bytes: ArrayBuffer): string => Buffer.from(bytes).toString("base64");

export async function newKeyPair(): Promise<Pick<App, "key" | "shown">> {
  const pair = (await crypto.subtle.generateKey({ ...RSA, modulusLength: BITS, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"])) as CryptoKeyPair;
  const shown = base64((await crypto.subtle.exportKey("spki", pair.publicKey)) as ArrayBuffer).replace(/.{64}(?=.)/g, "$&\n");
  return {
    key: base64((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer),
    shown: `-----BEGIN PUBLIC KEY-----\n${shown}\n-----END PUBLIC KEY-----`,
  };
}

const PASS_SECONDS = 600;
/** For a computer whose clock is a little fast */
const EARLIER_SECONDS = 60;

/** One pass is used for some minutes: signing is the heaviest thing this program does. It's kept in memory only. */
export class Passes {
  private last: { id: string; pass: string; until: number } | undefined;

  async for(app: App & { id: string }, now = Date.now()): Promise<string> {
    if (this.last?.id === app.id && this.last.until > now) return this.last.pass;
    const iat = Math.floor(now / 1000) - EARLIER_SECONDS;
    const text = [
      { typ: "JWT", alg: "RS256", kid: app.id },
      { iss: "enablebanking.com", aud: "api.enablebanking.com", iat, exp: iat + EARLIER_SECONDS + PASS_SECONDS },
    ]
      .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
      .join(".");
    const key = await crypto.subtle.importKey("pkcs8", Buffer.from(app.key, "base64"), RSA, false, ["sign"]);
    const pass = `${text}.${Buffer.from(await crypto.subtle.sign(RSA.name, key, Buffer.from(text))).toString("base64url")}`;
    this.last = { id: app.id, pass, until: now + (PASS_SECONDS / 2) * 1000 };
    return pass;
  }
}
