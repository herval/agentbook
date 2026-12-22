import { tool, text, err, served, without } from "./tool.ts";

export default tool({
  name: "ab_page_read",
  description: "Read an artifact. A dashboard: its widgets as data, with their ids, so you can update them with ab_page_write, and its latest versions: who changed what, and when. It says what you can do with it (role: view, comment or edit) when that isn't everything. Its saved data and keeper routines come alongside its queries and their answers. Update the grid with ab_dashboard_write. A page, a canvas, slides or a design system: its files, and one file's text (index.html unless file names another), a part at a time: past next_offset, read on with offset.",
  inputSchema: {
    type: "object",
    properties: {
      page: { type: "string", description: "The artifact's id, from ab_page_list." },
      file: { type: "string", description: "One of its files to read, by its path in it: 'app.js'." },
      offset: { type: "number", description: "Where in that file to read from: the next_offset the last read gave." },
    },
    required: ["page"],
  },
  async run(args, { call }) {
    if (!args.page) return err("Say which artifact: page, its id from ab_page_list.");
    const q = new URLSearchParams();
    if (args.file) q.set("file", String(args.file));
    if (args.offset) q.set("offset", String(args.offset));
    const page = await call("GET", `/pages/${encodeURIComponent(args.page)}${q.size ? `?${q}` : ""}`);
    if (page.kind === "artifact") {
      // Its file's text as itself, after what the page says: not escaped inside a JSON string.
      const { text: body, ...rest } = without(page);
      return text(served(page, `${JSON.stringify(rest, null, 1)}${typeof body === "string" ? `\n--- ${page.file}${page.offset ? ` from ${page.offset}` : ""} ---\n${body}` : ""}`));
    }
    return text(served(page, JSON.stringify(without(page), null, 1)));
  },
});
