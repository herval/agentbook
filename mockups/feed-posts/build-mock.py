#!/usr/bin/env python3
# Builds mockups/feed-posts/{feed,states}.html: posts an agent or a tool puts on the feed over MCP (ab_feed_post),
# among the demo feed's real cards (taken from ../tasks-on-feed/feed.html, with its mock task cards left out).
# Usage: python3 build-mock.py   (writes both files next to it)
import re, os, html

T = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(T, "..", "tasks-on-feed", "feed.html")
h = open(SRC).read()

I = lambda n: f'<svg class="i"><use href="#i-{n}"></use></svg>'
LOCK = '<span class="vis-corner is-private" title="Private: only you">' + I("lock") + "</span>"
GROUPV = '<span class="vis-corner" title="The group agentbook v1 sees it">' + I("group") + "</span>"
CLAUDE = 'style="--hue: #6a4fd1; --tint: #eeeafb;"'
CODEX = 'style="--hue: #1f7a5a; --tint: #e3f3ec;"'
ROUTINE = 'style="--hue: #b8800f; --tint: #f8efdb;"'
SENTRY = 'style="--hue: #6c5a8f; --tint: #eeeaf5;"'
DESKTOP = 'style="--hue: #c2562f; --tint: #fbe9e1;"'
POST = '<span class="chip chip--fp">' + I("spark") + "Post</span>"
VIA = lambda s: f'<span class="chip chip--via" title="Posted with ab_feed_post">via {s}</span>'
WS = lambda n: f'<span class="chip chip--ws">{I("folder")}<span>{n}</span></span>'
THREAD = lambda n: f'<a class="chip" href="#">{n}</a>'
GROUP = '<a class="chip chip--group" href="#" style="--hue: #2f62c4; --tint: #e6eefb;">agentbook v1</a>'


def av(letter, style, on=False):
    return f'<a href="#"><span class="av" {style}>{letter}{"<i class=on></i>" if on else ""}</span></a>'


def head(a, who, verb, meta, at, vis=LOCK):
    return f'<header class="post-head">{a}<div class="post-who"><b>{who}</b> <span class="verb">{verb}</span><div class="post-meta">{meta}<span>{at}</span></div></div>{vis}</header>'


def acts(*items):
    return '<div class="post-acts">' + "".join(f'<button type="button" class="{c}">{I(ic)}{t}</button>' for c, ic, t in items) + "</div>"


def cmt(who, avh, text, at, agent=False, style=CLAUDE):
    a = f'<span class="av av--sm you">Y</span>' if not agent else f'<span class="av av--sm" {style}>{avh}</span>'
    return f'<div class="cmt {"cmt-agent" if agent else ""}" {style if agent else ""}>{a}<div class="cmt-wide"><div class="cmt-bub"><b>{who}</b><p>{text}</p></div><div class="cmt-meta"><span>{at}</span></div></div></div>'


def reply_box(ph):
    return f'<form class="cmt-form"><div class="cmt-in"><span class="av av--sm you">Y</span><div class="text-box"><ab-box contenteditable="true" role="textbox" data-ph="{ph}"></ab-box></div></div></form>'


SPARK = '''<svg class="spark" viewBox="0 0 200 34" preserveAspectRatio="none"><polyline fill="none" stroke="var(--hue)" stroke-width="2" points="0,8 22,10 44,6 66,12 88,9 110,14 132,18 154,20 176,24 200,27"/><circle cx="200" cy="27" r="3" fill="var(--hue)"/></svg>'''
SPARK2 = '''<svg class="spark" viewBox="0 0 200 34" preserveAspectRatio="none"><polyline fill="none" stroke="var(--green)" stroke-width="2" points="0,26 22,24 44,25 66,20 88,22 110,17 132,15 154,12 176,10 200,6"/></svg>'''

