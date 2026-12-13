#!/usr/bin/env python3
# Builds mockups/presets/{feed,states}.html: the composer's picks (agent, model, effort, mode, workspace, branch, where
# it goes, who sees it) bundled into presets, each named after a bird, whose threads take its bird and the next number
# ("gannet 10"); and Custom, today's one-by-one picks.
# Sources: src/feed.html (the demo's feed, its DOM as the page drew it, scripts left out), src/sheet.html (the phone's
# compose sheet), src/menu<n>.html (each composer menu, open). Usage: python3 build.py
import html, os, re

T = os.path.dirname(os.path.abspath(__file__))
FEED = open(os.path.join(T, "src", "feed.html")).read()
SHEET = open(os.path.join(T, "src", "sheet.html")).read()
SPRITE = re.search(r'<svg width="0" height="0" aria-hidden="true" style="position: absolute;">.*?</svg>', FEED, re.S).group(0)

I = lambda n, c="i": f'<svg class="{c}"><use href="#i-{n}"></use></svg>'
E = html.escape

CLAUDE = "--hue: #6a4fd1; --tint: #eeeafb;"
CODEX = "--hue: #d9434b; --tint: #fce8e9;"
CLEANUP = ("group", "platform cleanup", "🧹", "--hue: #b8800f; --tint: #f8efdb;")
DASHY04 = ("group", "dashy 0.4", "🚀", "--hue: #c2418f; --tint: #fae6f1;")
RELIABILITY = ("page", "Reliability: platform", "📈", CLAUDE)
FEEDW = ("home", "Feed")


def meter(levels, at, cls="meter"):
    n, w, gap = max(2, levels), 15, 1.2
    bw = (w - gap * (n - 1)) / n
    bars = "".join(f'<rect x="{i * (bw + gap):.2f}" y="{11 - (2.6 + 8.4 * i / (n - 1)):.2f}" width="{bw:.2f}" height="{2.6 + 8.4 * i / (n - 1):.2f}" rx="0.65"{" class=\"on\"" if i <= at else ""}></rect>' for i in range(n))
    return f'<svg class="{cls}" viewBox="0 0 15 11" aria-hidden="true">{bars}</svg>'


def av(p, cls="av av--xs"):
    face = f'<span class="em">{p["em"]}</span>' if p.get("em") else p["letter"]
    return f'<span class="{cls}" style="{p["style"]}">{face}</span>'


