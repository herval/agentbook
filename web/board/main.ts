// A whiteboard's page, in its frame (plugin/shared/board.ts says how it's kept, server/board-frame.ts how it's served): all
// of one page of it as one drawing (draw.ts), moved over and brought closer (view.ts). Someone who may change it has tools
// (bars.ts), and changes it by hand (edit.ts) and by typing (type.ts); what they do is sent as edits (store.ts).
//
// What changes while it's open shows as it does. Its #name is a page's id, or an element's, so a link opens it there.

import "../themes/editor.ts";
import { BoardError, applyBoard, pageOf, pagesOf } from "../../plugin/shared/board.ts";
import type { Board, BoardEdit } from "../../plugin/shared/board.ts";
import { el, homeBy, isOpen, say } from "../sheet/ui.ts";
import { Bars } from "./bars.ts";
import { checked } from "./check.ts";
import { Drawing } from "./draw.ts";
import { Hands } from "./edit.ts";
import { overSvg } from "./over.ts";
import { pictureSize, picturesIn } from "./picture.ts";
import { boundsOf, hit, sceneOf, shownBox } from "./scene.ts";
import type { Scene } from "./scene.ts";
import { Store } from "./store.ts";
import { Typing } from "./type.ts";
import { View } from "./view.ts";

const tell = (m: object) => parent !== window && parent.postMessage({ agentbook: 1, ...m }, "*");
const own = (window as { agentbook?: { open(url: string): void } }).agentbook;
document.getElementById("board-old")?.remove();
document.body.insertAdjacentHTML("beforeend", `<div id="app"><div id="board" tabindex="0" role="application" aria-label="Whiteboard"><svg id="draw"><g id="stage"></g></svg><svg id="over"></svg></div></div>`);
const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const [app, host, over] = [$("app"), $("board"), $<SVGSVGElement>("over")];
const drawing = new Drawing($<SVGGElement>("stage"));

let here = ""; // the page you're on
let trial: BoardEdit[] = []; // what a drag would make
let scene: Scene = { page: "", items: [], by: new Map() };
const places = new Map<string, { x: number; y: number; z: number }>(); // where you were on each

const store = new Store(() => draw(), say);
const view = new View(host, $<SVGGElement>("stage"), { placed, press: (e) => hands.press(e) });
const typing: Typing = new Typing(host, view, () => {
  for (const g of host.querySelectorAll(".is-typed")) g.classList.remove("is-typed");
  const t = typing.on;
  if (t && !t.steps) drawing.of(t.id)?.classList.add("is-typed");
  if (!t) host.focus({ preventScroll: true });
  drawOver();
});
const hands: Hands = new Hands({
  store,
  view,
  typing: () => typing,
  scene: () => scene,
  page: () => here,
  goes: open,
  show(edits, now) {
    if (!edits.length && !trial.length) return drawOver();
    trial = edits;
    if (now) draw();
    else later();
  },
  drawn: () => drawOver(),
  open: follow,
  browse() {
    const pick = document.createElement("input");
    Object.assign(pick, { type: "file", accept: "image/*", multiple: true, hidden: true });
    pick.onchange = () => {
      void hands.give(pick.files || []);
      pick.remove();
    };
    document.getElementById("pictures")?.remove();
    pick.id = "pictures";
    document.body.append(pick);
    pick.click();
  },
});
const bars = new Bars(app, { hands, store, view, page: () => here, goes: open, fit });
homeBy(() => host.focus({ preventScroll: true }));

function shown(): Board {
  if (!trial.length) return store.now;
  try {
    return applyBoard(store.now, trial).board;
  } catch (e) {
    if (e instanceof BoardError) return store.now;
    throw e;
  }
}
let wait = 0;
// A drag draws once a frame. Off the drag, at once: what's there is what's kept.
function later(): void {
  if (!trial.length) return draw();
  wait ||= requestAnimationFrame(() => draw());
}
function draw(): void {
  cancelAnimationFrame(wait);
  wait = 0;
  const all = pagesOf(store.now);
  if (!all.some((p) => p.id === here)) here = all[0].id;
  scene = sceneOf(shown(), here, scene.page === here ? scene : null);
  drawing.show(scene);
  for (const id of hands.picked) if (!scene.by.has(id)) hands.picked.delete(id);
  app.classList.toggle("is-empty", !scene.items.length && !store.canEdit);
  drawOver();
  typing.place();
}
function drawOver(): void {
  hands.settle();
  const { items, dragging, guides, sweep, target, tool, cell } = hands;
  over.innerHTML = overSvg({ picked: items, edits: store.canEdit, quiet: dragging || !!typing.on, guides, sweep, target, cell }, view);
  host.classList.toggle("is-making", tool !== "select");
  host.classList.toggle("can-edit", store.canEdit);
  bars.quiet(!!typing.on);
  bars.draw();
}
function placed(): void {
  if (!store.now) return;
  const { items, dragging, guides, sweep, target, cell } = hands;
  over.innerHTML = overSvg({ picked: items, edits: store.canEdit, quiet: dragging || !!typing.on, guides, sweep, target, cell }, view);
  bars.placed();
  typing.place();
}
function fit(): void {
  view.fit(boundsOf(scene), bars.room);
}
function open(page: string): void {
  if (page === here) return;
  typing.end();
  places.set(here, { x: view.x, y: view.y, z: view.z });
  here = page;
  hands.picked = new Set();
  draw();
  const was = places.get(page);
  if (was) {
    view.z = was.z;
    view.x = view.y = 0;
    view.pan(was.x, was.y);
  } else fit();
  tell({ type: "hash", hash: page === pagesOf(store.now)[0].id ? "" : page });
}
// A link on the board: to one of its elements or pages, or away.
function follow(link: string): void {
  if (!link.startsWith("#")) return own?.open(link);
  if (!go(decodeURIComponent(link.slice(1)).replace(/^(page-|element=)/, ""))) say("That element isn't on the board.");
}
function go(name: string): boolean {
  const page = pagesOf(store.now).some((p) => p.id === name) ? name : store.now.elements.has(name) ? pageOf(store.now, name) : null;
  if (!page) return false;
  open(page);
  const i = scene.by.get(name);
  if (i) view.fit(shownBox(i), { most: 1, top: innerHeight * 0.25, bottom: innerHeight * 0.25 });
  return true;
}

