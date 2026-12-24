// Share the Open Relics renderer with attachment and page views. Agent Book supplies
// the layout also used by thumbnails and the on-demand Mermaid renderer.
import { Diagram as RelicDiagram } from "@open-relics/react";
import { diagramParts } from "../../lib/visual.ts";
import type { DiagramIn } from "../../lib/visual.ts";
import { Mermaid } from "./Mermaid.tsx";

export function Diagram({ dg, title = "" }: { dg: DiagramIn | null | undefined; title?: string }) {
  if (!dg) return null;
  const label = String(title || dg.title || "Diagram");
  if (dg.mermaid) return <RelicDiagram data={{ mermaid: dg.mermaid }} title={label} host={{ renderBlock: (_, src) => <Mermaid src={src} title={label} /> }} />;
  const parts = diagramParts(dg);
  if (!parts) return null;
  const { L, boxes, labels, min } = parts;
  const captions = new Map(labels.map(({ e, text, w }) => [e, { text, width: w, x: e.lx, y: e.ly }]));
  return (
    <RelicDiagram data={{ ...dg }} title={label} layout={{
      width: L.width, height: L.height, minWidth: min,
      nodes: boxes.map(({ n, title, line, tip }) => ({
        id: n.id, x: n.x, y: n.y, width: n.w, height: n.h, state: n.state, title, detail: line ?? undefined, tip,
      })),
      edges: L.edges.map((e) => ({ path: e.d, back: e.back, label: captions.get(e) })),
    }} />
  );
}
