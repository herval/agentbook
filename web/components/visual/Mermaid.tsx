// A Mermaid diagram, drawn (ab_diagram's mermaid, a diagram widget's or attachment's, a ```mermaid block in
// markdown): Mermaid loads once the first one shows (lib/mermaid.ts, built on its own), and draws it in the page's
// colors, again when the theme changes. It shrinks to its card's width, down to six tenths (its text about 8 px),
// then scrolls sideways; one drawn smaller than it is has a button in its corner that opens it full size, which
// scrolls both ways (a sequence of five or six columns, on a phone). One Mermaid can't parse shows as its source,
// with Mermaid's error over it. Mermaid runs at its "strict" level: what an agent writes in a label is text, never
// HTML or a click handler.
import { useEffect, useRef, useState } from "react";
import { effectiveTheme, onThemeChange } from "../../lib/theme.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";

interface MermaidApi {
  initialize(config: object): void;
  parse(src: string): Promise<unknown>;
  render(id: string, src: string): Promise<{ svg: string }>;
}
// By its path, so esbuild leaves it out of app.js (as lib/terminal.ts does xterm.js).
const MERMAID_JS = "/mermaid/mermaid.js";
let loading: Promise<MermaidApi> | null = null;
function load(): Promise<MermaidApi> {
  loading ||= (import(MERMAID_JS) as Promise<{ default: MermaidApi }>).then(
    (m) => m.default,
    (e) => {
      loading = null;
      throw e;
    },
  );
  return loading;
}

// The page's colors where the diagram goes (agentbook.css's, light or dark), as Mermaid's base theme takes them.
function configFor(el: Element) {
  const cs = getComputedStyle(el);
  const v = (k: string, or: string) => cs.getPropertyValue(k).trim() || or;
  const dark = effectiveTheme() === "dark";
  const card = v("--card", dark ? "#1a212b" : "#ffffff");
  const ink = v("--ink", dark ? "#e7ecf3" : "#121821");
  const font = v("--font", "sans-serif");
  return {
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    theme: "base",
    fontFamily: font,
    themeVariables: {
      darkMode: dark,
      fontFamily: font,
      fontSize: "14px",
      background: v("--well", card),
      mainBkg: card,
      primaryColor: card,
      primaryTextColor: ink,
      primaryBorderColor: v("--line-2", "#d3d8de"),
      secondaryColor: v("--well", card),
      tertiaryColor: v("--bg", card),
      lineColor: v("--ink-3", "#8a93a0"),
      // A label on an arrow sits on the diagram's own well, not a patch of another color.
      edgeLabelBackground: v("--well", card),
      labelBackground: v("--well", card),
      textColor: ink,
      titleColor: ink,
      noteBkgColor: v("--sun-card", "#fff6d6"),
      noteTextColor: ink,
      noteBorderColor: v("--sun-ink", "#7a5b00"),
      errorBkgColor: v("--red-solid", "#c8402c"),
      errorTextColor: v("--on-ink", "#ffffff"),
    },
  };
}

// One at a time: Mermaid's config is one for the whole page, and each diagram is drawn with the colors set for it.
let queue: Promise<unknown> = Promise.resolve();
let drawn = 0;
function draw(src: string, el: Element): Promise<string> {
  const run = queue.then(async () => {
    const mermaid = await load();
    mermaid.initialize(configFor(el));
    await mermaid.parse(src);
    return (await mermaid.render(`mmd-${++drawn}`, src)).svg;
  });
  queue = run.catch(() => {});
  return run;
}

// Mermaid's error, as one or two lines: its parse errors run on with the expected tokens.
const errorOf = (e: unknown) => String((e as Error)?.message || e).split("\n").filter((l) => l.trim()).slice(0, 2).join(" ").slice(0, 240);

export function Mermaid({ src, title = "" }: { src: string; title?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [out, setOut] = useState<{ svg?: string; w?: number; error?: string } | null>(null);
  const [theme, setTheme] = useState(0);
  const [big, setBig] = useState(false);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => onThemeChange(() => setTheme((t) => t + 1)), []);
  useEffect(() => {
    let live = true;
    draw(src, box.current || document.body).then(
      (svg) => {
        // Its own width, from the max-width Mermaid gives it.
        const w = Number(svg.match(/max-width:\s*([\d.]+)px/)?.[1]) || 0;
        if (live) setOut({ svg, w });
      },
      (e) => live && setOut({ error: errorOf(e) }),
    );
    return () => {
      live = false;
    };
  }, [src, theme]);
  // Whether it's drawn smaller than it is, as its card's width changes.
  useEffect(() => {
    const el = box.current;
    if (!el || !out?.w) return;
    const fit = () => setNarrow(el.clientWidth - 24 < out.w * 0.98);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [out?.w]);
  if (out?.error)
    return (
      <div className="vz-mmd vz-mmd--err" ref={box}>
        <p className="vz-mmd-err">Couldn't draw this diagram: {out.error}</p>
        <pre>
          <code>{src}</code>
        </pre>
      </div>
    );
  const svg = out?.svg ? { __html: out.svg } : null;
  return (
    <div className={`vz-dia vz-mmd${svg ? "" : " is-drawing"}`} ref={box} role="img" aria-label={title || "A diagram"}>
      {svg ? <div className="vz-mmd-svg" style={out.w ? ({ "--mmd-min": `${Math.round(out.w * 0.6)}px` } as React.CSSProperties) : undefined} dangerouslySetInnerHTML={svg} /> : <span className="muted">Drawing the diagram…</span>}
      {svg && narrow && (
        <button className="icon-btn vz-mmd-big" type="button" aria-label="Full size" title="Full size" onClick={() => setBig(true)}>
          <Icon name="maximize" />
        </button>
      )}
      {svg && (
        <Dialog open={big} onClose={() => setBig(false)} className="viewer viewer--mmd" label={title || "A diagram"}>
          <header className="viewer-h">
            <span className="viewer-t">
              <b>{title || "Diagram"}</b>
            </span>
            <button className="icon-btn" type="button" aria-label="Close" title="Close" autoFocus onClick={() => setBig(false)}>
              <Icon name="x" />
            </button>
          </header>
          <div className="vz-mmd-full" style={{ "--mmd-w": `${out.w}px` } as React.CSSProperties} dangerouslySetInnerHTML={svg} />
        </Dialog>
      )}
    </div>
  );
}
