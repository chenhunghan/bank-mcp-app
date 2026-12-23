/**
 * Everything the pages on Cloudflare say, beside those about the bank
 * (../words.ts). A text that holds HTML is marked "HTML": what's put into those
 * is escaped first. In Finnish, names such as Claude stay as they are.
 */
import type { Language } from "../html.js";
import { link } from "../words.js";

const SITE = "https://github.com/chenhunghan/bank-mcp-app";
const CLOUDFLARE = link("https://dash.cloudflare.com", "Cloudflare");
const inSettings = (language: Language) =>
  language === "en" ? `In ${CLOUDFLARE}, open this Worker, then <b>Settings</b> and <b>Variables and Secrets</b>.` : `Avaa tämä Worker palvelussa ${CLOUDFLARE}, sitten <b>Settings</b> ja <b>Variables and Secrets</b>.`;

const en = {
  next: "Next",
  back: "Back",
  close: "You can close this page.",
  copy: "Copy",
  copied: "Copied",
  copiedByHand: "I copied it",
  settings: "Settings",
  whoMade: "Who made this?",
  /** HTML */
  unofficial: (version: string) => `It isn't from any bank or from Enable Banking. The code is open: ${link(SITE, "look at it")}. Version ${version}.`,

  // The PIN
  enterPin: "Enter your PIN",
  pin: "Your server's PIN",
  thenBank: "Then you can connect your bank.",
  oneMoment: "One moment…",
  thenSettings: "Then you can change your settings.",
  wrongPin: "That PIN isn't right. Try again.",
  noPin: "This server has no PIN yet, or one that's too short or easy. Its first page says how to set it.",
  waitMinutes: (n: number) => `Too many wrong tries. Try again in ${n} minutes.`,
  waitHours: (n: number) => `Too many wrong tries. No PIN works for ${n} hours, or until you change it. Your assistants keep working.`,
  forgotPin: "Forgot your PIN?",
  /** HTML */
  newPin: `${inSettings("en")} Change <b>OWNER_PIN</b>. Your assistants stay connected.`,
  tooMany: "Too many tries",
  tryAgainIn: (n: number) => `Try again in ${n} minutes.`,

  // Connecting an assistant
  letUse: (who: string) => `Let ${who} see your bank accounts?`,
  appHere: "an app on this computer",
  canDo: "It can read your balances and payments. It can't pay.",
  callsItself: (name: string) => `It calls itself “${name}”. `,
  onlyIfAsked: "Only if you just asked for this.",
  unknownApp: "We don't know this app. ",
  onlyIfSettingUp: "Go on only if you're setting it up yourself.",
  allow: "Allow",
  no: "No",
  notConnected: "OK, nothing was connected",
  connected: "Done",
  goingBack: (name: string) => `Going back to ${name}…`,
  goTo: (name: string) => `Go to ${name}`,
  yourApp: "your app",
  yourAssistant: "your assistant",
  incomplete: "Something is missing",
  startFromAssistant: "Go back to your assistant and start again.",
  tooOld: "This page is too old",
  finished: "This is already finished",
  finishedMore: "Go back to your assistant, and connect again if it isn't connected.",

  // Settings
  startAgain: "Start again",
  connectOne: "Connect an assistant",
  settingsClosed: "Settings are closed",
  closeSettings: "Close settings",
  nothingChanged: "Nothing was changed.",
  openSettings: "Open Settings",
  bank: "Bank",
  ended: "ended",
  /** Said after everything was deleted */
  deletedMore: "Cloudflare can still restore what was here for up to 30 days, from your account.",
  assistants: "Assistants",
  noneYet: "None yet",
  whoCan: "Who can see your bank accounts?",
  nobodyCan: "No assistant is connected",
  since: (day: string) => `Since ${day}`,
  disconnect: "Disconnect",
  disconnectWho: (name: string) => `Disconnect ${name}?`,
  disconnectWhy: "It can't see your bank accounts any more. You can connect it again.",
  keep: "Keep it",
  goesBackTo: (host: string) => `It goes back to ${host}.`,
  disconnected: (name: string) => `${name} is disconnected`,
  didntKnow: "Didn't know this one?",
  /** HTML */
  didntKnowMore: `Then change your PIN too. ${inSettings("en")} Change <b>OWNER_PIN</b>.`,
  noName: "An app without a name",
  unknownAddress: "an unknown address",

  // Updates
  updates: "Updates",
  off: "Off",
  updatesTitle: "Turn on updates",
  /** HTML list */
  updatesSteps: ["Open GitHub. It's all filled in.", "Press <b>Commit changes…</b>", "Press <b>Commit changes</b> again.", "Wait a few minutes."],
  /** HTML list */
  updatesByHand: (to: string, from: string) => ["Open your copy on GitHub.", `Add a file named <b>${to}</b>.`, `Put in it what's in <b>${from}</b>.`, "Wait a few minutes."],
  openGitHub: "Open GitHub",
  updatesWhat: "What does it do?",
  updatesWhy: "Your server looks for a new version every day and installs it. Whoever makes it could then change what your server does, so turn it on only if you trust them. Without it nothing changes, not even when something here has to be repaired.",

  // The first page: connecting an assistant
  which: "Which assistant do you use?",
  another: "Another one",
  copyAddress: "Copy your address",
  copyMessage: "Copy this message",
  needsNext: (name: string) => `You need it next, in ${name}.`,
  addIn: (name: string) => `Add it in ${name}`,
  open: (name: string) => `Open ${name}`,
  /** HTML: the assistants' own buttons, as their help pages gave them in December 2026 */
  steps: {
    claude: ["Press <b>+ Add</b>, then <b>Add custom connector</b>.", "Paste the address and press <b>Continue</b>.", "Press <b>Add</b>, then <b>Connect</b>."],
    chatgpt: ["Press <b>+</b>, then <b>Add custom MCP server</b>.", "Name it Bank and paste the address.", "Press <b>I understand and want to continue</b>, then <b>Create as a plugin</b>."],
  },
  copyAgain: "Copy it again",
  sendIt: "Send it as a message. Muse does the rest.",
  pasteIn: (name: string | undefined) => `Paste it in ${name ?? "your assistant"}`,
  lookFor: "Look for “Add a connector” in its settings.",
  pinFirst: "Choose a PIN first",
  pinTooShort: "Your PIN is too short",
  pinTooEasy: "Your PIN is too easy to guess",
  keyTooShort: "The key is too short",
  /** HTML list */
  setPin: (least: number) => [inSettings("en"), `Set the secret <b>OWNER_PIN</b>: a new PIN only you know, at least ${least} characters. Longer is safer.`],
  /** HTML list */
  setKey: [inSettings("en"), "Delete <b>TOKEN_ENCRYPTION_KEY</b>, and the server makes its own. Or set a longer one."],
  didIt: "I've done it",
};

