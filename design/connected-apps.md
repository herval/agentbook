# Connected apps: Claude and ChatGPT control your agentbook

claude.ai and ChatGPT can add an MCP server by its address. This makes your agentbook one: you press Add, give the app the address, sign in on your own page, and your passkey connects it. From then on, "what needs me?" in Claude is answered from your agentbook.

Four steps (planned 2026-12-19). **Steps 1 and 2 are built:** the program apart, its address, OAuth, one tool that reads, and the screens. The real Claude hasn't connected yet.

| Step | What it adds |
| --- | --- |
| **1** | The app server, Funnel on port 443, OAuth, `needs_you`. Tested with stand-ins for Claude, ChatGPT and Tailscale |
| **2** | Settings, Connected apps, and the page an app's sign-in goes to (`#/connect/<id>`). Tested in a real browser, with the same stand-ins. Then the real Claude |
| **3** | The other tools that read, then the ones that do things, behind the app's Control switch |
| **4** | The real ChatGPT, and the user docs |

Bots (Grok Bot, Muse) stay as they are: they're agents of their own, with a key, at their own address ([bots.md](bots.md)). An app here acts as you.

## The pieces

- **The app server**, `plugin/appserver/`: the one program that answers on the address. It's started as the bot server is, and shares its code for that (`plugin/apart/`): under Node's permission model, with no child processes, no code from strings and nothing in its environment, reading only its own code and its folder. It listens on `127.0.0.1:4312`. It decides nothing. Each sign-in, token and call goes to the page as a line of JSON.
- **The page**, `server/connected-apps.ts`: the OAuth 2.1 authorization server. It checks everything the app server checked again, as that one is on the internet. Its routes are in `server/api/connected-apps.ts`, its tables in `server/storage/connected-apps.ts`, and the tools in `server/connected-apps-tools.ts`, which ask the page's own routes as you (`askRoute`).
- **The screens**: `web/components/people/ConnectedApps.tsx` (the card in Settings) and `web/views/auth/ConnectApp.tsx` (the page a sign-in goes to).
- **agentbook-cli** starts the app server and runs the `tailscale` command, as nothing under `server/` runs anything. It hands the page both, and the passkeys this machine keeps, if any (`plugin/shared/connected-apps/process.ts`). A page running without agentbook-cli connects no apps.

## The screens

**Settings, Connected apps.** Add opens sign-in, and the card shows three things until that closes: Connect, beside Claude; the address, to copy into any other app; and the time left. Connect opens Claude's own form with the name and address filled in (`https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=…&connectorUrl=…`, from [Anthropic's docs](https://claude.com/docs/connectors/building/directory-vs-custom)). Close closes sign-in. The card asks the page again every two seconds while sign-in is open, as the app connects from another tab or device.

Each app is a row, with when it called last, or Cut off. Its panel has when it connected, its last 200 calls, and Remove. When something is wrong with an address an app uses, the card says so.

**The page a sign-in goes to** has nothing else on it. It's drawn before the rest of agentbook loads.

| What the server says | What the page shows |
| --- | --- |
| You have a passkey that counts (`passkey`) | Which app asks, what it will read, and Connect, which takes your passkey |
| You have none, and this machine keeps none | Make a passkey, then Connect |
| This machine keeps passkeys, none of them yours (`kept`) | A link to Settings, Passkeys |
| They sign on another address of the page (`origin`) | A link to the same sign-in there, or, where that's this machine's localhost and the browser is elsewhere, which address to open on which machine |
| Sign-in closed, or this sign-in was answered already (404) | Which, and a link to Connected apps |

Connecting never changes what a machine takes: "Set up signing" (a machine that runs only what you sign) stays in Settings, as it refuses routines and agents' messages you haven't signed.
The X turns the app down, and the app hears so. The page says to connect only if you just added agentbook to that app, as someone else can send you a sign-in they began.

The switch for Control is in both places, and shows once there's a tool that does more than read (`controls`, from the tools' `readOnlyHint`).

## What the app server answers

| | |
| --- | --- |
| `GET /.well-known/oauth-protected-resource` (and `/mcp` after it) | where to sign in (RFC 9728) |
| `GET /.well-known/oauth-authorization-server` | how (RFC 8414) |
| `GET /authorize` | an app's sign-in, while that's open |
| `POST /token` | a code, or a refresh token, for new tokens |
| `POST /mcp` | the MCP server, answering as plain JSON |

Anything else is a 404. With sign-in closed and nothing connected, so are these: a stranger learns nothing. With an app connected, the two documents and `/token` answer though sign-in is closed, because that app needs them to get its next token.

The addresses in the documents come from the address Tailscale opened, never from the request's `Host`. A browser sends your page's cookie to every port of one name, so it comes to the app server too, which never looks at it.

## Signing in

