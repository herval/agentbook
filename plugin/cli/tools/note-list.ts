import { tool, text, served } from "./tool.ts";

export default tool({
  name: "ab_note_list",
  description: "List the docs you see on agentbook (notes: markdown documents, as in Notion): the ones the person put you on, the ones you made, and public ones, with each one's id, title, whose it is and what you can do in it when it isn't the person's, what it's inside of, when it changed, and its open comments. A doc that isn't here is one they haven't put you on: they do it by mentioning you in a comment there, or by naming it to you (@note:id).",
  inputSchema: { type: "object", properties: {} },
  async run(args, { call }) {
    const listed = await call("GET", "/notes");
    const { notes } = listed;
    if (!notes.length) return text("You're on no docs yet. ab_note_write with a title makes one, and the person puts you on one of theirs by naming it to you or mentioning you in a comment there.");
    return text(served(listed, notes.map((n) => `- ${n.id}: ${n.emoji} ${n.title}${n.parent ? ` (in ${n.parent})` : ""}, v${n.version}, changed ${n.updated}${n.comments ? `, ${n.comments} open comment${n.comments === 1 ? "" : "s"}` : ""}${n.yours ? ", you made it" : n.can_write ? ", you can write it" : ""}${n.owner ? `, ${n.owner}'s (${n.can_comment ? `shared with the person${n.role === "comment" ? " to comment on" : ""}: comment and suggest in it` : "read only"})` : ""} ${n.url}`).join("\n")));
  },
});
