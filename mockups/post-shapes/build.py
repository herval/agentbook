#!/usr/bin/env python3
# Builds mockups/post-shapes/index.html: new shapes for an agent's reply, each in a reply as the thread page draws it
# (agentbook.css), with a real reply from the last two weeks, its names swapped for the repo's stand-ins (tinyshop, Juno,
# tower) and its tax ID made up. Only the new blocks have styles here (shapes.css).
# Usage: python3 build.py   (writes index.html next to it)
import os, re, html

T = os.path.dirname(os.path.abspath(__file__))
ICONS = open(os.path.join(T, "..", "..", "web", "components", "Icon.tsx")).read()
SPRITE = "".join(f'<symbol id="i-{n}" viewBox="0 0 24 24">{d}</symbol>' for n, d in re.findall(r"^  ([a-z0-9]+): '(.*?)',", ICONS, re.M))
I = lambda n: f'<svg class="i"><use href="#i-{n}"></use></svg>'
E = html.escape
CLAUDE = 'style="--hue: #6a4fd1; --tint: #eeeafb;"'
CODEX = 'style="--hue: #1f7a5a; --tint: #e3f3ec;"'
JUNO = 'style="--hue: #b8800f; --tint: #f8efdb;"'


def reply(who, letter, hue, kind, word, line, text, shape, picks=()):
    q = "".join(f'<button class="quick{" quick--first" if i == 0 else ""}" type="button">{E(p)}</button>' for i, p in enumerate(picks))
    paras = "".join(f"<p>{t}</p>" for t in text)
    return f'''<div class="comments"><div class="cmt cmt-agent cmt-shaped" {hue}>
<span class="av av--sm" {hue}>{letter}</span>
<div class="cmt-wide"><div class="cmt-bub"><b>{who}</b>
<div class="md"><p class="verdict"><span class="vchip vchip--{kind}">{word}</span><b>{E(line)}</b></p></div>
<div class="md md-rest is-first">{paras}</div>
{shape}
</div>{f'<div class="quick-row">{q}</div>' if q else ""}</div></div></div>'''


def section(n, name, tool, count, what, today, body):
    return f'''<section class="mk-sec" id="s{n}">
<div class="mk-side">
<p class="mk-n">{n}</p>
<h2>{name}</h2>
<p class="mk-tool"><code>{tool}</code></p>
<p>{what}</p>
<p class="mk-count">{count}</p>
<blockquote class="mk-today"><b>Today, in prose</b>{today}</blockquote>
</div>
<div class="mk-main">{body}</div>
</section>'''


def copy(v):
    return f'<span class="sh-copy"><code>{E(v)}</code><button type="button" title="Copy">{I("copy")}</button></span>'


# 1. Where it stands: the stops a change goes through, ticked as far as it got, with a button on the next one.
STANDS = f'''<div class="sh sh-stand">
<ol>
<li class="is-done"><i></i><b>Branch</b><small>worktree-barbet-ping</small></li>
<li class="is-done"><i></i><b>Main</b><small>94f25ed</small></li>
<li><i></i><b>Pushed</b><small>5 ahead of origin</small><button class="btn btn--line btn--sm" type="button">Push</button></li>
<li><i></i><b>Running</b><small>needs a restart</small><button class="btn btn--line btn--sm" type="button">Restart</button></li>
</ol>
</div>'''
S1 = reply("Claude barbet", "C", CLAUDE, "done", "Done", "Merged into main; all 222 tests pass",
           ["Barbet can ping Claude in once your running agentbook restarts. Four tests failed once and passed on their retry, the same OpenClaw and process-gone ones that flaked before."],
           STANDS, ["Push and restart", "Not now"])

# 2. Your move: the steps only the person can do, in the reply, with what to copy and where; one button when done.
MOVE = f'''<div class="sh sh-move">
<h4>{I("hand")}<span>Your move</span><small>in the Chrome tab, on Meta's Business Verification</small></h4>
<ol>
<li><span>Type the tax ID in the empty field</span>{copy("12.345.678/0001-90")}</li>
<li><span>Click <b>Next</b></span></li>
</ol>
<div class="sh-move-f"><button class="btn btn--dark btn--sm" type="button">{I("check")}Done, go on</button><span class="muted">Then I fill in the address, phone, email and website, and stop before Submit.</span></div>
</div>'''
S2 = reply("Claude ibis", "C", CLAUDE, "needs_you", "Needs you", "Verification started; Meta's form waits for you to type the CNPJ",
           ["I set Brazil and Private Company (Meta's closest match for an LTDA), with TINYSHOP PARTICIPACOES LTDA as the legal name and Tinyshop as the trade name."],
           MOVE)

