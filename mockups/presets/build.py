#!/usr/bin/env python3
# Builds mockups/presets/{feed,states}.html: the composer's picks (agent, model, effort, mode, workspace, branch, where
# it goes, who sees it) bundled into presets, picked from one dropdown at the front of today's row. Each preset is
# named after a bird, and the threads it starts take its bird and the next number ("gannet 10"). Custom is today's
# one-by-one picking.
# Sources: src/feed.html (the demo's feed, its DOM as the page drew it, scripts left out), src/sheet.html (the phone's
# compose sheet). Usage: python3 build.py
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
    """What a preset sets, in words, as its row in the dropdown says it."""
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


def words(p, changed=(), only=("agent", "model", "mode", "ws", "where"), at=False):
    """A preset's settings as the words the composer shows today, each still opening its own menu."""
    ch = lambda k, c="opt": c + (" is-changed" if k in changed else "")
    parts = []
    if "agent" in only:
        parts.append(opt(av(p) + f'<span class="opt-v opt-v--strong">{p["agent"]}</span>' + (f'<span class="opt-sub">@ {p["at"]}</span>' if at else ""), "Agent"))
    if "model" in only and p["model"]:
        parts.append(f'<span class="opt-pair">{opt(f"<span class=\"opt-v opt-v--strong\">{p["model"]}</span>", "Model", ch("model"))}{opt(meter(*p["lv"]), "Effort: " + p["effort"], ch("effort"))}</span>')
    if "mode" in only and p["mode"]:
        full = p["mode"] == "Full"
        parts.append(opt(I("hand") + f'<span class="opt-v">{"Full access" if full else p["mode"]}</span>', "Mode", ch("mode", "opt pk--full" if full else "opt")))
    if "ws" in only:
        if p["ws"]:
            tree = p["branch"] == "new worktree"
            parts.append(f'<span class="opt-pair">{opt(I("folder") + f"<span class=\"opt-v opt-v--strong\">{p["ws"]}</span>", "Workspace", ch("ws"))}<span class="opt-slash" aria-hidden="true">/</span>{opt(I("worktree" if tree else "branch") + f"<span class=\"opt-v\">{"new" if tree else p["branch"]}</span>", "Branch", ch("branch"))}</span>')
        else:
            parts.append(opt(I("folder") + '<span class="opt-v">No workspace</span>', "Workspace"))
    if "where" in only:
        parts.append(opt(where_face(p["where"]), "Where it goes", ch("where")))
    return "".join(parts)


def full_mark(p):
    return f'<span class="ps-full" title="Full access: never asks">{I("hand")}</span>' if p["mode"] == "Full" else ""


def chip(p=None, changed=False, open_=False, menu=""):
    """The dropdown: the preset picked (its agent's tint), or Custom; its menu lists them all."""
    if p is None:
        face, style, cls = I("gear") + '<span class="ps-nm">Custom</span>', "", "ps ps--custom"
        title = "Custom: each setting picked on its own. Pick a preset"
    else:
        dot = '<i class="ps-dot" title="Changed"></i>' if changed else ""
        face, style, cls = I("cards") + f'<span class="ps-nm">{p["bird"]}</span>{dot}', f' style="{p["style"]}"', "ps"
        title = f'Preset {p["bird"]}: your next thread is {NEXT(p)}. Pick another'
    cls += " is-open" if open_ else ""
    return f'<span class="pk ps-pk"><button class="{cls}" type="button" aria-haspopup="menu" aria-expanded="{str(open_).lower()}"{style} title="{E(title)}">{face}{I("down", "i caret")}</button>{menu}</span>'


def bar(p=None, changed=(), open_=False, menu="", base=None):
    """The row under the box: the dropdown, then today's words for what it sets."""
    shown = p or base or TODAY
    return (f'<div class="ps-row">{chip(base or p, bool(changed), open_, menu)}<span class="ps-sep" aria-hidden="true"></span>'
            f'<div class="compose-opts"><div class="launch-opts">{words(shown, changed)}</div></div></div>')


