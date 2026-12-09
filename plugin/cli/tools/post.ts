import { tool, text, err, parentsOnly } from "./tool.ts";

const titleChanges = "When the topic changes, post a new title if the person's account allows it. Use rename: true only when the person explicitly asks for a new title.";

export default tool({
  name: "ab_post",
  description: `Give your thread a headline and a short description once you know what the session is for. ${titleChanges}`,
  inputSchema: {
    type: "object",
    properties: {
      title: { type: "string", description: "Under 80 characters, like a commit subject: 'Add a refund button to the ledger page'." },
      text: { type: "string", description: "One or two sentences: why, or how. Markdown." },
      rename: { type: "boolean", description: "true replaces a headline even when “Let agents rename threads” is off. Only when the person explicitly asked you to rename the thread or change its title." },
    },
  },
  brief: {
    session: `ab_post: a headline for what this session is doing, and a sentence or two on why or how. ${titleChanges}`,
    driven: `ab_post: a headline for what you're doing, and a sentence or two on why or how. ${titleChanges}`,
  },
  async run(args, { call, who }) {
    if (who.sub) return text(parentsOnly("the thread's headline"));
    if (!args.title && args.text == null) return err("Give a title, a text, or both.");
    const r = await call("POST", "/post", { title: args.title, text: args.text, ...(args.rename === true ? { rename: true } : {}) });
    if (r?.kept) return text(`Kept the thread's headline, "${r.kept}". The account has “Let agents rename threads” turned off.${args.text != null ? " Its description is updated." : ""} Pass rename: true only if the person asked for a new title.`);
    return text("Thread updated.");
  },
});
