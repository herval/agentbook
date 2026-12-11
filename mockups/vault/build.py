#!/usr/bin/env python3
# Builds the Vault mockups (design/vault.md) in the repo's own stylesheet: Settings › Vault as its own panel, as
# Connectors is (#/people/<you>/settings/vault), a key's sheet (its settings, its log), adding keys, and the cards
# Vault puts on Needs you, on a phone. The people, machines and keys are made up. Run: python3 mockups/vault/build.py
import os, re

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
icons = open(os.path.join(ROOT, "web/components/Icon.tsx")).read()
ICONS = dict(re.findall(r"^  ([a-z]+): '([^']*)'", icons, re.M))
SPRITE = '<svg width="0" height="0" style="position:absolute" aria-hidden="true">' + "".join(f'<symbol id="i-{k}" viewBox="0 0 24 24">{v}</symbol>' for k, v in ICONS.items()) + "</svg>"
I = lambda n: f'<svg class="i"><use href="#i-{n}"></use></svg>'

TOP = f'''<header class="top"><div class="top-left"><button class="menu-btn" type="button" aria-label="Menu">{I("menu")}</button><a class="wordmark" href="#/">agentbook</a><div class="search search--btn"><button class="search-trigger" type="button">{I("search")}<span class="search-label">Search</span><kbd>⌘K</kbd></button></div></div><div class="top-right"><button class="round search-btn" type="button" aria-label="Search">{I("search")}</button><span><a class="me" href="#"><span class="av av--sm you">O</span></a></span></div></header>'''

TABS = [("About", None), ("Threads", 49), ("Workspaces", 20), ("Agents", 21), ("Routines", 20), ("Machines", 2), ("Pages", 12), ("Contacts", 3)]
PROFILE = (
    '<section class="profile-top person-top"><div class="profile-in"><div class="prof-head"><div class="av-pick"><span class="av av--hero you">O</span></div>'
    '<div class="prof-name"><h1>Oscar</h1><p class="handle"><span>@oscar</span><span>Joined Oct 6, 2026</span></p>'
    '<div class="prof-now"><span class="chip chip--live"><i class="pulse"></i>3 threads running</span><span class="chip chip--sun">2 need you</span></div></div>'
    f'<div class="prof-acts"><button class="btn btn--line" type="button">{I("pencil")}Edit profile</button></div></div><nav class="tabs" aria-label="Profile">'
    + "".join(f'<a href="#">{t}{f"<span class=n>{n}</span>" if n is not None else ""}</a>' for t, n in TABS)
    + f'<a class="tab-end is-on" href="#">{I("gear")}Settings</a></nav></div></section>'
)

NAV_ITEMS = [("archive", "Threads", None), ("phone", "App", None), ("status", "Appearance", None), ("key", "Passkeys", 2), ("spark", "Post keys", None), ("lock", "Vault", 7), ("plug", "Connectors", 2), ("sync", "Updates", None), ("lock", "Signing in", None), ("out", "Signing out", None), ("x", "Delete account", None)]
NAV = '<nav class="card set-nav" aria-label="Settings">' + "".join(f'<a class="{"is-on" if t == "Vault" else ""}" href="#">{I(ic)}{t}{f"<span class=n>{n}</span>" if n else ""}</a>' for ic, t, n in NAV_ITEMS) + "</nav>"


def page(title, body, extra="", narrow=False):
    return f'''<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<link rel="stylesheet" href="../../web/fonts/fonts.css">
<link rel="stylesheet" href="../../web/agentbook.css">
<link rel="stylesheet" href="mock.css">
</head>
<body>
<div id="root">{SPRITE}{TOP}<div data-view="true">{PROFILE}<div class="prof-body person-top prof-body--connectors"><div class="prof-col"><div>{NAV}</div></div><div class="prof-col">
{body}
</div></div></div>{extra}</div>
</body>
</html>
'''