def menu(sel="gannet", hover=None, changed_from=None, changed_what="", custom=False, phone=False):
    """The dropdown's menu: every preset, last used first; Custom; a new preset. When the picked one was changed, its
    choices first."""
    top = ""
    if changed_from:
        top = (f'<div class="psm-changed"><span class="psm-note">You changed {changed_what} on <b>{changed_from}</b></span>'
               f'<button class="fb-row fb-row--one" type="button">{I("check")}<span class="fb-nm">Update {changed_from}</span><span class="fb-n">its next threads use it</span></button>'
               f'<button class="fb-row fb-row--one" type="button">{I("plus")}<span class="fb-nm">Save as a new preset</span><span class="fb-n">with a bird of its own</span></button>'
               f'<button class="fb-row fb-row--one" type="button">{I("undo")}<span class="fb-nm">Undo the change</span></button></div><div class="pk-div"></div>')
    if custom:
        top = (f'<div class="psm-changed"><button class="fb-row fb-row--one" type="button">{I("plus")}<span class="fb-nm">Save these as a preset</span><span class="fb-n">with a bird of its own</span></button></div><div class="pk-div"></div>')
    rows = []
    for i, p in enumerate(P):
        on = p["bird"] == sel
        acts = f'<span class="psl-acts"><span class="icon-btn" title="Rename">{I("pencil")}</span><span class="icon-btn" title="Remove">{I("x")}</span></span>' if hover == i else ""
        note = f'<span class="psl-off">{E(p["off"])}</span>' if p.get("off") else ""
        rows.append(
            f'<button class="fb-row psl{" is-on" if on else ""}{" is-off" if p.get("off") else ""}{" is-hover" if hover == i else ""}" type="button" role="menuitemradio">'
            f'{av(p)}<span class="psl-t"><span class="psl-nm">{p["bird"]} {full_mark(p)}<span class="psl-n">next {NEXT(p)}</span></span><span class="psl-spec">{E(spec(p))}</span>{note}</span>'
            f'<span class="psl-r">{acts or f"<span class=\"psl-at\">{p["used"]}</span>"}</span>'
            f'<span class="fb-on">{I("check") if on else ""}</span></button>'
        )
    foot = (f'<div class="pk-div"></div><button class="fb-row fb-row--one psl-new{" is-on" if custom else ""}" type="button">{I("gear")}<span class="fb-nm">Custom</span><span class="fb-n">pick each setting, as today</span><span class="fb-on">{I("check") if custom else ""}</span></button>'
            f'<button class="fb-row fb-row--one psl-new" type="button">{I("plus")}<span class="fb-nm">New preset</span><span class="fb-n">{"from these settings" if custom else "a copy of " + sel}</span></button>')
    head = '<div class="psl-head"><b>Presets</b><span class="muted">last used first</span></div>'
    cls = "fb-menu pk-menu psl-menu" + (" psl-menu--sheet" if phone else "")
    return f'<div class="{cls}" role="menu" aria-label="Presets">{top}{head}<div class="fb-list">{"".join(rows)}{foot}</div></div>'


# The composer card as the demo drew it: its box (Y, what to write, cloud, attach, who sees it, start) and its bar.
COMPOSE = re.search(r'<section class="card compose compose--rail">.*?</section>', FEED, re.S).group(0)
BAR = re.search(r'<div class="compose-bar">.*?</div></div></div>', COMPOSE, re.S).group(0)


def compose_with(row, start="Start thread"):
    c = COMPOSE.replace(BAR, f'<div class="compose-bar">{row}</div>')
    return c.replace('aria-label="Start thread" title="Start thread"', f'aria-label="{start}" title="{start}"')


