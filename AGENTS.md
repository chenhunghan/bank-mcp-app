# Instructions for agents

An MCP server that reads a person's own bank accounts in Finland through Enable Banking. It runs on the person's own computer, or in their own Cloudflare account, with the same tools and answers. Ask the maintainer before changing a rule.

## Never

- Contact Enable Banking's API, its control panel or a bank, register an application, or ask anyone for a key, code, address or id. Only a person does that, for their own accounts. Public documentation and repositories are fine to read.
- Add anything that pays, or prepares a payment, or asks for permission to.
- Give the server a schedule, a keep-alive or other work of its own. Only a consent, a button or an assistant's call starts a fetch. A call from a routine that the person has set up is the person's use too. An alarm may only go on with a fetch that was cut short.
- Say that the person is there (`Psu-` headers) unless they're at one of our pages, and never make up an address or a browser. `docs/enable-banking.md` says why an assistant's question doesn't count, and a routine's even less.
- Put a real payment, name, number, key or id in code, tests, issues, commit messages or logs, or anything about what somebody's account showed besides how the bank's answers are built. Everything in `test/emulator` is invented. The status texts don't tell what that account lacked either: write "whatever that account didn't have".
- Give an assistant a tool that disconnects, deletes, or changes anything. That's done on our own pages, behind the PIN.
- Say that something is unpaid, or that nothing is due. Say what was found, and that e-invoices waiting for approval can't be seen.
- Serve several people from one server, take a company's accounts, or let the version for a computer be reached from another one.
- Claim that a bank or Enable Banking allows or made this, or use their logos.
- Require a PIN longer than 6 characters.
- Tell anyone to run `npx bank-mcp-app`: the name on npm isn't ours.

## How it's built

Both versions share everything that isn't about where they run:

- `src/bank`: `client.ts` is the only code that asks Enable Banking for something, and has all it can ask for. `app.ts` reads the key from the file that Enable Banking's page saved, and signs. `read.ts` picks what's needed from the answers, and `clean()` in it takes the danger out of texts that others wrote. `kinds.ts`: the words and codes with which banks name kinds of payments, to tell them from a payee's name. `presence.ts`: what may be said about the person. `send.ts`: what a request is, sent by `http.ts` on a computer and `src/worker/fetch-once.ts` on Cloudflare.
- `src/setup.ts`: registering, giving a consent, ending it. `src/pages.ts`: the pages for that, the same in both versions. `src/words.ts`: what they say, in both languages. `src/html.ts`: how they look. `src/form.ts`: reads their forms, and the file.
- `src/sync.ts`: when a bank is asked, and the job that fetches, which is saved after each page. `src/merge.ts`: puts new payments together with the saved ones.
- `src/store.ts`: what's saved, in SQLite, behind the small interface in `src/database.ts`. Synchronous everywhere, so nothing comes between an answer and saving it. Everything is sealed with `src/keys.ts`, bound to its place. `src/place.ts` is what else differs: how a request is sent, and what keeps two from running at once.
- `src/recurring.ts`: finds what comes regularly. `src/reports.ts`: the texts of the answers. `src/server.ts`: the tools.
- `src/probe.ts`, `src/shape.ts`: what a person can show us of the real answers.

On a computer:

- `src/index.ts`: the command. One process for each assistant, no server in the background. They share a folder.
- `src/files.ts`: that folder, its key, and a lock that ends with its process.
- `src/local`: serves the pages. The bank's page can't come back to them: see `connect.ts`.

On Cloudflare (`src/worker`):

- `index.ts`: OAuth, limits, and which page. It passes an assistant's request on, with only the protocol's headers (`pass-on.ts`), to one Durable Object, `object.ts`, which does everything else.
- `vault.ts`: wrong PINs, limits, disconnected assistants.
- `landing.ts`: `/`, the only address that a person has to know. It leads to whatever comes next: the PIN, the bank, then assistants. Never tell anyone to type a path, in the README, on a page or in a tool's answer. It tells strangers nothing more than whether a bank has been connected.
- `settings.ts`: what's behind the PIN, and the way back from the bank's page, where the browser first brings no cookie.
- `wrangler.jsonc`: people's copies get resource ids written into it. Never rename a binding, the class or the objects "owner" and "keyring", and only add migrations.
- `docs/update-bank-mcp-app.yml` is the update workflow for people's copies, which don't get `.github/`. The one in `.github/workflows` is the same file. A copy's workflow can't update itself, so its logic is in `scripts/merge-wrangler.mjs`.
- No script named `build`: Cloudflare would run it before each deploy.

`docs/enable-banking.md` says where each fact comes from. `docs/STATUS.md` says what's unknown, and what to do when someone has run the probe.

## Work

- `npm run check`, `npm test`, `npm run build:local`, `npm run build:check` (the Worker's bundle and its size). `npx playwright install chromium` once.
- `SIZES=1` prints the sizes of the answers and `PROBE=1` the probe's text, both with `npx vitest run --reporter=default`. `PAGES_OUT=file` saves the pages.
- Whatever a tool says must be the same in both versions: `test/worker/assistants.test.ts` asks both.
- An answer that isn't understood is an error, never an empty list. An answer over the size limit is refused, never cut: settle the promise first, then end the connection.
- Money in thousandths, as whole numbers. Days are the bank's own, times in Finland.
- Answers are short: sums and top lines, a limit, what was left out, how old it is. `test/tools.test.ts` measures them with two years of payments.
- Tests stay on this computer (`test/support/offline.mjs` for Node.js, `--host-resolver-rules` for the browser, whose routes don't stop redirects), and wait for a result, not for a time.
- Each rule has a test that fails without it.
- Pages: one question, few words, Finnish and English, WCAG 2.2 AA. `test/support/pages.ts` checks each page. Where another site's page is needed, link to it on that page, say what to do there and that they come back to this tab, name its fields and buttons as it does, and go the way that it offers first. When they have to find one of their applications there, say how its id begins: two can have the same name. A button that waits for Enable Banking says so in its own words (`takesLong`).
- A key, a file or an answer that was refused is never shown, kept or told: only which kind of thing it was.
- Exact versions in package.json, the newest MCP SDK.
- Comments only for a why that isn't obvious. Conventional commits: release-please makes the releases from them.