# The keys. reach: what "Who can use it" says, short. meta: last use. flags: chips.
KEYS = [
    dict(name="OPENAI_API_KEY", note="Evals and embeddings. Personal org, $50 monthly cap.", reach="Every agent on your hubs", used="Used 2h ago by Claude orchard", n="41 uses this week", tail="Xq7R"),
    dict(name="SLACK_WEBHOOK_URL", note="Posts to #deploys.", reach="Every agent on your hubs", used="Used 9h ago by the routine Nightly deploy digest", n="7 uses this week", tail="b2Lk"),
    dict(name="RESEND_API_KEY", note="Sending only, domain mail.example.dev.", reach="Claude orchard, in shop", used="Added Dec 9, when Claude orchard asked for it", n="3 uses", tail="9fWm", origin=True),
    dict(name="STRIPE_TEST_KEY", note="Test mode.", reach="Threads in shop", used="Used yesterday by Codex orchard", n="12 uses this week", tail="T4pa"),
    dict(name="STRIPE_LIVE_KEY", note="Live. Refunds and payouts: say yes each time.", reach="Threads in shop", used="Last asked 2h ago by Claude orchard: you said yes", n="2 yes, 1 no", tail="a9F2", ask=True),
    dict(name="DATABASE_URL", note="Staging Postgres, read-write.", reach="Every agent on your hubs, and tower-sandbox", used="Used 10m ago on tower-sandbox", n="88 uses this week", tail="5432", spokes=1),
    dict(name="FLY_API_TOKEN", note="Deploy token for the staging app.", reach="Threads in agentbook", used="Used Dec 3 by Claude orchard", n="2 uses", tail="Qm1x", expires="Expires Dec 17"),
]


def chips(k):
    c = ""
    if k.get("ask"):
        c += f'<span class="chip chip--sun">{I("hand")}Ask first</span>'
    if k.get("spokes"):
        c += f'<span class="chip">{I("laptop")}1 spoke</span>'
    if k.get("expires"):
        c += f'<span class="chip chip--sun">{I("clock")}{k["expires"]}</span>'
    return c


def row(k, on=False):
    return f'''<a class="vk-row{" is-on" if on else ""}" href="#"><span class="vk-ico">{I("key")}</span><span class="vk-main"><span class="vk-name"><code>{k["name"]}</code>{chips(k)}</span><span class="vk-note">{k["note"]}</span><span class="vk-meta">{I("agents")}{k["reach"]}<span class="vk-sep">·</span>{k["used"]}</span></span><span class="vk-end">{'<button class="btn btn--sm btn--dark" type="button">Replace</button>' if k.get("expires") else ""}{I("next")}</span></a>'''


HEAD = f'''<div class="cn-head"><h2 class="page-h">Vault</h2><span class="page-sub">7 keys, on orchard and your other hubs</span><span class="vk-head-acts"><button class="btn btn--sm btn--line" type="button">{I("file")}Paste a .env</button><button class="btn btn--sm btn--dark" type="button">{I("plus")}Add a key</button></span></div>'''

INTRO = f'''<p class="vk-intro">Keys your agents use by name. A value is never shown again once it's saved: a command gets it, through <code>agentbook-cli vault run</code>, and what the command prints has it masked. Agents never see it, and nor does anyone you share a thread with.</p>'''

EXPIRING = f'''<div class="cn-banner">{I("clock")}<span><b>FLY_API_TOKEN expires in 7 days</b>, on Dec 17. After that no agent gets it.</span><span class="cn-banner-acts"><button class="btn btn--sm btn--dark" type="button">Replace</button><button class="btn btn--sm" type="button">Later</button></span></div>'''

LIST = '<section class="card vk-list">' + "".join(row(k) for k in KEYS) + "</section>"

FOOT = f'''<p class="vk-foot">{I("lock")}<span>Sealed with each hub's own secret key, on orchard and your other hubs, never on a spoke: a spoke gets one key at a time, only the ones you tick for it. Whoever runs this agentbook can read them, and that's you. <a href="#">How agents use them</a></span></p>'''

BODY = HEAD + INTRO + LIST + FOOT

# Adding a key: the form opens over the list.
ADD = f'''<section class="card vk-add"><div class="vk-add-h"><b>Add a key</b><button class="icon-btn" type="button" aria-label="Close">{I("x")}</button></div>
<label class="vk-field"><span>Name</span><input value="ANTHROPIC_API_KEY" spellcheck="false" class="mono"><small>As an environment variable: capitals, digits and _.</small></label>
<label class="vk-field"><span>Value</span><span class="vk-secret"><input type="password" value="sk-ant-api03-0000000000000000000000000000"><button class="icon-btn" type="button" aria-label="Show">{I("eye")}</button></span><small>Shown only while you type. Once saved, you can replace it, never read it.</small></label>
<label class="vk-field"><span>Note <i>for you and the agents</i></span><input value="Claude API, for the evals harness"></label>
<div class="vk-field"><span>Who can use it</span>
<div class="vk-pick"><label class="vk-radio is-on"><i></i><span><b>Every agent on your hubs</b><small>Claude, Codex and Hermes on orchard</small></span></label><label class="vk-radio"><i></i><span><b>Only these agents</b></span></label><label class="vk-radio"><i></i><span><b>Only threads in these workspaces</b></span></label></div></div>
<div class="vk-add-acts"><button class="btn btn--dark" type="button">{I("lock")}Save to Vault</button><button class="btn" type="button">Cancel</button><span class="muted">Spokes, Ask first and Expires are on the key once it's saved.</span></div></section>'''

