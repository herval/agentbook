# agentbook as a phone app

A plan, 2026-12-16. **Steps 2 and 3 are built** (the same day), with an iPhone app in `agentbook-ios`; "As built" at the end says how, and where that differs from the plan. Step 1 (web push), step 4 (the stores) and step 5 (no Tailscale) aren't. Android is planned below.

## The short version

Do it in two moves, and don't rewrite the page.

1. **Push on the Home Screen app agentbook already has.** It's the thing you miss most without an app, and it needs no Apple account, no relay and no store.
2. **An iPhone app that is a thin native shell around your hub's own page**, with the parts a page can't do written natively: pairing, signing, push with Allow and Deny on the lock screen, and the share sheet.

A full native app (every screen in SwiftUI) is the wrong trade today. The page is 73,000 lines of TypeScript and 7,900 of CSS, and 175 commits touched `web/` in the last two weeks. A second copy would be behind by the evening.

| Step | What you get | My working time | What it waits on |
| --- | --- | --- | --- |
| 1. Web push | Needs you and the bell on your lock screen, a count on the icon. iPhone, Android and desktop | Under an hour: what decides and seals a notification is built | You, to add the page to your Home Screen and allow notifications |
| 2. The shell | An iPhone app on your own phone: pair by QR, Face ID signs, opens the page full screen | Built | Merging to main, then installing |
| 3. Native push | Allow, Deny and Reply on the notification, without opening the app | Built | Deploying agentbook-relay with the APNs key |
| 4. The store | TestFlight for others, then the App Store | 2 hours | Apple's review |
| 5. No Tailscale | The app reaches your hub with no VPN | Not estimated: it starts with a spike | Nothing |
| Android | The same app on Android | 1 to 2 hours | A Firebase project |

Steps 2 and 3 took about an hour of my time, against the 5 I'd guessed, so the rest is now guessed from that.

## Where the phone is now

- The page already fits a phone, has a manifest and icons, and installs to the Home Screen (`web/components/InstallApp.tsx`, `docs/phone.md`).
- It sends **no notifications at all**. There's no service worker, no push subscription, and the page's policy forbids workers (`worker-src 'none'`, `server/api/static.ts`).
- The phone needs Tailscale on.

## What breaks if you just wrap the page

Pointing a web view at your hub's address gets you an app that can read and can't act. Four things break, and each has a way through.

### 1. Passkeys don't work in an app's web view

Your machines take commands only signed (`SIGNED_KINDS`, `plugin/shared/signed.ts`), and a passkey belongs to the page's hostname: yours is on `*.ts.net`, and everyone else's is different. iOS lets a web view use passkeys only for domains listed inside the app when it's built, or for an app Apple has approved as a web browser. Neither fits a self-hosted page. Android's web view asks for the same kind of link between app and site.

**The way through: the app holds its own key.** A P-256 key in the Secure Enclave, behind Face ID, enrolled like any passkey of yours, that answers in the form a passkey does.

This needs **no change on your machines**. I ran such a key against the real checks (`signatureRefusal`, `changeRefusal`, `pinOf` in `plugin/cli/signatures.ts`):

| Signed by the app's key | What the machine says |
| --- | --- |
| A message to a thread | accepted |
| An answer to a permission prompt, by a 12-hour key the app's key signed once | accepted |
| A change of keys | accepted |
| The same command with its text changed | refused: "its signature is for something else" |
| Without Face ID | refused: "it was signed without checking it was you" |
| For another page's address | refused: "it was signed on https://evil.example, not on …" |

That test used a software key on this Mac. The Secure Enclave makes the same kind of key and signature, but that's to confirm on a phone.

On the page, all of it goes through one file: `web/lib/passkeys.ts` is the only place that calls the browser's passkey API. In the app, `signWithPasskey` asks the shell to sign instead.

The shell must not sign whatever a page hands it. It answers only the paired hub's own page (its top frame, on its exact address, never an artifact's frame), builds the signed bytes itself from the command, and shows what's being signed for the kinds that can run something.

### 2. Google refuses to sign people in inside an app's web view

It has since 2021 (`disallowed_useragent`). Sending people out to the system browser and back would work, but then Apple asks for a second sign-in option beside Google (guideline 4.8).

