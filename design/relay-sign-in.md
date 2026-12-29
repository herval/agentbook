# Sign in with Apple, or with email and a password

A proposal of 2026-12-29, built the same day but for Apple, which waits for a check only herval can do (at the end). Most of the work is in `../agentbook-relay`, from `bda5ebe`; agentbook itself stopped saying "Google". **As built**, at the end, says where the code differs.

The relay already has what this needs underneath: an account can have several sign-ins (`identities`), a signed-in person can add one (`POST /signins/add`), and each verified email is kept as a keyed hash (`emails`, there for invites). What's missing is the rule that one email means one account, Apple, and email with a password.

## The rule

**A sign-in the relay hasn't seen never joins an account, or makes a second one, because its email matches.** The person signs in the way they already do, then adds the new one from **Machines → Sign-in methods**.

| Who | What happens |
|-|-|
| Someone whose sign-in is already on an account | They're in, as today. The email isn't looked at |
| Ada has Google, and tries Apple with the same email | Nothing is made or added. The page says "ada@example.com signs in with Google", and its button carries on with what she was doing |
| Ada has Google, and tries email and password | The page asks for a code, as for anyone. The email she gets has no code: it says she signs in with Google |
| Ada is signed in and presses **Add Apple** | Added, whatever email Apple gives, unless that email or that Apple sign-in is on another account |
| A new email, on the relay (`agentbook login`, an invite) | "New to agentbook?", with **Create account** and **I have an account** |
| A new email, from an agentbook's page | "No account yet", and nothing is made. That page only takes its machine's account, so a new one could never get in |
| Google gives an address to someone else (a Workspace that reuses one) | Same provider, new id: that's a new person. The old account keeps its Google sign-in and loses the address |