CSS = """
/* Mock: presets in the composer. Only what's new; the rest is agentbook.css and app.css. */
.install-banner { display: none !important; }
.ps-row { display: flex; flex: 1; align-items: center; gap: 6px; min-width: 0; }
.ps-row .compose-opts { flex: 1; min-width: 0; margin-left: 0; }
.ps-sep { display: none; }
.ps-row .launch-opts { gap: 4px; }
/* the dropdown: the preset picked, in its agent's tint */
.ps-pk { position: relative; flex: none; }
.ps { display: inline-flex; align-items: center; gap: 4px; height: 2rem; padding: 0 5px 0 8px; border: 0; border-radius: 10px; background: var(--tint); color: var(--ink); font: inherit; font-size: 0.8125rem; font-weight: 650; white-space: nowrap; cursor: pointer; box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--hue) 45%, transparent); }
.ps:hover, .ps.is-open { background: color-mix(in srgb, var(--hue) 16%, var(--card)); }
.ps svg.i { width: 15px; height: 15px; color: var(--hue); }
.ps svg.caret { width: 14px; height: 14px; color: var(--ink-3); }
.ps--custom { --hue: var(--ink-2); --tint: var(--well); box-shadow: inset 0 0 0 1px var(--line); }
.ps--custom svg.i { color: var(--ink-2); }
.ps--custom:hover, .ps--custom.is-open { background: var(--hover); }
.ps-dot { width: 7px; height: 7px; margin-left: 1px; border-radius: 50%; background: var(--sun, #e0a100); }
.ps-full { display: inline-flex; color: var(--sun-ink, #8a6100); }
.ps-full svg.i { width: 14px; height: 14px; }
.ps-row .meter { flex: none; width: 15px; height: 11px; color: var(--ink-2); }
.ps-row .meter rect { fill: var(--line-2); }
.ps-row .meter rect.on { fill: currentColor; }
.ps-row .pk--full { color: var(--sun-ink, #8a6100); }
.ps-row .opt.is-changed { box-shadow: inset 0 0 0 1.5px var(--sun, #e0a100); }
/* its menu */
.psl-menu { position: absolute; top: calc(100% + 6px); left: 0; z-index: 40; width: 440px !important; max-width: min(440px, calc(100vw - 32px)) !important; }
.psl-menu .fb-list { max-height: none; }
.psl-head { display: flex; align-items: baseline; gap: 8px; padding: 6px 8px 6px; font-size: 0.875rem; }
.psl-head .muted { font-size: 0.75rem; }
.psl { align-items: flex-start; padding: 7px 8px; }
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
.psl .fb-on, .psl-new .fb-on { align-self: center; width: 16px; margin-left: auto; }
.psl-new .fb-n { margin-left: 6px; color: var(--ink-3); font-size: 0.75rem; font-weight: 450; }
.psm-changed { display: flex; flex-direction: column; padding: 2px 0; }
.psm-changed .fb-n { margin-left: 6px; color: var(--ink-3); font-size: 0.75rem; font-weight: 450; }
.psm-note { padding: 6px 8px 4px; color: var(--ink-2); font-size: 0.8125rem; }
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
.frame--desk.tall { min-height: 760px; }
.frame--desk.taller { min-height: 940px; }
.frame--phone { position: relative; width: 390px; height: 680px; overflow: hidden; border-radius: 28px; background: rgba(18, 24, 33, 0.42); box-shadow: 0 0 0 1px var(--line); }
.frame--phone > .cap { position: absolute; top: 14px; left: 18px; z-index: 50; color: #fff; }
.frame--phone .compose--sheet { position: absolute !important; animation: none !important; }
.frame--phone .psl-menu--sheet { position: absolute; top: auto; right: 0; bottom: 0; left: 0; z-index: 38; width: auto !important; max-width: none !important; padding: 8px 10px 16px; border-radius: 22px 22px 0 0; }
.frame--phone .psl-menu--sheet .psl { padding: 6px 8px; }
.sheet-ps .compose-sheet-picks { display: flex; align-items: center; gap: 6px; overflow-x: auto; scrollbar-width: none; }
.sheet-ps .compose-sheet-picks > * { flex: none; }
.sheet-ps .compose-bar .launch-opts { flex-wrap: wrap; row-gap: 6px; overflow: visible; }
"""


def page(body, title, extra_css="", body_cls=""):
    head = FEED[: FEED.find("</head>")]
    head = re.sub(r"<title>.*?</title>", f"<title>{title}</title>", head)
    return f'{head}<style>{CSS}{extra_css}</style></head><body class="{body_cls}">{SPRITE}{body}</body></html>'