**The way through: no sign-in in the app.** You pair it, as littleguys does:

1. On the computer, signed in: Settings, **Add phone**. It shows a QR code with the hub's address and a code good once, for five minutes.
2. The app scans it, makes its key, and sends the code with the key's public half.
3. The computer shows the phone's name and the key's fingerprint. One Touch ID there approves the key for the page and your machines (one `keys.change`, as Settings, Passkeys sends) and signs the phone in.
4. The app keeps its session in the Keychain and puts the cookie in the web view.

There's no account made in the app, so Apple's rules on account sign-in and deletion shouldn't apply either. The phone shows up in Settings with **Remove**, which ends its session and takes its key off your machines.

### 3. Push needs a key that can't ship with agentbook

Apple's push key can send to every app on your team, so it can't be in something people install.

**The way through: agentbook-relay sends it.** It already knows accounts and machines, and machines already sign their calls to it. What's added is a small table of phones and one endpoint. The hub encrypts each message to the phone, and a small extension in the app decrypts it, so neither the relay nor Apple reads it. littleguys has all of this working (`littleguys-relay/PROTOCOL.md`, `MacPush.swift`, the notification extension), and the Apple side is the same team.

Step 1 needs none of this. With web push, the hub talks to Apple's and Google's push servers itself, and the message is encrypted to the browser by the standard.

### 4. App Review turns away repackaged websites

Guideline 4.2 says an app should be more than "a repackaged website". This is the one real risk to a public listing, and I can't rule it out. It doesn't touch your own phone, and TestFlight for outside testers gets a lighter review first.

What argues for it: pairing, the key in the Secure Enclave, push with actions, the share sheet and a Live Activity are all things the page can't do. It also needs a demo that works with no hub, which littleguys has and agentbook can make from `test/demo.ts`. If Apple still says no, the answer is to make the two screens you use most native (the Inbox and a thread), not the whole app.

littleguys 1.0 went to review on December 14, and was still waiting at the last check. Its verdict tells us how Apple takes a companion app for self-hosted agents, though its screens are native, so it doesn't test 4.2.

## Step by step

### Step 1: web push (this repo)

- **Subscribing.** Settings gets a Notifications switch. On an iPhone it works only from the Home Screen app, after a tap. `POST /api/push/subscriptions` keeps the subscription against the person's session, and signing out removes it.
- **Sending.** `server/push.ts` makes a VAPID key once per hub, sealed with the server's secret key like a connector's, and encrypts with `node:crypto`. No package needed.
- **What it says.** Exactly what the page already decides is worth telling: a question or a permission prompt, a thread that needs you, and the bell's news (`server/news.ts`, `addedFor`). Nothing when you have that thread open, and one notification per thread, replaced rather than stacked.
- **The message.** The format iOS 18.4 reads with no service worker, which also carries the count on the icon. Chrome and Android need a small service worker for the same message, so `worker-src` becomes `'self'`. It only shows notifications: no caching, so the page never goes stale.
- **Tests.** A fake push server that decrypts what it gets, as the other integrations have fakes.

Done when: an agent asks you something with your phone locked, and a tap opens that thread.

### Step 2: the shell (a new repo, `agentbook-ios`)

- **Why its own shell, not Capacitor.** Capacitor can load a page from a server, but its docs say that setting is "not intended for use in production". The shell is small, and the Swift around it exists in littleguys-ios.
- **Why load the hub's page, not a copy inside the app.** The page and the server are built together and have no versioned API between them. Loading from the hub means an update to agentbook is an update to the app. The only contract to keep is the bridge: `sign`, `share`, `badge`, `openLink`, and a version.
- **Native:** pairing with the camera, hubs (more than one, switch between them), the key, "Can't reach brick" with a button for Tailscale, links opening in Safari, downloads and file previews, the share extension (send a picture or a link to a thread or a new one).
- **In this repo:** the pairing route and its screen, the bridge in `web/lib/passkeys.ts`, safe areas at the screen's edges (`viewport-fit=cover` isn't set today), the install banner hidden in the app, and a check of the 94 links and 9 `window.open` calls that expect a new tab.

Done when: from your phone on cellular, you start a thread, approve a command with Face ID, and stop it.

### Step 3: native push