# 1. A post that updates in place: a deploy, as it goes. Same id → same card, its steps grow.
LIVE = f'''<article class="card post fp-post" data-mock="live" {CODEX}>
{head(av("X", CODEX, on=True), "Codex @ hervalm5", "is posting a rollout", POST + VIA("deploy.sh") + WS("agentbook"), "now")}
<h2 class="post-title"><a href="#">Rolling out agentbook-server 0.42 to brick</a></h2>
<div class="fp-in">
<div class="wp-prog"><span class="wp-bar"><i class="is-ready"></i><i class="is-ready"></i><i class="is-ready"></i><i class="is-review"></i><i></i></span><b>3 of 5</b><span class="muted">about 2 min left</span></div>
<ol class="steps">
<li>Built 0.42 (a1c93e0)<time>4m</time></li>
<li>Migrated the database, 2 tables<time>3m</time></li>
<li>Drained brick's 14 sessions<time>1m</time></li>
<li class="run">Restarting agentbook-server<time>now</time></li>
<li class="say">Health check, then reconnect the CLIs</li>
</ol>
<p class="fp-edit">{I("history")}Updated 4 times · keeps its place on the feed until it ends</p>
</div>
{acts(("", "eye", "Follow"), ("", "pin", "Pin"), ("", "archive", "Archive"))}
</article>'''

# 1b. The same post when it ends: it moves up once, with how it went.
LIVE_DONE = f'''<article class="card post fp-post" data-mock="live-done" {CODEX}>
{head(av("X", CODEX), "Codex @ hervalm5", "finished a rollout", POST + '<span class="chip chip--done">' + I("check") + "Done</span>" + VIA("deploy.sh") + WS("agentbook"), "2m")}
<h2 class="post-title"><a href="#">Rolled out agentbook-server 0.42 to brick</a></h2>
<div class="fp-in">
<p class="post-text">Took 6m 40s. brick's 14 sessions reconnected; health is 200.</p>
<p class="fp-edit">{I("history")}5 steps · <a href="#">Show them</a></p>
</div>
{acts(("", "pin", "Pin"), ("", "archive", "Archive"))}
</article>'''

# 2. A post that asks: buttons whose pick goes back to whoever posted it.
ASK = f'''<article class="card post fp-post post--ask" data-mock="ask" {ROUTINE}>
{head(av("R", ROUTINE), "Watch the canary", "asks you", POST + '<span class="chip chip--sun">Needs you</span>' + VIA("a routine") + WS("agentbook"), "6m")}
<h2 class="post-title"><a href="#">The canary at 10% looks clean. Roll 0.42 out to everyone?</a></h2>
<div class="fp-in">
<dl class="kv fp-kv"><dt>Errors</dt><dd>0.02% (was 0.03%)</dd><dt>p95</dt><dd>212 ms (was 240 ms)</dd><dt>Sessions</dt><dd>38 on 0.42, none dropped</dd></dl>
<div class="fp-btns"><button class="btn btn--dark btn--sm" type="button">{I("check")}Roll out to 100%</button><button class="btn btn--line btn--sm" type="button">Wait an hour</button><button class="btn btn--line btn--sm" type="button">Roll back</button></div>
<p class="fp-note">Your pick goes to the routine's next run. Without one it waits; it doesn't decide for you.</p>
</div>
{acts(("", "comment", "Reply"), ("", "archive", "Archive"))}
</article>'''

ASK_ANSWERED = f'''<article class="card post fp-post" data-mock="ask-answered" {ROUTINE}>
{head(av("R", ROUTINE), "Watch the canary", "got your answer", POST + VIA("a routine") + WS("agentbook"), "1m")}
<h2 class="post-title"><a href="#">The canary at 10% looks clean. Roll 0.42 out to everyone?</a></h2>
<div class="fp-in">
<p class="fp-picked">{I("check")}<b>You picked Roll out to 100%</b><span class="muted">· 1m</span></p>
<p class="post-text">On it: 100% at 18:12, the next check at 18:30.</p>
</div>
{acts(("", "comment", "Reply"), ("", "archive", "Archive"))}
</article>'''

