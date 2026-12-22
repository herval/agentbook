import { shape } from "./shaped.ts";
import { NODE_STATES } from "../../shared/widgets.ts";

export default shape({
  name: "ab_diagram",
  description: "A diagram on the reply that ends your turn, the picture you'd draw on a whiteboard instead of a paragraph explaining it. Either nodes and edges: boxes and arrows, which agentbook lays out in columns, left to right along the arrows, with a box lit, ticked, red or grey (a cause chain, a pipeline; up to 30 boxes). Or mermaid: any diagram Mermaid draws, as its source: who calls whom in order (sequenceDiagram), a state machine (stateDiagram-v2), a timeline, a gantt, tables and their keys (erDiagram), classes, a mindmap, a git history (gitGraph), a flowchart with subgraphs. The page draws it in agentbook's colors, light or dark. agentbook asks Mermaid first, and refuses one it can't parse, with Mermaid's error: stick to syntax you're sure of (a ; ends a statement, so none in a label), and keep labels short: it's read on a phone. Calling it again replaces it. To keep one in view on your thread, ab_attach it; on a dashboard, it's the diagram widget, with the same nodes and edges or mermaid.",
  inputSchema: {
    type: "object",
    properties: {
      title: { type: "string" },
      nodes: {
        type: "array",
        maxItems: 30,
        items: { type: "object", properties: { id: { type: "string", description: "What edges call it; its title when it has none." }, title: { type: "string", description: "A few words: \"erp-sync worker\"." }, text: { type: "string", description: "A line under it: \"retries every 30 s\"." }, state: { type: "string", enum: NODE_STATES, description: "on lights it (where it broke, what matters), done ticks it, failed marks it red, off greys it." } }, required: ["title"] },
      },
      edges: { type: "array", maxItems: 60, items: { type: "object", properties: { from: { type: "string" }, to: { type: "string" }, label: { type: "string" } }, required: ["from", "to"] } },
      mermaid: { type: "string", description: "Instead of nodes and edges: a Mermaid diagram's source, starting with its kind (\"sequenceDiagram\", \"stateDiagram-v2\", \"flowchart LR\", \"timeline\"…), without a ``` fence. Up to 10000 characters." },
    },
  },
  part: (args) => ({ diagram: args.mermaid != null ? { title: args.title, mermaid: args.mermaid } : { title: args.title, nodes: args.nodes ?? [], edges: args.edges ?? [] } }),
  said: "They show on the reply that ends your turn.",
});
