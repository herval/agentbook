// A doc's tabs: the doc itself, then each doc inside it that's one of its tabs, in order. Each is a doc of its own (its
// words, comments and versions), so the bar only goes between them, adds one, and moves one or takes it out of the row
// from its menu.
import { useState } from "react";
import { post } from "../../lib/api.ts";
import { noteHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { Icon } from "../Icon.tsx";
import { noteSave } from "./editor.tsx";
import { noteById, noteMake, useNote } from "./store.ts";
import type { NoteFull } from "./store.ts";

export function NoteTabs({ n, ro }: { n: NoteFull; ro: boolean }) {
  const notes = useApp((s) => s.data?.notes);
  const title = useNote((s) => s.title);
  const [menu, setMenu] = useState(false);
  const root = n.tab != null ? noteById(n.parent) : n;
  if (!root) return null;
  const tabs = (notes || []).filter((x) => x.parent === root.id && x.tab != null && !x.archived).sort((a, b) => a.tab - b.tab);
  if (!tabs.length && !(n.tab != null)) return null;
  const at = tabs.findIndex((t) => t.id === n.id);
  const set = async (id: string, tab: number | null) => (await post(`/api/notes/${encodeURIComponent(id)}/write`, { tab })).ok;
  // Moved past its neighbour: the two change places.
  const move = async (by: number) => {
    setMenu(false);
    const other = tabs[at + by];
    if (other && (await set(n.id, other.tab === n.tab ? n.tab + by : other.tab))) await set(other.id, n.tab);
  };
  const tab = (x: { id: string; title?: string }, on: boolean) => (
    <a key={x.id} className={`nt-tab${on ? " is-on" : ""}`} href={noteHref(x.id)} aria-current={on ? "page" : undefined}>
      {(on ? title : x.title) || "Untitled"}
    </a>
  );
  return (
    <nav className="nt-tabs" aria-label="Its tabs">
      {tab(root, root.id === n.id)}
      {tabs.map((t) => tab(t, t.id === n.id))}
      {ro ? null : (
        <button type="button" className="nt-tab nt-tab--add" title="Add a tab" aria-label="Add a tab" onClick={() => void noteSave().then(() => noteMake("Untitled", root.id, true))}>
          <Icon name="plus" />
        </button>
      )}
      {at >= 0 && !ro ? (
        <span className="nt-tabmenu">
          <button type="button" className="nt-tab nt-tab--add" title="More for this tab" aria-label="More for this tab" aria-expanded={menu} onClick={() => setMenu(!menu)} onBlur={(e) => !e.currentTarget.parentElement.contains(e.relatedTarget) && setMenu(false)}>
            <Icon name="dots" />
          </button>
          {menu ? (
            <span className="av-menu nt-menu" role="menu">
              {at > 0 ? (
                <button type="button" className="av-opt" role="menuitem" onClick={() => void move(-1)}>
                  Move it left
                </button>
              ) : null}
              {at < tabs.length - 1 ? (
                <button type="button" className="av-opt" role="menuitem" onClick={() => void move(1)}>
                  Move it right
                </button>
              ) : null}
              <button
                type="button"
                className="av-opt"
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  void set(n.id, null);
                }}
              >
                Take it out of the tabs
              </button>
            </span>
          ) : null}
        </span>
      ) : null}
    </nav>
  );
}
