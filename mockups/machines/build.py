#!/usr/bin/env python3
# Builds the Machines tab mockups (a.html, a-activity.html, a-access.html, b.html, c.html) from the real page's
# frame (top bar, profile head and tabs, dumped from the live page on 2026-12-05) and the repo's own stylesheet, with
# herval's real machines as they were then. Run from anywhere: python3 mockups/machines/build.py
import os, re

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
icons = open(os.path.join(ROOT, "web/components/Icon.tsx")).read()
ICONS = dict(re.findall(r"^  ([a-z]+): '([^']*)'", icons, re.M))
SPRITE = '<svg width="0" height="0" style="position:absolute" aria-hidden="true">' + "".join(f'<symbol id="i-{k}" viewBox="0 0 24 24">{v}</symbol>' for k, v in ICONS.items()) + "</svg>"
I = lambda n: f'<svg class="i"><use href="#i-{n}"></use></svg>'

TOP = f'''<header class="top"><div class="top-left"><button class="menu-btn" type="button" aria-label="Menu">{I("menu")}</button><a class="wordmark" href="#/">agentbook</a><div class="search search--btn"><button class="search-trigger" type="button">{I("search")}<span class="search-label">Search</span><kbd>⌘K</kbd></button></div></div><div class="top-right"><button class="round search-btn" type="button" aria-label="Search">{I("search")}</button><button class="round panel-btn" type="button" aria-label="Side column">{I("panel")}</button><span><a class="me" href="#"><span class="av av--sm av--pic you"><img alt="" src="av.webp"></span></a></span></div></header>'''

TABS = [("About", None, ""), ("Threads", 49, ""), ("Workspaces", 20, ""), ("Agents", 21, ""), ("Routines", 20, ""), ("Machines", 2, "is-on"), ("Pages", 12, ""), ("Contacts", 0, "")]
PROFILE = (
    '<section class="profile-top person-top"><div class="profile-in"><div class="prof-head"><div class="av-pick"><button class="av-btn" type="button"><span class="av av--hero av--pic you"><img alt="" src="av.webp"></span></button></div>'
    '<div class="prof-name"><h1>herval</h1><p class="handle"><span>@herval</span><span>Joined Oct 6, 2026</span></p><button class="bio-add" type="button">Add a line about you</button>'
    '<div class="prof-now"><span class="chip chip--live"><i class="pulse"></i>6 threads running</span><span class="chip chip--sun">3 need you</span><span class="chip">39 idle</span><span class="chip chip--done">1 done</span></div></div>'
    f'<div class="prof-acts"><button class="btn btn--line" type="button">{I("pencil")}Edit profile</button></div></div><nav class="tabs" aria-label="Profile">'
    + "".join(f'<a class="{c}" href="#">{t}{f"<span class=n>{n}</span>" if n is not None else ""}</a>' for t, n, c in TABS)
    + f'<a class="tab-end" href="#">{I("gear")}Settings</a></nav></div></section>'
)


