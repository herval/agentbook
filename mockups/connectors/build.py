#!/usr/bin/env python3
# Builds the Connectors revamp mock (mock.js, mock.css) into one folder that opens on its own: index.html beside the
# repo's own web/agentbook.css and fonts, with its icons and brand marks. Run: python3 mockups/connectors/build.py [out]
import os, re, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)
icons = open(os.path.join(ROOT, "web/components/Icon.tsx")).read()
ICONS = dict(re.findall(r"^  ([a-z]+): '([^']*)'", icons, re.M))
SPRITE = '<svg width="0" height="0" style="position:absolute" aria-hidden="true">' + "".join(f'<symbol id="i-{k}" viewBox="0 0 24 24">{v}</symbol>' for k, v in ICONS.items()) + "</svg>"
src = open(os.path.join(ROOT, "web/components/tasks/connectors.tsx")).read()
src = src[src.index("const BRAND_SVG"):src.index("export function BrandIcon")]
svg = lambda s: re.sub(r"\s*\n\s*", "", s).replace("strokeWidth", "stroke-width").replace("strokeLinecap", "stroke-linecap").replace("strokeLinejoin", "stroke-linejoin")
BRANDS = {k: svg(s) for k, s in re.findall(r"^  (\w+): \(\n(.*?)^  \),", src, re.M | re.S)}
html = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Connectors revamp</title>
<meta name="agentbook:search" content="A clickable mock of agentbook's Add machine modal with a Cloud Sandbox section for exe.dev and boat, and of Settings, Connectors as one vertical list whose add and edit forms open in modals.">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="fonts.css">
<link rel="stylesheet" href="agentbook.css">
<link rel="stylesheet" href="mock.css">
</head>
<body>
{SPRITE}
<div id="view"></div>
<div id="bar" class="mk-bar"></div>
<div id="scrim"></div>
<dialog id="dlg"></dialog>
<script>const BRANDS = {BRANDS!r};</script>
<script src="mock.js"></script>
</body>
</html>
'''
open(os.path.join(OUT, "index.html"), "w").write(html)
for f in ("web/agentbook.css", "web/fonts/Geist-Variable.woff2", "web/fonts/GeistMono-Variable.woff2"):
    shutil.copy(os.path.join(ROOT, f), OUT)
for f in ("mock.css", "mock.js"):
    shutil.copy(os.path.join(HERE, f), OUT)
open(os.path.join(OUT, "fonts.css"), "w").write(open(os.path.join(ROOT, "web/fonts/fonts.css")).read().replace("/fonts/", ""))
print(OUT, sorted(BRANDS))
