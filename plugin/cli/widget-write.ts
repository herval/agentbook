// Shared by the legacy page endpoint and dashboard writes. Both use the same widget ids,
// image handling and Tasks service.
import { clip, type Ctx } from "./tools/tool.ts";
import { embedImages } from "./tools/disk.ts";

export const widgetStates = { type: "object", description: "Shared HTML widget state by id, e.g. { plan: { seats: 12 } }. A null value clears a widget's state." } as const;

export function pageTaskLines(r) {
  if (r.tasks_error) return `\nIts tasks didn't go on their list: ${r.tasks_error}.`;
  if (!r.tasks?.length) return "";
  const line = (t) => {
    if (t.missing) return `${t.id}: there's no task with that id on their list.`;
    const what = t.added ? "added" : t.joined ? "already on their list, now on this dashboard too" : t.changed ? "changed" : "already there";
    const tick = t.ticked ? ", ticked off" : t.unticked ? ", put back" : t.done ? ", done" : "";
    return `${t.id} ${clip(t.text, 80)}: ${what}${tick}${t.closes ? ` (its issue closes in ${t.closes} too)` : ""}.`;
  };
  return `\nIts tasks, on their Tasks list:\n${r.tasks.map(line).join("\n")}`;
}

// A widget as the agent sent it, and a copy of it whose data can take a note's uploaded images without changing
// what was sent.
type Sent = Record<string, unknown> & { data?: { text?: unknown } };
const copied = (w: Sent): Sent => (w && typeof w === "object" ? { ...w, data: w.data && typeof w.data === "object" ? { ...w.data } : w.data } : w);

export async function withWidgetImages(given: unknown, { call, disk, where }: Ctx) {
  if (!Array.isArray(given)) return { widgets: given, unseen: "" };
  const widgets = given.map((w) => copied(w as Sent));
  const missing = [];
  for (const w of widgets) {
    if (typeof w?.data?.text !== "string") continue;
    const r = await embedImages(w.data.text, call, where, disk);
    w.data.text = r.md;
    missing.push(...r.missing);
  }
  const unseen = missing.length ? `\nImages require a web URL or a local image file under 10 MB. Missing: ${missing.join(", ")}` : "";
  return { widgets, unseen };
}
