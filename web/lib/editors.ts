// The editors of a dashboard, a canvas, a page and a doc (web/edit/): about 300 KB on the way here, so they load once
// somebody edits one. They're drawn in the page itself, so they share its React.
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import * as dom from "react-dom";
import type * as Main from "../edit/main.tsx";

// By its path, so esbuild leaves it out of app.js (as Mermaid is).
const EDIT_JS = "/edit/edit.js";
const EDIT_CSS = "/edit/edit.css";
export type Editors = typeof Main;
export type EditorKind = Parameters<Editors["loadEditor"]>[0];
let loading: Promise<Editors> | null = null;

// After the page's own, as the package has its editors' styles after its readers'.
function styles(): Promise<void> {
  if (document.querySelector(`link[href="${EDIT_CSS}"]`)) return Promise.resolve();
  return new Promise((ok, no) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = EDIT_CSS;
    link.onload = () => ok();
    link.onerror = () => {
      link.remove();
      no(new Error(`${EDIT_CSS} didn't load`));
    };
    document.head.append(link);
  });
}
const ready = new Map<EditorKind, Editors>();
// The editors when this kind's is ready to be drawn, or nothing yet.
export const editorsNow = (kind: EditorKind): Editors | null => ready.get(kind) ?? null;
// The editors, with this kind's ready to be drawn. What failed to load is asked for again the next time.
export async function loadEditors(kind: EditorKind): Promise<Editors> {
  // What web/edit/ has for React (server/web-assets.ts).
  (globalThis as { agentbookReact?: object }).agentbookReact = { react: React, "react/jsx-runtime": jsx, "react-dom": dom };
  loading ||= Promise.all([import(EDIT_JS) as Promise<Editors>, styles()])
    .then(([editors]) => editors)
    .catch((e) => {
      loading = null;
      throw e;
    });
  const editors = await loading;
  await editors.loadEditor(kind);
  ready.set(kind, editors);
  return editors;
}