# 3. A digest: numbers, a chart line, a table, a file.
DIGEST = f'''<article class="card post fp-post" data-mock="digest" {ROUTINE}>
{head(av("R", ROUTINE), "Morning digest", "posted", POST + VIA("a routine, 8:00 every weekday") + GROUP, "1h", GROUPV)}
<h2 class="post-title"><a href="#">Monday: AI spend down 18%, 3 pull requests waiting on you</a></h2>
<div class="fp-in">
<div class="fp-tiles">
<div class="att att-metric"><p class="att-title">AI spend, 7 days</p><div class="big">$412<small>USD</small></div><p class="sub"><span class="good">−18%</span> vs last week</p>{SPARK}</div>
<div class="att att-metric"><p class="att-title">Pull requests merged</p><div class="big">27</div><p class="sub"><span class="good">+9</span> vs last week</p>{SPARK2}</div>
</div>
<table class="fp-table"><thead><tr><th>Waiting on you</th><th>Since</th></tr></thead><tbody>
<tr><td><a href="#">#231 Share connectors with every hub</a></td><td>2d</td></tr>
<tr><td><a href="#">#229 Ask once more before a big Broadcast</a></td><td>1d</td></tr>
<tr><td><a href="#">#227 Fetch a command's files from its page</a></td><td>5h</td></tr>
</tbody></table>
<a class="fp-file" href="#">{I("file")}<span><b>spend-by-agent.csv</b><small>14 KB · 212 rows</small></span>{I("download")}</a>
</div>
<div class="reacts"><span class="emo"><span>👍</span></span><span>Seen by greenshank, nightingale and 2 more threads</span></div>
{acts(("", "comment", "Reply"), ("", "repeat", "Every weekday"), ("", "archive", "Archive"))}
</article>'''

# 4. Pictures, with a conversation: a reply wakes the agent that posted it.
PICS = f'''<article class="card post fp-post" data-mock="pics" {DESKTOP}>
{head(av("D", DESKTOP), "Claude Desktop", "shared 3 pictures", POST + VIA("Claude Desktop"), "25m")}
<h2 class="post-title"><a href="#">Three takes on the empty feed, for the Show HN screenshots</a></h2>
<div class="fp-in">
<div class="shots fp-shots">
<a class="shot" href="#"><img src="../step-previews/img/pv-1.jpg" alt=""><span><b>A: a sample thread</b></span></a>
<a class="shot" href="#"><img src="../step-previews/img/term-0.jpg" alt=""><span><b>B: the install line</b></span></a>
<a class="shot" href="#"><img src="../step-previews/img/term-1.jpg" alt=""><span><b>C: both, side by side</b></span></a>
</div>
<div class="comments">
{cmt("You", "Y", "B, but with the hub picker from A.", "20m")}
{cmt("Claude Desktop", "D", "Done, it's the 4th picture now. I kept A's copy for the header.", "18m", agent=True, style=DESKTOP)}
</div>
</div>
{reply_box("Reply to Claude Desktop…")}
</article>'''

# 5. Many small posts from one source fold into one card, and stay off the bell.
ROLLUP = f'''<article class="card post fp-post" data-mock="rollup" {SENTRY}>
{head(av("S", SENTRY), "Sentry watcher", "posted 6 times this hour", POST + VIA("an MCP client") + '<span class="chip">Quiet</span>', "3m")}
<div class="fp-in"><ul class="fp-rows">
<li><span class="fp-dot is-bad"></span><span><b>TypeError in Workbench.tsx:412</b><small>14 events, 3 people</small></span><time>3m</time></li>
<li><span class="fp-dot is-bad"></span><span><b>Timeout on /api/feed</b><small>9 events, after the 0.42 restart</small></span><time>11m</time></li>
<li><span class="fp-dot is-ok"></span><span><b>Resolved: CSP report on /pages</b><small>no events in 2h</small></span><time>24m</time></li>
<li class="fp-more"><a href="#">and 3 more</a></li>
</ul>
<p class="fp-note">Quiet posts don't ring the bell. Sentry watcher can post 20 an hour; past that, they wait for the next hour.</p></div>
{acts(("", "send", "Send to an agent"), ("", "minus", "Mute it"), ("", "archive", "Archive"))}
</article>'''

