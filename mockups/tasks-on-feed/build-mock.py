#!/usr/bin/env python3
# Builds mockups/tasks-on-feed/{feed,states}.html from a dump of the demo's feed (feed.html), with task cards in it.
import re, sys, os

SRC, OUT = sys.argv[1], sys.argv[2]
T = os.path.dirname(os.path.abspath(__file__))
h = open(SRC).read()
LINEAR_SVG = open(os.path.join(T, "linear-svg.html")).read()
LINEAR_CHIP = lambda key, title: f'<a class="chip chip--src chip--src--linear" href="#" title="{key}, Todo, in Linear"><span class="src-ico" aria-hidden="true">{LINEAR_SVG}</span>{key}</a>'

I = lambda n: f'<svg class="i"><use href="#i-{n}"></use></svg>'
LOCK = '<span class="vis-corner is-private" title="Private: only you">' + I("lock") + "</span>"
CLAUDE = 'style="--hue: #6a4fd1; --tint: #eeeafb;"'
TASK = '<span class="chip chip--task">' + I("tasks") + "Task</span>"
WS = lambda n: f'<span class="chip chip--ws">{I("folder")}<span>{n}</span></span>'
THREAD = lambda n: f'<a class="chip" href="#">{n}</a>'
WHO_CLAUDE = f'<span class="chip chip--who"><span class="av av--xs" {CLAUDE}>C</span>Claude @ hervalm5</span>'
GROUP = '<a class="chip chip--group" href="#" style="--hue: #b8800f; --tint: #f8efdb;">🧹 platform cleanup</a>'
LANE = lambda n: f'<span class="lane wp-lane">#{n}</span>'


def head(av, who, verb, meta, at):
    return f'''<header class="post-head">{av}<div class="post-who"><b>{who}</b> <span class="verb">{verb}</span><div class="post-meta">{meta}<span>{at}</span></div></div>{LOCK}</header>'''


def title(text, done=False):
    tick = '<button class="tick-box" type="button" aria-label="Not done">✓</button>' if done else '<button class="tick-box" type="button" aria-label="Done"></button>'
    return f'<h2 class="post-title tkf-title">{tick}<a href="#">{text}</a></h2>'


def hist(rows, more=0):
    top = f'<div class="post-fold-top"><button class="md-fold post-fold-btn" type="button">Show all {more}{I("up")}</button></div>' if more else ""
    lis = "".join(f'<li class="{c}"><span>{t}</span><time>{at}</time></li>' for c, t, at in rows)
    return f'<div class="tkf-hist">{top}<ol class="tk-hist">{lis}</ol></div>'


def acts(*items):
    return '<div class="post-acts">' + "".join(f'<button type="button" class="{c}">{I(ic)}{t}</button>' for c, ic, t in items) + "</div>"


def row(title, sub, chip, at, live=False, unread=False):
    cls = "act-row" + (" act-row--ask act-row--unread" if unread else "")
    on = '<i class="on"></i>' if live else ""
    return f'<li class="tk-thread"><a class="{cls}" href="#"><span class="av av--sm" {CLAUDE}>C{on}</span><span><b>{title}</b><small>{sub}</small></span>{chip}<time>{at}</time></a></li>'


SUN = '<span class="chip chip--sun">Needs you</span>'
LIVE = '<span class="chip chip--live"><i class="pulse"></i>Live</span>'

