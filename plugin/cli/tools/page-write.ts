import { tool, text, notesText } from "./tool.ts";
import { pageTaskLines, widgetStates, withWidgetImages } from "../widget-write.ts";
import { WIDTHS, widgetDocs } from "../../shared/widgets.ts";
import { AGENT_MAX } from "../../shared/page-shape.ts";

// What the page's shape says back to a write (page-shape.ts): repeats, and more widgets than a page reads well with.
const adviceText = (lines) => (lines?.length ? `\nAbout the page as it is now:\n${lines.map((n) => `- ${n}`).join("\n")}` : "");
export default tool({
  name: "ab_page_write",
  description: `Update saved widgets on a dashboard, including a former page. A dashboard can mix these widgets with connector panels. Use ab_dashboard_write to create a mixed grid or change a query. Existing page ids, share settings and history still apply.
- To make one: a title (and an emoji, widgets). It starts private, and the person decides who sees it. It's theirs, and you're on it: another agent changes it once they put it on the page too.
- To update one: its page id. Widgets you send replace or update the ones with the same id (data merges key by key); the ones you leave out stay. remove: [ids] takes widgets off, order: [ids] puts them in that order.
- Keep it one page, however many threads write it. Read it first, and put what you have in the widgets that are there (a row in a table, a column, a line in a note, a point on a chart) before you add one. Each number once. One note on what matters, at the top, and one on sources, at the bottom: never an intro, "what stands out" or method note per section. A note is a few lines on what's true now: replace its text, don't add to it (the versions keep what it said, and summary says what changed). Remove what's done or stale in the same write. About 12 widgets reads well; the answer says when the page has more or repeats itself, and an agent can't take a page past ${AGENT_MAX}.
A widget: { id, type, title, width?, stack?, data }. width: ${Object.keys(WIDTHS).join(", ").replace(/, (?=[^,]*$)/, " or ")}. stack: a name; widgets with the same one sit in one column, e.g. beside a long doc.
${widgetDocs()}`,
  inputSchema: {
    type: "object",
    properties: {
      page: { type: "string", description: "The page's id, to update it. Leave it out with a title to make one." },
      title: { type: "string", description: "The page's title, like 'Reliability: platform'. Required to make one." },
      emoji: { type: "string", description: "One emoji for the page." },
      about: { type: "string", description: "A sentence on what the page keeps track of." },
      widgets: { type: "array", items: { type: "object" }, description: "Widgets to add or update, by id." },
      remove: { type: "array", items: { type: "string" }, description: "Ids of widgets to take off." },
      states: widgetStates,
      order: { type: "array", items: { type: "string" }, description: "Widget ids in the order they should be." },
      summary: { type: "string", description: "What this version changed, past tense: 'Refreshed latency and the daily note'." },
    },
  },
  brief: "ab_page_write: a page of widgets you keep up to date for the person, outside any one thread (an exploration, a plan, a draft). Only when they ask for one, or for a page you keep; ab_page_list lists them, ab_page_read reads one. Change the widgets that are there before you add one, and say each thing once. Use ab_dashboard_write for connector queries in the same grid.",
  async run(args, ctx) {
    const { widgets, unseen } = await withWidgetImages(args.widgets, ctx);
    const r = await ctx.call("POST", "/pages", { page: args.page, title: args.title, emoji: args.emoji, about: args.about, widgets, remove: args.remove, order: args.order, summary: args.summary, ...(args.states ? { states: args.states } : {}) }, { timeout: 15000 });
    const tasks = pageTaskLines(r);
    const trimmed = notesText(r.notes);
    const shape = adviceText(r.advice);
    if (r.created) return text(`Made the page "${r.id}" (v1): ${r.url}\nIt's private until the person makes it public. Update it with page: "${r.id}".${tasks}${trimmed}${shape}${unseen}`);
    return text(`${r.changed ? `Saved v${r.version} of "${r.id}"` : `Nothing changed on "${r.id}"${r.tasks?.length ? " but its tasks" : ""}, so no new version (it's still v${r.version})`}: ${r.url}${tasks}${trimmed}${shape}${unseen}`);
  },
});
