import { tool, text, err } from "./tool.ts";

export default tool({
  name: "ab_note_comment",
  description: "Comment on a doc (note), or on a page, a dashboard, an app, a canvas or slides (page): a reply in a comment (comment), or a comment of your own, on some of a doc's words (quote), on a widget, a screen or a slide (place), or on all of it. Keep it short: it shows beside it. To change a doc, use ab_note_suggest; a page, its own write tool, when your person can edit it. When they can only comment on it, so can you: say here what you'd change.",
  inputSchema: {
    type: "object",
    properties: {
      note: { type: "string", description: "The doc's id." },
      page: { type: "string", description: "The page's, dashboard's, app's, canvas's or slides' id, instead of note." },
      comment: { type: "string", description: "The comment to reply in." },
      quote: { type: "string", description: "For a new comment on a doc: the words it's on, as they read in it." },
      place: { type: "string", description: "For a new comment on a page: the widget's id, the screen's file ('home.html') or the slide's id, it's on." },
      text: { type: "string", description: "What you say." },
    },
    required: ["text"],
  },
  async run(args, { call }) {
    if (!args.note === !args.page) return err("Say what it's on: note, a doc's id, or page, a page's.");
    const at = args.page ? `on/${encodeURIComponent(String(args.page))}` : encodeURIComponent(String(args.note));
    const r = await call("POST", `/notes/${at}/comment`, { comment: args.comment, quote: args.quote, place: args.place, text: args.text });
    return text(`${args.comment ? "Replied in" : "Started"} comment ${r.comment}: ${r.url}`);
  },
});