**Why "New to agentbook?" is needed.** Apple lets people hide their email, and then no comparison can find their account. The relay has also only kept hashes since 21 December, so it can't match anyone who hasn't signed in there since. Today either one gets a second, empty account without a word, and the next machine they link goes on it. Apple [recommends asking](https://developer.apple.com/documentation/signinwithapple/authenticating-users-with-sign-in-with-apple). It's one more press, once per account.

The buttons also mark the way this browser signed in last (**Last used**, a cookie with the provider's id), so people pick the right one to begin with.

**In the code.** `callback` in `src/relay.ts` splits in two: the provider says who it is, then one `arrive(request, pending, identity)` applies the rule for every provider. `Directory.accountFor` makes an account on sight today; it becomes `accountOf(sub)`, which only looks, and `makeAccount(sub, emailHash)`, which checks the email and inserts in one transaction, so two sign-ins at once can't both make one. `addIdentity` gets the same check. Tailscale doesn't say its emails are verified, so one can stop a new account and never adds anything.

## Apple

A `Provider` like Google's in `src/providers.ts`, with `sub` = `apple:<Apple's id>`. Four things differ:

1. **Apple answers with a POST.** Asking for the email makes `response_mode=form_post` [mandatory](https://developer.apple.com/documentation/signinwithapplerestapi/request-an-authorization-to-the-sign-in-with-apple-server.). The POST comes from Apple's site, so browsers leave out the relay's `SameSite=Lax` cookie, which holds the sign-in. So `POST /callback/apple` does nothing but answer 303 to `GET /callback/apple?code&state`, and that one has the cookie. I tried this in Chromium 145, WebKit 26 and Firefox 146, at once and after 130 seconds: the cookie is missing on the POST and there on the GET, every time. The cookie stays Lax.
2. **The name comes once**, in that first POST, and never in the token. It rides to the GET in a sealed cookie. The relay doesn't store names, so it goes on in the relay's 12-hour session, and the page's first sign-in, moments after `agentbook login`, takes it from there.
3. **The client secret is a JWT** signed ES256 with a `.p8` key. The relay signs one per exchange, good for 5 minutes, as `src/apns.ts` does for push.
4. **No PKCE.** Apple doesn't list it. State, nonce and the client secret remain. Apple's tokens are dropped after the exchange.

Settings: `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`. Half set, Apple is left out and the log says why. Apple refuses `localhost`, so local runs and tests use a fake Apple, as they do a fake Google. The button carries Apple's logo and is [no smaller than the others](https://developer.apple.com/design/human-interface-guidelines/sign-in-with-apple).

## Email and password

`src/email.ts`, with `sub` = `email:<a UUID>`, never the address. The relay's pages have no scripts, and these don't either. Their forms allow the asking page's origin in `form-action`, as the consent page does, since the last one can end there. The relay's field style covers only `text` and `url` inputs, so it gains `email` and `password`.

- **Sign in:** email and password.
- **Create account or reset password** is one link, because both prove the address first: type the email, get a 6-digit code, choose a password. A code rather than a link, since mail scanners open links, and a code keeps the sign-in in the tab that started it.
- **A new browser needs a code too**, after the right password. An account can add machines that receive your work, so a leaked password alone shouldn't open one. The browser is then remembered for 400 days, until the password changes.
- **Nobody learns who has an account.** The page says the same for every address, takes as long for an unknown one, and only the email differs.

| | |
|-|-|
| Password | 10 to 200 characters, no rules about which. Refused if [Have I Been Pwned](https://haveibeenpwned.com/API/v3#PwnedPasswords) has it (the first 5 characters of its SHA-1 are sent; skipped after 2 seconds) |
| Kept as | scrypt, N=2^15, r=8, p=3, one of [OWASP's settings](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). 32 MB and 283 ms on this Mac; not measured on Fly's shared CPU. Two at a time, as the machine has 512 MB |
| Code | 10 minutes, 5 tries, only the newest works |
| Wrong passwords | 10 per address and 30 per IP in 15 minutes. A remembered browser has its own count, so a stranger can't lock you out |
| Codes sent | 1 a minute and 5 an hour per address, 20 an hour per IP, and a daily cap for the relay |

On when `RESEND_API_KEY` and a new `RELAY_EMAIL_KEY` are set. **That key is needed because of a flaw in place today:** the hash key is derived from the signing key, so changing the signing key orphans every hash. For invites that's a lost invite; with passwords it would lock everyone out. Lookups try the new key and then the derived one; writes use the new one, so nothing has to be migrated.

## What the relay would store

Its CLAUDE.md says to ask before storing anything more. This adds two tables (schema 5), and still no email address:

```sql
create table passwords (sub text primary key references identities (sub) on delete cascade,
  email text not null unique,  -- the address's keyed hash
  hash text not null, changed text not null);
create table codes (id text primary key, email text not null, code text not null,  -- both hashed
  tries integer not null default 0, created text not null, expires text not null);
```

The relay's README and agentbook's `docs/people-and-privacy.md` say there are no passwords, and the relay's `/privacy` lists what's stored. All three change.

## Sign-in methods

The box on the relay's Machines page lists each method, with **Add** or **Remove**, and **Change password**. The last one can't be removed. Relay sessions aren't stored, so each now checks that its sign-in is still on the account and its password hasn't changed since: removing a method or resetting a password ends its relay sessions at once. Your agentbook's own sign-ins go on for up to 30 days, as they do now.

| Someone holding | Can | Can't |
|-|-|-|
| your mailbox | set a new password and sign in as you, if your account has email sign-in | get into an account that has only Google or Apple |
| your password | have a code sent to your mailbox | sign in from a new browser without that code |
| a copy of the relay's database | try to guess passwords | tell whose they are, without `RELAY_EMAIL_KEY` |

## agentbook's side

This ships first. Pages always ask the relay for Google (`server/api/signin.ts`), so an Apple-only person could add a machine and then not sign in to its page.

- `/api/auth/relay/start` stops naming a provider, and the page's button says **Sign in**. The relay shows the choices, so the page never has a list to keep up to date. With Google alone, the relay goes straight there, as now.
- For an agentbook that hasn't updated, the relay shows its choices despite `provider=google` when this browser last signed in another way.
- `usernameFor` (`server/accounts.ts`) names people from their email. A hidden one would make someone `ep9ks2tnph`, so with Apple's `is_private_email` (a new claim, `email_private`) the name goes first.
- The word Google comes out of `web/views/auth/SignIn.tsx`, `plugin/cli/first-run.ts`, `plugin/cli/commands.ts`, `web/privacy.html`, the docs and useagentbook.com.

## Order

1. **agentbook:** one Sign in button. Nothing changes for anyone while the relay has Google alone.
2. **The relay's rule:** `arrive`, "New to agentbook?", Last used, Remove. Useful with Google alone.
3. **Apple.**
4. **Email and password**, which is the larger half: four pages, two emails, two tables, the limits.

3 and 4 don't depend on each other.

**Tests**, in the relay's `node:test` suite: each row of the first table, for each pair of providers; a fake Apple that posts its answer; two first sign-ins at once; the same page and the same work for a known and an unknown address; tries counted across a restart; a changed signing key with `RELAY_EMAIL_KEY` set. The 303 goes in `test/browser`, in Chromium and WebKit.

## What only you can do

- **Check that Apple allows this, before step 3.** Its [setup guide](https://developer.apple.com/documentation/signinwithapple/configuring-your-environment-for-sign-in-with-apple) says a website needs "an existing app in the App Store that uses Sign in with Apple", and agentbook's isn't in the store. Developers report that an App ID alone works. In the developer portal, turn on Sign in with Apple for `com.useagentbook.app`, make a Services ID with the return URLs `https://relay.useagentbook.com/callback/apple` and `https://agentbook-relay.fly.dev/callback/apple`, and make a key apart from the push one. One real sign-in then settles whether it works, though not whether Apple would enforce the sentence later.
- **Look at your Resend plan.** The free one stops at [100 emails a day](https://resend.com/pricing), shared with invites, so a stranger asking for codes could use them up. Pro is $20 a month.
- **OK the two tables**, above.

## As built

- **Remove** isn't offered for the method you signed in with, nor for the last one. To remove Google, you first sign in another way, which shows that way works.
- **Only the newest code works** is per browser: a stranger who asks for a code to your address doesn't end yours.
- **Codes have 8 digits**, not 6. Anyone can keep asking for codes to your address, and at 80 a day with 5 tries each, six digits would be guessed one day in 2,500. With eight, that's one in 250,000.
- **Remembered browsers go first** in the password queue, with places strangers can't fill, so a flood of guesses doesn't keep you out.
- **The daily cap** is 80 codes (`RELAY_CODES_PER_DAY`), which leaves 20 of Resend's free 100 emails for invites.
- **Adding a method** whose address is on another account is refused (409), as its sign-in would be.
- **`email_private`** is read by agentbook already. The relay sends it once Apple is there.

## Not now

- Merging two accounts that both have machines. The relay refuses, as today.
- Apple's notices that someone deleted their Apple Account. Their sign-in just stops coming.
- GitHub. After step 2 it's one more `Provider`.