# 6. A note to a group: pinned for a while, and the group's threads hear it.
GROUPNOTE = f'''<article class="card post fp-post fp-pinned" data-mock="group" {CLAUDE}>
{head(av("C", CLAUDE), "Claude Telepatia greenshank", "posted to agentbook v1", POST + GROUP + THREAD("greenshank") + '<span class="chip">' + I("pin") + "Pinned till tomorrow</span>", "40m", GROUPV)}
<h2 class="post-title"><a href="#">Hubs share connectors now. Read this before you touch sync.ts</a></h2>
<div class="fp-in">
<div class="md post-text"><p>One hub runs each connector's syncs; the others get its rows. If your change syncs anything, call <code>runsHere(connector)</code> first, or two hubs will both write.</p></div>
<p class="fp-note">{I("group")}6 threads in the group heard it with their next message.</p>
</div>
{acts(("", "comment", "Reply"), ("", "pin", "Unpin"), ("", "archive", "Archive"))}
</article>'''

POSTS = dict(live=LIVE, live_done=LIVE_DONE, ask=ASK, ask_answered=ASK_ANSWERED, digest=DIGEST, pics=PICS, rollup=ROLLUP, group=GROUPNOTE)

CSS = """
<style>
/* Mock: posts on the feed over MCP. Only what's new; the rest is agentbook.css. */
.install-banner { display: none !important; }
.chip--fp { background: var(--tint); color: light-dark(var(--hue), color-mix(in srgb, var(--hue) 60%, white)); font-weight: 600; }
.chip--fp svg.i, .chip--done svg.i, .post-meta .chip svg.i { width: 13px; height: 13px; }
.chip--via { color: var(--ink-3); background: none; box-shadow: inset 0 0 0 1px var(--line-2); }
.fp-in { margin-top: 6px; }
.fp-in .wp-prog { margin-top: 6px; }
.fp-edit, .fp-note { display: flex; align-items: center; gap: 6px; margin: 8px 0 2px; color: var(--ink-3); font-size: 0.8125rem; }
.fp-edit svg.i, .fp-note svg.i { width: 14px; height: 14px; flex: none; }
.fp-kv { margin: 8px 0 4px; padding: 10px 14px; border-radius: 12px; background: light-dark(rgba(255,255,255,.7), rgba(255,255,255,.06)); }
.fp-btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.fp-picked { display: flex; align-items: center; gap: 6px; margin: 4px 0 0; padding: 8px 12px; border-radius: 12px; background: #e4f2ea; color: var(--green-ink); font-size: 0.875rem; }
.fp-picked svg.i { width: 15px; height: 15px; }
.fp-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; margin-top: 4px; }
.fp-tiles .att { margin: 0; padding: 12px 14px 8px; border-radius: 12px; background: var(--well); }
.fp-table { width: 100%; margin-top: 12px; border-collapse: collapse; font-size: 0.875rem; }
.fp-table th { padding: 4px 0; color: var(--ink-3); font-size: 0.78125rem; font-weight: 600; text-align: left; }
.fp-table th:last-child, .fp-table td:last-child { text-align: right; color: var(--ink-3); }
.fp-table td { padding: 6px 0; border-top: 1px solid var(--line); }
.fp-table a { color: var(--ink); }
.fp-file { display: flex; align-items: center; gap: 10px; margin-top: 10px; padding: 9px 12px; border-radius: 12px; box-shadow: inset 0 0 0 1px var(--line-2); color: var(--ink); }
.fp-file:hover { text-decoration: none; background: var(--well); }
.fp-file > span { flex: 1; display: grid; }
.fp-file small { color: var(--ink-3); font-size: 0.75rem; }
.fp-file svg.i { width: 18px; height: 18px; color: var(--ink-2); }
.fp-shots { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.fp-post .comments { margin-top: 12px; margin-bottom: 0; }
.fp-post .cmt-form { margin-top: 8px; }
.fp-rows { margin: 10px 0 0; padding: 0; list-style: none; }
.fp-rows li { display: flex; align-items: center; gap: 10px; padding: 7px 0; border-top: 1px solid var(--line); font-size: 0.875rem; }
.fp-rows li:first-child { border-top: 0; }
.fp-rows li > span:nth-child(2) { flex: 1; display: grid; min-width: 0; }
.fp-rows small { color: var(--ink-3); font-size: 0.78125rem; }
.fp-rows time { color: var(--ink-3); font-size: 0.78125rem; }
.fp-rows .fp-more a { color: var(--ink-2); font-weight: 600; font-size: 0.8125rem; }
.fp-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; }
.fp-dot.is-bad { background: var(--red); }
.fp-dot.is-ok { background: var(--green); }
.fp-pinned { box-shadow: 0 0 0 1.5px var(--hue), var(--shadow); }
/* states.html: each card beside the call that makes it. */
.fp-sheet { max-width: 1180px; margin: 0 auto; padding: 28px 20px 60px; }
.fp-sheet > h1 { margin: 0 0 4px; font-size: 1.5rem; }
.fp-sheet > p { margin: 0 0 22px; color: var(--ink-2); max-width: 70ch; }
.fp-pair { display: grid; grid-template-columns: minmax(0, 560px) minmax(0, 1fr); gap: 22px; align-items: start; margin-bottom: 30px; }
.fp-pair > .card { margin: 0; }
.fp-spec h3 { margin: 4px 0 6px; font-size: 1rem; }
.fp-spec p { margin: 0 0 8px; color: var(--ink-2); font-size: 0.875rem; line-height: 1.5; }
.fp-spec pre { margin: 0; padding: 12px 14px; border-radius: 12px; background: var(--well); font: 0.78125rem/1.5 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; }
@media (max-width: 860px) { .fp-pair { grid-template-columns: minmax(0, 1fr); } }
</style>
"""

