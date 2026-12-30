// A Sheet's page, in its frame (plugin/shared/sheet.ts says how it's kept, server/sheet-frame.ts how it's served): the sheet
// editor of @open-relics/react, with the rows agentbook has (../frame/rows.ts). Each change somebody makes goes to agentbook,
// which works out what formulas come to, and what changes there while it's open shows as it does.
//
// Its #name is a tab's id, or a cell's, "t1/r5/b", so a link opens the Sheet there.

import "../themes/editor.ts";
import { openEditor } from "@open-relics/react/editor/standalone/sheet";
import type { OpenProps } from "@open-relics/react/editor/standalone/sheet";
import { SHAPE, SHEET_JSON } from "../../plugin/shared/sheet.ts";
import { Rows, call } from "../frame/rows.ts";
import { savedFrom } from "./rows.ts";

const root = document.documentElement;
const tell = (m: object) => parent !== window && parent.postMessage({ agentbook: 1, ...m }, "*");
const own = (window as { agentbook?: { open(url: string): void } }).agentbook;
document.getElementById("sheet-old")?.remove();

const rows = new Rows("sheet", SHAPE);
let files: OpenProps["files"] = {};
const host = () => ({ rows: Object.fromEntries(rows.now), openLink: (url: string) => own?.open(url) });
const theme = () => (root.dataset.theme === "dark" ? "dark" : "light");
const at = () => decodeURIComponent(location.hash.slice(1));
const firstTab = () => (rows.now.get(SHAPE) as { tabs?: { id: string }[] } | undefined)?.tabs?.[0]?.id;

async function open(): Promise<void> {
  files = { [SHEET_JSON]: JSON.stringify(rows.now.get(SHAPE) || {}) };
  const editor = await openEditor({
    files,
    host: host(),
    theme: theme(),
    at: at(),
    readOnly: true,
    sheet: {
      ids: true,
      values: true,
      people: async (words) => (await call<{ id: string; name: string }[]>("user.search", { q: words })).map((p) => ({ user: p.id, name: p.name })),
    },
    async onChange(given, change) {
      files = given;
      await rows.save({ ...savedFrom(change.rows, rows.now), from: rows.rev }, editor.say);
      return { files, rows: host().rows };
    },
    onPlace: (tab) => tell({ type: "hash", hash: tab === firstTab() ? "" : tab }),
    onSave: (file) => void call("downloads.save", { filename: file.name, blob: file }, 180_000).catch(() => editor.say("Couldn't download the CSV.")),
  });
  root.classList.add("is-ready");
  if (matchMedia("(pointer: fine)").matches) document.getElementById("grid")?.focus({ preventScroll: true });
  addEventListener("hashchange", () => editor.update({ at: at() }));
  addEventListener("message", (e) => {
    if (e.source === parent && e.data?.agentbook === 1 && e.data.type === "theme") editor.update({ theme: theme() });
  });
  const me = await rows.watch(() => editor.update({ host: host() }));
  if (me) editor.update({ readOnly: false, user: me.name || "" });
}
rows.open().then(open, () => {
  document.body.innerHTML = `<p class="none">Couldn't load the rows. <button type="button">Retry</button></p>`;
  document.querySelector("button")!.onclick = () => location.reload();
});