- The phone table, `POST /push` and the APNs client in agentbook-relay; the same triggers as step 1, sent through it.
- **Allow, Deny and Reply on the notification.** The app's key signs a 12-hour key once, which the machines already take, so an answer from the lock screen needs the phone unlocked but not the app opened. After 12 hours the button opens the app for Face ID.
- **One hub sends.** Both of your hubs have every thread, so both would push. The hub the phone is paired with sends; if it's off, the acting primary does (design/primary-hub.md).
- A Live Activity for a turn in progress, if the rest goes well.

### Step 4: TestFlight and the store

- Reuse littleguys' release pipeline, review notes and privacy manifest. The demo hub is the new part.
- The privacy label is the same: a device ID, for notifications.

### Step 5: no Tailscale

Your machines already reach each other over iroh through agentbook-relay, and iroh has Swift bindings. The app would be one more key on your account, and would hand the web view a local address that tunnels to the hub. Two things to settle in a spike first:

- A hub serves only `/api/cli/` over iroh, on purpose (`overIroh`, `server/main.ts`). Serving the page there is a change to what a linked key can reach, so it needs its own rule for phones.
- The relay would carry your traffic when the phone can't reach the hub directly. It runs on one small Fly machine today.

This step matters more for other people than for you. Setting up Tailscale is most of `docs/phone.md`.

## Android

The same shell, in Kotlin, in a repo of its own (`agentbook-android`). **The hub needs no change**: pairing, signing in, the bridge and the notifications were built for both, and it already takes `platform: "android"` and `provider: "fcm"`. Only agentbook-relay has something to add.

### What carries over as it is

- **The hub's page**, with `window.agentbookShell` (`web/lib/shell.ts`). Android's web view refuses passkeys on a self-hosted address for the same reason as iPhone's: the app and the site have to name each other. So the phone's own key signs there too.
- **Pairing**: the QR code, the number on both screens, your yes on the computer.
- **What's signed, and how it's checked.** The Kotlin core is a port of `AgentbookKit` (1,000 lines of Swift), held to the same `hub.json` fixtures and to agentbook's own gate by `check-hub.ts`.
- **The sealed notification**: the same format, opened with the phone's key.

### What's different

| | iPhone, as built | Android |
| --- | --- | --- |
| The key | Secure Enclave, Face ID or the passcode | Android Keystore (StrongBox where there is one), fingerprint, face or the PIN, through BiometricPrompt. A P-256 key and an ES256 signature either way |
| Only the hub's page can ask | Checked in the app: the top frame, the hub's address | Also by the web view itself: `addWebMessageListener` takes the one address it listens to |
| Two hubs' cookies apart | A data store for each hub | A web view profile for each hub (androidx.webkit 1.9) |
| Opening a notification | An extension that iOS runs, with its own limits | The app's own messaging service, from a data message. No extension, and its buttons are made as it's shown, so any set of options works |
| Taking one down | A quiet push, which iOS may hold back | The same data message, more dependable |
| Share sheet | An extension with its own screen | An activity of the app |
| Files and downloads | WebKit does most of it | The file picker and downloads are the app's to write |

Android 11 is the oldest to support: before it, a key can't take a fingerprint or the PIN in one prompt. littleguys supports Android 10, so that's one version fewer.

### The relay

`POST /push` answers `unsupported_provider` for `fcm` today. It needs Google's push service: a Firebase project, its service account in Fly's secrets, and a client like the one for Apple (`src/apns.ts`). Data messages at high priority, so a sleeping phone wakes. The app asks Google only for a push address; nothing else of Firebase goes in.

### In order

1. The core in Kotlin, against the same fixtures and the same gate.
2. The shell: pairing, the key, the page, out of reach, hubs, downloads.
3. Google's push in the relay, then notifications with Allow, Deny and Reply.
4. Sharing to a thread.
5. The same UI test, against the same demo hub, in an emulator. The Android SDK is on hervalm5 (littleguys uses it); this Mac has none.

About 1 to 2 hours of my time, going by the iPhone app.

### Getting it onto phones

- **Yours**: a signed APK, installed directly. No store.
- **Other people's**: the same APK from a GitHub release, or Google Play. If your Play account is a personal one made after November 13, 2023, Play first wants a closed test with 12 people for 14 days in a row. That's the one long wait here.

### Until then

