# bank-mcp-app

Ask your own AI assistant about your own bank accounts in Finland:

- How much money do I have?
- What did I spend last month, and where?
- Which subscriptions do I pay for, and has any become dearer?
- Has my car insurance gone up?
- Did I pay the dentist?
- What's coming up this month?

It only reads. It can't pay, move money, or approve anything.

> **Unofficial.** It isn't made by Enable Banking or by any bank, and none of them has approved it.

## How it reaches your bank

Banks in the EU have to let licensed companies read an account when its owner says so. [Enable Banking](https://enablebanking.com) is one: a Finnish company. It lets people use it for their own accounts for free, with no contract.

You register at Enable Banking once. Then you sign in at your bank, on the bank's own page, and choose which accounts to show. The permission lasts up to 180 days, and you can end it at any time.

Enable Banking sees what your bank sends. The company behind your assistant sees what the assistant asks for and gets. Nobody else does.

## Is this allowed?

[Enable Banking's terms](https://enablebanking.com/terms/) say that this kind of access is

> solely for evaluation purposes or for the personal use of private individuals

and only for accounts that belong to whoever linked them. A company's accounts aren't allowed. **So run your own copy, for your own accounts,** and don't run one for others.

One thing is unclear. The same terms forbid using it

> through the use of bots, spiders, web crawlers, indexing agents, or other automated devices or mechanisms

They don't say whether an assistant that looks something up for you is one. This program does nothing by itself: it asks your bank only when your assistant asks it something, or you press a button. That can also be a routine that you've set up in your assistant. A routine is closer to such a device than a question is. Enable Banking could see either as one, and close your registration. You decide.

## What may not work yet

This is new. **It has worked once with a real bank**: one bank in Finland, on a person's own computer, in December 2026. It should work with any other that Enable Banking has: they all answer in the same form.

**Not tried yet:** Cloudflare, other banks, whatever that account didn't have, and registering as the pages now guide it, with the file that Enable Banking's page saves. All of that works against our own imitation, built from Enable Banking's public documentation.

**E-invoices that wait for your approval can't be seen**, and neither can the invoices themselves. Banks don't give them to anyone this way. An e-invoice that you've approved becomes a payment on its way, and some banks tell about those. Whether yours does isn't known until you try. When nothing was found, the answers say so instead of saying that nothing is due.

What else nobody knows is in [docs/STATUS.md](docs/STATUS.md).

## Two ways to run it

Both do the same, and are free.

| | [On Cloudflare](#on-cloudflare) | [On your own computer](#on-your-own-computer) |
| --- | --- | --- |
| Works with | any assistant, also on your phone and the web | assistants on that computer |
| Works while | always | the computer is on |
| What's saved is kept | in your own Cloudflare account, in the EU | on your computer only |
| Coming back from your bank's page | happens by itself | you copy one address over by hand |
| Fetching more than 4 times a day | with a button on your server's page | isn't possible at most banks |
| You need | a Cloudflare and a GitHub account | [Node.js](https://nodejs.org) 22.19 or newer |

If you use both, register at Enable Banking once for each. Then you can end one without the other. Their names there end in "server" and "computer".

## On Cloudflare

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a free [GitHub](https://github.com/signup) account. Cloudflare puts your own copy of this program on GitHub, and runs your server from it.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/bank-mcp-app)

1. Press **Deploy to Cloudflare**, log in, and connect GitHub when it asks. Tick **Create private Git repository**.
2. Enter **OWNER_PIN**: a new PIN that only you know, at least 6 characters. A longer one is safer. Not one of your bank's codes. Leave everything else as it is, and press **Deploy**.
3. Open your server's address: `https://bank-mcp-app.<you>.workers.dev`. Enter your PIN and follow the pages. They take you through registering at Enable Banking, which is the longest part, then your bank, and then your assistant.
4. Later, the same address shows how to add another assistant. **Settings** has the rest: **Bank**, assistants, and **Updates**. Turn on updates there.

Registering is easiest on a computer: you copy a few things from one page to another, and Enable Banking's page saves a file that you give to your server.

Never type your PIN or a code of your bank into a chat.

### Updates

Your copy looks for a new version every day, and Cloudflare then updates your server. Your PIN, bank, payments and assistants stay. To update at once: your copy on GitHub, then *Actions* → **Update bank-mcp-app** → *Run workflow*.

Whoever controls this repository can then change the program that reads your accounts. Turn updates on only if you trust that. Without them your server stays as it is, also when something changes at Enable Banking and it stops working.

### Removing it

On your server's page: **Settings** → **Bank** → **Delete everything**. That ends the permission too. Then delete the Worker in Cloudflare, your copy on GitHub, and your application [at Enable Banking](https://enablebanking.com/cp/applications).

## On your own computer

For assistants that run on that computer, such as Claude Code and Claude Desktop. It isn't on npm, so you build it yourself, with [Git](https://git-scm.com) and Node.js:

```sh
git clone https://github.com/chenhunghan/bank-mcp-app.git
cd bank-mcp-app
npm ci && npm run build:local
```

For Claude Code, then run this in the same folder:

```sh
claude mcp add --scope user bank -- node "$PWD/dist/index.js"
```

For another assistant, add a local (stdio) MCP server there, with the command `node` and the full path of `dist/index.js`.

Then ask your assistant to connect your bank. A page opens in your browser and leads you on. `npm run connect` in the folder does the same without an assistant.

At the end your bank sends you to a page that can't open. That's how it should be: a bank may send people only to a secure (https) address, and a program on your computer has none that browsers trust. You copy that page's address, and paste it where our page asks for it. There's no warning to click away.

**To update,** run `git pull && npm ci && npm run build:local` in the folder, and restart your assistant.

**To delete it,** run `node dist/index.js reset` in the folder: it ends the permission and deletes what was saved. Then remove the server from your assistant, delete the folder and `.bank-mcp-app` in your home folder, and your application [at Enable Banking](https://enablebanking.com/cp/applications).

## What it can do

| You ask about | It answers with |
| --- | --- |
| your accounts | balances, and their sum |
| payments | those that match a payee, message, reference, amount or time, with sums |
| spending | sums by month and by payee. Money between your own accounts isn't counted |
| subscriptions, insurance, rent | what comes regularly, how much, what it was before, and when the next one is due |
| whether something was paid | the payment, or that it's on its way, or that none was found |
| what's coming | what the bank says is on its way, and, apart from that, what's probably due |

All sums are worked out by the program, not by the assistant. Every answer says how old it is, and what's missing in it.

**Without being asked:** assistants are told to be proactive: to look on their own, without asking you first, to tell you of a low balance, a double payment, a price that went up or a payment due soon, and to offer a routine, such as a weekly look at your spending. Once or twice a day is enough.

**How far back:** many banks give their whole history only for about an hour after you've signed in there, and later about 90 days. So the program fetches everything it can right then, and keeps it.

**How fresh:** many banks answer only about 4 times a day unless they're told that you're there. Payments are fetched again when your assistant asks something and the last time was over 3 hours ago, and at most 4 times in 24 hours. On Cloudflare, **Settings** → **Bank** → your bank → **Fetch the newest now** gets them at once.

## What's kept

- the key of your registration, and the permission from your bank
- names, numbers and balances of the accounts you chose
- their payments: day, amount, payee, message, reference

All of it is encrypted, and it's only in the place in the table above. Nothing is logged. The payer's or payee's full account number is shown only when you ask for it. Details, and what this can't protect you from: [SECURITY.md](SECURITY.md).

## When something is wrong

- **"The consent has ended"**: it lasts up to 180 days. On your server's page: **Settings** → **Bank** → your bank → **Renew the permission**. On a computer, ask your assistant to connect the bank again. What was saved stays.
- **"Asked as often as it allows"**: the program waits 6 hours. Until then, use **Fetch the newest now** if you're on Cloudflare.
- **No account came through**: choose the same accounts at your bank that you linked at Enable Banking.
- **A payment is missing**: some appear only a day or two later. If it's older, compare with your bank's app, and trust that.
- **You forgot your PIN**: in Cloudflare, open your Worker, then *Settings* → *Variables and Secrets*, and change `OWNER_PIN`.

Never put a payment, an account number, a key, its file or an address from the bank's page in a public issue. On a computer, `npm run probe` prints how your bank's answers are built, without what they say. That's safe to share, but look at it first.

## Development

```sh
npm ci
npx playwright install chromium
npm run check && npm test
npm run dev                    # the Worker on this computer; put OWNER_PIN in .dev.vars first
```

The tests never reach Enable Banking or a bank: [test/emulator](test/emulator) imitates both, with an invented person. [AGENTS.md](AGENTS.md) says how the program is built, and [docs/enable-banking.md](docs/enable-banking.md) what's known about the interface.

## Licence

MIT. The names of Enable Banking and of the banks belong to their owners.
