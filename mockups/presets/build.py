#!/usr/bin/env python3
# Builds mockups/presets/{feed,states,phone}.html: the composer's picks (agent, model, effort, mode, workspace, branch,
# where it goes, who sees it) bundled into presets, listed by when you last started a thread with each.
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
PATO = "--hue: #d9434b; --tint: #fce8e9;"


def meter(levels, at, cls="meter"):
    n, w, gap = max(2, levels), 15, 1.2
    bw = (w - gap * (n - 1)) / n
    bars = "".join(f'<rect x="{i * (bw + gap):.2f}" y="{11 - (2.6 + 8.4 * i / (n - 1)):.2f}" width="{bw:.2f}" height="{2.6 + 8.4 * i / (n - 1):.2f}" rx="0.65"{" class=\"on\"" if i <= at else ""}></rect>' for i in range(n))
    return f'<svg class="{cls}" viewBox="0 0 15 11" aria-hidden="true">{bars}</svg>'


def av(p, cls="av av--xs"):
    face = f'<span class="em">{p["em"]}</span>' if p.get("em") else p["letter"]
    return f'<span class="{cls}" style="{p["style"]}">{face}</span>'


# The presets, most recently used first: what each one sets, as the composer's menus name it.
P = [
    dict(id="dashy-tree", name="dashy · new worktree", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Opus", effort="Extra high", lv=(5, 3), mode="Auto", ws="dashy", branch="new worktree", where=("home", "Feed"), vis="Private", used="12m", n=14),
    dict(id="platform-main", name="platform · main", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Sonnet", effort="High", lv=(5, 2), mode="Full", ws="platform", branch="main", where=("home", "Feed"), vis="Private", used="2h", n=6),
    dict(id="cleanup", name="platform cleanup", agent="Codex", at="orchard", letter="Co", style=CODEX, model="gpt-6-astra", effort="Medium", lv=(4, 1), mode="Auto", ws="platform", branch="new worktree", where=("group", "platform cleanup", "🧹", "--hue: #b8800f; --tint: #f8efdb;"), vis="platform cleanup", used="yesterday", n=9),
    dict(id="reliability", name="Reliability: platform", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Opus", effort="High", lv=(5, 2), mode="Auto", ws="platform", branch="main", where=("page", "Reliability: platform", "📈", CLAUDE), vis="Private", used="yesterday", n=3),
    dict(id="pato", name="Pato", agent="Pato", at="tower", letter="P", em="🦆", style=PATO, model=None, effort=None, lv=None, mode=None, ws=None, branch=None, where=("home", "Feed"), vis="Private", used="2d", n=4),
    dict(id="dashy-plan", name="dashy · Plan", agent="Claude", at="orchard", letter="C", style=CLAUDE, model="Fable", effort="Max", lv=(5, 4), mode="Plan", ws="dashy", branch="main", where=("home", "Feed"), vis="Private", used="4d", n=2),
    dict(id="dashy-04", name="dashy 0.4", agent="Claude", at="laptop", letter="C", style=CLAUDE, model="Opus", effort="Extra high", lv=(5, 3), mode="Auto", ws="dashy", branch="new worktree", where=("group", "dashy 0.4", "🚀", "--hue: #c2418f; --tint: #fae6f1;"), vis="dashy 0.4", used="1w", n=5, off="laptop is off: it starts when it's back"),
]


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


def spelled(p, menus={}, full_agent=True):
    """The preset in use, spelled out: its settings as the words the composer shows today, each one opening its menu."""
    parts = [opt(av(p) + f'<span class="opt-v opt-v--strong">{p["agent"]}</span>' + (f'<span class="opt-sub">@ {p["at"]}</span>' if full_agent else ""), "Agent", menu=menus.get("agent", ""))]
    if p["model"]:
        parts.append(f'<span class="opt-pair">{opt(f"<span class=\"opt-v opt-v--strong\">{p["model"]}</span>", "Model", menu=menus.get("model", ""))}{opt(meter(*p["lv"]), "Effort")}</span>')
    if p["mode"]:
        full = p["mode"] == "Full"
        parts.append(opt(I("hand") + f'<span class="opt-v">{"Full access" if full else p["mode"]}</span>', "Mode", cls="opt pk--full" if full else "opt"))
    if p["ws"]:
        tree = p["branch"] == "new worktree"
        parts.append(f'<span class="opt-pair">{opt(I("folder") + f"<span class=\"opt-v opt-v--strong\">{p["ws"]}</span>", "Workspace")}<span class="opt-slash" aria-hidden="true">/</span>{opt(I("worktree" if tree else "branch") + f"<span class=\"opt-v\">{"new" if tree else p["branch"]}</span>", "Branch")}</span>')
    else:
        parts.append(opt(I("folder") + '<span class="opt-v">No workspace</span>', "Workspace"))
    parts.append(opt(where_face(p["where"]), "Where it goes"))
    return "".join(parts)


def folded(p, on=False, extra=""):
    full = p["mode"] == "Full"
    mark = f'<span class="ps-full" title="Full access: never asks">{I("hand")}</span>' if full else ""
    w = p["where"]
    lead = av(p)
    return f'<button class="ps{" ps--on" if on else ""}{" ps--off" if p.get("off") else ""}{extra}" type="button" style="{p["style"]}" title="{E(spec(p))}">{lead}<span class="ps-nm">{E(p["name"])}</span>{mark}</button>'


def all_btn(n, open_=False):
    return f'<button class="ps ps--all{" is-open" if open_ else ""}" type="button" aria-haspopup="menu" title="All your presets, last used first">All {n}{I("down", "i caret")}</button>'


NEW = f'<button class="ps ps--new" type="button" title="New preset: a copy of the one in use, to change">{I("plus")}New</button>'
NEW_ICON = f'<button class="ps ps--new ps--icon" type="button" aria-label="New preset" title="New preset: a copy of the one in use, to change">{I("plus")}</button>'


def row_a(sel=0, folded_n=1, menus={}, menu_all="", new_open=None):
    """Option A: the preset in use spelled out in a tinted band, the next ones folded to their names, New, and the list."""
    p = P[sel]
    others = [q for i, q in enumerate(P) if i != sel][:folded_n]
    band = f'<div class="ps-band" style="{p["style"]}" title="{E(p["name"])}: {E(spec(p))}">{spelled(p, menus, full_agent=False)}</div>'
    if new_open:
        band = new_open
    return f'<div class="ps-row" role="group" aria-label="Preset">{band}{"".join(folded(q) for q in others)}{NEW_ICON}<span class="ps-end">{all_btn(len(P), bool(menu_all))}{menu_all}</span></div>'


def row_b(sel=0, n=4, hover=False):
    """Option B: names only. The one in use is ticked; what it sets shows on hover and in the list."""
    p = P[sel]
    pills = []
    for i, q in enumerate(P[:n]):
        card = ""
        if hover and i == sel:
            card = hover_card(q)
        pills.append(f'<span class="pk">{folded(q, on=i == sel)}{card}</span>')
    return f'<div class="ps-row" role="group" aria-label="Preset">{"".join(pills)}{NEW}<span class="ps-end">{all_btn(len(P))}</span></div>'


def hover_card(p):
    rows = [("Agent", av(p) + f'{p["agent"]} <span class="muted">@ {p["at"]}</span>')]
    if p["model"]:
        rows.append(("Model", f'{p["model"]} {meter(*p["lv"])} <span class="muted">{p["effort"].lower()}</span>'))
    if p["mode"]:
        rows.append(("Mode", I("hand") + (" Full access" if p["mode"] == "Full" else " " + p["mode"])))
    if p["ws"]:
        tree = p["branch"] == "new worktree"
        rows.append(("Works in", I("folder") + f' {p["ws"]} <span class="muted">/</span> ' + I("worktree" if tree else "branch") + f' {p["branch"]}'))
    rows.append(("Goes", where_face(p["where"], "")))
    rows.append(("Who sees it", I("lock") + f' {p["vis"]}'))
    body = "".join(f"<dt>{k}</dt><dd>{v}</dd>" for k, v in rows)
    return f'<div class="ps-card"><div class="ps-card-h"><b>{E(p["name"])}</b><span class="muted">used {p["used"]} ago · {p["n"]} threads</span></div><dl>{body}</dl><div class="ps-card-f"><span>Click a word in the list to change it</span></div></div>'


def full_mark(p):
    return f' <span class="ps-full">{I("hand")}</span>' if p["mode"] == "Full" else ""


def list_menu(sel=0, phone=False, hover_row=None):
    """Every preset, last used first: its name, what it sets, when you last used it. Rename and remove on hover."""
    rows = []
    for i, p in enumerate(P):
        acts = f'<span class="psl-acts"><span class="icon-btn" title="Rename">{I("pencil")}</span><span class="icon-btn" title="Remove">{I("x")}</span></span>' if (hover_row == i or (phone and i == sel)) else ""
        note = f'<span class="psl-off">{E(p["off"])}</span>' if p.get("off") else ""
        rows.append(
            f'<button class="fb-row psl{" is-on" if i == sel else ""}{" is-off" if p.get("off") else ""}{" is-hover" if hover_row == i else ""}" type="button" role="menuitemradio">'
            f'{av(p)}<span class="psl-t"><span class="psl-nm">{E(p["name"])}{full_mark(p)}</span><span class="psl-spec">{E(spec(p))}</span>{note}</span>'
            f'<span class="psl-r">{acts or f"<span class=\"psl-at\">{p["used"]}</span>"}</span>'
            f'<span class="fb-on">{I("check") if i == sel else ""}</span></button>'
        )
    foot = f'<div class="pk-div"></div><button class="fb-row fb-row--one psl-new" type="button">{I("plus")}<span class="fb-nm">New preset</span><span class="fb-n">starts as a copy of the one in use</span></button>'
    cls = "fb-menu pk-menu psl-menu" + (" psl-menu--sheet" if phone else "")
    head = '<div class="psl-head"><b>Presets</b><span class="muted">last used first</span></div>'
    return f'<div class="{cls}" role="menu" aria-label="Presets">{head}<div class="fb-list">{"".join(rows)}{foot}</div></div>'


def agent_menu():
    h = open(os.path.join(T, "src", "menu0.html")).read()
    h = h.replace(' pk-menu--fixed', '').replace('style="top: 225px; left: 374px;"', 'style="top: calc(100% + 6px); left: 0;"')
    return h


# The composer card as the demo drew it: its box (Y, what to write, cloud, attach, who sees it, start) and its bar.
COMPOSE = re.search(r'<section class="card compose compose--rail">.*?</section>', FEED, re.S).group(0)
BAR = re.search(r'<div class="compose-bar">.*?</div></div></div>', COMPOSE, re.S).group(0)


def compose_with(row, cls=""):
    return COMPOSE.replace(BAR, f'<div class="compose-bar">{row}</div>').replace('class="card compose compose--rail"', f'class="card compose compose--rail{cls}"')


CSS = """
/* Mock: presets in the composer. Only what's new; the rest is agentbook.css and app.css. */
.install-banner { display: none !important; }
.ps-row { display: flex; flex: 1; align-items: center; gap: 6px; min-width: 0; margin-left: -4px; }
.ps-end { position: relative; margin-left: auto; }
/* a preset, folded to its name */
.ps { display: inline-flex; flex: 0 1 auto; min-width: 0; align-items: center; gap: 6px; height: 2rem; max-width: 220px; padding: 0 10px 0 6px; border: 0; border-radius: 10px; background: var(--well); color: var(--ink-2); font: inherit; font-size: 0.8125rem; font-weight: 550; white-space: nowrap; cursor: pointer; }
.ps:hover { background: var(--hover); color: var(--ink); }
.ps .av { flex: none; }
.ps-nm { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.ps--on { background: var(--tint); color: var(--ink); font-weight: 650; box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--hue) 45%, transparent); }
.ps--on:hover { background: var(--tint); }
.ps--off .av, .ps--off .ps-nm { opacity: 0.5; }
.ps--new, .ps--all { flex: none; }
.ps--icon { width: 2rem; padding: 0; justify-content: center; }
.ps--new { padding: 0 9px 0 6px; gap: 4px; background: none; color: var(--ink-2); box-shadow: inset 0 0 0 1px var(--line-2, var(--line)); }
.ps--new svg.i { width: 15px; height: 15px; }
.ps--all { gap: 3px; padding: 0 4px 0 8px; background: none; color: var(--ink-2); }
.ps--all.is-open { background: var(--well); color: var(--ink); }
.ps--all svg.caret { width: 14px; height: 14px; color: var(--ink-3); }
.ps-full { display: inline-flex; color: var(--sun-ink, #8a6100); }
.ps-full svg.i { width: 14px; height: 14px; }
/* the preset in use, spelled out: today's words, in its agent's tint, each opening its own menu */
.ps-band { display: inline-flex; flex: none; align-items: center; gap: 0; min-width: 0; padding: 0 2px; border-radius: 11px; background: var(--tint); box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--hue) 35%, transparent); }
.ps-band .opt { height: 2rem; gap: 4px; padding: 0 4px; color: var(--ink); }
.ps-band .opt-pair .pk + .pk .opt { padding-left: 2px; }
.ps-band .opt:hover, .ps-band .opt[aria-expanded="true"] { background: color-mix(in srgb, var(--hue) 12%, var(--card)); }
.ps-band .meter, .ps-card .meter { flex: none; width: 15px; height: 11px; color: var(--ink-2); }
.ps-band .meter rect, .ps-card .meter rect { fill: var(--line-2); }
.ps-band .meter rect.on, .ps-card .meter rect.on { fill: currentColor; }
.ps-band .opt-slash { color: color-mix(in srgb, var(--hue) 40%, var(--ink-3)); }
.ps-band .opt-pair { display: inline-flex; align-items: center; }
.ps-band .pk--full { color: var(--sun-ink, #8a6100); }
.ps-band .pk .fb-menu { color: var(--ink); }
.ps-band--new { background: var(--card); box-shadow: inset 0 0 0 1.5px var(--ink); }
.ps-band-label { padding: 0 4px 0 8px; color: var(--ink-3); font-size: 0.75rem; font-weight: 650; }
/* the list: every preset, last used first */
.psl-menu .fb-list { max-height: none; }
.psl-menu { width: 420px !important; max-width: min(420px, calc(100vw - 32px)) !important; right: 0; left: auto; }
.psl-head { display: flex; align-items: baseline; gap: 8px; padding: 6px 8px 8px; font-size: 0.875rem; }
.psl-head .muted { font-size: 0.75rem; }
.psl { align-items: flex-start; padding: 8px; }
.psl .av { margin-top: 1px; }
.psl-t { display: flex; flex: 1; flex-direction: column; gap: 1px; min-width: 0; }
.psl-nm { font-weight: 650; }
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
/* option B's hover card */
.ps-card { position: absolute; top: calc(100% + 8px); left: 0; z-index: 40; width: 300px; padding: 12px 14px; border-radius: 14px; background: var(--card); box-shadow: 0 0 0 1px var(--line), 0 12px 32px rgba(18, 24, 33, 0.14); font-size: 0.8125rem; }
.ps-card-h { display: flex; flex-direction: column; gap: 1px; margin-bottom: 8px; }
.ps-card-h .muted { font-size: 0.75rem; }
.ps-card dl { display: grid; grid-template-columns: 78px 1fr; gap: 6px 8px; margin: 0; }
.ps-card dt { color: var(--ink-3); }
.ps-card dd { display: flex; align-items: center; gap: 5px; margin: 0; font-weight: 550; }
.ps-card dd svg.i { width: 15px; height: 15px; color: var(--ink-3); }
.ps-card dd .meter { width: 15px; height: 11px; }
.ps-card-f { margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--line); color: var(--ink-3); font-size: 0.75rem; }
.muted { color: var(--ink-3); font-weight: 450; }
"""

BOARD_CSS = """
body.mk { margin: 0; padding: 32px 40px 60px; background: var(--bg); color: var(--ink); }
.mk h1 { margin: 0 0 4px; font-size: 1.5rem; }
.mk > p.lede { max-width: 760px; margin: 0 0 22px; color: var(--ink-2); font-size: 0.9375rem; line-height: 1.5; }
.mk h2 { margin: 34px 0 4px; font-size: 1.0625rem; }
.mk h2 + p { max-width: 760px; margin: 0 0 12px; color: var(--ink-2); font-size: 0.875rem; line-height: 1.5; }
.frames { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 28px; }
.frame { flex: none; }
.frame > .cap { margin: 0 0 8px; color: var(--ink-3); font-size: 0.75rem; font-weight: 650; letter-spacing: 0.02em; text-transform: uppercase; }
.frame--desk { width: 680px; }
.frame--desk .compose { margin: 0; }
.frame--desk.tall { min-height: 560px; }
.frame--desk.mid { min-height: 380px; }
.frame--phone { position: relative; width: 390px; height: 560px; overflow: hidden; border-radius: 28px; background: rgba(18, 24, 33, 0.42); box-shadow: 0 0 0 1px var(--line); }
.frame--phone .compose--sheet { position: absolute !important; animation: none !important; }
.frame--phone .psl-menu--sheet { position: absolute; right: 0; bottom: 0; left: 0; top: auto; width: auto !important; max-width: none !important; padding: 8px 10px 16px; border-radius: 22px 22px 0 0; }
.frame--phone .psl-menu--sheet .psl-spec { display: -webkit-box; white-space: normal; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.frame--phone .psl-menu--sheet .psl { padding: 6px 8px; }
.names { display: flex; flex-wrap: wrap; gap: 10px; margin: 6px 0 0; padding: 0; list-style: none; }
.names li { padding: 8px 12px; border-radius: 12px; background: var(--card); box-shadow: 0 0 0 1px var(--line); font-size: 0.8125rem; }
.names li b { display: block; font-size: 0.9375rem; }
.names li.pick { box-shadow: inset 0 0 0 1.5px var(--ink); }
.sheet-preset-head .ps-row { overflow-x: auto; scrollbar-width: none; flex-wrap: nowrap; margin-left: 0; }
.sheet-preset-head .ps-end { display: none; }
.sheet-preset-head .compose-sheet-picks { overflow-x: auto; scrollbar-width: none; }
.sheet-preset-head .compose-sheet-picks .ps-row { overflow: visible; }
.sheet-preset-head .compose-sheet-picks .ps { flex: none; max-width: none; height: 1.75rem; font-size: 0.78125rem; }
.sheet-preset-head .compose-sheet-picks .ps .av { width: 18px; height: 18px; font-size: 9.5px; }
.sheet-preset-head .compose-bar .ps-row { margin-left: 0; }
.sheet-preset-head .compose-bar .ps-band { flex-wrap: wrap; flex: 1; padding: 2px 4px; }
.frame--phone { height: 640px !important; }
"""


def page(body, title, extra_css="", body_cls=""):
    head = FEED[: FEED.find("</head>")]
    head = re.sub(r"<title>.*?</title>", f"<title>{title}</title>", head)
    return f'{head}<style>{CSS}{extra_css}</style></head><body class="{body_cls}">{SPRITE}{body}</body></html>'


# feed.html: the demo's feed, its composer with option A.
row = row_a(0)
feed = FEED.replace(BAR, f'<div class="compose-bar">{row}</div>')
feed = feed.replace("</head>", f"<style>{CSS}</style></head>", 1)
open(os.path.join(T, "feed.html"), "w").write(feed)


# The phone's sheet with presets: its head, the presets folded (scrolling sideways); its bar, the one in use spelled out.
def sheet_a(list_open=False):
    s = SHEET.replace('class="card compose compose--rail compose--sheet"', 'class="card compose compose--rail compose--sheet sheet-preset-head"')
    picks = re.search(r'<div class="compose-sheet-picks">.*?</div><button class="compose-sheet-close"', s, re.S).group(0)
    pres = '<div class="compose-sheet-picks">' + f'<div class="ps-row">{folded(P[0], on=True)}{"".join(folded(q) for q in P[1:4])}</div>' + '</div><button class="compose-sheet-close"'
    s = s.replace(picks, pres)
    bar = re.search(r'<div class="compose-bar">.*?</div></div></div>', s, re.S).group(0)
    s = s.replace(bar, f'<div class="compose-bar"><div class="ps-row"><div class="ps-band" style="{P[0]["style"]}">{spelled(P[0], full_agent=False)}</div></div></div>')
    if list_open:
        s += '<div class="compose-sheet-scrim" style="position:absolute;inset:0;z-index:37;background:rgba(18,24,33,.42)"></div>' + list_menu(0, phone=True).replace('class="fb-menu', 'style="z-index:38" class="fb-menu')
    return s


today_sheet = SHEET
board = f"""
<h1>Presets in the composer</h1>
<p class="lede">The agent, model, effort, mode, workspace, branch, where it goes and who sees it, bundled into one pick. Presets are listed by when you last started a thread with each, a new one starts as a copy of the one in use, and the one in use stays spelled out, so you always see what you're about to send. The demo's own content throughout.</p>

<h2>Today</h2>
<p>Six words under the box, each its own menu: Claude, Opus and its effort, Auto, dashy / main, Feed. Starting a thread on platform with Sonnet on full access means changing four of them.</p>
<div class="frames"><div class="frame frame--desk"><p class="cap">Desktop, the feed</p>{COMPOSE}</div>
<div class="frame frame--phone"><p class="cap" style="position:absolute;top:12px;left:16px;color:#fff">Phone, the sheet</p>{today_sheet}</div></div>

<h2>A · The one in use spelled out, the rest folded (my pick)</h2>
<p>Same row as today. The preset in use sits in its agent's tint, still as words, and a word still opens its own menu; a change there changes that preset. The next presets by last use are folded to their names beside it: one tap switches everything. The <b>+</b> makes a new one, a copy of the one in use. <b>All 7</b> lists them all. At the feed's width one other preset fits beside the one in use, and none when the one in use is long (2).</p>
<div class="frames">
<div class="frame frame--desk"><p class="cap">1 · Pick one</p>{compose_with(row_a(0))}</div>
<div class="frame frame--desk"><p class="cap">2 · Switched to “platform · main”: Sonnet, full access, platform on main</p>{compose_with(row_a(1, 0))}</div>
<div class="frame frame--desk tall"><p class="cap">3 · All 7 presets, last used first; rename and remove on hover</p>{compose_with(row_a(0, menu_all=list_menu(0, hover_row=2)))}</div>
<div class="frame frame--desk mid"><p class="cap">4 · New: a copy of the one in use, its agent menu open first</p>{compose_with(row_a(0, 0, new_open=f'<div class="ps-band ps-band--new" style="{CLAUDE}"><span class="ps-band-label">New</span>{spelled(P[0], menus=dict(agent=agent_menu()), full_agent=False)}</div>'))}</div>
</div>

<h2>A on a phone</h2>
<p>The sheet's head, which holds Claude and Feed today, holds the presets instead, scrolling sideways; its bar spells out the one in use. Tapping the one in use again opens the list.</p>
<div class="frames">
<div class="frame frame--phone">{sheet_a()}</div>
<div class="frame frame--phone">{sheet_a(list_open=True)}</div>
</div>

<h2>B · Names only</h2>
<p>The most room saved: only names, the one in use outlined in its tint. What it sets shows on hover, and in the list. The catch: you can't see what you're about to send without hovering or opening it.</p>
<div class="frames">
<div class="frame frame--desk mid"><p class="cap">Hovering the one in use</p>{compose_with(row_b(0, 3, hover=True))}</div>
</div>

<h2>What to call it</h2>
<ul class="names">
<li class="pick"><b>Presets</b>The word you reached for, and what Raycast calls the same bundle of model and settings. My pick.</li>
<li><b>Setups</b>Plainer, but the feed already says “setups” for other things.</li>
<li><b>Recipes</b>From the Nov 24 top-bar mockups; reads like a list of steps.</li>
<li><b>Shortcuts</b>Sounds like a keyboard thing.</li>
</ul>
"""
open(os.path.join(T, "states.html"), "w").write(page(board, "Presets in the composer", BOARD_CSS, "mk"))
print("wrote feed.html, states.html")