Agentbook on an Android Home Screen already signs, as it runs in Chrome. Step 1 would give it notifications, with no Firebase and no app.

### What only you can do

Make the Firebase project (or say I may, in your Google account), and say which kind of Play account you have.

## What only you can do

- Step 1: on your phone, open agentbook from the Home Screen, turn Notifications on.
- Step 2: merge to main, install the app, and add the phone in Settings.
- Step 3: put the APNs key in agentbook-relay's secrets on Fly, and deploy.
- Step 4: App Store Connect's own forms, as with littleguys.

It adds no new bill I know of: the Apple team is already paid, and the relay is already running.

## As built (2026-12-16)

Steps 2 and 3, in three repos:

| Where | What |
| --- | --- |
| agentbook: `server/api/phones.ts` | Pairing, signing in with the phone's key, the list, Remove |
| agentbook: `server/phone-push.ts`, `server/api/phone-notes.ts` | What should be up on a person's phones, sent once, and taken back once it's seen to |
| agentbook: `web/lib/shell.ts`, `web/components/people/Phones.tsx`, `web/lib/qr.ts` | What the page asks the app, Settings → Phones, and the QR code |
| agentbook-relay: `src/push.ts`, `src/apns.ts` | `POST /push`, from linked machines only |
| agentbook-ios | The app: a thousand lines of core (`AgentbookKit`), a thousand of screens, the notification and share extensions |

What differs from the plan:

- **The relay keeps no table of phones.** The plan had one. A hub already has its phones' push addresses, and says the address with each notification, so the relay stores nothing new.
- **At your desk, your phone waits 30 seconds.** If you clicked or typed in a browser in the last 2 minutes, a notification holds for 30 seconds, and doesn't go if you saw to it meanwhile.
- **Sharing goes to a thread you have**, not a new one.
- **Another hub while one is off** (2026-12-31): a phone paired with several hubs goes on at the next one that answers, and back to your primary (`Standby.swift` in agentbook-ios, `GET /api/phones/hubs` here). It's paired with each by its own code.
- **Not built:** the other hub sending notifications while the one in use is off and the app is closed, and a Live Activity.
- **The sign-in stays 30 days**, and Face ID renews it.

Two things the Simulator can't show, so they're for a real phone: a key the Secure Enclave guards with Face ID (the Simulator's doesn't), and the extension opening a notification (its pushes skip extensions; the app opening one itself is tested, and shares the code).

## What I haven't checked

- Apple's own pages on passkeys in web views didn't load for me. What's above comes from its engineers' answers on the developer forums and WebKit's bug tracker, and they disagree on which browser entitlement it takes. The plan doesn't depend on it, since the app uses its own key.
- Apple's guidelines 4.2 and 4.8 are from a summary of the page, not read line by line.
- Nothing has run on a phone yet, only in the Simulator.
- Nothing has gone through Apple's push service: the relay's client is littleguys', which does.

## Sources

- [Meet Declarative Web Push](https://webkit.org/blog/16535/meet-declarative-web-push/) and [Web Push for Web Apps on iOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/), WebKit
- [Passkeys in a web view](https://developer.apple.com/forums/thread/774904) and [the browser entitlement](https://developer.apple.com/forums/thread/837755), Apple Developer Forums; [WebKit bug 250912](https://bugs.webkit.org/show_bug.cgi?id=250912)
- [Google blocks sign-in in embedded web views](https://developers.googleblog.com/2021/06/upcoming-security-changes-to-googles-oauth-2.0-authorization-endpoint.html)
- [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- [Capacitor's config](https://capacitorjs.com/docs/config)
- [Passkeys in Android's WebView](https://developer.android.com/identity/sign-in/credential-manager-webview)
- [iroh for Swift](https://docs.iroh.computer/languages/swift)
- [Web view profiles](https://developer.android.com/reference/androidx/webkit/ProfileStore) and [messages from one address](https://developer.android.com/reference/androidx/webkit/WebViewCompat), Android
- [Fingerprint or PIN for a key](https://developer.android.com/training/sign-in/biometric-auth), Android
- [High-priority messages](https://firebase.google.com/docs/cloud-messaging/android-message-priority), Firebase
- [Play's closed test rule](https://support.google.com/googleplay/android-developer/answer/14151465)
