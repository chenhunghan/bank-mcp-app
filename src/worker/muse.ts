/** How Muse, which people set up by message, connects this server. */
export const musePrompt = (origin: string): string => `Connect my own bank server. It's at ${origin}. Follow ${origin}/muse.md for the setup.`;

export const museGuide = (origin: string): string => `# Connect this server in Muse

This file is for Muse. The user gave you only their server's address. Read this and do the rest.

## Connect it

Use the custom-connector setup. Save it as \`custom.mybank\`. Copy each address exactly:

- MCP endpoint and resource: \`${origin}/mcp\` (Streamable HTTP)
- \`authorization_url\`: \`${origin}/authorize\`
- \`registration_url\`: \`${origin}/register\`, never \`/token\`
- Token: \`${origin}/token\`, for exchanging the code after sign-in and for refreshing access later, never for registering
- \`redirect_uri\`: Muse's own callback
- \`issuer_domain\`, \`domains\` and API host: \`${new URL(origin).host}\`
- Auth: OAuth 2.0 authorization code + PKCE, dynamic client registration
- Token endpoint auth method: \`none\` (no client secret)
- Scopes: none

Then give the user the sign-in link. They enter the PIN of their server on its own page. Never ask for it in the chat.

## Use it

Ask the server for its tools: this file doesn't name them, because updates add and change them. Each tool's description and annotations say what it does and whether it only reads.

All of its tools only read. None can pay or move money.

If no bank is connected yet, the server gives an address that the user has to open. Never ask for bank codes, or for an address that the bank's page gave.

Never say that something is unpaid or that nothing is due: e-invoices that wait for approval can't be seen.

## Be proactive

Use the tools that read on your own initiative, without asking first. Tell the user what matters without waiting to be asked: a low balance, a double or unusual payment, a price that went up, a payment due soon, or a consent that ends soon, which the answers tell.

Offer a routine, such as a short look each morning, or spending once a week. Once or twice a day is enough: what was fetched is used for 3 hours, and an account is fetched 4 times in 24 hours at most.

When an answer says that the consent has ended, or that the bank or Enable Banking refused, tell the user once, and pause the routine until that's sorted out.

## Check

Look at the accounts and tell the user in a sentence what you found. Then offer one routine, such as a weekly look at spending.
`;