# A. A task that's under way, moved up because one of its pull requests merged.
A = f'''<article class="card post tk-post" data-mock="going">
{head(f'<a href="#"><span class="av" {CLAUDE}>C<i class="on"></i></span></a>', "Claude @ hervalm5", "merged #16588", TASK + SUN + WS("platform") + THREAD("wren"), "now")}
{title("Cut platform's cloud bill by $2k a month")}
<div class="tkf-in">
<p class="post-text tkf-note">Storage nobody reads, logs we pay for twice, and CI time on tests that cover dead code.</p>
<div class="wp-prog"><span class="wp-bar"><i class="is-needs"></i><i class="is-stuck"></i><i class="is-ready"></i><i class="is-landed"></i></span><b>1 of 4 merged</b><span class="muted">1 waiting for you, 1 ready to merge, 1 stuck</span></div>
<ul class="act-list tk-threads tkf-threads">
{row("Deleted 9 unused BigQuery datasets", "Claude @ hervalm5 · platform", SUN, "4m", unread=True)}
{row("Move the SIEM log sinks to Datadog", "Claude @ hervalm5 · platform", SUN, "6m", unread=True)}
{row("Cut dead tests from core-api", "Claude @ hervalm5 · platform", LIVE, "1m", live=True)}
</ul>
<p class="tkf-more"><a href="#">and 1 more thread</a>, <b>@alice</b>'s</p>
{hist([("", f"{LANE(16613)}Claude @ hervalm5 opened it", "1h"), ("", f"{LANE(16655)}opened as a draft", "28m"), ("landed", f"{LANE(16588)}merged into <code>prod</code>", "now")], more=13)}
</div>
{acts(("", "tasks", "Open task"), ("", "send", "New thread"), ("", "archive", "Archive"))}
</article>'''

# B. A task you just added, not sent anywhere yet.
B = f'''<article class="card post tk-post" data-mock="added">
{head('<span class="av you" title="You">D</span>', "You", "added a task", TASK + WS("dashy") + WHO_CLAUDE, "4m")}
{title("Make the widget grid denser on phones")}
{acts(("is-go", "send", "Send"), ("", "tasks", "Open task"), ("", "archive", "Archive"))}
</article>'''

# C. A connector's issue that came in: a card each, like any task (herval: "A card each").
def linear_card(key, text, at):
    return f'''<article class="card post tk-post" data-mock="linear">
{head(f'<span class="av av--brand" style="--hue: #5e6ad2; --tint: #e9eafb;">{LINEAR_SVG}</span>', "Linear", "brought in a task", TASK + WS("platform") + LINEAR_CHIP(key, text) + "<span>assigned to you</span>", at)}
{title(text)}
{acts(("is-go", "send", "Send"), ("", "tasks", "Open task"), ("", "archive", "Archive"))}
</article>'''


C = linear_card("ENG-431", "Spanish transcripts lose their accents in the PDF export", "12m")
C2 = linear_card("ENG-412", "Retry the EHR sync when its token expires", "12m")
C3 = linear_card("ENG-398", "Cache the pricing rules for an hour", "12m")

# D. A task an agent ticked off.
D = f'''<article class="card post tk-post is-done" data-mock="done">
{head(f'<a href="#"><span class="av" {CLAUDE}>C</span></a>', "Claude @ hervalm5", "finished a task", '<span class="chip chip--landed">' + I("check") + "Done</span>" + WS("dashy") + THREAD("kite"), "40m")}
{title("Shorten the composer's option labels", done=True)}
<div class="tkf-in">
<p class="post-text tkf-note">Took 2 h 10 m: 1 thread, 1 pull request merged.</p>
{hist([("", "You added it", "3h"), ("", 'You sent it to Claude @ hervalm5: <a href="#">Shorten the composer\'s option labels</a>', "3h"), ("landed", f"{LANE(214)}merged into <code>main</code>", "45m"), ("ok", 'Claude @ hervalm5 ticked it off, from <a href="#">kite</a>', "40m")])}
</div>
{acts(("", "undo", "Reopen"), ("", "tasks", "Open task"), ("", "archive", "Archive"))}
</article>'''

# E. A task an agent left for you, with the answers its to-do offers.
E = f'''<article class="card post tk-post" data-mock="left">
{head(f'<a href="#"><span class="av" {CLAUDE}>C<i class="on"></i></span></a>', "Claude @ hervalm5", "left you a task", TASK + GROUP + THREAD("osprey"), "1h")}
{title("Ask security before the SIEM sinks go")}
<div class="tkf-in">
<p class="post-text tkf-note">osprey's PR waits for their OK.</p>
<div class="tkf-answers"><button class="btn btn--line btn--sm" type="button">{I("check")}They said yes</button><button class="btn btn--line btn--sm" type="button">Not yet</button><span class="muted">goes to osprey</span></div>
</div>
{acts(("", "tasks", "Open task"), ("", "archive", "Archive"))}
</article>'''

