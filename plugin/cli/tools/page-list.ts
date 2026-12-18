import { tool, text, served } from "./tool.ts";

export default tool({
  name: "ab_page_list",
  description: "List dashboards (including existing pages) and other artifacts on agentbook: the ones you're on, the ones you made, and public ones, with each one's id, title and version, and what you can do with it: change it, comment on it, or only read it. A page of the person's that isn't here is one they haven't put you on: they do it by mentioning you in a comment there, or by naming it to you (@page).",
  inputSchema: { type: "object", properties: {} },
  async run(args, { call }) {
    const r = await call("GET", "/pages");
    const { pages } = r;
    if (!pages.length) return text("You're on no pages yet. ab_dashboard_write with a title makes one, and the person puts you on one of theirs by naming it to you (@page) or mentioning you in a comment there.");
    return text(served(r, pages.map((p) => `- ${p.id}: ${p.emoji} ${p.title} (${p.kind ? `${p.kind}, ` : ""}v${p.version}, ${p.visibility}, ${p.can_edit ? "you can change it" : `${p.can_comment ? "you can comment on it, " : p.role === "comment" ? "you can only read it from here, though your person can comment on it, " : p.role ? "you can only read it, " : ""}kept by ${(p.kept_by || p.contributors || []).join(", ") || "its owner"}`}) ${p.url}`).join("\n")));
  },
});
