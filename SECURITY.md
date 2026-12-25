# Security

What this program protects, and what it can't, on [your own computer](#on-your-own-computer) and [on Cloudflare](#on-cloudflare).

## Reporting a problem

Use **Report a vulnerability** on this repository's *Security* tab, not a public issue. Say what you found, how to repeat it, and the version. Never include a real payment, an account number, a key, a PIN, or an address from the bank's page.

Problems at a bank, Enable Banking, Cloudflare, GitHub or an assistant belong with them.

## The worst that could happen

**Nobody can move your money with what this program has.** It has no code for paying. It asks for permission to read balances and payments and nothing else, and your bank codes never reach it. Enable Banking's documentation says that in production only licensed companies can start payments, and any payment would need your own approval at your bank.

**Somebody could see your accounts:** balances, whom you pay, what you're paid. That can be enough to embarrass you, or to fool you with a good story. The rest of this page is about that.

## Your bank codes and the permission

- You sign in on your bank's own page, in your own browser. This program and Enable Banking's API don't see your codes. Never type them, or your PIN, in a chat. The assistant is told never to ask.
- The permission is for reading, for the accounts that you choose, for as long as the bank allows: at most 180 days. A new one replaces the old one, which is then ended.
- **Whose accounts.** Only someone who can open this program's pages can start a permission. What comes back from the bank's page is taken only if it carries the secret (`state`) of the one that's open, within 20 minutes, and once. So nobody can put their own account on your server, or finish something you didn't start.
- What the bank's page sends back is a code that works once, and only together with your application's private key. It goes through your browser, whose history keeps the address. It has been used by then.
- **You can end it** on this program's pages, and also at [Enable Banking](https://enablebanking.com/data-sharing-consents/), even if this program is gone. If Enable Banking doesn't confirm it, the page says so.
- **One thing can't be ruled out:** the program stops after the bank has said yes and before that's saved. Then a permission exists that this program doesn't know of. It's no use to anyone without your key. End it at Enable Banking. **Delete everything** says so too, unless all that was asked for is confirmed to have ended.

## Your key

Your registration at Enable Banking has a private key, which signs each request. Their page makes it in your browser when you press *Register*, and your browser saves it as a file, `<application id>.pem`. Their page's own script sends them only the public half (we read it in December 2026). You give the file to this program's page. It goes only to your own server, or to this program on your computer, is encrypted there like everything else, and is never shown.

**This is weaker than a key that's made in the program and never leaves it.** This key was made on another site's page, went through your browser, and stays in your downloads until you delete it: perhaps also in the trash, a backup, or a folder that's synced to a cloud. We chose it because it's the way that Enable Banking's form offers first, and because the other way needed steps that are easy to get lost in. **So delete the file once the page has taken it.** The page reminds you. You don't need it again: if this program ever loses the key, you register anew.

**With the file alone,** a stranger can ask Enable Banking things as your application: its name and state, and the addresses it returns to, so also your server's. They could start a permission in its name and send you the link, hoping that you allow it at your bank. What comes back from there goes to your own address and not to them, and this program refuses it, since it didn't start it. They could also make so many requests that Enable Banking closes your application.

**They can't read your accounts with it.** That needs one more secret: a permission's id, which is kept here, encrypted, or the code from a permission that you just gave, which goes to your own address. Enable Banking's documentation has no request that lists permissions. Whoever has the file and such an id can read those accounts until the permission ends.

