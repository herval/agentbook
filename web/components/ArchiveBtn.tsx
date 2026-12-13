import { post } from "../lib/api.ts";
import { groupHref, noteHref, pageHref } from "../lib/route.ts";
import { getApp } from "../lib/store.ts";
import { toast } from "../lib/toast.ts";
import { Icon } from "./Icon.tsx";

// What each kind is called in words, where its list is, and where one of it is.
const KINDS = {
  note: { list: "#/notes", where: "Notes", href: noteHref },
  page: { list: "#/pages", where: "Pages", href: pageHref },
  group: { list: "#/groups", where: "Groups", href: groupHref },
} as const;
// A dashboard's list and an artifact's are their own.
const PAGE_LISTS: Record<string, { list: string; where: string }> = { dashboard: { list: "#/dashboards", where: "Dashboards" }, artifact: { list: "#/artifacts", where: "Artifacts" } };

// Archive or Unarchive a note, page or group of yours, as one button in its head, pressed while it's archived (as a
// thread's ArchiveIcon). Archiving takes you to its list, which has it under Archived, and the toast's Undo brings
// it back where you were; Unarchive leaves you on it. `tip` says what archiving it does. A page's routines go and
// come back with it, and the toast says how many did.
export function ArchiveBtn({ kind, id, archived, tip, className = "icon-btn" }: { kind: keyof typeof KINDS; id: string; archived: boolean; tip: string; className?: string }) {
  const pageKind = kind === "page" ? getApp().data?.pages?.find((p) => p.id === id)?.kind || "" : "";
  const k = { ...KINDS[kind], ...PAGE_LISTS[pageKind] };
  const url = `/api/${kind}s/${encodeURIComponent(id)}/archive`;
  const go = async () => {
    const r = await post<{ routines?: number }>(url, { archived: !archived });
    if (!r.ok) return;
    const n = r.data?.routines || 0;
    const its = n ? `its ${n === 1 ? "routine" : `${n} routines`}` : "";
    if (archived) return void toast(`Unarchived: it's back${its ? `, and ${its} with it` : ""}.`);
    toast(`Archived${its ? `, and ${its} with it` : ""}. It's under Archived in ${k.where}.`, { label: "Undo", run: () => void post(url, { archived: false }).then((r) => r.ok && (location.hash = k.href(id))) });
    location.hash = k.list;
  };
  return (
    <button className={`${className}${archived ? " is-on" : ""}`} type="button" aria-pressed={archived} aria-label={archived ? "Unarchive" : "Archive"} title={archived ? "Unarchive it: back where it was" : `Archive it: ${tip}`} onClick={go}>
      <Icon name="archive" />
    </button>
  );
}
