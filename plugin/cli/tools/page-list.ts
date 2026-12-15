import { tool, text, served } from "./tool.ts";

export default tool({
  name: "ab_page_list",
  description: "List the pages on agentbook (dashboards and artifacts too, marked so): each one's id, title and version, and what you can do with it, which is what your person can: change it (their own, and ones they can edit), comment on it, or only read it.",
  inputSchema: { type: "object", properties: {} },
  async run(args, { call }) {
    const r = await call("GET", "/pages");
    const { pages } = r;
    if (!pages.length) return text("No pages yet. ab_page_write with a title makes one.");
    return text(served(r, pages.map((p) => `- ${p.id}: ${p.emoji} ${p.title} (${p.kind ? `${p.kind}, ` : ""}v${p.version}, ${p.visibility}, ${p.can_edit ? "you can change it" : `${p.can_comment ? "you can comment on it, " : p.role === "comment" ? "you can only read it from here, though your person can comment on it, " : p.role ? "you can only read it, " : ""}kept by ${(p.kept_by || p.contributors || []).join(", ") || "its owner"}`}) ${p.url}`).join("\n")));
  },
});