def sheet(p, start, list_open=False):
    """The phone's sheet: its head holds the dropdown and where it goes; its bar the agent and the rest."""
    s = SHEET.replace('class="card compose compose--rail compose--sheet"', 'class="card compose compose--rail compose--sheet sheet-ps"')
    picks = re.search(r'<div class="compose-sheet-picks">.*?</div><button class="compose-sheet-close"', s, re.S).group(0)
    shown = p or TODAY
    head = chip(p) + words(shown, only=("where",))
    s = s.replace(picks, f'<div class="compose-sheet-picks ps-row">{head}</div><button class="compose-sheet-close"')
    old_bar = re.search(r'<div class="compose-bar">.*?</div></div></div>', s, re.S).group(0)
    s = s.replace(old_bar, f'<div class="compose-bar ps-row"><div class="compose-opts"><div class="launch-opts">{words(shown, only=("agent", "model", "mode", "ws"))}</div></div></div>')
    s = s.replace("<span>Start</span>", f"<span>{start}</span>")
    if list_open:
        s += '<div style="position:absolute;inset:0;z-index:37;background:rgba(18,24,33,.42)"></div>' + menu(p["bird"] if p else None, phone=True)
    return s


# feed.html: the demo's feed, its composer on gannet, and its working thread named for it.
g = BY["gannet"]
feed = FEED.replace(COMPOSE, compose_with(bar(g), f"Start {NEXT(g)}"))
feed = feed.replace("<b>Claude finch</b>", "<b>Claude gannet 9</b>")
feed = feed.replace("</head>", f"<style>{CSS}</style></head>", 1)
open(os.path.join(T, "feed.html"), "w").write(feed)

f = BY["falcon"]
falcon_max = dict(f, effort="Max", lv=(5, 4))
board = f"""
<h1>Presets in the composer</h1>
<p class="lede">One dropdown at the front of today's row picks a preset: the agent, model, effort, mode, workspace, branch, where it goes and who sees it, all at once. After it, the row is today's words, showing what the preset sets; each still opens its own menu. Each preset is a bird, and its threads take the bird and the next number: gannet's next is gannet 10. <b>Custom</b>, in the same dropdown, is today's composer. The demo's own content throughout.</p>

<h2>Today</h2>
<div class="frames"><div class="frame frame--desk"><p class="cap">Desktop, the feed</p>{COMPOSE}</div></div>

<h2>Desktop</h2>
<div class="frames">
<div class="frame frame--desk"><p class="cap">1 · gannet picked: the row shows what it sets</p>{compose_with(bar(g), "Start gannet 10")}</div>
<div class="frame frame--desk"><p class="cap">2 · Custom: today's composer, each word picked on its own</p>{compose_with(bar(None), "Start thread")}</div>
<div class="frame frame--desk tall"><p class="cap">3 · The dropdown: presets last used first, then Custom and New</p>{compose_with(bar(g, open_=True, menu=menu("gannet", hover=3)))}</div>
<div class="frame frame--desk taller"><p class="cap">4 · On falcon, effort changed to Max: the dot, and what to do with it</p>{compose_with(bar(falcon_max, changed=("effort",), open_=True, base=f, menu=menu("falcon", changed_from="falcon", changed_what="effort to Max")))}</div>
</div>

<h2>Phone</h2>
<p>The sheet's head holds the dropdown and where it goes; the agent moves down to the bar, with the rest. Its button says what the thread will be called.</p>
<div class="frames">
<div class="frame frame--phone"><p class="cap">gannet picked</p>{sheet(g, "Start gannet 10")}</div>
<div class="frame frame--phone"><p class="cap">The dropdown</p>{sheet(g, "Start gannet 10", list_open=True)}</div>
<div class="frame frame--phone"><p class="cap">Custom</p>{sheet(None, "Start")}</div>
</div>
"""
open(os.path.join(T, "states.html"), "w").write(page(board, "Presets in the composer", BOARD_CSS, "mk"))
print("wrote feed.html, states.html")