# The presets, last used first, each named after a bird no open thread has; `n` is how many threads it has started,
# so its next one is "<bird> <n + 1>". The demo's working thread "Cut dead tests from core-api" is gannet 9.
P = [
    dict(bird="gannet", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Opus", effort="High", lv=(5, 2), mode="Auto", ws="platform", branch="new worktree", where=CLEANUP, vis="platform cleanup", used="now", n=9),
    dict(bird="falcon", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Opus", effort="Extra high", lv=(5, 3), mode="Auto", ws="dashy", branch="new worktree", where=FEEDW, vis="Private", used="12m", n=14),
    dict(bird="puffin", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Sonnet", effort="High", lv=(5, 2), mode="Full", ws="platform", branch="main", where=FEEDW, vis="Private", used="2h", n=6),
    dict(bird="raven", agent="Codex", at="orchard", letter="Co", style=CODEX, model="gpt-6-astra", effort="Medium", lv=(4, 1), mode="Auto", ws="platform", branch="main", where=FEEDW, vis="Private", used="yesterday", n=11),
    dict(bird="crane", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Opus", effort="High", lv=(5, 2), mode="Auto", ws="platform", branch="main", where=RELIABILITY, vis="Private", used="yesterday", n=3),
    dict(bird="merlin", agent="Pato", at="tower", letter="P", em="🦆", style=CODEX, model=None, effort=None, lv=None, mode=None, ws=None, branch=None, where=FEEDW, vis="Private", used="2d", n=4),
    dict(bird="godwit", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Fable", effort="Max", lv=(5, 4), mode="Plan", ws="dashy", branch="main", where=FEEDW, vis="Private", used="4d", n=2),
    dict(bird="fulmar", agent="Claude", at="laptop", letter="C", style=CLAUDE, model="Opus", effort="Extra high", lv=(5, 3), mode="Auto", ws="dashy", branch="new worktree", where=DASHY04, vis="dashy 0.4", used="1w", n=5, off="laptop is off: it starts when it's back"),
]
BY = {p["bird"]: p for p in P}
# What Custom holds until you change it: the composer's picks today (src/feed.html's bar).
TODAY = dict(bird=None, agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Opus", effort="Extra high", lv=(5, 3), mode="Auto", ws="dashy", branch="main", where=FEEDW, vis="Private")
NEXT = lambda p: f'{p["bird"]} {p["n"] + 1}'


def where_face(w, cls="opt-v"):
    if w[0] == "home":
        return I("home") + f'<span class="{cls}">{w[1]}</span>'
    ico = "gr-ico" if w[0] == "group" else "pg-ico"
    return f'<span class="{ico}" style="{w[3]}">{w[2]}</span><span class="{cls}">{E(w[1])}</span>'


def spec(p):
    """What a preset sets, in words, as its row in the list and its hover say it."""
    bits = [f'{p["agent"]} @ {p["at"]}']
    if p["model"]:
        bits.append(f'{p["model"]}, {p["effort"].lower()}')
    if p["mode"]:
        bits.append("Full access" if p["mode"] == "Full" else p["mode"])
    bits.append(f'{p["ws"]}, {"in a new worktree" if p["branch"] == "new worktree" else "on " + p["branch"]}' if p["ws"] else "no workspace")
    w = p["where"]
    bits.append("on your feed" if w[0] == "home" else f"in {w[1]}" if w[0] == "group" else f"on {w[1]}")
    return " · ".join(bits)


def opt(face, label, cls="opt", menu=""):
    return f'<span class="pk"><button class="{cls}" type="button" aria-haspopup="menu" aria-label="{E(label)}">{face}</button>{menu}</span>'


def words(p, menus={}, changed=()):
    """A preset's settings as the words the composer shows today, each opening its own menu."""
    ch = lambda k, c="opt": c + (" is-changed" if k in changed else "")
    parts = [opt(av(p) + f'<span class="opt-v opt-v--strong">{p["agent"]}</span>', "Agent", menu=menus.get("agent", ""))]
    if p["model"]:
        parts.append(f'<span class="opt-pair">{opt(f"<span class=\"opt-v opt-v--strong\">{p["model"]}</span>", "Model", ch("model"))}{opt(meter(*p["lv"]), "Effort: " + p["effort"], ch("effort"))}</span>')
    if p["mode"]:
        full = p["mode"] == "Full"
        parts.append(opt(I("hand") + f'<span class="opt-v">{"Full access" if full else p["mode"]}</span>', "Mode", ch("mode", "opt pk--full" if full else "opt")))
    if p["ws"]:
        tree = p["branch"] == "new worktree"
        parts.append(f'<span class="opt-pair">{opt(I("folder") + f"<span class=\"opt-v opt-v--strong\">{p["ws"]}</span>", "Workspace", ch("ws"))}<span class="opt-slash" aria-hidden="true">/</span>{opt(I("worktree" if tree else "branch") + f"<span class=\"opt-v\">{"new" if tree else p["branch"]}</span>", "Branch", ch("branch"))}</span>')
    else:
        parts.append(opt(I("folder") + '<span class="opt-v">No workspace</span>', "Workspace"))
    parts.append(opt(where_face(p["where"]), "Where it goes", ch("where")))
    return "".join(parts)


def full_mark(p):
    return f'<span class="ps-full" title="Full access: never asks">{I("hand")}</span>' if p["mode"] == "Full" else ""


def bird_pill(p, on=False):
    return f'<button class="ps{" ps--on" if on else ""}{" ps--off" if p.get("off") else ""}" type="button" style="{p["style"]}" title="{E(p["bird"])}: {E(spec(p))}">{av(p)}<span class="ps-nm">{p["bird"]}</span>{full_mark(p)}</button>'


def custom_pill(on=False, from_=None):
    sub = f'<span class="ps-sub">from {from_}</span>' if from_ else ""
    return f'<button class="ps ps--custom{" ps--on-custom" if on else ""}" type="button" title="Pick each setting yourself, as today">{I("gear")}<span class="ps-nm">Custom</span>{sub}</button>'


def all_btn(n, open_=False):
    return f'<button class="ps ps--all{" is-open" if open_ else ""}" type="button" aria-haspopup="menu" title="All your presets, last used first">All {n}{I("down", "i caret")}</button>'


def birds_row(sel=None, shown=5, custom=False, from_=None, menu_all=""):
    """Row 1: the presets by last use, one tap each; Custom; and the list of them all."""
    pills = "".join(bird_pill(p, on=p["bird"] == sel and not custom) for p in P[:shown])
    return f'<div class="ps-row" role="group" aria-label="Preset">{pills}{custom_pill(custom, from_)}<span class="ps-end">{all_btn(len(P), bool(menu_all))}{menu_all}</span></div>'


def band_row(p, menus={}):
    """Row 2, a preset picked: what it sets, in its agent's tint, and what the thread it starts is called."""
    return (f'<div class="ps-row ps-row--2"><div class="ps-band" style="{p["style"]}" title="{E(p["bird"])}: {E(spec(p))}">{words(p, menus)}</div>'
            f'<span class="ps-next" style="{p["style"]}" title="The thread you start is called {NEXT(p)}">starts <b>{NEXT(p)}</b></span></div>')


def custom_row(p=TODAY, changed=(), from_=None):
    """Row 2, Custom: today's words, each its own menu; then keep them as a preset, or update the one they came from."""
    if from_:
        acts = f'<button class="ps ps--new" type="button" title="Change {from_} to these settings">Update {from_}</button><button class="ps ps--new" type="button" title="A new preset with these settings, with a bird of its own">{I("plus")}Save as new</button>'
    else:
        acts = f'<button class="ps ps--new" type="button" title="Keep these settings as a preset, with a bird of its own">{I("plus")}Save as preset</button>'
    return f'<div class="ps-row ps-row--2"><div class="compose-opts"><div class="launch-opts ps-custom">{words(p, changed=changed)}</div></div><span class="ps-acts">{acts}</span></div>'


def list_menu(sel="gannet", phone=False, hover_row=None):
    """Every preset, last used first: its bird and how many threads it started, what it sets, when you last used it."""
    rows = []
    for i, p in enumerate(P):
        on = p["bird"] == sel
        acts = f'<span class="psl-acts"><span class="icon-btn" title="Rename">{I("pencil")}</span><span class="icon-btn" title="Remove">{I("x")}</span></span>' if (hover_row == i or (phone and on)) else ""
        note = f'<span class="psl-off">{E(p["off"])}</span>' if p.get("off") else ""
        rows.append(
            f'<button class="fb-row psl{" is-on" if on else ""}{" is-off" if p.get("off") else ""}{" is-hover" if hover_row == i else ""}" type="button" role="menuitemradio">'
            f'{av(p)}<span class="psl-t"><span class="psl-nm">{p["bird"]} {full_mark(p)}<span class="psl-n">{p["n"]} threads, next {NEXT(p)}</span></span><span class="psl-spec">{E(spec(p))}</span>{note}</span>'
            f'<span class="psl-r">{acts or f"<span class=\"psl-at\">{p["used"]}</span>"}</span>'
            f'<span class="fb-on">{I("check") if on else ""}</span></button>'
        )
    foot = (f'<div class="pk-div"></div><button class="fb-row fb-row--one psl-new" type="button">{I("gear")}<span class="fb-nm">Custom</span><span class="fb-n">pick each setting, as today</span></button>'
            f'<button class="fb-row fb-row--one psl-new" type="button">{I("plus")}<span class="fb-nm">New preset</span><span class="fb-n">a copy of {sel}, with a bird of its own</span></button>')
    cls = "fb-menu pk-menu psl-menu" + (" psl-menu--sheet" if phone else "")
    head = '<div class="psl-head"><b>Presets</b><span class="muted">last used first</span></div>'
    return f'<div class="{cls}" role="menu" aria-label="Presets">{head}<div class="fb-list">{"".join(rows)}{foot}</div></div>'


# The composer card as the demo drew it: its box (Y, what to write, cloud, attach, who sees it, start) and its bar.
COMPOSE = re.search(r'<section class="card compose compose--rail">.*?</section>', FEED, re.S).group(0)
BAR = re.search(r'<div class="compose-bar">.*?</div></div></div>', COMPOSE, re.S).group(0)


def compose_with(row1, row2, start="Start thread"):
    c = COMPOSE.replace(BAR, f'<div class="compose-bar ps-bar">{row1}{row2}</div>')
    return c.replace('aria-label="Start thread" title="Start thread"', f'aria-label="{start}" title="{start}"')


CSS = """
/* Mock: presets in the composer. Only what's new; the rest is agentbook.css and app.css. */
.install-banner { display: none !important; }
.ps-bar { flex-direction: column; align-items: stretch; gap: 8px; }
.ps-row { display: flex; flex: 1; align-items: center; gap: 6px; min-width: 0; margin-left: -4px; }
.ps-row--2 { flex-wrap: wrap; row-gap: 8px; margin-left: -4px; }
.ps-end { position: relative; margin-left: auto; }
/* a preset: its agent and its bird, one tap */
.ps { display: inline-flex; flex: 0 1 auto; min-width: 0; align-items: center; gap: 6px; height: 2rem; padding: 0 10px 0 6px; border: 0; border-radius: 10px; background: var(--well); color: var(--ink-2); font: inherit; font-size: 0.8125rem; font-weight: 550; white-space: nowrap; cursor: pointer; }
.ps:hover { background: var(--hover); color: var(--ink); }
.ps .av { flex: none; }
.ps-nm { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.ps-sub { color: var(--ink-3); font-weight: 450; }
.ps--on { background: var(--tint); color: var(--ink); font-weight: 650; box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--hue) 50%, transparent); }
.ps--on:hover { background: var(--tint); }
.ps--off .av, .ps--off .ps-nm { opacity: 0.5; }
.ps--custom { padding: 0 10px 0 8px; background: none; box-shadow: inset 0 0 0 1px var(--line); }
.ps--custom svg.i { width: 15px; height: 15px; color: var(--ink-3); }
.ps--on-custom { background: var(--card); color: var(--ink); font-weight: 650; box-shadow: inset 0 0 0 1.5px var(--ink); }
.ps--on-custom svg.i { color: var(--ink); }
.ps--new, .ps--all { flex: none; }
.ps--new { padding: 0 10px 0 8px; gap: 4px; background: none; color: var(--ink-2); box-shadow: inset 0 0 0 1px var(--line); }
.ps--new svg.i { width: 15px; height: 15px; }
.ps--all { gap: 3px; padding: 0 4px 0 8px; background: none; color: var(--ink-2); }
.ps--all.is-open { background: var(--well); color: var(--ink); }
.ps--all svg.caret { width: 14px; height: 14px; color: var(--ink-3); }
.ps-full { display: inline-flex; color: var(--sun-ink, #8a6100); }
.ps-full svg.i { width: 14px; height: 14px; }
/* row 2, a preset picked: its words in its agent's tint, each still its own menu */
.ps-band { display: inline-flex; flex: 0 1 auto; flex-wrap: wrap; align-items: center; min-width: 0; padding: 0 2px; border-radius: 11px; background: var(--tint); }
.ps-band .opt { height: 2rem; gap: 4px; padding: 0 5px; color: var(--ink); }
.ps-band .opt-pair .pk + .pk .opt { padding-left: 2px; }
.ps-band .opt:hover, .ps-band .opt[aria-expanded="true"] { background: color-mix(in srgb, var(--hue) 12%, var(--card)); }
.ps-band .meter, .ps-custom .meter { flex: none; width: 15px; height: 11px; color: var(--ink-2); }
.ps-band .meter rect, .ps-custom .meter rect { fill: var(--line-2); }
.ps-band .meter rect.on, .ps-custom .meter rect.on { fill: currentColor; }
.ps-band .opt-slash { color: color-mix(in srgb, var(--hue) 40%, var(--ink-3)); }
.ps-band .opt-pair { display: inline-flex; align-items: center; }
.ps-band .pk--full { color: var(--sun-ink, #8a6100); }
.ps-next { flex: none; margin-left: auto; padding-right: 2px; color: var(--ink-3); font-size: 0.8125rem; }
.ps-next b { color: var(--hue); font-weight: 650; }
/* row 2, Custom: today's words, as today */
.ps-row--2 .compose-opts { flex: 0 1 auto; margin-left: 0; }
.ps-custom .opt.is-changed { background: var(--well); color: var(--ink); box-shadow: inset 0 0 0 1.5px var(--ink); }
.ps-custom .pk .fb-menu { color: var(--ink); }
.ps-acts { display: inline-flex; flex: none; gap: 6px; margin-left: auto; }
/* the list: every preset, last used first */
.psl-menu .fb-list { max-height: none; }
.psl-menu { width: 440px !important; max-width: min(440px, calc(100vw - 32px)) !important; right: 0; left: auto; }
.psl-head { display: flex; align-items: baseline; gap: 8px; padding: 6px 8px 8px; font-size: 0.875rem; }
.psl-head .muted { font-size: 0.75rem; }
.psl { align-items: flex-start; padding: 8px; }
.psl .av { margin-top: 1px; }
.psl-t { display: flex; flex: 1; flex-direction: column; gap: 1px; min-width: 0; }
.psl-nm { display: flex; align-items: baseline; gap: 6px; font-weight: 650; }
.psl-n { color: var(--ink-3); font-size: 0.75rem; font-weight: 450; }
.psl-spec { overflow: hidden; color: var(--ink-3); font-size: 0.75rem; font-weight: 450; white-space: nowrap; text-overflow: ellipsis; }
.psl-off { color: var(--ink-3); font-size: 0.75rem; font-style: italic; font-weight: 450; }
.psl-r { flex: none; align-self: center; }
.psl-at { color: var(--ink-3); font-size: 0.75rem; font-weight: 450; }
.psl-acts { display: inline-flex; gap: 2px; }
.psl-acts .icon-btn { width: 26px; height: 26px; }
.psl-acts .icon-btn svg.i { width: 15px; height: 15px; }
.psl.is-hover { background: var(--well); }
.psl.is-on { background: none; }
.psl .fb-on { align-self: center; width: 16px; }
.psl-new .fb-n { margin-left: 6px; color: var(--ink-3); font-size: 0.75rem; font-weight: 450; }
.muted { color: var(--ink-3); font-weight: 450; }
"""

BOARD_CSS = """
body.mk { margin: 0; padding: 32px 40px 60px; background: var(--bg); color: var(--ink); }
.mk h1 { margin: 0 0 4px; font-size: 1.5rem; }
.mk > p.lede { max-width: 780px; margin: 0 0 22px; color: var(--ink-2); font-size: 0.9375rem; line-height: 1.5; }
.mk h2 { margin: 34px 0 4px; font-size: 1.0625rem; }
.mk h2 + p { max-width: 780px; margin: 0 0 12px; color: var(--ink-2); font-size: 0.875rem; line-height: 1.5; }
.frames { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 28px; }
.frame { flex: none; }
.frame > .cap { margin: 0 0 8px; color: var(--ink-3); font-size: 0.75rem; font-weight: 650; letter-spacing: 0.02em; text-transform: uppercase; }
.frame--desk { width: 680px; }
.frame--desk .compose { margin: 0; }
.frame--desk.tall { min-height: 730px; }
.frame--desk.mid { min-height: 330px; }
.frame--phone { position: relative; width: 390px; height: 680px; overflow: hidden; border-radius: 28px; background: rgba(18, 24, 33, 0.42); box-shadow: 0 0 0 1px var(--line); }
.frame--phone > .cap { position: absolute; top: 14px; left: 18px; color: #fff; }
.frame--phone .compose--sheet { position: absolute !important; animation: none !important; }
.frame--phone .psl-menu--sheet { position: absolute; right: 0; bottom: 0; left: 0; top: auto; width: auto !important; max-width: none !important; padding: 8px 10px 16px; border-radius: 22px 22px 0 0; }
.frame--phone .psl-menu--sheet .psl-spec { display: -webkit-box; white-space: normal; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.frame--phone .psl-menu--sheet .psl { padding: 6px 8px; }
.frame--phone .psl-menu--sheet .psl-n { display: none; }
.sheet-ps .compose-sheet-picks { overflow-x: auto; scrollbar-width: none; }
.sheet-ps .compose-sheet-picks .ps-row { flex-wrap: nowrap; margin-left: 0; overflow: visible; }
.sheet-ps .compose-sheet-picks .ps-end { display: none; }
.sheet-ps .compose-sheet-picks .ps { flex: none; height: 1.75rem; font-size: 0.78125rem; }
.sheet-ps .compose-sheet-picks .ps .av { width: 18px; height: 18px; font-size: 9.5px; }
.sheet-ps .compose-bar { flex-direction: column; align-items: stretch; }
.sheet-ps .compose-bar .ps-row { flex-wrap: wrap; row-gap: 8px; margin-left: 0; }
.sheet-ps .compose-bar .ps-band { flex: 1 1 100%; padding: 2px 4px; }
.sheet-ps .compose-bar .ps-next { display: none; }
.sheet-ps .compose-bar .compose-opts { flex: 1 1 100%; }
.sheet-ps .ps-custom { flex-wrap: wrap; row-gap: 6px; overflow: visible; }
.sheet-ps .compose-bar .ps-acts { margin-left: 0; }
.thread-names { display: grid; gap: 8px; max-width: 680px; }
"""


def page(body, title, extra_css="", body_cls=""):
    head = FEED[: FEED.find("</head>")]
    head = re.sub(r"<title>.*?</title>", f"<title>{title}</title>", head)
    return f'{head}<style>{CSS}{extra_css}</style></head><body class="{body_cls}">{SPRITE}{body}</body></html>'


def sheet(head_row, bar_row, start="Start", list_open=False, sel="gannet"):
    """The phone's sheet: its head holds the presets (scrolling sideways), its bar the words, its button the name."""
    s = SHEET.replace('class="card compose compose--rail compose--sheet"', 'class="card compose compose--rail compose--sheet sheet-ps"')
    picks = re.search(r'<div class="compose-sheet-picks">.*?</div><button class="compose-sheet-close"', s, re.S).group(0)
    s = s.replace(picks, f'<div class="compose-sheet-picks">{head_row}</div><button class="compose-sheet-close"')
    bar = re.search(r'<div class="compose-bar">.*?</div></div></div>', s, re.S).group(0)
    s = s.replace(bar, f'<div class="compose-bar">{bar_row}</div>')
    s = s.replace("<span>Start</span>", f"<span>{start}</span>")
    if list_open:
        s += '<div style="position:absolute;inset:0;z-index:37;background:rgba(18,24,33,.42)"></div>' + list_menu(sel, phone=True).replace('class="fb-menu', 'style="z-index:38" class="fb-menu')
    return s


# feed.html: the demo's feed, its composer on gannet, and its working thread named for it.
g = BY["gannet"]
feed = FEED.replace(COMPOSE, compose_with(birds_row("gannet"), band_row(g), f"Start {NEXT(g)}"))
feed = feed.replace("<b>Claude finch</b>", "<b>Claude gannet 9</b>")
feed = feed.replace("</head>", f"<style>{CSS}</style></head>", 1)
open(os.path.join(T, "feed.html"), "w").write(feed)

f, pf = BY["falcon"], BY["puffin"]
falcon_max = dict(f, effort="Max", lv=(5, 4))
board = f"""
<h1>Presets in the composer</h1>
<p class="lede">Each preset is a bird. It holds the agent, model, effort, mode, workspace, branch, where it goes and who sees it, and the threads it starts take its bird and the next number: gannet's next is gannet 10. Presets are listed by when you last started a thread with each. <b>Custom</b> is today's composer, each setting picked on its own. The demo's own content throughout.</p>

<h2>Today</h2>
<p>Six words under the box, each its own menu. Starting a thread on platform with Sonnet on full access means changing four of them.</p>
<div class="frames"><div class="frame frame--desk"><p class="cap">Desktop, the feed</p>{COMPOSE}</div></div>

<h2>Desktop</h2>
<p>The first row is the presets, last used first, then Custom and the list of them all. The second row spells out the one picked, in its agent's tint, and says what its thread will be called. A word there still opens its menu; changing one turns it into Custom, from that preset (5).</p>
<div class="frames">
<div class="frame frame--desk"><p class="cap">1 · gannet, used last: its thread will be gannet 10</p>{compose_with(birds_row("gannet"), band_row(g), "Start gannet 10")}</div>
<div class="frame frame--desk"><p class="cap">2 · One tap on puffin: Sonnet, full access, platform on main</p>{compose_with(birds_row("puffin"), band_row(pf), "Start puffin 7")}</div>
<div class="frame frame--desk tall"><p class="cap">3 · All 8, last used first; rename and remove on hover</p>{compose_with(birds_row("gannet", menu_all=list_menu("gannet", hover_row=3)), band_row(g))}</div>
<div class="frame frame--desk"><p class="cap">4 · Custom: each setting picked on its own, as today</p>{compose_with(birds_row(custom=True), custom_row())}</div>
<div class="frame frame--desk mid"><p class="cap">5 · On falcon, effort changed to Max: it's Custom now, from falcon</p>{compose_with(birds_row(custom=True, from_="falcon"), custom_row(falcon_max, changed=("effort",), from_="falcon"))}</div>
</div>

<h2>Phone</h2>
<p>The sheet's head, which holds Claude and Feed today, holds the presets and Custom, scrolling sideways. Its bar spells out the one picked, and its button says what the thread will be called.</p>
<div class="frames">
<div class="frame frame--phone"><p class="cap">A preset</p>{sheet(birds_row("gannet", shown=8), band_row(g), "Start gannet 10")}</div>
<div class="frame frame--phone"><p class="cap">Custom</p>{sheet(birds_row(custom=True, shown=8).replace(custom_pill(True), "").replace('<div class="ps-row" role="group" aria-label="Preset">', '<div class="ps-row" role="group" aria-label="Preset">' + custom_pill(True)), custom_row())}</div>
<div class="frame frame--phone"><p class="cap">All 8</p>{sheet(birds_row("gannet", shown=8), band_row(g), "Start gannet 10", list_open=True)}</div>
</div>
"""
open(os.path.join(T, "states.html"), "w").write(page(board, "Presets in the composer", BOARD_CSS, "mk"))
print("wrote feed.html, states.html")
