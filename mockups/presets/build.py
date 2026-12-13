#!/usr/bin/env python3
# Builds mockups/presets/{feed,states}.html: the composer's picks (agent, model, effort, mode, workspace, branch, where
# it goes, who sees it) bundled into presets. One button under the box shows the preset in use with what it sets
# underneath, and opens the saved presets; Custom beside it picks each setting, with a Save as preset box. A saved
# preset is named after a bird; its agent and machine are in the line underneath, with the rest of what it sets.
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
    """An agent's face with the app's status dot in its corner: green while its machine is online, grey while it's off
    (its tooltip says what happens then). A thread of your own has no agent, so no dot."""
    face = f'<span class="em">{p["em"]}</span>' if p.get("em") else p["letter"]
    cls += f' {p["av_cls"]}' if p.get("av_cls") else ""
    dot = "" if p.get("av_cls") == "you" else f'<i class="on on--offline" title="{E(p["off"])}"></i>' if p.get("off") else '<i class="on" title="Online"></i>'
    return f'<span class="{cls}" style="{p["style"]}">{face}{dot}</span>'


# The presets, last used first, each named after a bird no open thread has. An agent that starts the same way every
# time is a preset under its own name.
P = [
    dict(bird="gannet", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Opus", effort="High", lv=(5, 2), mode="Auto", ws="platform", branch="new worktree", where=CLEANUP, vis="platform cleanup", used="now", n=9),
    dict(bird="falcon", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Opus", effort="Extra high", lv=(5, 3), mode="Auto", ws="dashy", branch="new worktree", where=FEEDW, vis="Private", used="12m", n=14),
    dict(bird="puffin", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Sonnet", effort="High", lv=(5, 2), mode="Full", ws="platform", branch="main", where=FEEDW, vis="Private", used="2h", n=6),
    dict(bird="raven", agent="Codex", at="orchard", letter="Co", style=CODEX, model="gpt-6-astra", effort="Medium", lv=(4, 1), mode="Auto", ws="platform", branch="main", where=FEEDW, vis="Private", used="yesterday", n=11),
    dict(bird="crane", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Opus", effort="High", lv=(5, 2), mode="Auto", ws="platform", branch="main", where=RELIABILITY, vis="Private", used="yesterday", n=3),
    dict(bird="merlin", name="Pato", agent="Pato", at="tower", letter="P", em="🦆", style=CODEX, fixed="OpenClaw @ tower · its own setup", model=None, effort=None, lv=None, mode=None, ws=None, branch=None, where=FEEDW, vis="Private", used="2d", n=4),
    dict(bird="godwit", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Fable", effort="Max", lv=(5, 4), mode="Plan", ws="dashy", branch="main", where=FEEDW, vis="Private", used="4d", n=2),
    dict(bird="fulmar", agent="Claude", at="laptop", letter="C", style=CLAUDE, model="Opus", effort="Extra high", lv=(5, 3), mode="Auto", ws="dashy", branch="new worktree", where=DASHY04, vis="dashy 0.4", used="1w", n=5, off="laptop is offline: a thread starts when it's back"),
    dict(bird="you", name="You", agent="You", at=None, letter="Y", av_cls="you", style="", fixed="No agent: the ones you @ join it", model=None, effort=None, lv=None, mode=None, ws=None, branch=None, where=FEEDW, vis="Private", used="", n=0),
]
# Agents that start the same way every time (OpenClaw's, and a thread of your own) are presets as they are; Custom's
# Agent menu has only the agents you set up per thread.
CUSTOM_AGENTS = [("orchard", [dict(agent="Claude", letter="C", style=CLAUDE, on=True), dict(agent="Codex", letter="Co", style=CODEX)]),
                 ("laptop", [dict(agent="Claude", letter="C", style=CLAUDE, off="laptop is offline: a thread starts when it's back")])]
BY = {p["bird"]: p for p in P}
# What Custom holds until you change it: the composer's picks today (src/feed.html's bar).
TODAY = dict(bird=None, agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Opus", effort="Extra high", lv=(5, 3), mode="Auto", ws="dashy", branch="main", where=FEEDW, vis="Private")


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


def sub(p, amber=True):
    """What the preset sets, its agent and machine first, short, in one line; full access in amber."""
    bits = [p["fixed"]] if p.get("fixed") else [f'{E(p["agent"])} @ {E(p["at"])}']
    if p["model"]:
        bits.append(f'{p["model"]} {p["effort"].lower()}')
    if p["mode"]:
        bits.append(('<b class="ps-amber">Full access</b>' if amber else "Full access") if p["mode"] == "Full" else p["mode"])
    if p["ws"]:
        bits.append(f'{p["ws"]} / {p["branch"]}')
    w = p["where"]
    bits.append("Feed" if w[0] == "home" else f'{w[2]} {E(w[1])}')
    return " · ".join(bits)


def title(p):
    return E(p.get("name") or p["bird"])


def preset_btn(p, label=None, open_=False, menu_html="", note=""):
    """The one preset button: its name, and what it sets underneath. It opens the saved presets."""
    name = label or title(p)
    note = f'<span class="psb-tag">{note}</span>' if note else ""
    return (f'<span class="pk psb-pk"><button class="psb{" is-open" if open_ else ""}" type="button" aria-haspopup="menu" aria-expanded="{str(open_).lower()}" style="{p["style"]}" title="{E(spec(p))}">'
            f'{av(p, "av av--sm")}<span class="psb-t"><span class="psb-nm">{name}{note}</span><span class="psb-sub">{sub(p)}</span></span>{I("down", "i caret")}</button>{menu_html}</span>')


def custom_btn(on=False, open_=False, panel=""):
    return (f'<span class="pk psc-pk"><button class="psc{" is-on" if on else ""}{" is-open" if open_ else ""}" type="button" aria-haspopup="dialog" aria-expanded="{str(open_).lower()}" title="Pick each setting yourself">'
            f'{I("gear")}<span>Custom</span>{I("down", "i caret")}</button>{panel}</span>')


def row(p, label=None, list_open=False, custom_on=False, custom_open=False, panel="", note="", hover=None):
    m = menu(p["bird"] if not label else None, hover=hover) if list_open else ""
    return f'<div class="ps-row">{preset_btn(p, label, list_open, m, note)}{custom_btn(custom_on, custom_open, panel)}</div>'


def menu(sel="gannet", hover=None, phone=False):
    """The saved presets, last used first: each one's agent, what else it sets, when last used."""
    rows = []
    for i, p in enumerate(P):
        on = p["bird"] == sel
        acts = "" if p.get("fixed") else f'<span class="psl-acts"><span class="icon-btn" title="Remove">{I("x")}</span></span>' if hover == i else ""
        rows.append(
            f'<button class="fb-row psl{" is-on" if on else ""}{" is-hover" if hover == i else ""}" type="button" role="menuitemradio">'
            f'{av(p)}<span class="psl-t"><span class="psl-nm">{title(p)} {full_mark(p)}</span><span class="psl-spec">{E(sub(p, amber=False))}</span></span>'
            f'<span class="psl-r">{acts if hover == i and acts else f"<span class=\"psl-at\">{p["used"]}</span>"}</span>'
            f'<span class="fb-on">{I("check") if on else ""}</span></button>'
        )
    head = '<div class="psl-head"><b>Presets</b><span class="muted">last used first</span></div>'
    cls = "fb-menu pk-menu psl-menu" + (" psl-menu--sheet" if phone else "")
    return f'<div class="{cls}" role="menu" aria-label="Presets">{head}<div class="fb-list">{"".join(rows)}</div></div>'


def agent_menu():
    """Custom's Agent menu: only the agents you set up per thread."""
    rows = []
    for machine, agents in CUSTOM_AGENTS:
        rows.append(f'<div class="pk-div" role="separator">{machine}</div>')
        for a in agents:
            n = f'<span class="fb-n">{a["n"]}</span>' if a.get("n") else ""
            rows.append(f'<button class="fb-row fb-row--one{" is-on" if a.get("on") else ""}" type="button" role="menuitemradio">{av(a)}<span class="fb-nm">{a["agent"]}</span>{n}<span class="fb-on">{I("check") if a.get("on") else ""}</span></button>')
    foot = '<p class="cs-sub-note">Pato and threads of your own start the same way every time: they\'re in the presets.</p>'
    return f'<div class="fb-menu pk-menu cs-sub" role="menu" aria-label="Agent"><div class="fb-list">{"".join(rows)}</div>{foot}</div>'


def custom_panel(p, changed=(), save=False, phone=False, agent_open=False):
    """Custom: each setting on its own row, as today's menus pick them; at the foot, Save as preset."""
    tree = p["branch"] == "new worktree"
    w = p["where"]
    rows = [
        ("agent", "Agent", av(p) + f'<span>{p["agent"]} <span class="muted">@ {p["at"]}</span></span>'),
        ("model", "Model", f'<span>{p["model"]}</span>'),
        ("effort", "Effort", meter(*p["lv"]) + f'<span>{p["effort"]}</span>'),
        ("mode", "Mode", I("hand") + (f'<span class="ps-amber">Full access</span>' if p["mode"] == "Full" else f'<span>{p["mode"]}</span>')),
        ("ws", "Workspace", I("folder") + f'<span>{p["ws"]}</span>'),
        ("branch", "Branch", I("worktree" if tree else "branch") + f'<span>{"New worktree" if tree else p["branch"]}</span>'),
        ("where", "Goes to", where_face(w, "")),
        ("vis", "Who sees it", I("lock") + f'<span>{E(p["vis"])}</span>'),
    ]
    body = "".join(
        f'<div class="cs-row{" is-changed" if k in changed else ""}"><span class="cs-k">{label}</span><button class="cs-v{" is-open" if agent_open and k == "agent" else ""}" type="button" aria-haspopup="menu">'
        f'<span class="cs-face">{face}</span>{I("down", "i caret")}</button>{agent_menu() if agent_open and k == "agent" else ""}</div>' for k, label, face in rows)
    head = f'<div class="cs-head"><b>Custom</b><span class="muted">pick each setting</span></div>'
    box = f'<span class="cs-box{" is-on" if save else ""}">{I("check") if save else ""}</span>'
    hint = f"It goes in your presets as {p['bird']} when the thread starts" if save else "Keep these settings in your presets"
    foot = f'<label class="cs-save">{box}<span class="cs-save-t"><b>Save as preset</b><span class="muted">{hint}</span></span></label>'
    cls = "fb-menu pk-menu cs-menu" + (" cs-menu--sheet" if phone else "")
    return f'<div class="{cls}" role="dialog" aria-label="Custom settings">{head}{body}{foot}</div>'


# The composer card as the demo drew it: its box (Y, what to write, cloud, attach, who sees it, start) and its bar.
COMPOSE = re.search(r'<section class="card compose compose--rail">.*?</section>', FEED, re.S).group(0)
BAR = re.search(r'<div class="compose-bar">.*?</div></div></div>', COMPOSE, re.S).group(0)


def compose_with(row_html, start="Start thread"):
    c = COMPOSE.replace(BAR, f'<div class="compose-bar">{row_html}</div>')
    return c.replace('aria-label="Start thread" title="Start thread"', f'aria-label="{start}" title="{start}"')


CSS = """
/* Mock: presets in the composer. Only what's new; the rest is agentbook.css and app.css. */
.install-banner { display: none !important; }
.ps-row { display: flex; flex: 1; align-items: center; gap: 8px; min-width: 0; }
/* the preset button: its name, and what it sets underneath */
.psb-pk { position: relative; display: flex; flex: 0 1 auto; min-width: 0; }
.psb { display: flex; flex: 0 1 auto; align-items: center; gap: 7px; min-width: 0; max-width: 100%; height: 44px; padding: 0 6px 0 7px; border: 0; border-radius: 12px; background: var(--well); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
.psb:hover, .psb.is-open { background: var(--hover); }
.psb .av { flex: none; }
.psb-t { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.psb-at { color: var(--ink-3); font-weight: 500; }
.psb-nm { display: flex; align-items: baseline; gap: 6px; font-size: 0.875rem; font-weight: 650; line-height: 1.2; }
.psb-tag { padding: 0 6px; border-radius: 6px; background: var(--ink); color: var(--card); font-size: 0.6875rem; font-weight: 650; line-height: 1.45; }
.psb-sub { overflow: hidden; color: var(--ink-3); font-size: 0.71875rem; font-weight: 450; line-height: 1.3; white-space: nowrap; text-overflow: ellipsis; }
.psb svg.caret { flex: none; width: 15px; height: 15px; color: var(--ink-3); }
.ps-amber { color: var(--sun-ink, #8a6100); font-weight: 600; }
/* Custom, beside it */
.psc-pk { position: relative; flex: none; }
.psc { display: inline-flex; align-items: center; gap: 5px; height: 44px; padding: 0 8px 0 10px; border: 0; border-radius: 12px; background: none; color: var(--ink-2); font: inherit; font-size: 0.8125rem; font-weight: 600; cursor: pointer; box-shadow: inset 0 0 0 1px var(--line); }
.psc:hover, .psc.is-open { background: var(--well); color: var(--ink); }
.psc.is-on { color: var(--ink); box-shadow: inset 0 0 0 1.5px var(--ink); }
.psc svg.i { width: 15px; height: 15px; }
.psc svg.caret { width: 14px; height: 14px; color: var(--ink-3); }
.ps-full { display: inline-flex; color: var(--sun-ink, #8a6100); }
.ps-full svg.i { width: 14px; height: 14px; }
/* the saved presets */
.psl-menu { position: absolute; top: calc(100% + 6px); left: 0; z-index: 40; width: 440px !important; max-width: min(440px, calc(100vw - 32px)) !important; }
.psl-menu .fb-list { max-height: none; }
.psl-head, .cs-head { display: flex; align-items: baseline; gap: 8px; padding: 6px 8px; font-size: 0.875rem; }
.psl-head .muted, .cs-head .muted { font-size: 0.75rem; }
.psl { align-items: flex-start; padding: 7px 8px; }
.psl .av { margin-top: 1px; }
.psl-t { display: flex; flex: 1; flex-direction: column; gap: 1px; min-width: 0; }
.psl-nm { display: flex; align-items: baseline; gap: 6px; font-weight: 650; }
.psl-n { color: var(--ink-3); font-size: 0.75rem; font-weight: 450; }
.psl-spec { overflow: hidden; color: var(--ink-3); font-size: 0.75rem; font-weight: 450; white-space: nowrap; text-overflow: ellipsis; }
.psl-r { flex: none; align-self: center; }
.psl-at { color: var(--ink-3); font-size: 0.75rem; font-weight: 450; }
.psl-acts { display: inline-flex; gap: 2px; }
.psl-acts .icon-btn { width: 26px; height: 26px; }
.psl-acts .icon-btn svg.i { width: 15px; height: 15px; }
.psl.is-hover { background: var(--well); }
.psl.is-on { background: none; }
.psl .fb-on { align-self: center; width: 16px; }
/* Custom's settings */
.cs-menu { position: absolute; top: calc(100% + 6px); right: 0; left: auto; z-index: 40; width: 360px !important; max-width: min(360px, calc(100vw - 32px)) !important; padding: 6px 8px 8px; }
.cs-row { position: relative; display: flex; align-items: center; gap: 10px; padding: 2px 0; }
.cs-v.is-open { background: var(--hover); }
.cs-sub { position: absolute; top: calc(100% + 2px); right: 0; left: 96px; z-index: 5; width: auto !important; }
.cs-sub-note { margin: 4px 0 0; padding: 8px 10px 4px; border-top: 1px solid var(--line); color: var(--ink-3); font-size: 0.75rem; line-height: 1.4; }
.cs-k { flex: none; width: 86px; padding-left: 8px; color: var(--ink-3); font-size: 0.8125rem; }
.cs-v { display: flex; flex: 1; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; height: 32px; padding: 0 6px 0 10px; border: 0; border-radius: 9px; background: var(--well); color: var(--ink); font: inherit; font-size: 0.8125rem; font-weight: 600; cursor: pointer; }
.cs-v:hover { background: var(--hover); }
.cs-face { display: flex; align-items: center; gap: 6px; min-width: 0; white-space: nowrap; }
.cs-face svg.i { width: 15px; height: 15px; color: var(--ink-3); }
.cs-face .meter { width: 15px; height: 11px; color: var(--ink-2); }
.cs-face .meter rect { fill: var(--line-2); }
.cs-face .meter rect.on { fill: currentColor; }
.cs-v svg.caret { flex: none; width: 14px; height: 14px; color: var(--ink-3); }
.cs-row.is-changed .cs-v { box-shadow: inset 0 0 0 1.5px var(--sun, #e0a100); }
.cs-save { display: flex; align-items: flex-start; gap: 10px; margin-top: 8px; padding: 10px 8px 2px; border-top: 1px solid var(--line); cursor: pointer; }
.cs-box { display: grid; flex: none; place-items: center; width: 18px; height: 18px; margin-top: 1px; border-radius: 5px; box-shadow: inset 0 0 0 1.5px var(--ink-3); }
.cs-box.is-on { background: var(--ink); box-shadow: none; color: var(--card); }
.cs-box svg.i { width: 13px; height: 13px; }
.cs-save-t { display: flex; flex-direction: column; gap: 1px; font-size: 0.8125rem; }
.cs-save-t .muted { font-size: 0.75rem; }
.muted { color: var(--ink-3); font-weight: 450; }
"""

BOARD_CSS = """
.reply-mock { display: flex; flex-direction: column; gap: 8px; }
.mention-pop--mock { position: static !important; width: auto !important; }
.mention-pop--mock .mp-rows { max-height: none !important; }
.mp-h-note { margin-left: 4px; color: var(--ink-3); font-weight: 450; text-transform: none; letter-spacing: 0; }
.mp-line .mp-at { margin-left: auto; color: var(--ink-3); font-size: 0.75rem; font-weight: 450; }
.mp-line .ps-full svg { width: 13px; height: 13px; }
.reply-card { margin: 0; padding: 12px 14px; }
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
.frame--desk.tall { min-height: 720px; }
.frame--phone { position: relative; width: 390px; height: 720px; overflow: hidden; border-radius: 28px; background: rgba(18, 24, 33, 0.42); box-shadow: 0 0 0 1px var(--line); }
.frame--phone > .cap { position: absolute; top: 14px; left: 18px; z-index: 50; color: #fff; }
.frame--phone .compose--sheet { position: absolute !important; animation: none !important; }
.frame--phone :is(.psl-menu--sheet, .cs-menu--sheet) { position: absolute; top: auto; right: 0; bottom: 0; left: 0; z-index: 38; width: auto !important; max-width: none !important; padding: 8px 12px 18px; border-radius: 22px 22px 0 0; }
.frame--phone .psl-menu--sheet .psl { padding: 6px 8px; }
.sheet-ps .compose-sheet-picks { display: flex; flex: 1; min-width: 0; }
.sheet-ps .compose-sheet-picks .ps-row { gap: 6px; }
.sheet-ps .psb-sub { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.sheet-ps .psb { height: auto; min-height: 44px; padding-top: 5px; padding-bottom: 5px; }
.sheet-ps .psc span, .sheet-ps .psc svg.caret { display: none; }
.sheet-ps .compose-sheet-picks .psc-pk { flex: none; }
.sheet-ps .psc { padding: 0 8px; }
"""


def page(body, title, extra_css="", body_cls=""):
    head = FEED[: FEED.find("</head>")]
    head = re.sub(r"<title>.*?</title>", f"<title>{title}</title>", head)
    return f'{head}<style>{CSS}{extra_css}</style></head><body class="{body_cls}">{SPRITE}{body}</body></html>'


def sheet(p, start, label=None, overlay="", custom_on=False, note=""):
    """The phone's sheet: its head holds the preset button and Custom; the row of words under the box is gone."""
    s = SHEET.replace('class="card compose compose--rail compose--sheet"', 'class="card compose compose--rail compose--sheet sheet-ps"')
    picks = re.search(r'<div class="compose-sheet-picks">.*?</div><button class="compose-sheet-close"', s, re.S).group(0)
    s = s.replace(picks, f'<div class="compose-sheet-picks">{row(p, label, custom_on=custom_on, note=note)}</div><button class="compose-sheet-close"')
    old_bar = re.search(r'<div class="compose-bar">.*?</div></div></div>', s, re.S).group(0)
    s = s.replace(old_bar, "")
    s = s.replace("<span>Start</span>", f"<span>{start}</span>")
    if overlay:
        s += '<div style="position:absolute;inset:0;z-index:37;background:rgba(18,24,33,.42)"></div>' + overlay
    return s


# A thread's reply box with @ typed, and its @ list, as the demo drew them (src/thread.html, from mention-shoot.mjs).
THREAD = open(os.path.join(T, "src", "thread.html")).read()
_f = THREAD.index('<form class="cmt-form')
_o = THREAD.index('<div class="cmt-opts', _f)
REPLY = THREAD[_f: THREAD.index("</div>", THREAD.index('class="opts-note"', _o)) + 6]
_p = THREAD.index('<div class="mention-pop"')
_k = THREAD.index('<div class="mp-keys">', _p)
POP_KEYS = THREAD[_k: THREAD.index("</div>", _k) + 6]
POP_ROWS = THREAD[THREAD.index('<div class="mp-rows">', _p) + len('<div class="mp-rows">'): _k]
_sec = lambda name: re.search(r'<p class="mp-h mp-h--in">' + re.escape(name) + r'</p>(.*?)(?=<p class="mp-h|$)', POP_ROWS, re.S).group(1)
IN_ROWS = _sec("In this thread")
BRING_ROWS = _sec("Bring into this thread")
JOIN_ROWS = "".join(re.findall(r'<button class="mp-row".*?</button>', _sec("Bring a running thread in as a guest"), re.S)[:2])
# The agents a thread can bring in today that no preset uses: reel, an OpenClaw agent the composer doesn't start.
NO_PRESET = [re.sub(r'(<span class="av av--xs"[^>]*>R)</span>', r'\1<i class="on" title="Online"></i></span>', b, count=1)
             for b in re.findall(r'<button class="mp-row".*?</button>', BRING_ROWS, re.S) if '<span class="mp-name">reel</span>' in b]


def mp_h(t, note=""):
    return f'<p class="mp-h mp-h--in">{t}{f" <span class=\"mp-h-note\">{note}</span>" if note else ""}</p>'


def guest_sub(p):
    """A preset brought into a thread: the thread fixes where it goes and who sees it, and on its own machine its folder."""
    if p.get("fixed"):
        return E(p["fixed"])
    bits = [f'{E(p["agent"])} @ {E(p["at"])}', f'{p["model"]} {p["effort"].lower()}']
    bits.append('<b class="ps-amber">Full access</b>' if p["mode"] == "Full" else p["mode"])
    bits.append("in this thread's folder" if p["at"] == "orchard" else f'{p["ws"]} / {p["branch"]} there')
    return " · ".join(bits)


def preset_mp_row(p):
    return (f'<button class="mp-row" type="button" role="option" style="{p["style"]}">'
            f'<span class="mp-k mp-k--av">{av(p)}</span><span class="mp-t"><span class="mp-line"><span class="mp-name">{title(p)}</span>{full_mark(p)}'
            f'<span class="mp-at">{p["used"]}</span></span><small><span class="mp-sub">{guest_sub(p)}</span></small></span></button>')


def reply_at(rows):
    pop = f'<div class="mention-pop mention-pop--mock" role="listbox"><div class="mp-rows">{rows}</div>{POP_KEYS}</div>'
    return f'<div class="reply-mock">{pop}<div class="card reply-card">{REPLY}</div></div>'


REPLY_TODAY = reply_at(mp_h("In this thread") + IN_ROWS + mp_h("Bring into this thread") + BRING_ROWS + mp_h("Bring a running thread in as a guest") + JOIN_ROWS)
REPLY_NEW = reply_at(mp_h("In this thread") + IN_ROWS + mp_h("Bring into this thread", "your presets, last used first") + "".join(preset_mp_row(p) for p in P if p["bird"] != "you")
                     + mp_h("Agents without a preset") + "".join(NO_PRESET) + mp_h("Bring a running thread in as a guest") + JOIN_ROWS)


# feed.html: the demo's feed, its composer on the last used preset.
g = BY["gannet"]
feed = FEED.replace(COMPOSE, compose_with(row(g)))
feed = feed.replace("</head>", f"<style>{CSS}</style></head>", 1)
open(os.path.join(T, "feed.html"), "w").write(feed)

gmax = dict(g, bird="skua", effort="Max", lv=(5, 4), vis="platform cleanup")
board = f"""
<h1>Presets in the composer</h1>
<p class="lede">Under the box, one button: the preset in use, with what it sets underneath. Clicking it opens the saved presets, last used first. Beside it, <b>Custom</b> opens each setting on its own row, as today's menus pick them, with a <b>Save as preset</b> box at the foot. Each saved preset is named after a bird; its agent and machine lead the line underneath. Agents that start the same way every time, like OpenClaw's Pato, are presets under their own names; Custom's Agent menu has only Claude and Codex. The demo's own content throughout.</p>

<h2>Today</h2>
<div class="frames"><div class="frame frame--desk"><p class="cap">Desktop, the feed</p>{COMPOSE}</div></div>

<h2>Desktop</h2>
<div class="frames">
<div class="frame frame--desk"><p class="cap">1 · The last used preset</p>{compose_with(row(g))}</div>
<div class="frame frame--desk"><p class="cap">2 · Pato picked: OpenClaw starts it its own way</p>{compose_with(row(BY["merlin"]))}</div>
<div class="frame frame--desk tall"><p class="cap">3 · Click the preset: the saved ones, last used first</p>{compose_with(row(g, list_open=True, hover=3))}</div>
<div class="frame frame--desk tall"><p class="cap">4 · Click Custom: each setting on its own row; effort changed to Max</p>{compose_with(row(gmax, note="new", custom_open=True, custom_on=True, panel=custom_panel(gmax, changed=("effort",), save=True)))}</div>
<div class="frame frame--desk"><p class="cap">5 · After Custom, with Save as preset ticked</p>{compose_with(row(gmax, custom_on=True, note="new"))}</div>
<div class="frame frame--desk tall"><p class="cap">6 · Custom's Agent menu: only the agents you set up</p>{compose_with(row(g, custom_open=True, custom_on=True, panel=custom_panel(g, agent_open=True)))}</div>
</div>

<h2>In a thread's reply box: @</h2>
<p>Typing @ in a reply box lists, under Bring into this thread, your presets by their birds, last used first, then the agents no preset uses. A preset brought in keeps its model, effort and mode; the thread sets where it goes and who sees it, and on the thread's machine it works in the thread's folder. The rest of the list (running threads, contacts, threads and pages as context) stays as it is.</p>
<div class="frames">
<div class="frame frame--desk"><p class="cap">Today</p>{REPLY_TODAY}</div>
<div class="frame frame--desk"><p class="cap">With presets</p>{REPLY_NEW}</div>
</div>

<h2>Phone</h2>
<p>The sheet's head holds the preset button and Custom; the row of words under the box is gone. Each opens as a sheet from the bottom.</p>
<div class="frames">
<div class="frame frame--phone"><p class="cap">The last used preset</p>{sheet(g, "Start")}</div>
<div class="frame frame--phone"><p class="cap">The presets</p>{sheet(g, "Start", overlay=menu("gannet", phone=True))}</div>
<div class="frame frame--phone"><p class="cap">Custom</p>{sheet(gmax, "Start", note="new", custom_on=True, overlay=custom_panel(gmax, changed=("effort",), save=True, phone=True))}</div>
</div>
"""
open(os.path.join(T, "states.html"), "w").write(page(board, "Presets in the composer", BOARD_CSS, "mk"))
print("wrote feed.html, states.html")
