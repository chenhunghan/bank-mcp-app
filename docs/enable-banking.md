# Enable Banking and the banks behind it

What this program relies on, and where each fact comes from. Read in December 2026.

- **D**: [Enable Banking's documentation](https://enablebanking.com/docs/) and its [API reference](https://enablebanking.com/docs/api/reference/)
- **T**: [its terms](https://enablebanking.com/terms/)
- **P**: its public control panel page, whose texts are in the page's own script
- **B**: Danske Bank's [public API documentation](https://developers.danskebank.com), as an example of what a bank's own interface has
- **O**: other people's open projects, listed at the end
- **S**: seen in a real answer, once: one bank in Finland, through `npm run probe`, in December 2026. Another bank may do it differently
- **G**: a guess

## Registering (T, D, P)

- Anyone can sign up with an email address, and gets a link by mail. The form is on the page "API applications", `/cp/applications`, below the applications that one has: there's nothing to press before it (D, P). That's the address that our pages open. It asks people to sign in first, and then goes on to the form. But somebody can also be left at `/sign-in/`, which says only "You are already signed in as …". So the page after signing in links to the form again, and doesn't count on them seeing it.
- The form is one page with three numbered parts (P): the environment, which is **Sandbox** unless it's changed; who makes the key; and the fields, whose names our page has beside its copy buttons. For Production they are a name, the addresses to return to, a description, an email for data protection matters, and addresses of a privacy notice and terms. Then **Register**.
- **The key** (P): the first choice, and the one that's already made, is "Generate in the browser (using SubtleCrypto) and export private key". Their page makes an RSA key of 4096 bits, sends the public half, and saves the private one as `<application id>.pem`: PKCS #8, `-----BEGIN PRIVATE KEY-----`, without a password. The name is always the application's id. A browser may add " (1)" to it. Our page takes that file, so there's no id and no key to copy.
- The other choice, "Generate outside the browser and import public certificate", takes a public key or a certificate that was made elsewhere. A bare public key, RSA with 2048 bits, is what one other project uses in production (O). Our pages don't use it any more: it's easy to press Register with the first choice as it is, and then there's no place to give a public key, also not when the application is edited.
- **One person can have several applications with the same name.** The list shows each one's id in brackets after its name (P). So our pages always say how the id begins, and name new ones "server" and "computer".
- An application can be edited later (P): the menu **⋮** beside it, then **Edit** and **Save**, or `/cp/applications/<id>/edit`, where our page leads. Its heading is "Editing application <id> (PRODUCTION)". The fields have no names there once they're filled in. An address to return to can be added on a new line. Replacing the old one cuts off whatever uses it. The key can't be changed.
- The button for linking says "Activate by linking accounts", and "Link accounts" once the application is active (P). `/cp/applications/<id>/remove` removes one, and asks for its id.
- **By a program** (D): `POST https://enablebanking.com/api/applications` registers one and gives its id. It needs a token of the person's own sign-in at the control panel. Enable Banking's own command line tool gets that with the link sent by mail. We don't use it: this program would hold the key to the person's whole account there, and the accounts would still have to be linked on their page.
- For Production a return address must be `https`. The registered address and the one in a request must be the same.
- **Restricted mode**: "Activate by linking accounts". The person signs in at their bank from the control panel and links accounts. After that the application gives only those, free and without a contract. An account that isn't linked is left out, so the list can be empty.
- An application is said to be for "evaluation purposes or for the personal use of private individuals", and only for accounts of the person who linked them. `usage: "ORGA"` is a company's account: this program refuses it.

## Asking (D)

- Each request has a JWT signed with the application's key: RS256, `iss: enablebanking.com`, `aud: api.enablebanking.com`, `kid` the application's id, at most 24 hours long. Ours last 10 minutes.
- `GET /application`: whether it's active, its environment and return addresses. The pages check these. It also says its name and description (S).
- `GET /aspsps?country=FI`: the banks, how long a consent can last, and which headers about the person each needs.
- `POST /auth` gives the address of the bank's page. `POST /sessions` trades the code for a consent with its accounts. `DELETE /sessions/{id}` ends it.
- `GET /accounts/{uid}/balances`, `GET /accounts/{uid}/transactions`. An account's `uid` is new at each consent. `identification_hash` stays the same, but it's based on the account's number, and Enable Banking says that not every one is an account's own. So accounts are told apart by their number and currency too.
- Transactions come in pages with a `continuation_key`. **A page can be empty and still not be the last.**
- `entry_reference` is a payment's lasting mark, but banks may leave it out or change it. That's why merging goes by day and amount (`src/merge.ts`).
- Errors have a name in `error`. Go by that, not by the status.

## What a payment looks like (S)

- Every field is there, and what the bank doesn't give is `null`.
- **The payee's or payer's name is often missing.** The message (`remittance_information`) is always there, as a list of one to tens of lines. Then the name is probably in it (G), beside words for the kind of payment, days and numbers. `src/bank/read.ts` looks for it, and `src/recurring.ts` puts a payee's payments together.
- **The account on the other side** is mostly there, also without a name.
- **The kind of payment** has no description. `bank_transaction_code` has only `code` and `sub_code`: ISO 20022's codes, and some that aren't among them. `src/bank/kinds.ts` knows the general ones.
- Days: `booking_date` and `value_date`. There's no `transaction_date`, so the day of a purchase isn't known, except when it's in the message.
- `entry_reference` was always there, each one different. Whether it stays the same at the next fetch isn't known yet.
- Balances are of the types `ITAV` (available) and `ITBD` (booked), both of now.

## How often, and how far back (D)

- Many banks allow about 4 fetches a day for each account when the person isn't there. After `ASPSP_RATE_LIMIT_EXCEEDED`: wait 6 hours.
- Headers that begin with `Psu-` say that the person is there, and then that limit doesn't apply. All that a bank needs, or none: a part of them is an error (`PSU_HEADER_NOT_PROVIDED`). "If the application itself triggers data fetching … no PSU headers should be provided. If a user triggers the data fetching …, the PSU headers of that user should be included."
- Long history is there for about an hour after the consent. Later, many banks give 90 days. `strategy=longest` asks for as much as there is.

**Why a question through an assistant has no such headers.** The person did ask. But what reaches this program comes from the assistant's company: its address, not the person's, and no browser. Sending that would be false, and leaving something out isn't allowed. Remembering the address from an earlier visit would be false too. So a question counts as "not there", a routine's even more so, and the program is built for four times a day.

## Payments that haven't happened yet (D)

The reference lists these states: `BOOK` booked, `PDNG` pending, `HOLD` on hold, `SCHD` scheduled, `CNCL` cancelled, `RJCT` rejected, `OTHR` other. `transaction_status` asks for one kind. It doesn't say which banks give `SCHD`.

## E-invoices

- Enable Banking's interface has nothing for e-invoices (D). No bank's interface for account information that we've read has either. PSD2 obliges banks to give balances and payments, and an invoice that hasn't been approved is neither.
- In Finland an e-invoice goes from the sender through the banks' or operators' own network to the person's online bank. Only that bank's own app shows it.
- **After approval** an e-invoice is a payment with a due date. That's what a bank could give as scheduled.
- **Danske Bank** (B): its own interface for account information has `scheduled-payments` and `standing-orders`, apart from `transactions`. A licensed company may read those for 15 minutes after it has read accounts, balances or transactions. Among the statuses of a transaction are `BOOK`, `PDNG`, `INFO`, `FUTR` and `RJCT`. It has no e-invoices. Whether Enable Banking asks Danske Bank for the scheduled ones and passes them on isn't documented. The probe asks for exactly that, with `transaction_status=SCHD`.
- After payment, a bank may name the kind of payment ("E-LASKU") in its description or in the message. Which words each bank uses is a guess (G).

## More about that example

- Danske Bank is offered for private people in Finland, with consents of up to 180 days (O, from Enable Banking's list).
- History: "up to 25 months if you retrieve it directly after the consent has been created", later 90 days (B). So the program begins at once after the consent, with the payments before the balances.
- It also has an MCP service of its own, announced in October 2026. It's for its Premium APIs, and asks for an organisation that is a customer, with an agreement and a certificate (B). It isn't for a private person.

## Other people's projects

All three are MIT and read an own account through Enable Banking. We took facts and ideas from them, and no code.

- [noskillish/bankmcp](https://github.com/noskillish/bankmcp): registering in restricted mode, a bare public key in production, and the list of banks
- [gandle-on/finance](https://github.com/gandle-on/finance): on Cloudflare, with payments kept there
- [jmccrosky/enablebanking-mcp](https://github.com/jmccrosky/enablebanking-mcp): the smallest way to do it