PASTE = f'''<section class="card vk-add"><div class="vk-add-h"><b>Paste a .env</b><button class="icon-btn" type="button" aria-label="Close">{I("x")}</button></div>
<textarea class="vk-env mono" spellcheck="false">OPENAI_API_KEY=••••••••••••••••
POSTHOG_KEY=••••••••••••••••
DATABASE_URL=••••••••••••••••
# the staging app
SENTRY_DSN=••••••••••••••••</textarea>
<ul class="vk-env-rows"><li>{I("plus")}<code>POSTHOG_KEY</code><span>new</span></li><li>{I("plus")}<code>SENTRY_DSN</code><span>new</span></li><li class="is-same">{I("sync")}<code>OPENAI_API_KEY</code><span>you have it: <label><input type="checkbox"> replace it</label></span></li><li class="is-same">{I("sync")}<code>DATABASE_URL</code><span>you have it: <label><input type="checkbox"> replace it</label></span></li></ul>
<div class="vk-add-acts"><button class="btn btn--dark" type="button">{I("lock")}Add 2 keys</button><button class="btn" type="button">Cancel</button><span class="muted">For every agent on your hubs; narrow each one after.</span></div></section>'''


# A key's sheet, from the right.
def sheet(tab, body):
    k = next(x for x in KEYS if x["name"] == "STRIPE_LIVE_KEY")
    tabs = "".join(f'<a class="{"is-on" if t == tab else ""}" href="#">{t}{f"<span class=n>{n}</span>" if n else ""}</a>' for t, n in [("Settings", None), ("Log", 4)])
    return f'''<div class="vk-scrim"></div><aside class="vk-sheet" aria-label="STRIPE_LIVE_KEY"><div class="vk-sheet-h"><span class="vk-ico">{I("key")}</span><div class="vk-sheet-t"><code>{k["name"]}</code><small>Threads in shop · Ask first · set Dec 2</small></div><button class="icon-btn" type="button" aria-label="Close">{I("x")}</button></div><nav class="vk-tabs">{tabs}</nav><div class="vk-sheet-b">{body}</div></aside>'''


SETTINGS = f'''<label class="vk-field"><span>Note</span><input value="Live. Refunds and payouts: say yes each time."></label>
<div class="vk-field"><span>Value</span><div class="vk-val"><span class="mono">sk_live_••••••••a9F2</span><small>Set Dec 2 on orchard</small><button class="btn btn--sm btn--line" type="button">Replace</button></div></div>
<div class="vk-field"><span>Who can use it</span>
<div class="vk-pick"><label class="vk-radio"><i></i><span><b>Every agent on your hubs</b></span></label><label class="vk-radio"><i></i><span><b>Only these agents</b></span></label><label class="vk-radio is-on"><i></i><span><b>Only threads in these workspaces</b><span class="vk-chips"><span class="chip chip--who">shop<button class="chip-x" type="button" aria-label="Remove">{I("x")}</button></span><button class="chip chip--add" type="button">{I("plus")}Workspace</button></span></span></label></div></div>
<div class="vk-field"><span>Spokes</span><label class="vk-check"><input type="checkbox"><span><b>tower-sandbox</b><small>A sandbox VM. A spoke gets a key only if you tick it here, one key at a time.</small></span></label></div>
<label class="switch switch--flush"><input type="checkbox" checked><span class="track"></span><span><b>Ask first</b><small>Each use waits for your yes on Needs you, with the command it's for. A yes can cover that thread for an hour.</small></span></label>
<div class="vk-field"><span>Expires</span><select><option>Never</option></select></div>
<div class="vk-danger"><button class="btn btn--sm vk-remove" type="button">{I("x")}Remove key</button><small>Agents stop getting it within seconds. A command already running with it keeps it until it ends.</small></div>'''

LOG_ROWS = [
    ("yes", "Claude orchard", "shop", "stripe refunds create --charge ch_3PfQ2x --amount 4900", "You said yes, 2h ago", "orchard"),
    ("no", "Codex orchard", "shop", "stripe payouts create --amount 120000", "You said no, yesterday 18:40", "orchard"),
    ("yes", "Claude orchard", "shop", "stripe refunds create --charge ch_3Pd81k --amount 2500", "You said yes, Dec 8", "orchard"),
    ("off", "Claude tower-sandbox", "shop", "stripe balance retrieve", "Not given: tower-sandbox isn't ticked for it, Dec 7", "tower-sandbox"),
]
LOG = '<ul class="vk-log">' + "".join(
    f'<li class="vk-log-{s}"><span class="av av--sm">{w[0]}</span><span><b>{w}</b><span class="muted"> in {ws}, on {m}</span><code class="vk-cmd">{c}</code><small>{I("check") if s == "yes" else I("x")}{t}</small></span></li>' for s, w, ws, c, t, m in LOG_ROWS
) + '</ul><p class="muted vk-log-foot">Kept 90 days. Each use is also on its machine\'s Activity.</p>'


