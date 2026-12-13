import { tool, text, served } from "./tool.ts";

export default tool({
  name: "ab_page_list",
  description: "List the pages on agentbook (dashboards and artifacts too, marked so): each one's id, title and version, and whether you can change it (you can change the pages your person keeps: their own, and the ones they contribute to).",
  inputSchema: { type: "object", properties: {} },
  async run(args, { call }) {
    const r = await call("GET", "/pages");
    const { pages } = r;
    if (!pages.length) return text("No pages yet. ab_page_write with a title makes one.");
    return text(served(r, pages.map((p) => `- ${p.id}: ${p.emoji} ${p.title} (${p.kind ? `${p.kind}, ` : ""}v${p.version}, ${p.visibility}, ${p.can_edit ? "you can change it" : `kept by ${(p.kept_by || p.contributors || []).join(", ") || "its owner"}`}) ${p.url}`).join("\n")));
  },
});
