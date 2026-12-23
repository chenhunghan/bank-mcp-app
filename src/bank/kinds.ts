/** Kinds of payments: the words that banks use for them, and the international codes. */

const words = (list: string): Set<string> => new Set(list.split(/\s+/));
/** How something was paid, in Finnish, Swedish and English */
const WAYS = words(
  `e lasku elasku laskut laskunmaksu maksu maksut maksupalvelu suoramaksu suoraveloitus verkkolasku verkkomaksu verkkopankki mobiilimaksu mobiili kortti korttiosto korttimaksu korttitapahtuma osto ostot nosto käteisnosto automaatti otto pano talletus tilisiirto siirto oma
  oman tilin välinen sisäinen palvelumaksu kulu kuukausimaksu toistuva erääntyvä ajastettu tuleva varaus katevaraus pikasiirto sepa ulkomaan viitesiirto viitemaksu hyvitys palautus peruutus
  faktura efaktura betalning överföring kortköp insättning uttag avgift
  invoice einvoice payment payments transfer card purchase withdrawal deposit fee charge direct debit credit standing order scheduled recurring instant atm cash refund pending own account online banking domestic international incoming outgoing reference service bill mobile pay`,
);
/** What it was for. That says something about the person */
const REASONS = words("palkka eläke etuus korko korot palkkio vero veronpalautus laina lainan lyhennys lön ränta salary interest loan");
/** Words that stand before a number or a day in a payment's message */
const LABELS = words("viite viitenumero viesti arkistointitunnus arkistotunnus pvm päivä ostopvm maksupvm arvopäivä kortin numero nro ref message archive id date number referens meddelande datum");

const among = (word: string, ...sets: Set<string>[]): boolean => sets.some((s) => s.has(word.toLocaleLowerCase("fi")));
/** Words with which banks name kinds of payments */
export const isKindWord = (word: string): boolean => among(word, WAYS, REASONS);
/** Those that say nothing about the person, also in a payment's message */
export const isPlainWord = (word: string): boolean => among(word, WAYS, LABELS);
/** "A&B" */
const INITIALS = /(?<!\p{L})\p{L} ?[&+] ?\p{L}(?!\p{L})/u;
/** A line that only says what kind of payment it is, or when: "KORTTIOSTO 23.12.", but not "KULMAKAUPPA" */
export const saysNoPayee = (line: string): boolean => !INITIALS.test(line) && (line.match(/[\p{L}\p{M}]+/gu) ?? []).every((word) => word.length < 2 || among(word, WAYS, REASONS, LABELS));

/** ISO 20022's codes for kinds of payments: those that say more than "a payment". A bank can have codes of its own, which mean nothing here. */
const CODES: Record<string, string> = {
  AUTT: "automatic transfer",
  BOOK: "internal transfer",
  CDPT: "cash deposit",
  CHRG: "charge",
  COMM: "commission",
  CWDL: "cash withdrawal",
  DMCT: "domestic transfer",
  ESCT: "SEPA transfer",
  ESDD: "direct debit",
  FEES: "fee",
  INTR: "interest",
  PMDD: "direct debit",
  POSD: "card purchase",
  SALA: "salary",
  STDO: "standing order",
  TAXE: "tax",
  XBCT: "transfer abroad",
  XBCW: "cash withdrawal abroad",
};
export const kindOfCode = (code: unknown): string | undefined => (typeof code === "string" && Object.hasOwn(CODES, code) ? CODES[code] : undefined);
