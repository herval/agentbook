import { tool, text, served } from "./tool.ts";

export default tool({
  name: "ab_page_list",
  description: "List the artifacts on agentbook (dashboards, pages, canvases, slides, sheets, whiteboards, design systems, 3D models): the ones you're on and the ones you made, with each one's id, title, type and version, and what you can do with it: change it, comment on it, or only read it. One of the person's that isn't here is one they haven't put you on: they do it by mentioning you in a comment there, or by naming it to you (@its-id).",
  inputSchema: { type: "object", properties: {} },
  async run(args, { call }) {
    const r = await call("GET", "/pages");
    const { pages } = r;
    if (!pages.length) return text("You're on no artifacts yet. ab_dashboard_write with a title makes a dashboard, ab_artifact_write a page, and the person puts you on one of theirs by naming it to you (@its-id) or mentioning you in a comment there.");
    return text(served(r, pages.map((p) => `- ${p.id}: ${p.emoji} ${p.title} (${p.type || p.kind ? `${p.type || p.kind}, ` : ""}v${p.version}, ${p.can_edit ? "you can change it" : `${p.can_comment ? "you can comment on it, " : p.role === "comment" ? "you can only read it from here, though your person can comment on it, " : p.role ? "you can only read it, " : ""}kept by ${(p.kept_by || p.contributors || []).join(", ") || "its owner"}`}) ${p.url}`).join("\n")));
  },
});