# 3. Calls I made: what the agent decided on its own, each with the other way as a button.
CALLS = f'''<div class="sh sh-calls">
<h4>Calls I made <small>2</small></h4>
<ul>
<li><span><b>A title no playlist has</b> makes a new playlist, as visible as the video. A typo makes a stray one.</span><button class="btn btn--line btn--sm" type="button">Refuse it instead</button></li>
<li><span><b>When YouTube says no</b>, the video still publishes and the post shows <code>PLAYLIST_NOT_SET</code> with YouTube's reason.</span><button class="btn btn--line btn--sm" type="button">Fail the post instead</button></li>
</ul>
</div>'''
S3 = reply("Claude dunlin", "C", CLAUDE, "done", "Done", "PR #8: YouTube posts can name a playlist, and the video goes in once live",
           ["Agents set <code>options.youtubePlaylist</code> to a playlist's id, link or title. It isn't merged or deployed yet; all 96 tests pass after rebasing on main."],
           CALLS, ["Merge and deploy it", "Show me the PR"])

# 4. Wording: words that changed, old struck through over new, and why.
WORDS = f'''<div class="sh sh-words">
<div class="sh-words-row"><small>Cover</small><s>HE SAID / HE'D GO / OUT THERE</s><ins>NO ONE / COULD REACH / THE FIRE</ins></div>
<div class="sh-words-row"><small>Title</small><ins>A 22-Year-Old Teacher Climbed Out of a Bomber Mid-Flight</ins></div>
<p class="sh-why">The old cover repeated the title's "climbed out". Now the title says what he did and the cover says why he had to.</p>
<div class="sh-acts"><button class="btn btn--line btn--sm" type="button">{I("undo")}Switch the cover back</button></div>
</div>'''
S4 = reply("Juno", "J", JUNO, "done", "Done", "New title set, and the cover now says “No one could reach the fire”",
           ["The video is unchanged, since the title never shows on screen. Nothing is scheduled."],
           WORDS, ["Schedule it", "Try another cover"])

# 5. Breakdown: one whole, split into its parts, sized.
PARTS = [("Source, committed", 345, "in git", "is-in"), ("Audition frames", 3200, "styles/ligne-claire-25d/audition/work", "is-out"), ("Other stills", 500, "look-check, build, test, out", "is-out2")]
TOT = sum(p[1] for p in PARTS)
fmt = lambda mb: f"{mb/1000:.1f} GB" if mb >= 1000 else f"{mb} MB"
BAR = "".join(f'<span class="{c}" style="flex-grow:{mb}" title="{E(n)}"></span>' for n, mb, _, c in PARTS)
LEG = "".join(f'<li><i class="{c}"></i><b>{E(n)}</b><span>{fmt(mb)}</span><small>{E(w)}</small></li>' for n, mb, w, c in PARTS)
BREAK = f'''<div class="sh sh-parts">
<h4>The project folder <small>{fmt(TOT)}</small></h4>
<div class="sh-bar">{BAR}</div>
<ul>{LEG}</ul>
</div>'''
S5 = reply("Claude osprey", "C", CLAUDE, "done", "Done", "Working tree is clean: 9 commits on main, not pushed",
           ["The renders stay on disk, now in <code>.gitignore</code>, since the project code can render them again. I also ignored <code>.scratch/</code>: it holds saved Metricool responses that may contain login data."],
           BREAK)

