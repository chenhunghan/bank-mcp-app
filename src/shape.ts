/**
 * What an answer looks like, without what it says. It's meant to be shown to
 * someone who helps with this program, so a name, an amount, a date or a number
 * must never come through, not even as the name of a field.
 */

/** Words of the names of Enable Banking's fields, from their public documentation. Any other is covered. */
const FIELDS = new Set(
  `access account accounts action active additional address after agent all amount app application aspsp aspsps auth authorization authorized balance balances balance_type bank beta bic booking building cash category change clearing code codes committed contact continuation copy
  countries country created credit creditor currency date day debit debtor default department description detail details district email end entry environment error exchange extended financial from fi given group hash hashes history holder iban id identification indicator information
  instructed instruction institution interim is issuer key kid last legal limit line list logo mask max maximum member merchant message method methods min minimum mode name names number other payment payments permission phone post posting postcode postal product proprietary psu
  rate reference redirect remittance required schema scheme sector service services servicer session sessions start state status street strategy structured sub time title to town transaction transactions tpp type types uid unit unstructured until update updated url urls usage valid validity value version
  age headers approach swift ultimate note schemas format hidden template credentials authentication consent psd2 clr sys mmbid`.split(/\s+/),
);
const safeName = (name: string): string => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name.replace(/[A-Z]?[a-z]+|[A-Z]+|\d+/g, (word) => (FIELDS.has(word.toLowerCase()) ? word : "?")) : "?");

/** Words with which banks name kinds of payments, in Finnish, Swedish and English. Kept, so that it's seen whether e-invoices can be told apart. */
const KINDS = new Set(
  `e lasku elasku laskut laskunmaksu maksu maksut maksupalvelu suoramaksu suoraveloitus verkkolasku verkkomaksu verkkopankki mobiilimaksu mobiili kortti korttiosto korttimaksu korttitapahtuma osto ostot nosto käteisnosto automaatti otto pano talletus tilisiirto siirto oma
  oman tilin välinen sisäinen palkka eläke etuus korko korot palkkio palvelumaksu kulu kuukausimaksu toistuva erääntyvä ajastettu tuleva varaus katevaraus pikasiirto sepa ulkomaan viitesiirto viitemaksu hyvitys palautus peruutus vero veronpalautus laina lainan lyhennys
  faktura efaktura betalning överföring kortköp insättning uttag lön ränta avgift
  invoice einvoice payment payments transfer card purchase withdrawal deposit salary interest fee charge direct debit credit standing order scheduled recurring instant atm cash refund loan pending own account online banking domestic international incoming outgoing reference service bill mobile pay`.split(/\s+/),
);

const cover = (s: string): string => s.replace(/[^]/gu, (c) => (/\p{N}/u.test(c) ? "0" : /\p{Lu}/u.test(c) ? "X" : /\p{L}/u.test(c) ? "x" : /[\s.,:;+\-/()&]/.test(c) ? c : "?"));
/** "Korttiosto K-Market 12" as "Korttiosto X-Xxxxxx 00". Only for fields that name a kind of payment. */
export const kindOfPayment = (text: string): string => text.slice(0, 60).replace(/[\p{L}\p{M}\p{N}]+/gu, (word) => (KINDS.has(word.toLocaleLowerCase("fi")) ? word : cover(word)));

/** A list's length says something about the person, so only about how long it is. */
export const about = (n: number): string => (n === 0 ? "none" : n === 1 ? "one" : n < 10 ? "a few" : n < 100 ? "tens" : "hundreds or more");

interface Shape {
  kinds: Set<string>;
  objects: number;
  fields: Map<string, { shape: Shape; times: number }>;
  lengths: number[];
  items: Shape | undefined;
}
const empty = (): Shape => ({ kinds: new Set(), objects: 0, fields: new Map(), lengths: [], items: undefined });

/** Fields whose documented values are a short list of codes. Shown only when they look like one. */
const CODED = new Set(["status", "credit_debit_indicator", "balance_type", "cash_account_type", "usage", "scheme_name", "environment", "error", "reference_number_schema", "sub_code"]);

function kindOf(value: unknown, key: string): string {
  if (typeof value === "boolean") return "yes/no";
  if (typeof value === "number") return "number";
  if (typeof value !== "string") return "nothing";
  if (!value.trim()) return "empty text";
  if (CODED.has(key) && /^[A-Z_]{3,30}$/.test(value)) return value;
  if (key.toLowerCase().endsWith("currency") && value === "EUR") return value;
  if (/^\d{4}-\d{2}-\d{2}[\dT:.Z+ -]*$/.test(value)) return `date "${value.replace(/\.\d+/, ".0").replace(/\d/g, "0")}"`;
  if (/^-?\d{1,12}[.,]\d{1,6}$/.test(value)) return `amount "${value.startsWith("-") ? "-" : ""}0.${"0".repeat(value.split(/[.,]/)[1]?.length ?? 0)}"`;
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) return "text: an id";
  if (/^\d+$/.test(value)) return "text: digits";
  return value.length > 100 ? "long text" : "text";
}

function add(shape: Shape, value: unknown, key = ""): void {
  if (Array.isArray(value)) {
    shape.lengths.push(value.length);
    shape.items ??= empty();
    for (const item of value) add(shape.items, item, key);
  } else if (typeof value === "object" && value !== null) {
    shape.objects++;
    for (const [own, field] of Object.entries(value)) {
      const name = safeName(own);
      const before = shape.fields.get(name) ?? { shape: empty(), times: 0 };
      before.times++;
      add(before.shape, field, own);
      shape.fields.set(name, before);
    }
  } else shape.kinds.add(kindOf(value, key));
}

function print(shape: Shape, indent: string, lines: string[]): string {
  const kinds = [...shape.kinds].sort();
  const parts = kinds.length > 10 ? [...kinds.slice(0, 10), "…"] : kinds;
  if (shape.lengths.length) {
    const inner = shape.items ?? empty();
    const [least, most] = [about(Math.min(...shape.lengths)), about(Math.max(...shape.lengths))];
    parts.push(`list of ${least === most ? most : `${least} to ${most}`}${inner.kinds.size || inner.objects || inner.lengths.length ? `: ${print(inner, indent, lines)}` : ""}`);
  }
  if (shape.objects) {
    parts.push("fields");
    for (const [name, { shape: field, times }] of shape.fields) {
      const at = lines.push("") - 1;
      lines[at] = `${indent}${name}${times === shape.objects ? "" : " (not always)"}: ${print(field, `${indent}  `, lines)}`;
    }
  }
  return parts.join(" or ") || "nothing";
}

/** Names of fields and kinds of values. */
export function shapeOf(value: unknown): string[] {
  const shape = empty();
  add(shape, value);
  const lines: string[] = [];
  const top = print(shape, "    ", lines);
  return [`  ${top}`, ...lines];
}