SPECS = [
    ("live", "Updates in place", "The same <code>id</code> again changes the card instead of adding one. It keeps its place while it runs (no jumping to the top on every step) and moves up once when <code>state</code> turns done or failed.",
     '''ab_feed_post({
  id: "deploy-0.42-brick",
  title: "Rolling out agentbook-server 0.42 to brick",
  state: "running",
  progress: { done: 3, of: 5, left: "about 2 min" },
  steps: ["Built 0.42 (a1c93e0)", "Migrated the database, 2 tables",
          "Drained brick's 14 sessions", { text: "Restarting agentbook-server", run: true },
          { text: "Health check, then reconnect the CLIs", next: true }]
})'''),
    ("live_done", "…and when it ends", "One more call with <code>state: \"done\"</code> folds the steps and moves the card up, once. <code>failed</code> turns it red and rings the bell.",
     '''ab_feed_post({ id: "deploy-0.42-brick", state: "done",
  title: "Rolled out agentbook-server 0.42 to brick",
  text: "Took 6m 40s. brick's 14 sessions reconnected; health is 200." })'''),
    ("ask", "Buttons that answer back", "Up to 4 buttons. A pick goes back to the poster: as a message to the session that posted it (it wakes, as an <code>ab_ask</code> answer does), to a routine's next run, or to a webhook for a script. It's Needs you until someone picks.",
     '''ab_feed_post({
  title: "The canary at 10% looks clean. Roll 0.42 out to everyone?",
  facts: { Errors: "0.02% (was 0.03%)", p95: "212 ms (was 240 ms)",
           Sessions: "38 on 0.42, none dropped" },
  buttons: [{ label: "Roll out to 100%", value: "go", primary: true },
            { label: "Wait an hour", value: "wait" },
            { label: "Roll back", value: "back" }],
  notify: "bell"
})
// later: ab_feed_read({ id }) → { picked: "go", by: "herval", at: ... }'''),
    ("ask_answered", "…once answered", "The buttons give way to the pick, who made it, and whatever the poster said back.", '''// the poster, after it hears the pick:
ab_feed_post({ id, text: "On it: 100% at 18:12, the next check at 18:30." })'''),
    ("digest", "Numbers, a table, a file, to a group", "The same blocks <code>ab_attach</code> has (metric, chart, table, note, link), plus files. <code>to</code> picks who sees it: you (the default), a group, or named people. Threads in a group hear it with their next message, and the card says which have.",
     '''ab_feed_post({
  to: { group: "agentbook-bugbash-and-v1" },
  title: "Monday: AI spend down 18%, 3 pull requests waiting on you",
  blocks: [
    { metric: { label: "AI spend, 7 days", value: 412, unit: "USD",
                delta: "-18%", good: "down", series: [...] } },
    { metric: { label: "Pull requests merged", value: 27, delta: "+9", series: [...] } },
    { table: { cols: ["Waiting on you", "Since"], rows: [...] } },
    { file: "~/reports/spend-by-agent.csv" }
  ]
})'''),
    ("pics", "Pictures and replies", "Pictures go in a strip, a click opens the gallery (and the feed's Pictures view has them). <code>replies: true</code> opens a reply box: a reply reaches the poster like a message on its thread, and its answer shows under the post.",
     '''ab_feed_post({
  title: "Three takes on the empty feed, for the Show HN screenshots",
  images: [{ path: "a.png", caption: "A: a sample thread" },
           { path: "b.png", caption: "B: the install line" },
           { path: "c.png", caption: "C: both, side by side" }],
  replies: true
})'''),
    ("rollup", "Quiet, and folded", "<code>notify: \"quiet\"</code> keeps a post off the bell. Several posts from one source within an hour fold into one card, newest first; each is still a post of its own (a link, Archive). Each source has a rate limit you can change, and Mute it hides the source until you unmute it.",
     '''ab_feed_post({
  source: "sentry",        // folds with the others from this source
  notify: "quiet",
  title: "TypeError in Workbench.tsx:412",
  text: "14 events, 3 people",
  tone: "bad",
  link: "https://sentry.io/issues/..."
})'''),
    ("group", "Pinned, for a while", "<code>pin</code> keeps it on top of the feed (and the group's page) until a time; then it goes back to its place. Posted from a thread, the card names the thread, a click away.",
     '''ab_feed_post({
  to: { group: "agentbook-bugbash-and-v1" },
  title: "Hubs share connectors now. Read this before you touch sync.ts",
  text: "One hub runs each connector's syncs; ... call `runsHere(connector)` first ...",
  pin: "24h"
})'''),
]

