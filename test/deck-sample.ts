// A made-up deck, in the files claude.ai's Slides keep one in (project/…, an upload named by its id), with something of
// each thing a slide can have: shared rules, a page number, pinned boxes, icons, shapes, connectors, a table, a drawing
// with rules of its own, a picture, steps, a magic move, a hidden slide, a live piece and speaker notes.
import zlib from "node:zlib";

export const PICTURE = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
// A picture of two colours, as a PNG.
function png(w: number, h: number): Buffer {
  const row = (y: number) => Buffer.concat([Buffer.from([0]), ...Array.from({ length: w }, (_, x) => Buffer.from(y > h * 0.6 + Math.sin(x / 9) * 4 ? [20, 78, 99] : [240 - y, 200 - y / 2, 170]))]);
  const raw = Buffer.concat(Array.from({ length: h }, (_, y) => row(y)));
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const CSS = `:root { --ink: #12313d; --sand: #f6efe4; --teal: #14606b; --coral: #e2654a; }
body { font-family: Georgia, serif; color: var(--ink); }
section { padding: 128px; background: var(--sand); counter-increment: page; }
section.dark { background: var(--teal); color: #f6efe4; display: flex; flex-direction: column; justify-content: center; gap: 40px; }
section::after { content: counter(page); position: absolute; right: 128px; bottom: 64px; font-size: 24px; }
h1 { font-size: 128px; line-height: 1.05; letter-spacing: -2px; }
h2 { margin-bottom: 56px; }
.cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 40px; }
.card { display: flex; flex-direction: column; gap: 20px; padding: 40px; border-radius: 24px; background: #fff; }
.card p { font-size: 28px; line-height: 1.35; }
.num { font-size: 96px; color: var(--coral); }
.step { margin-bottom: 36px; font-size: 44px; }
.fragment { opacity: .15; transition: opacity .3s; }
.fragment.visible { opacity: 1; }
@keyframes rise { from { opacity: 0; transform: translateY(40px); } }
.rise { animation: rise .6s both; }
`;
export const SLIDES: Record<string, string> = {
  cover: `<section id="cover" class="dark" data-transition="push">
<x-icon name="PaperPlane" style="width:96px;height:96px;color:#f3c9a5"></x-icon>
<h1 class="rise">Harbour ferry, 2027</h1>
<p style="font-size:40px">What changes on the three routes, and when</p>
<aside>Welcome everyone. Two minutes on why, then the routes.</aside>
</section>
`,
  routes: `<section id="routes" data-transition="fade">
<h2>Three routes, one ticket</h2>
<div class="cards">
<div class="card"><p class="num">12</p><h3>North quay</h3><p>Boats a day, up from <b>nine</b>, the last one at 23:40.</p></div>
<div class="card"><p class="num">8</p><h3>Island loop</h3><p>Runs both ways, so nobody waits more than an hour.</p></div>
<img src="/_blob/${PICTURE}" alt="The harbour at dusk" style="width:100%;height:100%;border-radius:24px">
</div>
</section>
`,
  flow: `<section id="flow">
<h2>From booking to boarding</h2>
<div style="position:relative;width:1664px;height:560px">
<p style="position:absolute;left:0;top:200px;width:360px;height:140px;box-sizing:border-box;padding:44px 24px;border-radius:20px;background:#fff;text-align:center">Book online</p>
<p style="position:absolute;left:652px;top:0;width:360px;height:140px;box-sizing:border-box;padding:44px 24px;border-radius:20px;background:#fff;text-align:center">Pay at the kiosk</p>
<p style="position:absolute;left:1304px;top:200px;width:360px;height:140px;box-sizing:border-box;padding:44px 24px;border-radius:20px;background:var(--coral);color:#fff;text-align:center">Scan and board</p>
<x-connector x1="360" y1="270" x2="1304" y2="270" style="color:#14606b;border-width:4px"></x-connector>
<x-connector x1="180" y1="200" x2="652" y2="70" route="vh" style="color:#8a9199;border-width:4px;border-style:dashed"></x-connector>
<x-connector x1="1012" y1="70" x2="1484" y2="200" route="hv" style="color:#8a9199;border-width:4px;border-style:dashed"></x-connector>
<x-shape kind="diamond" style="position:absolute;left:792px;top:420px;width:80px;height:80px;background:#f3c9a5"></x-shape>
<x-shape kind="arrow-right" style="position:absolute;left:920px;top:430px;width:120px;height:60px;background:#14606b"></x-shape>
</div>
</section>
`,
  numbers: `<section id="numbers">
<h2>Riders per month</h2>
<div style="display:flex;gap:64px;align-items:flex-start">
<table style="width:760px"><tr><th>Route</th><th style="text-align:right">2026</th><th style="text-align:right">2027</th></tr><tr><td>North quay</td><td style="text-align:right">4,100</td><td style="text-align:right">5,600</td></tr><tr><td>Island loop</td><td style="text-align:right">2,300</td><td style="text-align:right">3,900</td></tr></table>
<svg aria-label="Riders go up in both routes" width="800" height="420" viewBox="0 0 800 420"><style>rect{fill:#14606b}h2{color:red}</style><rect x="40" y="200" width="160" height="200"/><rect x="240" y="120" width="160" height="280"/><rect x="480" y="280" width="120" height="120"/><rect x="640" y="200" width="120" height="200"/></svg>
</div>
</section>
`,
  steps: `<section id="steps" data-transition="magic">
<x-shape kind="ellipse" id="sun" style="position:absolute;left:1500px;top:120px;width:200px;height:200px;background:#e2654a"></x-shape>
<h2>What happens first</h2>
<p class="step fragment">March: new kiosks at each quay</p>
<p class="step fragment">June: the island loop runs both ways</p>
<p class="step fragment" data-fragment-index="0">First of all, the <a href="https://example.com/plan">plan</a></p>
</section>
`,
  end: `<section id="end" class="dark">
<x-shape kind="ellipse" id="sun" style="position:absolute;left:200px;top:640px;width:520px;height:520px;background:#e2654a"></x-shape>
<h1>See you on board</h1>
<x-embed style="position:absolute;left:1300px;top:128px;width:400px;height:200px"><style>body{margin:0;font:40px sans-serif;color:#f6efe4}</style><p id="p">…</p><script>document.getElementById("p").textContent = "Live " + (6 * 7)</script></x-embed>
</section>
`,
  spare: `<section id="spare" hidden>
<h2>Costs, if someone asks</h2>
<ul><li>Two boats</li><li>Six kiosks</li></ul>
</section>
`,
};
export const ORDER = ["cover", "routes", "flow", "numbers", "steps", "end", "spare"];
export const DECK = { v: 5, createdOnFiles: { v: 1, at: "2026-12-01T09:00:00Z" }, lists: "css", format: { v: 1, shared: ["project/deck.css"] }, title: "Harbour ferry", cover: "cover", order: ORDER, sections: { s1: { description: "Why", start: "cover" } }, faces: {}, designSystems: [] };

// As Claude's tools read one into a folder.
export const claudeFiles = (): Record<string, Buffer> => ({
  "project/deck.json": Buffer.from(JSON.stringify(DECK)),
  "project/deck.css": Buffer.from(CSS),
  ...Object.fromEntries(Object.entries(SLIDES).map(([id, html]) => [`project/slides/${id}.html`, Buffer.from(html)])),
  [`_blob/${PICTURE}`]: png(320, 200),
  "index.html": Buffer.from("<!doctype html><title>Slides</title>"),
  "artifact-type/reference/format.md": Buffer.from("# not the deck's"),
});