# Needs you, on a phone: what Vault puts there.
def phone(body):
    return f'''<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Vault on Needs you</title>
<link rel="stylesheet" href="../../web/fonts/fonts.css">
<link rel="stylesheet" href="../../web/agentbook.css">
<link rel="stylesheet" href="mock.css">
</head>
<body class="vk-phone">
<div id="root">{SPRITE}{TOP}<main class="vk-needs"><h2 class="vk-needs-h">Needs you <span class="n">3</span></h2>{body}</main></div>
</body>
</html>
'''


def need(who, where, flag, q, rest):
    return f'''<article class="card vk-need"><div class="vk-need-who"><span class="av av--sm">{who[0]}</span><span><b>{who}</b><small>{where}</small></span></div><div class="ask"><p class="ask-flag">{flag}</p><p class="ask-q">{q}</p>{rest}</div></article>'''


SECRET = need(
    "Claude orchard", "Send the order emails from shop · 3m ago", f'{I("key")}Asks for a key',
    "I need a Resend key to send the test email",
    f'''<p class="ask-text">resend.com › API Keys. Sending access is enough.</p>
<div class="vk-ask-key"><code>RESEND_API_KEY</code><span class="vk-secret"><input type="password" placeholder="Paste the key" value="re_000000000000000000000"><button class="icon-btn" type="button" aria-label="Show">{I("eye")}</button></span>
<p class="vk-ask-who">{I("agents")}<span>For <b>Claude orchard, in shop</b></span><a href="#">Change</a></p></div>
<div class="ask-acts"><button class="btn btn--dark" type="button">{I("lock")}Save to Vault</button><button class="btn btn--line" type="button">Not now</button></div>
<p class="vk-ask-note">It goes straight into your Vault. Claude orchard hears it's saved, as <code>RESEND_API_KEY</code>; the key is never in the thread.</p>''',
)

ASKFIRST = need(
    "Claude orchard", "Refund the duplicate charges · just now", f'{I("hand")}Wants STRIPE_LIVE_KEY',
    "Run this with STRIPE_LIVE_KEY?",
    f'''<pre class="cmd">stripe refunds create --charge ch_3PfQ2x --amount 4900</pre>
<p class="ask-text">Ask first is on for this key. The command waits a minute for you; after that the agent hears it's waiting, and runs it again once you say yes.</p>
<div class="ask-acts"><button class="btn btn--dark" type="button">{I("check")}Yes, this once</button><button class="btn btn--line" type="button">Yes, for an hour</button><button class="btn btn--line" type="button">No</button></div>''',
)

EXPIRES = f'''<article class="card vk-need vk-need--quiet"><div class="vk-need-who"><span class="vk-ico">{I("clock")}</span><span><b>FLY_API_TOKEN expires Dec 17</b><small>Vault · used by Claude orchard in agentbook</small></span></div><div class="ask-acts"><button class="btn btn--sm btn--dark" type="button">Replace</button><button class="btn btn--sm" type="button">Remind me Dec 16</button></div></article>'''

SPOKE = f'''<div class="cn-head"><h2 class="page-h">Vault</h2></div><section class="card box vk-spoke"><span class="vk-ico">{I("lock")}</span><div><b>Your keys aren't on tower-sandbox</b><p class="muted">It's a spoke, so it keeps only its own threads, and never your Vault. Its agents get one key at a time, the ones you tick for it, from a hub.</p><a class="btn btn--sm btn--dark" href="#">{I("external")}Open Vault on orchard</a></div></section>'''

out = {
    "vault.html": page("Vault", BODY),
    "vault-add.html": page("Vault: add a key", HEAD + ADD + LIST),
    "vault-paste.html": page("Vault: paste a .env", HEAD + PASTE + LIST),
    "vault-key.html": page("Vault: STRIPE_LIVE_KEY", BODY, sheet("Settings", SETTINGS)),
    "vault-log.html": page("Vault: STRIPE_LIVE_KEY's log", BODY, sheet("Log", LOG)),
    "vault-spoke.html": page("Vault on a spoke", SPOKE).replace("Vault<span class=n>7</span>", "Vault"),
    "needs-you.html": phone(SECRET + ASKFIRST + EXPIRES),
}
for f, h in out.items():
    open(os.path.join(HERE, f), "w").write(h)
print("wrote", ", ".join(out))