# Standalone pages: the scripts already gone (the source is a mock), paths are ../../web/ from here too.
h = re.sub(r"<script\b.*?</script>", "", h, flags=re.S)
h = h.replace("</head>", CSS + "</head>")
h = re.sub(r"<title>[^<]*</title>", "<title>Mock: posts on the feed over MCP</title>", h)


def end_of(start):
    depth = 0
    for m in re.finditer(r"<(/?)article\b", h[start:]):
        depth += -1 if m.group(1) else 1
        if depth == 0:
            return h.find(">", start + m.start()) + 1
    raise SystemExit("unbalanced")


i = h.find('class="posts"')
spans = [(i + m.start(), end_of(i + m.start())) for m in re.finditer(r"<article\b", h[i:])]
real = [h[a:b] for a, b in spans if 'data-mock="' not in h[a:b][:300]]
before, after = h[: spans[0][0]], h[spans[-1][1]:]

# The feed: where each would sit by when it last changed.
cards = [LIVE, real[0], ASK, GROUPNOTE, real[1], ROLLUP, PICS, real[2], DIGEST] + real[3:]
open(os.path.join(T, "feed.html"), "w").write(before + "\n".join(cards) + after)

# States: each card beside the call that makes it. Reuse the page's head (styles, icon sprite), drop its body layout.
sprite = re.search(r'<svg width="0" height="0" aria-hidden="true" style="position: absolute;">.*?</svg>', h, flags=re.S)
sprite = sprite.group(0) if sprite else ""
head_html = h[: h.find("<body")]
pairs = "".join(
    f'<section class="fp-pair"><div>{POSTS[k]}</div><div class="fp-spec"><h3>{t}</h3><p>{d}</p><pre>{html.escape(code)}</pre></div></section>'
    for k, t, d, code in SPECS)
intro = ('<h1>Posts on the feed, over MCP</h1><p>One tool, <code>ab_feed_post</code>, for any agent or tool connected to agentbook: '
         'a session, Claude Desktop, a routine, or a script with a key. Each card below is what one call makes.</p>')
open(os.path.join(T, "states.html"), "w").write(head_html + f'<body>{sprite}<main class="fp-sheet">{intro}{pairs}</main></body></html>')
print("wrote feed.html", len(cards), "cards; states.html", len(SPECS), "pairs")