# 6. Clip with cues: a recording with the moments to check, a tap plays from just before each.
CUES = [(38.5, "The 1.5 s silence, where the cable snaps"), (49.8, "Listen: “the daily orders” may run into the TNT line")]
LEN = 56.7
WAVE = "".join(f'<i style="height:{h}%"></i>' for h in [28, 44, 62, 50, 70, 38, 56, 80, 64, 46, 72, 58, 34, 66, 76, 52, 40, 68, 74, 48, 60, 36, 54, 70, 62, 44, 30, 58, 72, 50, 66, 42, 6, 4, 5, 58, 70, 52, 64, 76, 46, 60, 72, 40, 54, 66, 48, 62, 38, 26])
MARKS = "".join(f'<b class="sh-cue-m" style="left:{t / LEN * 100:.1f}%"><span>{i + 1}</span></b>' for i, (t, _) in enumerate(CUES))
CUEL = "".join(f'<li><button type="button"><span class="n">{i + 1}</span>{I("play")}{t:.1f} s</button>{E(w)}</li>' for i, (t, w) in enumerate(CUES))
CLIP = f'''<div class="sh sh-clip">
<div class="sh-clip-top"><button class="sh-play" type="button">{I("play")}</button><div class="sh-wave">{WAVE}{MARKS}</div><small>{LEN} s</small></div>
<ol>{CUEL}</ol>
</div>'''
S6 = reply("Juno", "J", JUNO, "done", "Done", "Narration recorded and timed: 56.7 s, beat lands on the cable snap",
           ["It runs a few seconds over the 53 s estimate because Brian reads more slowly on v4, and cost 479 ElevenLabs credits. The motion test runs 0.5 s long, so its last hold on the stopped Goliath gets trimmed."],
           CLIP, ["Sounds right, cut it", "Re-record line 2"])

# 7. How it flows: a numbered walk down, who does each step, the one that matters lit. Instead of boxes and arrows.
FLOW = [("Agent's shell", "runs <code>agentbook-cli vault run OPENAI_API_KEY -- python eval.py</code>", ""),
        ("agentbook-cli", "checks <code>local.key</code>, knows which thread asks, sends the thread and the key's name", ""),
        ("Your hub", "checks the key's rules (agent, workspace, machine) and logs the use", "is-on"),
        ("You", "only for an Ask first key: approve the card with a passkey", "is-if"),
        ("The command", "runs with the key in its environment only; the CLI keeps it in memory for 5 min", ""),
        ("agentbook", "gets the output with the value replaced by <code>[redacted: OPENAI_API_KEY]</code>", "is-done")]
FLOWL = "".join(f'<li class="{c}"><span class="sh-who">{E(w)}</span><span>{t}</span>{"<em>if marked</em>" if c == "is-if" else ""}</li>' for w, t, c in FLOW)
FLOWB = f'''<div class="sh sh-flow"><h4>How a command gets a key</h4><ol>{FLOWL}</ol></div>'''
S7 = reply("Claude robin", "C", CLAUDE, "found", "Found it", "A command gets a key without its agent ever seeing the value",
           ["The hub is the only new piece: it already knows every thread, so the rules live there, and the CLI just asks it."],
           FLOWB, ["Build it", "What about remote machines?"])

# 8. Cases: what happens in each case, good and bad at a glance.
CASES = [("Only on tower", "Stays as it is", "is-ok"),
         ("On both, size or time differ", "Overwritten by your copy, even when tower's is newer. No backup.", "is-bad"),
         ("On both, size and time match", "Skipped", ""),
         ("A folder on both", "Merged: tower keeps its own files plus yours", "")]
CASEL = "".join(f'<li class="{c}"><b>{E(a)}</b><span>{E(b)}</span></li>' for a, b, c in CASES)
CASEB = f'''<div class="sh sh-cases"><h4>What happens to each file</h4><ul>{CASEL}</ul>
<p class="sh-cases-f">Keep newer files on tower {copy("-u")} &nbsp; See it first {copy("-n -i")}</p></div>'''
S8 = reply("Claude kite", "C", CLAUDE, "found", "Found it", "Same-path files get overwritten by your local copy; tower-only files stay",
           ["So any edit made on tower to a file you also have here is lost the next time it runs."],
           CASEB, ["Add -u to the script", "Do a dry run"])

# 9. Still open: what's left once the turn ends, and whose it is: yours, or mine once you say.
OPEN = f'''<div class="sh sh-open">
<h4>Still open <small>2</small></h4>
<ul>
<li><span class="sh-own is-you">Yours</span><span>The 4 old Oldshop posts are still live on Instagram, and the bio link still points at them. Only the Instagram app can change those.</span></li>
<li><span class="sh-own">Mine</span><span>Reconnecting a renamed account adds a second channel instead of updating the first. A code change and a deploy.</span><button class="btn btn--line btn--sm" type="button">Do it</button></li>
</ul>
</div>'''
S9 = reply("Claude dunlin", "C", CLAUDE, "done", "Done", "Old @oldshop.app channel deleted; @tinyshop is the brand's only Instagram",
           ["The Tinyshop brand has 2 channels now, the Facebook Page and @tinyshop, and the follower total is back to 25."],
           OPEN)