/* ---------- keys, the mouse and the clipboard ---------- */

addEventListener("keydown", (e) => {
  if (isOpen() || typing.on || e.defaultPrevented) return;
  const far = e.metaKey || e.ctrlKey;
  if (e.key === "Escape" && view.stop()) return e.preventDefault();
  if ((e.target as Element).closest?.("button") && ["Enter", " "].includes(e.key)) return;
  if (e.key === " ") view.hand = true;
  else if (hands.key(e)) {
  } else if (e.key === "0" || (e.key === "1" && e.shiftKey)) fit();
  else if (e.key === "+" || e.key === "=") view.zoom(1.25);
  else if (e.key === "-" || e.key === "_") view.zoom(0.8);
  else if (!far && e.key.startsWith("Arrow")) view.pan(e.key === "ArrowLeft" ? 80 : e.key === "ArrowRight" ? -80 : 0, e.key === "ArrowUp" ? 80 : e.key === "ArrowDown" ? -80 : 0);
  else return;
  host.classList.toggle("is-hand", view.hand);
  e.preventDefault();
});
const handOff = () => {
  view.hand = false;
  host.classList.remove("is-hand");
};
addEventListener("keyup", (e) => e.key === " " && handOff());
addEventListener("blur", handOff);
for (const t of ["copy", "cut", "paste"] as const)
  document.addEventListener(t, (e) => {
    if (typing.on || isOpen()) return;
    if (t === "paste") hands.paste(e);
    else hands.copy(e, t === "cut");
  });
// Pictures dropped on it, where they're let go.
const given = (e: DragEvent) => store.canEdit && !!e.dataTransfer?.types.includes("Files");
addEventListener("dragover", (e) => {
  if (!given(e)) return;
  e.preventDefault();
  e.dataTransfer!.dropEffect = "copy";
  host.classList.add("is-given");
});
addEventListener("dragleave", (e) => e.relatedTarget || host.classList.remove("is-given"));
addEventListener("drop", (e) => {
  host.classList.remove("is-given");
  if (!given(e)) return;
  e.preventDefault();
  void hands.give(e.dataTransfer!.files, view.at(e));
});
host.addEventListener("pointerdown", (e) => {
  if ((e.target as Element).closest("#words")) return;
  typing.end();
  host.focus({ preventScroll: true });
}, true);
host.addEventListener("contextmenu", (e) => {
  if ((e.target as Element).closest("#words")) return;
  e.preventDefault();
  if (!store.canEdit) return;
  const i = hit(scene, view.at(e), 6 / view.z);
  if (!i) return;
  if (!hands.picked.has(i.id)) hands.pick([i.id]);
  bars.more({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY });
});
// What's under the pointer, by its cursor.
host.addEventListener("pointermove", (e) => {
  if (e.buttons || hands.tool !== "select" || !store.canEdit || e.pointerType === "touch") return;
  host.classList.toggle("is-over", !!hit(scene, view.at(e), 6 / view.z));
});
let size = 0;
new ResizeObserver(() => {
  const now = host.clientWidth;
  // One opened out of sight, or turned round: shown whole.
  if (!size || Math.abs(now - size) > size * 0.3) fit();
  else placed();
  size = now;
}).observe(host);
addEventListener("hashchange", () => void go(decodeURIComponent(location.hash.slice(1))));
// For a look at it (plugin/cli/artifact-look.ts), which has the page and not its scripts: what's wrong with it, and one of
// its pages with nothing round it.
document.addEventListener("board-look", () => {
  app.classList.add("is-looked");
  open(document.documentElement.dataset.boardPage || here);
  view.fit(boundsOf(scene), { top: 24, bottom: 24 });
});
document.addEventListener("board-check", async () => {
  const said = document.documentElement.dataset;
  delete said.board;
  const size = (src: string) => pictureSize(src, () => {});
  checked(store.now, size);
  await picturesIn();
  said.board = JSON.stringify(checked(store.now, size));
});

store
  .open()
  .then(() => {
    draw();
    fit();
    if (location.hash) go(decodeURIComponent(location.hash.slice(1)));
    document.documentElement.classList.add("is-ready");
  })
  .catch(() => {
    const p = el("p", "none", "The elements aren't on this machine yet.");
    const b = el("button", "", "Retry");
    b.type = "button";
    b.onclick = () => location.reload();
    p.append(" ", b);
    app.replaceChildren(p);
  });
