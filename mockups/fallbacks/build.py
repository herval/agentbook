#!/usr/bin/env python3
"""python3 build.py [base]: index.html, one file that opens with no network. With the address of a running demo
(DEMO_PORT=4871 node test/demo.ts, then src/profile.html saved from Claude's About tab), its stylesheets are taken again
into src/app.css."""
import base64, mimetypes, os, re, sys, urllib.request
from urllib.parse import urljoin

T = os.path.dirname(os.path.abspath(__file__))
P = lambda *a: os.path.join(T, *a)
if len(sys.argv) > 1:
    base = sys.argv[1]
    get = lambda u: urllib.request.urlopen(u).read()
    out = ""
    for sheet in ("/fonts/fonts.css", "/agentbook.css", "/app.css"):
        at = urljoin(base, sheet)
        def asset(m):
            u = m.group(2)
            if u.startswith(("data:", "#")): return m.group(0)
            try: b = get(urljoin(at, u))
            except Exception as e: print("left out", u, e); return "url()"
            kind = "font/woff2" if u.split("?")[0].endswith("woff2") else mimetypes.guess_type(u.split("?")[0])[0] or "application/octet-stream"
            return f"url(data:{kind};base64,{base64.b64encode(b).decode()})"
        out += re.sub(r"""url\((["']?)([^"')]+)\1\)""", asset, get(at).decode()) + "\n"
    open(P("src", "app.css"), "w").write(out)

page = open(P("src", "profile.html")).read()
# The theme's art (the logo), from web/themes.
def art(m):
    f = P("..", "..", "web", m.group(1))
    kind = mimetypes.guess_type(f)[0]
    return f'url("data:{kind};base64,{base64.b64encode(open(f, "rb").read()).decode()}")'
page = re.sub(r'url\((?:"|&quot;)\./(themes/[^"&]+)(?:"|&quot;)\)', art, page)
avatar = lambda href: re.search(r'<span class="av[^"]*av--pic" style="([^"]*)"><img[^>]*src="([^"]*)"', page[page.index(href):]).groups()
import html, json
AV = {k: dict(zip(("style", "src"), map(html.unescape, avatar(f'href="#/agents/{k}"')))) for k in ("claude", "codex")}

page = re.sub(r"<script\b.*?</script>|<link\b[^>]*>|<noscript.*?</noscript>", "", page, flags=re.S)
page = re.sub(r"<title>.*?</title>", "<title>Fallbacks card (mock)</title>", page, flags=re.S)
page = re.sub(r'<div class="install-banner".*?(?=<div class="shell|<main|<section class="profile-top)', "", page, count=1, flags=re.S)
page = re.sub(r'<div><section class="card box"><h3>Files .*?</section></div>', "<div></div>", page, flags=re.S)
at = page.index("lims-card")
end = page.index("</section></div>", at) + len("</section></div>")
page = page[:end] + '<div><section class="card box fbk-card" id="fbk"></section></div>' + page[end:]
page = page.replace('<section class="profile-top', '<div id="mk-profile"><section class="profile-top', 1)
body_at = page.index('<div class="prof-body"')
# the end of prof-body: balance the divs
depth, i = 0, body_at
for m in re.finditer(r"<div\b|</div>", page[body_at:]):
    depth += 1 if m.group(0) != "</div>" else -1
    if not depth:
        i = body_at + m.end()
        break
page = page[:i] + '</div><div class="mk-thread" id="mk-thread" hidden></div>' + page[i:]
R = lambda f: open(P(f)).read()
page = page.replace("</head>", f"<style>{R('src/app.css')}</style><style>{R('mock.css')}</style></head>", 1)
# The theme's colours come after the stylesheet, as on the page.
colors = re.search(r'<style id="edition-colors">.*?</style>', page, re.S).group(0)
page = page.replace(colors, "", 1).replace("</head>", colors + "</head>", 1)
foot = f"""<div class="fb-menu pk-menu run-menu fbk-pop" id="fbk-pop" role="dialog" aria-label="Fallback" hidden></div>
<div class="mk" role="group" aria-label="Mock"><button type="button" data-view="profile">Claude's profile</button><button type="button" data-view="thread">Thread at the limit</button></div>
<script>window.AVATARS={json.dumps(AV)};
{R('mock.js')}</script>"""
page = page[: page.rindex("</body>")] + foot + "</body></html>"
open(P("index.html"), "w").write(page)
print("index.html", len(page) // 1024, "KB")
