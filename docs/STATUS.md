# Status

December 2026. **It has worked once with a real bank:** one bank in Finland, on a person's own computer. Registering, linking, giving the permission, fetching and `npm run probe` all worked, and every answer was understood. How the answers look is in [enable-banking.md](enable-banking.md), under **S**.

Not tried yet: Cloudflare, other banks, renewing and ending a permission, whatever that account didn't have, and registering with the key's file. The application was registered in an earlier way, with a key made by this program. That was too hard to follow, so it was changed.

Everything is tested against our own imitation (`test/emulator`), which does the less helpful thing wherever nobody knows.

## What works against the imitation, in both versions

- Registering, with the file that Enable Banking's page saves, and each step checked: a wrong file, an application made earlier for another address, and one whose key was still made by this program
- Giving a bank's permission, renewing it, ending it, and deleting everything
- Fetching two years of payments in pages, going on after a stop, and then only the newest days
- All tools, with the same answers from both versions
- Refusals: too often, permission ended, key not accepted, bank silent, history too long, answers that can't be read
- The way from the server's plain address to a connected assistant, in a real browser, in Finnish and English

## What nobody knows yet

The program doesn't guess: where it matters, it says what's missing.

| Unknown | What the program does until then |
| --- | --- |
| **Whether scheduled payments come at all**, and from which banks, and so whether an approved e-invoice shows up before it's paid | Shows them if they come. If a bank never gave one, every answer about what's coming or unpaid says so |
| Whether they come with the others, or only when asked for with `transaction_status=SCHD`, or with a last day in the future | Reads the usual list only. The probe asks separately. If they come only there, that's one more request at each fetch |
| Which words or codes a bank uses for kinds of payments, such as an e-invoice | Shows the bank's own word, or says what a general code means, and draws no conclusion from it |
| Whether the payee found in a message is always the right line, when the bank gives no name | Takes the first line that isn't only a kind of payment, a day or a number, and keeps the whole message to search in |
| How far back history goes at each bank. Danske Bank's documentation says up to 25 months | Asks for as much as there is, and says where it begins |
| Whether a payment keeps its mark, day and text between pending and booked | Goes by day and amount for the last days, and lets a complete answer replace what was there |
| Whether every browser saves the key's file under its own name, as Enable Banking's page asks for | If the application's id isn't in the name, the page asks for it |
| Which headers about the person each bank needs | Reads it from the list of banks. If something is missing, sends none |
| Whether a question through an assistant, or a routine that the person has set up there, is an "automated device" in Enable Banking's terms | Does nothing by itself, and fetches an account 4 times in 24 hours at most without the person. The README says that it's unclear, and that the person decides |
| Whether requests from Cloudflare's addresses are treated like others | If they're refused, it stops and says so |
| Whether the names of the control panel's buttons are still the same: they're from its public pages | The pages name them in the control panel's own English |
| How a card's payments come: with the account's, or as an account of their own | Shows each account by itself. Money between own accounts isn't counted twice when the bank gives the other account's number |
| Whether a joint account can be linked by one of its owners | Takes what comes |

## When someone has run the probe with another bank

1. Correct `src/bank/read.ts`, `test/emulator` and these two documents by what it shows. Its text stays out of the project, and nothing here says what the person's account has or lacks.
2. If scheduled payments come only when asked for separately, add that to `src/sync.ts`.

## Cloudflare's free plan

Measured in December 2026 with Cloudflare's own simulator on a computer, not on Cloudflare:

| | Measured | Free plan |
| --- | --- | --- |
| A question or a page, from start to end, with two years of payments | 2 to 5 ms | 10 ms of processor time for the Worker, 30 s for the object |
| Signing, once in 5 minutes at most | about 3 ms (RSA 4096) | the same 30 s |
| Requests to Enable Banking in one run | 40 at most, then it goes on in another | 50 |
| The Worker's size | 1.7 MB, 0.3 MB compressed | 64 MB |
| Sizes of answers with two years of payments | 250 to 2,000 characters, never over 6,000 | |