CSS = """
<style>
/* Mock: tasks on the feed. Only what's new; the rest is agentbook.css. */
.install-banner { display: none !important; }
.tk-post { --hue: #2f62c4; --tint: #e6eefb; }
.chip--task { background: var(--tint); color: var(--hue); font-weight: 600; }
.chip--task svg.i, .chip--ws svg.i { width: 13px; height: 13px; }
.chip--landed svg.i { width: 13px; height: 13px; }
.tkf-title { display: flex; align-items: flex-start; gap: 10px; }
.tkf-title .tick-box { width: 20px; height: 20px; margin-top: 2px; border-radius: 6px; font-size: 11px; }
.tk-post.is-done .tick-box { border-color: var(--green); background: var(--green); }
.tk-post.is-done .tkf-title a { color: var(--ink-2); }
.tkf-in { padding-left: 30px; }
.tkf-note { margin: 0; color: var(--ink-2); }
.tkf-in .wp-prog { margin-top: 10px; }
.tkf-in .wp-prog .wp-bar { flex: 0 1 160px; }
.tkf-in .wp-prog .wp-bar i { height: 6px; }
.tkf-threads { margin-top: 8px; }
.tkf-threads .act-row { padding: 7px 8px; }
.tkf-more { margin: 2px 0 0; color: var(--ink-3); font-size: 13px; }
.tkf-more a { color: var(--ink-2); font-weight: 600; }
.tkf-hist { margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--line); }
.tkf-hist .tk-hist { margin: 2px 0 0; }
.tkf-hist .tk-hist li { padding: 4px 0; border-top: 0; }
.post > .tkf-list { margin: 6px 16px 0; }
.tkf-list .task { grid-template-columns: 18px minmax(0, 1fr) auto; padding: 9px 2px; }
.tkf-list .task:first-child { border-top: 0; }
.tkf-list .task-t { font-size: 15px; color: var(--ink); }
.tkf-list .chip--src { vertical-align: -2px; }
.tkf-answers { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }
.tkf-answers .muted { font-size: 12.5px; }
.post-acts .is-go { color: var(--hue); }
.tk-post .post-acts button { white-space: nowrap; }
.av--brand svg { width: 18px; height: 18px; }
</style>
"""

# Standalone: no scripts, the repo's own stylesheet and fonts.
h = re.sub(r"<script\b.*?</script>", "", h, flags=re.S)
h = h.replace('href="/fonts/fonts.css"', 'href="../../web/fonts/fonts.css"').replace('href="/agentbook.css"', 'href="../../web/agentbook.css"')
h = re.sub(r'<link rel="stylesheet" href="/app.css">', "", h)
h = re.sub(r'<link rel="(icon|apple-touch-icon|manifest)"[^>]*>', "", h)
h = h.replace("</head>", CSS + "</head>")
h = h.replace("<title>agentbook</title>", "<title>Mock: tasks on the feed</title>")

# The feed's cards, in order.
i = h.find('class="posts"')
first = h.find("<article", i)
arts = [m.start() for m in re.finditer(r"<article\b", h[i:])]
arts = [i + a for a in arts]


def end_of(start):
    depth = 0
    for m in re.finditer(r"<(/?)article\b", h[start:]):
        depth += -1 if m.group(1) else 1
        if depth == 0:
            return h.find(">", start + m.start()) + 1
    raise SystemExit("unbalanced")


spans = [(a, end_of(a)) for a in arts]
real = [h[a:b] for a, b in spans]
before, after = h[: spans[0][0]], h[spans[-1][1]:]

mode = sys.argv[3] if len(sys.argv) > 3 else "feed"
if mode == "feed":
    # Where they'd sit by when each last changed, among the threads (which the demo started minutes ago).
    cards = [A, real[0], B, real[1], C, C2, C3, real[2], real[3], D, E] + real[4:]
else:
    cards = [A, B, C, D, E]
open(OUT, "w").write(before + "\n".join(cards) + after)
print("wrote", OUT, len(cards), "cards")
