// A whiteboard's page, in its frame (plugin/shared/board.ts says how it's kept, server/board-frame.ts how it's served): the
// whiteboard editor of @open-relics/react, with the rows agentbook has (../frame/rows.ts), said as it takes them (./rows.ts).
// Each change somebody makes goes to agentbook, and what changes there while it's open shows as it does.
//
// Its #name is a page's id, or an element's, so a link opens it there.

import "../themes/editor.ts";
import { openEditor } from "@open-relics/react/editor/standalone/whiteboard";
import type { OpenProps } from "@open-relics/react/editor/standalone/whiteboard";
import { BOARD_JSON, META, boardFrom, pagesOf, pictureId } from "../../plugin/shared/board.ts";
import { Rows, call } from "../frame/rows.ts";
import { checked, picturesIn } from "./check.ts";
import { editsFrom, forEditor } from "./rows.ts";

const root = document.documentElement;
const tell = (m: object) => parent !== window && parent.postMessage({ agentbook: 1, ...m }, "*");
const own = (window as { agentbook?: { open(url: string): void } }).agentbook;
document.getElementById("board-old")?.remove();

const rows = new Rows("board", META);
let files: OpenProps["files"] = { [BOARD_JSON]: '{"v":1}' };
let has: ReturnType<typeof forEditor> = {};
const host = () => ({
  rows: (has = forEditor(rows.now)),
  // A picture is a file beside the page.
  assetUrl: (path: string) => ((id) => (id ? `_blob/${id}` : undefined))(pictureId(path)),
  openLink: (url: string) => own?.open(url),
});
const theme = () => (root.dataset.theme === "dark" ? "dark" : "light");
const at = () => decodeURIComponent(location.hash.slice(1));

async function open(): Promise<void> {
  const editor = await openEditor({
    files,
    host: host(),
    theme: theme(),
    at: at(),
    readOnly: true,
    async onChange(given, change) {
      files = given;
      const edits = editsFrom(change.rows, rows.now, has);
      if (edits.length) await rows.save({ edits }, editor.say);
      return { files, rows: host().rows };
    },
    onPicture: async (blob) => (await call<{ src: string }>("assets.upload", { blob, type: blob.type }, 120e3)).src,
    onPlace: (page) => tell({ type: "hash", hash: page === pagesOf(boardFrom(rows.now))[0].id ? "" : page }),
  });
  root.classList.add("is-ready");
  addEventListener("hashchange", () => editor.update({ at: at() }));
  addEventListener("message", (e) => {
    if (e.source === parent && e.data?.agentbook === 1 && e.data.type === "theme") editor.update({ theme: theme() });
  });
  // For a look at it (plugin/cli/artifact-look.ts), which has the page and not its scripts: what's wrong with it, and one of
  // its pages with nothing round it.
  document.addEventListener("board-look", () => editor.update({ bare: true, ...(root.dataset.boardPage ? { at: root.dataset.boardPage } : {}) }));
  document.addEventListener("board-check", async () => {
    delete root.dataset.board;
    checked(rows.now);
    await picturesIn();
    root.dataset.board = JSON.stringify(checked(rows.now));
  });
  const me = await rows.watch(() => editor.update({ host: host() }));
  if (me) editor.update({ readOnly: false, user: me.name || "" });
}
rows.open().then(open, () => {
  document.body.innerHTML = `<p class="none">The elements aren't on this machine yet. <button type="button">Retry</button></p>`;
  document.querySelector("button")!.onclick = () => location.reload();
});