SECS = [
    (1, "Where it stands", "ab_stands", "680 replies spent a sentence on it (17%)", "How far a change got: branch, main, pushed, running, live, tried for real. agentbook fills the git stops itself; the agent adds the rest. The next stop has its button.", "“It's merged into main as one commit (94f25ed, merge 51f3c1f). Main isn't pushed and is now 5 commits ahead of origin… Your running agentbook needs a restart.”", S1),
    (2, "Your move", "ab_move", "234 replies, and 109 to-dos agents left you", "Steps only you can do, in the reply, where you read them: where to go, what to copy, one button when done. Instead of a to-do on your Tasks for each.", "“The cursor is in the empty tax ID field, so type 12.345.678/0001-90 there, click Next, and tell me.”", S2),
    (3, "Calls I made", "ab_calls", "129 replies", "What the agent decided on its own, each with the other way as a button. Instead of an ab_todo with answers, or “say if you'd rather” lost in a paragraph.", "“Tinyshop creates one, as visible as the video. That's my choice, and it means a typo makes a stray playlist. Say if you'd rather that be refused.”", S3),
    (4, "Still open", "ab_open", "183 replies", "What's left when the turn ends, and whose: yours (no button, it's out of agentbook) or the agent's once you say (Do it).", "“Two things are still open. The 4 old Oldshop posts are still live… Also, reconnecting a renamed account still adds a second channel… I can change Tinyshop…”", S9),
    (5, "Wording", "ab_wording", "104 replies", "Words that changed: titles, captions, cover text, a prompt, the page's copy. Old over new, why, and the way back.", "“I also changed the cover words to “NO ONE / COULD REACH / THE FIRE”. “HE SAID / HE'D GO / OUT THERE” repeated the title's “climbed out”…”", S4),
    (6, "Clip with cues", "ab_clip", "201 replies about audio or video", "A recording with the moments to check marked on it; a tap plays from just before one.", "“The 1.5-second silence starts at 38.5 s… Listen at 49.8 s: the voice may run “the daily orders” straight into the TNT line…”", S6),
    (7, "How it flows", "ab_flow", "instead of 43 diagrams", "How something works, as numbered steps down the page, each with who does it, the one that matters lit. Reads on a phone; ab_diagram's columns of boxes don't.", "ab_diagram: six boxes in three columns, arrows labeled “the name”, “thread + name”, “if marked”, “yes”, “the value”, “output”.", S7),
    (8, "Cases", "ab_cases", "not counted: hard to find by pattern", "What happens in each case, the bad ones red: sync rules, permissions, what's kept and what's lost.", "“Files that exist only on tower are left alone. A file that also exists here at the same path gets overwritten by your local copy whenever its size or modification time differs…”", S8),
    (9, "Breakdown", "ab_breakdown", "151 replies with 3+ sizes or costs", "One whole split into its parts: disk, money, time, credits. The biggest part is obvious before reading a number.", "“I committed about 345 MB of source and left 3.7 GB of renders out of git… Most of that 3.7 GB (3.2 GB) is the frame folders under styles/ligne-claire-25d/audition/work.”", S5),
]

PAGE = f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>New reply shapes (mock)</title>
<link rel="stylesheet" href="../../web/fonts/fonts.css">
<link rel="stylesheet" href="../../web/agentbook.css">
<link rel="stylesheet" href="shapes.css">
</head><body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true">{SPRITE}</svg>
<main class="mk">
<header class="mk-head">
<h1>New reply shapes</h1>
<p>Nine shapes for what agents write today as prose, each in a real reply from the last two weeks. The counts are of the 4,120 replies since Nov 29. Three of them (Your move, Calls I made, Still open) would take over most of what agents now leave as to-dos, and How it flows would take over from the diagram.</p>
</header>
{"".join(section(*s) for s in SECS)}
</main>
</body></html>'''

open(os.path.join(T, "index.html"), "w").write(PAGE)
print("wrote index.html", len(PAGE))
