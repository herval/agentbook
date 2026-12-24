// A doc, or a dashboard that's a grid of widgets, in one HTML file: the page it opens as (server/api/alone.ts makes the
// file). The Open Relics reader draws it, as it does a package's preview (web/relic/reader.tsx). Here the html widgets and
// figures run too, each in a sandboxed frame of its own, as they do in agentbook (server/live-block.ts).
import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { RelicView } from "@open-relics/react";
import type { Host } from "@open-relics/react";
import { ALONE_SAYS, dataUrl, known } from "../../plugin/shared/alone.ts";
import type { Reads } from "../../plugin/shared/alone.ts";
import { isRelicMessage } from "../../plugin/shared/relic.ts";
import { Mermaid } from "../components/visual/Mermaid.tsx";
import { Formula } from "../relic/Formula.tsx";
import "./reader.css";

const says = JSON.parse(document.getElementById(ALONE_SAYS)!.textContent!) as Reads;
const files = Object.fromEntries(Object.entries(says.files).flatMap(([path, k]) => (k.text == null ? [] : [[path, k.text]])));
const open = (url: string) => /^(https?|mailto):/i.test(url) && window.open(url, "_blank", "noopener,noreferrer");
const dark = matchMedia("(prefers-color-scheme: dark)");
const theme = () => (dark.matches ? "dark" : "light");

// An html widget or a figure: as tall as it says it is, in the page's theme. What someone sets in it lasts while the file
// is open.
function Live({ html, title, height }: { html: string; title: string; height?: number }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const say = (m: object) => ref.current?.contentWindow?.postMessage({ relic: 1, agentbook: 1, ...m }, "*");
    const themed = () => say({ type: "theme", theme: theme() });
    const hear = (e: MessageEvent) => {
      const m = e.data;
      if (!ref.current || e.source !== ref.current.contentWindow || !isRelicMessage(m)) return;
      if (m.type === "size") ref.current.style.height = `${Math.min(Math.max(Math.round(Number(m.height)) || 0, 24), 8000)}px`;
      if (m.type === "open" && navigator.userActivation?.isActive !== false) open(String(m.url));
      if (m.type === "state") say({ type: "answer", id: m.id, data: { kept: false } });
      if (m.type === "query") say({ type: "answer", id: m.id, error: "This file has no agentbook to ask." });
      if (m.type !== "ready") return;
      themed();
      say({ type: "page", filters: {}, ranges: {}, widgets: [] });
    };
    addEventListener("message", hear);
    dark.addEventListener("change", themed);
    if (ref.current) ref.current.srcdoc = html.replaceAll("/fonts/Geist-Variable.woff2", says.font);
    return () => {
      removeEventListener("message", hear);
      dark.removeEventListener("change", themed);
    };
  }, [html]);
  return <iframe ref={ref} className="live" title={title} sandbox="allow-scripts" style={{ height: height || 200 }} />;
}

const host: Host = {
  assetUrl: (path) => {
    const at = known(Object.keys(says.files), path);
    return at ? dataUrl(says.files[at]) : undefined;
  },
  openLink: open,
  renderBlock: (kind, source) => (kind === "mermaid" ? <Mermaid src={source} /> : <Formula source={source} inline={kind === "inlineMath"} />),
  renderFrame: (f) => (f.kind === "live" && says.live[f.path] ? <Live html={says.live[f.path]} title={f.title} height={f.height} /> : undefined),
};

const font = document.createElement("style");
font.textContent = `@font-face { font-family: "Geist"; font-weight: 100 900; src: url("${says.font}") format("woff2"); }`;
document.head.append(font);
const grid = says.head !== undefined;
createRoot(document.getElementById("read")!).render(
  <>
    {grid ? (
      <header>
        <h1>{says.title}</h1>
        {says.head ? <p>{says.head}</p> : null}
      </header>
    ) : null}
    <RelicView files={files} host={host} />
  </>,
);