1. You press Add. The app server starts, its address opens on port 443, and sign-in is open for ten minutes.
2. You give the app the address. It finds `/authorize` from that alone, and sends your browser there.
3. The app server reads the app's document about itself (its `client_id` is the document's address: CIMD). Only documents under `/oauth/` on claude.ai and chatgpt.com count, so there's no registering, and only an address in the document, on the app's own host, is ever sent back to.
4. Your browser goes to your own agentbook, where you're signed in. It shows which app asks, by agentbook's name for it, not the document's.
5. Your passkey signs which app, which request, and whether it may do more than read. Where this machine keeps passkeys (its gate.json), it has to be one of those, signed on the page the machine keeps them for. Where it keeps none, one on your list, signed on the page's own address (`AGENTBOOK_SERVER_URL`, with 127.0.0.1 as localhost, where a browser has passkeys). Without one, no app connects. Your browser goes back to the app with a code.
6. The app trades the code for its tokens. Sign-in closes: one app for each time you press Add.

Your list is enough because it changes only with a passkey on it. With none on it yet, a session alone puts the first one there, and connects an app with it: as a session alone has a machine that keeps none take the passkeys on your list, asking for those instead would stop nobody. Never the page a request says it's from: the apps' address has the page's host name, so a passkey signs there too.

The approval used to need a passkey this machine keeps, from before your list was protected (2026-12-20). A second agent's review of step 2 found what that cost: having the machine keep them turned it into one that runs only what you sign, which stops your routines and agents' messages to its threads until you sign each.

Claude Code's client goes back to `http://localhost`, which any program on the machine can listen on, so it's refused for now.

## Tokens

| | Lasts | Used again |
| --- | --- | --- |
| Code | a minute | the app that got in with it is cut off |
| Access token | an hour | as often as the app calls |
| Refresh token | 60 days without use | for a minute after, it counts again, as the app may not have heard the answer. Later, someone has a copy, and the app is cut off |

An app gets at most 10 new tokens a minute. Closing sign-in drops a code nobody traded yet.

Each is 32 random bytes; the database has only their SHA-256. PKCE (S256) is required, `resource` must be this address, and every answer to a sign-in has `iss` (RFC 9207), which ChatGPT checks. A wrong verifier burns the code.

Taking an app off, or cutting it off, deletes its tokens at once. The app server is told the hashes of the access tokens that are good, and the page checks each call again.

A wrong access token is always a 401, at once, however many come: that's what an app gets its next token on, so strangers' wrong tokens may not change the answer.

## The address

`plugin/cli/public-address.ts`, as for bots: only a port with nothing on it, only its own route ever taken off, never `reset`, and read back after. Claude calls port 443 and no other, so this takes 443 or nothing. With something else there, Add says what has it and changes nothing.

The address opens only once the app server has its port, and goes when the last app does, when sign-in closes with nothing connected, and after three failed starts (another program has the port). The app server stops after it.

That it's being opened is kept before Tailscale is asked, so a stop in the middle of Add is put right at the next start. After `AGENTBOOK_APPS_PORT` changes, the page says the address leads to the old port, and Add moves it.

While agentbook is stopped the address leads to a closed port, as the bots' does ([bots.md](bots.md), "The port").

## What's left to know

- **Someone who takes over the app server has your session.** The address has your page's host name, and a browser sends a host's cookies to every port, so your page's cookie reaches the app server when you sign an app in. That program never looks at it, and it can't read files or start anything, but one taken over could, and use the page as you. Your passkey still stands between it and connecting an app, or having a machine that keeps your passkeys run anything. What ends this is an address with a name of its own (the relay's, or a Tailscale name apart).
- **While sign-in is open, a stranger can learn your page's private address**, as that's where a sign-in is sent. They can't open it.
- **Someone can send you a sign-in they began.** If you connect it, only the app's own check (that the browser coming back is the one that left) keeps your agentbook off their account. So connect an app only when you just began it yourself, as the page says.

## What a review found

A second agent tried to break step 1 (2026-12-19) and found nine things, each with a check now in `test/connected-apps.ts` or `test/app-server.ts`: a passkey added with a stolen session connected an app; a passkey's signature made on the apps' address counted; strangers' wrong tokens kept an app from renewing its own; a code outlived Close, and one Add let two apps in; Add couldn't move the address to another port; a stop in the middle of Add left the address on; one refresh token could fill the database; the app server could fill agentbook-cli's memory with a line that never ended; and Close during Add was ignored. The bot server shares the fix for that line.

## Settings for a trial or a test

`AGENTBOOK_APPS_PORT` (4312), and, in milliseconds, `AGENTBOOK_APPS_SIGNIN_MS`, `AGENTBOOK_APPS_ACCESS_MS`, `AGENTBOOK_APPS_REFRESH_MS` and `AGENTBOOK_APPS_GRACE_MS`. `AGENTBOOK_APPS_STANDINS`, a JSON object, says where a host's client documents are fetched from in a test (`{"claude.ai": "http://127.0.0.1:…"}`); what they must say stays the same.

Tests: `test/app-server.ts` (the program alone), `test/connected-apps.ts` (a whole agentbook) and `test/connected-apps-ui.ts` (the screens, in a real browser). `test/fake-oauth-app.ts` signs in as Claude and ChatGPT do.