def page(title, body, extra=""):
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
<div id="root">{SPRITE}{TOP}<div data-view="true">{PROFILE}<div class="prof-body person-top" data-tab="machines"><div class="prof-col"></div><div class="prof-col">
{body}
</div></div></div>{extra}</div>
</body>
</html>
'''


def seg(on="hub"):
    b = lambda r, t: f'<button type="button" role="radio" class="{"is-on" if on == r else ""}" aria-checked="{"true" if on == r else "false"}">{t}</button>'
    return f'<div class="seg" role="radiogroup" aria-label="Role">{b("hub", "Hub")}{b("spoke", "Spoke")}</div>'


HEAD = f'''<div class="mx-head"><div><h2>Machines</h2><p><b>2 machines</b>, 1 online. Both are hubs: each keeps every machine's threads. Linked through agentbook's relay.</p></div><a class="btn btn--dark" href="#">{I("plus")}Add machine</a></div>'''

# The two machines, as /api/people/herval and /api/machines/<name> had them.
M5 = dict(
    name="hervalm5", on=True, state="Online", this=True,
    stats=[("20", "agents"), ("19", "workspaces"), ("1,551", "threads")],
    facts=["macOS 26.5", "agentbook-cli <code>0.3.46</code>, from its checkout", "clones into <code>~/dev</code>", "contacts reach you here", "linked Oct 13"],
    act=100, refused=3,
)
BRICK = dict(
    name="brick-3-sandbox", on=False, state="Offline, last seen 8m ago", this=False,
    stats=[("1", "agent"), ("5", "workspaces"), ("0", "threads")],
    facts=["macOS 26.4", "agentbook-cli <code>0.3.46</code>, updates itself", "clones into <code>/Volumes/My Shared Files/dev</code>", "its own page at <code>brick:4410</code>", "linked Dec 5, over iroh"],
    act=3, refused=0,
)

ROWS_M5 = [
    ("sun", "alert", "<b>3 of its agents can't start a thread</b><small>Claude Agent's key is invalid · Devin's key expired · Codex didn't answer</small>", '<a class="btn btn--sm btn--line" href="#">Fix in Agents</a>'),
    ("", "clock", "<b>Run a page's routine</b> waits for it<small>sent 4m ago</small>", '<button class="btn btn--sm btn--line" type="button">Take back</button>'),
]
ROWS_BRICK = [
    ("", "sync", "<b>245 changes from hervalm5</b> wait for it<small>They go over once it's back. It has sent hervalm5 everything of its own.</small>", ""),
]


def state(m):
    dot = "mx-dot" if m["on"] else "mx-dot mx-dot--off"
    this = '<span class="sep">·</span>This machine' if m["this"] else ""
    return f'<div class="mx-state"><i class="{dot}"></i>{m["state"]}{this}</div>'


def rows(rs):
    return '<ul class="mx-rows">' + "".join(f'<li class="mx-row{" mx-row--sun" if k == "sun" else ""}">{I(ic)}<span>{t}</span>{a}</li>' for k, ic, t, a in rs) + "</ul>"


def card_a(m, rs):
    stats = '<div class="mx-stats">' + "".join(f'<a class="mx-stat" href="#"><b>{n}</b><span>{w}</span></a>' for n, w in m["stats"]) + "</div>"
    facts = '<div class="mx-facts">' + "".join(f"<span>{f}</span>" for f in m["facts"]) + "</div>"
    ref = f' <span class="n bad">{m["refused"]} refused</span>' if m["refused"] else ""
    foot = f'<div class="mx-foot"><a class="mx-link" href="a-access.html">{I("lock")}Access</a><a class="mx-link" href="a-activity.html">{I("history")}Activity <span class="n">{m["act"]}</span>{ref}</a><button class="mx-link mx-link--end" type="button" aria-label="More">{I("dots")}</button></div>'
    return f'''<section class="card mx-card" aria-label="{m["name"]}"><div class="mx-top"><span class="mx-ico">{I("laptop")}</span><div class="mx-name"><b>{m["name"]}</b>{state(m)}</div>{seg("hub")}</div>{stats}{rows(rs)}{facts}{foot}</section>'''


A_BODY = HEAD + '<div class="mx-grid">' + card_a(M5, ROWS_M5) + card_a(BRICK, ROWS_BRICK) + "</div>"

# The sheet, at Activity: what it did, summed; what it refused, each; the log behind a link.
ACTIVITY = f'''<p class="mx-sum">In the last 1 h 35 m hervalm5 <b>ran 97</b> commands from your pages and <b>refused 3</b>.</p>
<div class="mx-sec"><h4>Refused <small>3</small></h4><ul class="mx-log">
<li><span><span class="x">Refused</span> Deliver a message, 3 times</span><time>1 h 5 m ago</time><small>Its peer-ping limit (6 of 6) was used up until you reply on that thread.</small></li>
</ul></div>
<div class="mx-sec"><h4>Ran <small>97</small></h4><ul class="mx-tally">
<li><b>39</b> messages delivered</li><li><b>16</b> threads put to sleep</li><li><b>9</b> answers</li><li><b>8</b> threads started</li><li><b>7</b> page routines</li><li><b>4</b> stops</li><li><b>14</b> other</li></ul></div>
<div class="mx-sec"><h4>Each one <small>newest first</small></h4><ul class="mx-log">
<li><span>Archive</span><time>3 m ago</time></li>
<li><span>Run a page's routine <code>~/dev/agentbook</code></span><time>4 m ago</time></li>
<li><span>Run a page's routine <code>~/dev/agentbook</code></span><time>5 m ago</time></li>
<li><span>Run a page's routine <code>~/dev/littleguy</code></span><time>5 m ago</time></li>
<li><span>Start a thread <code>~/dev/agentbook</code></span><time>5 m ago</time></li>
<li><span>Archive</span><time>5 m ago</time></li>
<li><span>Deliver a message</span><time>7 m ago</time></li>
<li><span>Answer</span><time>11 m ago</time></li>
</ul><button class="mx-link" type="button" style="margin:4px -8px 0">Show 92 more</button></div>'''

ACCESS = f'''<p class="mx-sum">hervalm5 decides what this page may do on it, in its own <code>gate.json</code>. Change it there with <code>agentbook-cli allow</code>, <code>deny</code> and <code>gate</code>.</p>
<dl class="mx-kv">
<dt>Steered by</dt><dd>you only</dd>
<dt>New threads</dt><dd>at most 20 an hour</dd>
<dt>Turned off</dt><dd>nothing</dd>
<dt>Your passkey</dt><dd>not needed: its own page runs on it<small>It also takes what you sign on brick-3-sandbox's page.</small></dd>
</dl>
<div class="mx-sec"><h4>Folders it opens <small>all of your home folder</small></h4><ul class="mx-folders">
<li><code>~</code><small>your home folder, and everything in it</small></li>
<li><code>/private/tmp/claude-501/…</code><small>2 scratch folders</small></li>
</ul><p class="mx-note" style="margin-top:6px">The other 198 folders on its list are inside your home folder already: <a href="#">see them</a>.</p></div>'''


def sheet(tab, body):
    tabs = [("Access", None, "a-access.html"), ("Activity", 100, "a-activity.html"), ("Waiting", 1, "#")]
    t = "".join(f'<a class="{"is-on" if n == tab else ""}" href="{h}">{n}{f"<span class=n>{c}</span>" if c else ""}</a>' for n, c, h in tabs)
    return f'''<div class="mx-sheet-scrim"></div><aside class="mx-sheet" aria-label="hervalm5"><div class="mx-sheet-h"><span class="mx-ico">{I("laptop")}</span><div class="mx-name"><b>hervalm5</b>{state(M5)}</div><a class="icon-btn" href="a.html" aria-label="Close">{I("x")}</a></div><nav class="mx-sheet-tabs">{t}</nav><div class="mx-sheet-b">{body}</div></aside>'''


# B: a table; the row you pick opens under it, with the same tabs.
def tr_b(m, sync, cli, on=False):
    dot = "mx-dot" if m["on"] else "mx-dot mx-dot--off"
    sub = "Online · This machine" if m["this"] else "Offline · 8m ago"
    return f'''<tr class="{"is-on" if on else ""}"><td><div class="who"><span class="mx-ico">{I("laptop")}</span><span><b>{m["name"]}</b><small><i class="{dot}"></i>{sub}</small></span></div></td><td>{seg("hub")}</td><td class="sync">{sync}</td><td class="num">{m["stats"][0][0]}</td><td class="num">{m["stats"][1][0]}</td><td class="num">{m["stats"][2][0]}</td><td>{cli}</td></tr>'''


B_TABLE = f'''<section class="card mx-tbl-card"><table class="mx-tbl"><thead><tr><th>Machine</th><th>Role</th><th>Synced</th><th class="num">Agents</th><th class="num">Workspaces</th><th class="num">Threads</th><th>agentbook-cli</th></tr></thead><tbody>
{tr_b(M5, '<span class="mx-ok">✓</span> Has everything<small>from brick-3-sandbox</small>', '<code>0.3.46</code> <span class="muted">checkout</span>', on=True)}
{tr_b(BRICK, '245 behind<small>from hervalm5, until it’s back</small>', '<code>0.3.46</code> <span class="muted">auto</span>')}
</tbody></table></section>'''

B_ATTN = '<div class="mx-attn">' + rows([
    ("sun", "alert", "<b>hervalm5: 3 agents can't start a thread</b><small>Claude Agent's key is invalid · Devin's key expired · Codex didn't answer</small>", '<a class="btn btn--sm btn--line" href="#">Fix in Agents</a>'),
]) + "</div>"

B_DETAIL = f'''<section class="card mx-detail"><div class="mx-sheet-h"><span class="mx-ico">{I("laptop")}</span><div class="mx-name"><b>hervalm5</b><div class="mx-state">macOS 26.5 · clones into <code>~/dev</code> · contacts reach you here · linked Oct 13</div></div><button class="btn btn--sm btn--line" type="button">Disconnect</button></div>
<nav class="mx-sheet-tabs"><a class="is-on" href="#">Overview</a><a href="#">Access</a><a href="#">Activity<span class="n">100</span></a></nav>
<div class="mx-sheet-b"><div class="mx-two"><div style="display:grid;gap:18px;align-content:start"><div class="mx-sec"><h4>Waiting for it <small>1</small></h4>{rows([("", "clock", "<b>Run a page's routine</b><small>sent 4m ago</small>", '<button class="btn btn--sm btn--line" type="button">Take back</button>')])}</div>
<div class="mx-sec"><h4>Refused <small>3</small></h4><ul class="mx-log"><li><span><span class="x">Refused</span> Deliver a message, 3 times</span><time>1 h 5 m ago</time><small>Its peer-ping limit (6 of 6) was used up until you reply.</small></li></ul></div></div><div style="display:grid;gap:18px;align-content:start"><div class="mx-sec"><h4>What it lets this page do</h4><dl class="mx-kv"><dt>Steered by</dt><dd>you only</dd><dt>New threads</dt><dd>at most 20 an hour</dd><dt>Folders</dt><dd>your whole home folder <a href="#">see them</a></dd><dt>Your passkey</dt><dd>not needed: its own page runs on it</dd></dl></div>
<div class="mx-sec"><h4>Last 1 h 35 m <small>97 ran, 3 refused</small></h4><ul class="mx-tally"><li><b>39</b> messages delivered</li><li><b>16</b> slept</li><li><b>9</b> answers</li><li><b>8</b> started</li><li><b>7</b> page routines</li></ul></div></div></div></div></section>'''

B_BODY = HEAD + B_TABLE + B_ATTN + B_DETAIL

# C: how the machines sync, as a picture, then a line per machine (details in the same sheet as A).
C_MAP = f'''<section class="card mx-map"><h3>How your machines sync <small>through agentbook's relay, renewed 10m ago</small></h3>
<div class="mx-lane"><div class="mx-lane-l">Hubs: keep every machine's threads</div><div class="mx-nodes">
<div class="mx-node"><span class="mx-ico">{I("laptop")}</span><span><b>hervalm5</b><small><i class="mx-dot" style="display:inline-block;margin-right:5px"></i>Online · this machine</small></span></div>
<div class="mx-wire"><span>245 waiting</span></div>
<div class="mx-node is-off"><span class="mx-ico">{I("laptop")}</span><span><b>brick-3-sandbox</b><small><i class="mx-dot mx-dot--off" style="display:inline-block;margin-right:5px"></i>Offline 8m</small></span></div>
</div></div>
<div class="mx-lane" style="margin-top:14px"><div class="mx-lane-l">Spokes: keep only their own</div><div class="mx-spokes-empty">None. Make a machine a spoke when it shouldn't see the others' threads: a VM, a cloud box, a work laptop.</div></div></section>'''


def line_c(m, chips, more=""):
    dot = "mx-dot" if m["on"] else "mx-dot mx-dot--off"
    nums = '<div class="mx-nums">' + "".join(f"<span><b>{n}</b> {w}</span>" for n, w in m["stats"]) + "</div>"
    return f'''<div class="mx-line"><span class="mx-ico">{I("laptop")}</span><div class="mx-name"><b>{m["name"]}</b><small>{m["facts"][0]} · agentbook-cli {m["facts"][1].split("</code>")[0].split("<code>")[1]}</small></div>{chips}{nums}{seg("hub")}<button class="icon-btn" type="button" aria-label="Open">{I("caret")}</button></div>'''


C_LIST = '<section class="card mx-list">' + line_c(M5, '<span class="chip chip--sun">3 agents broken</span>') + line_c(BRICK, '<span class="chip chip--off">Offline 8m</span>') + "</section>"
HEAD_C = HEAD.replace(" Both are hubs: each keeps every machine's threads. Linked through agentbook's relay.", "")
C_BODY = HEAD_C + C_MAP + C_LIST

out = {
    "a.html": page("Machines, A: a card each", A_BODY),
    "a-activity.html": page("Machines, A: Activity", A_BODY, sheet("Activity", ACTIVITY)),
    "a-access.html": page("Machines, A: Access", A_BODY, sheet("Access", ACCESS)),
    "b.html": page("Machines, B: one table", B_BODY),
    "c.html": page("Machines, C: how they sync", C_BODY),
}
for f, h in out.items():
    open(os.path.join(HERE, f), "w").write(h)
print("wrote", ", ".join(out))