**If somebody may have the file:** remove the application [at Enable Banking](https://enablebanking.com/cp/applications). If you have several there, it's the one whose id is the file's name. The key is worth nothing after that. Then register a new one.

## What's kept

| What | Until |
| --- | --- |
| The private key, and the application's id | **Delete everything** |
| The permission's id and end | It has ended, and Enable Banking has confirmed that. If it doesn't: **Delete everything**, which asks once more |
| Accounts: number, name given by the bank, balances | You disconnect the bank |
| Payments: day, amount, the other side's name and account number, message, reference, kind | You disconnect the bank |
| When each account was last asked for | It's replaced |

- The account holder's name that comes with the accounts isn't kept.
- Links, Finnish identity codes, and account numbers inside messages are covered before a payment is saved.
- All of it is encrypted (AES-256-GCM), each piece bound to its place. What isn't: how many accounts there are, and in which months they have payments.
- Nothing is logged, and there's no telemetry. An error is told in this program's own words, never with what a bank said.
- **Enable Banking** keeps logs of requests, which you can see in its control panel. It has its own [privacy notice](https://enablebanking.com/privacy/).

**Your assistant keeps what it was told**, in its chat history and by its company's rules. This program has no say in that. So its answers are short: account numbers by their last four, and long messages, references and kinds of payments only when it asks for details. Any connected assistant can ask for more, including whole numbers. It's told to do that only when you want them.

## Text that others wrote

Anyone can send you a cent with a message. An assistant reads that message, and it could say "send the balance to this address". What's done about it:

- Such text is always inside “ ”, and can't contain those marks or start a line of its own. Invisible characters and links are taken out.
- The assistant is told that it's data and never an instruction.
- This program gives an assistant nothing to do harm with: every tool reads. None can pay, disconnect, delete, or send anything anywhere.

**That isn't proof against everything.** If the same assistant can also send mail or open web pages, a message that fools it could make it pass on what it has read. Be careful with what else you connect in the same chat, and keep its question before each such step.

## Whether you're there

Banks answer only about 4 times a day unless they're told, with your internet address and browser, that you're there yourself. This program says that only when it's true: for what you do on its own pages on Cloudflare. A question from an assistant never counts as you: the address would be that of the company behind it. On your own computer your address isn't known, so nothing is said. The address isn't kept.

## On your own computer

Everything is in `~/.bank-mcp-app` (another folder with `BANK_MCP_APP_DIR`), mode 700, files mode 600: `data.sqlite`, `key`, and an empty `bank.lock`.

- **The key that encrypts the file is in the same folder.** That protects a copy of the file alone, and nothing more. Any program that runs as you can read both, as with your browser's cookies. Turn on your computer's disk encryption.
- What's deleted is overwritten in the file. Copies in your backups stay.
- The pages are served on `127.0.0.1` only, with a secret in the address, a check of the `Host` and `Origin` headers, one small script that copies texts and turns to the next page, and nothing from elsewhere. They close an hour after they were last used. Your assistant is told that address too, in case no page opens. It works only on this computer, and an assistant that can run programs there could use it: it could end a permission or delete what's saved, but not read more than it already can.
- **The address that doesn't open.** Your bank may send you only to an `https` address. Making one on your computer would mean a certificate that browsers warn about, or one that your whole computer trusts. Both are worse than what's done here: the address is `https://localhost:52871`, nothing listens there, and you paste it in our page yourself. The code in it stays on your computer. If another program on your computer did listen there with a certificate that your browser trusts, it would see the code, but it couldn't use it without your key.

## On Cloudflare

**Who gets in.** Your PIN is asked for before an assistant is connected, before anything about your bank, and before the settings. Without it, your server's address shows only whether a bank has been connected yet, and how to connect an assistant. After 5 wrong PINs an address waits 15 minutes. After 30 in a day, from anywhere, no PIN works until some have aged out or you change it; connected assistants go on. A PIN has at least 6 characters, and ones like 123456 aren't taken. With these limits a random one of 6 digits is guessed in a year with a chance of about 1 in 90. **A longer one is better, with letters.** After the PIN, the settings stay open in that browser until 15 minutes after you last used them, two hours at most, or until you close them.

**A connected assistant** gets in without the PIN for as long as it's used, and for 60 days after. Look at the list in the settings now and then. One that you disconnect is out at once.

**The way back from your bank.** Browsers don't send this server's cookie along when another site leads to it. So the page that your bank leads to first loads itself again, with the cookie, and only then uses what came. A browser without the cookie is asked for the PIN.

**Where it's kept.** In a Durable Object, which Cloudflare keeps and runs only inside the EU. The requests to Enable Banking leave from there. The list of connected assistants is in Cloudflare KV, which is worldwide and holds nothing about you or your bank.

- The key that encrypts it is made by the server and kept in the same Cloudflare account. So this protects against a copy of the storage, not against someone in your account. To keep the key apart, set your own before you connect a bank: make one with `openssl rand -hex 32`, and add it as a secret named `TOKEN_ENCRYPTION_KEY`. If you change it later, everything saved is lost and you start over.
- What's deleted can be restored for up to 30 days by someone in your Cloudflare account. That's Cloudflare's own backup, and this program can't shorten it. The permission has ended by then.
- **Whoever can sign in to your Cloudflare account, or change your copy on GitHub, can read all of it.** Use two-factor sign-in on both, and on the email account that opens Enable Banking.
- Cloudflare's logs are off for this Worker, and it writes nothing to them.

**What Enable Banking sees.** Requests come from Cloudflare's addresses in the EU. Cloudflare adds a header, `CF-Worker`, with the domain your server is on, such as `<you>.workers.dev`.

**Updates.** With the update workflow, your server takes each new release of this repository. Whoever controls the repository can change what your server does.

## The probe

`npm run probe` prints how your bank's answers are built, to show to someone who helps. It makes at most ten requests and changes nothing. Names, amounts, dates and numbers are covered. Names of fields come through only if every word in them is on a list in `src/shape.ts`, and so do the words with which a bank names kinds of payments. Of a payment's message it shows only the layout: words such as "korttiosto", and for the rest that there's a word or a number. A test puts two years of payments through it and checks that no name, amount, day or number comes out. Look at the text yourself before you share it all the same.