export type Words = typeof en;

const fi: Words = {
  next: "Jatka",
  back: "Takaisin",
  close: "Voit sulkea tämän sivun.",
  copy: "Kopioi",
  copied: "Kopioitu",
  copiedByHand: "Kopioin sen",
  settings: "Asetukset",
  whoMade: "Kuka tämän teki?",
  unofficial: (version) => `Tämä ei ole minkään pankin eikä Enable Bankingin tekemä. Koodi on avointa: ${link(SITE, "katso itse")}. Versio ${version}.`,

  enterPin: "Anna PIN-koodisi",
  pin: "Palvelimesi PIN-koodi",
  thenBank: "Sitten voit yhdistää pankkisi.",
  oneMoment: "Hetkinen…",
  thenSettings: "Sitten voit muuttaa asetuksia.",
  wrongPin: "PIN-koodi ei ole oikein. Yritä uudelleen.",
  noPin: "Tällä palvelimella ei ole vielä PIN-koodia, tai se on liian lyhyt tai helppo. Aloitussivu kertoo, miten se asetetaan.",
  waitMinutes: (n) => `Liian monta väärää yritystä. Yritä uudelleen ${n} minuutin kuluttua.`,
  waitHours: (n) => `Liian monta väärää yritystä. Mikään koodi ei kelpaa ${n} tuntiin tai ennen kuin vaihdat koodin. Avustajasi toimivat silti.`,
  forgotPin: "Unohditko PIN-koodisi?",
  newPin: `${inSettings("fi")} Vaihda <b>OWNER_PIN</b>. Avustajasi pysyvät yhdistettyinä.`,
  tooMany: "Liian monta yritystä",
  tryAgainIn: (n) => `Yritä uudelleen ${n} minuutin kuluttua.`,

  letUse: (who) => `Saako ${who} nähdä pankkitilisi?`,
  appHere: "tämän tietokoneen sovellus",
  canDo: "Se voi lukea saldosi ja tapahtumasi. Se ei voi maksaa.",
  callsItself: (name) => `Se käyttää nimeä ”${name}”. `,
  onlyIfAsked: "Salli vain, jos pyysit tätä juuri itse.",
  unknownApp: "Emme tunne tätä sovellusta. ",
  onlyIfSettingUp: "Jatka vain, jos olet itse ottamassa sitä käyttöön.",
  allow: "Salli",
  no: "En salli",
  notConnected: "Selvä, mitään ei yhdistetty",
  connected: "Valmis",
  goingBack: (name) => `Siirrytään takaisin: ${name}…`,
  goTo: (name) => `Siirry: ${name}`,
  yourApp: "sovelluksesi",
  yourAssistant: "avustajasi",
  incomplete: "Jotain puuttuu",
  startFromAssistant: "Palaa avustajaasi ja aloita uudelleen.",
  tooOld: "Tämä sivu on vanhentunut",
  finished: "Tämä on jo valmis",
  finishedMore: "Palaa avustajaasi ja yhdistä uudelleen, jos se ei ole yhdistetty.",

  startAgain: "Aloita alusta",
  connectOne: "Yhdistä avustaja",
  settingsClosed: "Asetukset on suljettu",
  closeSettings: "Sulje asetukset",
  nothingChanged: "Mitään ei muutettu.",
  openSettings: "Avaa asetukset",
  bank: "Pankki",
  ended: "päättynyt",
  deletedMore: "Cloudflare voi vielä palauttaa täällä olleet tiedot tililtäsi enintään 30 päivän ajan.",
  assistants: "Avustajat",
  noneYet: "Ei vielä yhtään",
  whoCan: "Kuka voi nähdä pankkitilisi?",
  nobodyCan: "Yhtään avustajaa ei ole yhdistetty",
  since: (day) => `Alkaen ${day}`,
  disconnect: "Katkaise yhteys",
  disconnectWho: (name) => `Katkaistaanko yhteys: ${name}?`,
  disconnectWhy: "Se ei enää voi nähdä pankkitilejäsi. Voit yhdistää sen uudelleen.",
  keep: "Säilytä",
  goesBackTo: (host) => `Se palaa osoitteeseen ${host}.`,
  disconnected: (name) => `Yhteys on katkaistu: ${name}`,
  didntKnow: "Etkö tuntenut tätä?",
  didntKnowMore: `Vaihda silloin myös PIN-koodisi. ${inSettings("fi")} Vaihda <b>OWNER_PIN</b>.`,
  noName: "Nimetön sovellus",
  unknownAddress: "tuntematon osoite",

  updates: "Päivitykset",
  off: "Pois päältä",
  updatesTitle: "Ota päivitykset käyttöön",
  updatesSteps: ["Avaa GitHub. Kaikki on täytetty valmiiksi.", "Paina <b>Commit changes…</b>", "Paina uudelleen <b>Commit changes</b>.", "Odota muutama minuutti."],
  updatesByHand: (to, from) => ["Avaa oma kopiosi GitHubissa.", `Lisää tiedosto nimeltä <b>${to}</b>.`, `Kopioi siihen, mitä on tiedostossa <b>${from}</b>.`, "Odota muutama minuutti."],
  openGitHub: "Avaa GitHub",
  updatesWhat: "Mitä se tekee?",
  updatesWhy: "Palvelimesi etsii joka päivä uuden version ja asentaa sen. Version tekijä voisi silloin muuttaa, mitä palvelimesi tekee, joten ota tämä käyttöön vain, jos luotat häneen. Ilman sitä mikään ei muutu, ei silloinkaan, kun jotain täällä pitäisi korjata.",

  which: "Mitä avustajaa käytät?",
  another: "Jokin muu",
  copyAddress: "Kopioi osoitteesi",
  copyMessage: "Kopioi tämä viesti",
  needsNext: (name) => `Tarvitset sitä seuraavaksi: ${name}.`,
  addIn: (name) => `Lisää se: ${name}`,
  open: (name) => `Avaa ${name}`,
  steps: {
    claude: ["Paina <b>+ Add</b> ja sitten <b>Add custom connector</b>.", "Liitä osoite ja paina <b>Continue</b>.", "Paina <b>Add</b> ja sitten <b>Connect</b>."],
    chatgpt: ["Paina <b>+</b> ja sitten <b>Add custom MCP server</b>.", "Anna nimeksi Bank ja liitä osoite.", "Paina <b>I understand and want to continue</b> ja sitten <b>Create as a plugin</b>."],
  },
  copyAgain: "Kopioi uudelleen",
  sendIt: "Lähetä se viestinä. Muse hoitaa loput.",
  pasteIn: (name) => (name ? `Liitä se: ${name}` : "Liitä se avustajaasi"),
  lookFor: "Etsi asetuksista ”Add a connector” tai ”Lisää yhteys”.",
  pinFirst: "Valitse ensin PIN-koodi",
  pinTooShort: "PIN-koodisi on liian lyhyt",
  pinTooEasy: "PIN-koodisi on liian helppo arvata",
  keyTooShort: "Avain on liian lyhyt",
  setPin: (least) => [inSettings("fi"), `Aseta salaisuus <b>OWNER_PIN</b>: uusi koodi, jonka vain sinä tiedät, vähintään ${least} merkkiä. Pidempi on turvallisempi.`],
  setKey: [inSettings("fi"), "Poista <b>TOKEN_ENCRYPTION_KEY</b>, niin palvelin tekee oman avaimensa. Tai aseta pidempi."],
  didIt: "Tein sen",
};

export const WORDS: Record<Language, Words> = { en, fi };
