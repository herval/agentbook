// A deck's page, in its frame (plugin/shared/deck.ts says how it's kept, server/deck-frame.ts how it's served): its
// slides down the side, the one you're at with what its speaker says, Present (show.ts), and a PDF, which is what the
// browser prints. On a phone the slides are the page, and a tap presents from that one.
//
// Whoever can change the deck changes it here (edit.ts): words where they are, notes, and which slides there are, in
// what order. Each change is saved to the deck's own files a moment after the last one, as a version by them, through
// what any app on agentbook saves itself with (claude.use("artifact")). Undo takes one back.
//
// Its #name is the slide's id (or slide-7, its place), so a link, and a comment, opens the deck there.

import "../themes/editor.ts";
import { deckSays, slideFile, slideName, DECK_JSON } from "../../plugin/shared/deck.ts";
import type { DeckSays } from "../../plugin/shared/deck.ts";
import { editWords, newSlide, setNotes, wordsAt } from "./edit.ts";
import { deckOf, drawSlide, fileOf, notesOf, sectionOf } from "./slide.ts";
import type { Drawn } from "./slide.ts";
import { present, presenting } from "./show.ts";

declare global {
  interface Window {
    claude?: { use(name: string): Promise<any> };
    agentbook?: { open(url: string): void };
  }
}
interface Data {
  deck: string;
  css: string;
  slides: { id: string; html: string }[];
  shas: Record<string, string>;
  system?: string;
  files?: Record<string, string>;
}
interface Slide {
  id: string;
  html: string;
  section: HTMLElement;
}
const data: Data = JSON.parse(document.getElementById("agentbook-deck")?.textContent || "{}");
const said = deckSays(data.deck || "{}", (data.slides || []).map((s) => slideFile(s.id)));
const says: DeckSays = "error" in said ? { title: "", size: [1920, 1080], slides: [], faces: [], inline: false } : { ...said, inline: said.inline && !data.css };
const deck = deckOf(says, [data.system, data.css].filter(Boolean).join("\n"), data.files);
const [W, H] = says.size;

let slides: Slide[] = (data.slides || []).map((s) => ({ ...s, section: sectionOf(s.html) }));
let here = Math.max(0, slides.findIndex((s) => s.id === named(location.hash)));
let canEdit = false;
const narrow = matchMedia("(max-width: 720px)");
const tell = (m: object) => parent !== window && parent.postMessage({ agentbook: 1, ...m }, "*");

function named(hash: string): string {
  let name = hash.replace(/^#/, "");
  try {
    name = decodeURIComponent(name);
  } catch {}
  const n = /^slide-(\d+)$/.exec(name);
  return n && !slides.some((s) => s.id === name) ? slides[Number(n[1]) - 1]?.id || "" : name;
}
// A slide's number: its place among those that are shown.
const numberOf = (i: number) => slides.slice(0, i + 1).filter((s) => !s.section.hidden).length || 1;

/* ---------- the page ---------- */

document.getElementById("deck-old")?.remove();
document.body.insertAdjacentHTML(
  "beforeend",
  `<div id="app">
  <header id="bar"><span id="at"></span><span id="said" role="status"></span><span id="acts"></span></header>
  <nav id="strip" aria-label="Slides"></nav>
  <main id="main"><div id="stage"></div></main>
  <textarea id="notes" aria-label="Speaker notes" placeholder="Speaker notes" maxlength="4000"></textarea>
</div><div id="pages" aria-hidden="true"></div>`,
);
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const [strip, stage, main, notes, bar] = [$("strip"), $("stage"), $("main"), $<HTMLTextAreaElement>("notes"), $("acts")];
document.documentElement.style.setProperty("--ratio", `${W} / ${H}`);
const page = document.createElement("style");
page.textContent = `@page{size:${W}px ${H}px;margin:0}`;
document.head.append(page);

const I = (d: string) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const button = (html: string, label: string, run: (b: HTMLButtonElement) => void, cls = "") => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.innerHTML = html;
  if (label) b.setAttribute("aria-label", label), (b.title = label);
  b.onclick = () => run(b);
  return b;
};
const more = button(I('<circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/>'), "Slide", (b) => menu(b), "wide");
const add = button(I('<path d="M12 5v14M5 12h14"/>'), "Add slide", () => addSlide(), "wide");
const pdf = button(I('<path d="M7 9V3.5h10V9M7 17H4.5A1.5 1.5 0 0 1 3 15.5v-5A1.5 1.5 0 0 1 4.5 9h15a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H17"/><path d="M7 14h10v6.5H7z"/>'), "Print or save as PDF", () => void print());
const go = button(`${I('<path d="M7 4.5v15l12-7.5z"/>')}Present`, "", () => start(here), "dark");
bar.append(add, more, pdf, go);

/* ---------- the strip, and the slide you're at ---------- */

let shown: Drawn | null = null;
const drawn = new Map<string, { html: string; n: number }>(); // what each of the strip's was drawn from
const see = new IntersectionObserver((all) => all.forEach((x) => x.isIntersecting && thumb(x.target as HTMLElement)), { rootMargin: "800px" });

function thumb(row: HTMLElement) {
  const i = slides.findIndex((s) => s.id === row.dataset.id);
  if (i < 0) return;
  const s = slides[i];
  const n = numberOf(i);
  const was = drawn.get(s.id);
  if (was?.html === s.html && was.n === n && row.querySelector(".sl")) return;
  drawn.set(s.id, { html: s.html, n });
  const box = row.querySelector(".th-s")!;
  box.replaceChildren(drawSlide(deck, s.section, n, { small: true }).host);
  scale(box as HTMLElement);
}
const scale = (box: HTMLElement) => box.clientWidth && box.style.setProperty("--z", String(box.clientWidth / W));
const widths = new ResizeObserver((all) => all.forEach((x) => scale(x.target as HTMLElement)));

function list() {
  const had = new Map([...strip.querySelectorAll<HTMLElement>(".th")].map((x) => [x.dataset.id, x]));
  const rows = slides.map((s, i) => {
    let row = had.get(s.id);
    if (!row) {
      row = document.createElement("div");
      row.className = "th";
      row.dataset.id = s.id;
      row.innerHTML = '<span class="th-n"></span><button type="button" class="th-b"><span class="th-s"></span></button>';
      see.observe(row);
      widths.observe(row.querySelector(".th-s")!);
      row.querySelector("button")!.onclick = () => (narrow.matches ? start(at(s.id)) : pick(at(s.id)));
      drag(row);
    }
    const off = !!s.section.hidden;
    row.classList.toggle("is-on", i === here);
    row.classList.toggle("is-off", off);
    row.querySelector(".th-n")!.textContent = off ? "–" : String(numberOf(i));
    const b = row.querySelector("button")!;
    b.setAttribute("aria-label", `${off ? "Hidden" : numberOf(i)}: ${slideName(s.html, i + 1)}`);
    b.toggleAttribute("aria-current", i === here);
    if (drawn.has(s.id)) thumb(row);
    return row;
  });
  // In place, so one being dragged or looked at stays where it is.
  rows.forEach((r, i) => strip.children[i] !== r && strip.insertBefore(r, strip.children[i] || null));
  for (const x of [...strip.children].slice(rows.length)) x.remove();
}
const at = (id: string) => slides.findIndex((s) => s.id === id);

function draw() {
  const s = slides[here];
  stage.replaceChildren();
  shown = null;
  $("at").textContent = slides.length ? `${s.section.hidden ? "Hidden" : numberOf(here)} / ${slides.filter((x) => !x.section.hidden).length}` : "";
  if (s) {
    shown = drawSlide(deck, s.section, numberOf(here), { edit: canEdit });
    if (canEdit) shown.host.classList.add("can-edit");
    stage.append(shown.host);
  }
  const text = s ? notesOf(s.section) : "";
  if (document.activeElement !== notes) notes.value = text;
  notes.readOnly = !canEdit;
  notes.hidden = !canEdit && !text;
  for (const b of [add, more]) b.hidden = !canEdit;
  if (s) fit();
}
function fit() {
  // As big as fits beside the strip, with room under it for the notes, which take what's left.
  const app = $("app").clientHeight - $("bar").offsetHeight - (notes.hidden ? 0 : 108);
  const z = Math.min((main.clientWidth - 32) / W, (app - 24) / H);
  if (z <= 0) return;
  stage.style.cssText = `width:${W * z}px;height:${H * z}px;--z:${z}`;
}
new ResizeObserver(fit).observe($("app"));

function pick(i: number, { keep = true } = {}) {
  if (i < 0 || i >= slides.length) return;
  here = i;
  list();
  draw();
  strip.children[i]?.scrollIntoView({ block: "nearest" });
  if (keep) location.replace(`#${encodeURIComponent(slides[i].id)}`);
}
addEventListener("hashchange", () => {
  const i = at(named(location.hash));
  if (i >= 0 && i !== here && !presenting()) pick(i, { keep: false });
});
// agentbook's page: to the slide a comment is on.
addEventListener("message", (e) => {
  if (e.source === parent && e.data?.agentbook === 1 && e.data.type === "go") pick(at(String(e.data.at)));
});

function start(i: number) {
  const show = slides.filter((s) => !s.section.hidden);
  // From one that's hidden: the next that isn't.
  const from = show.findIndex((s) => at(s.id) >= i);
  flush();
  present(deck, show, Math.max(0, from), (n) => pick(at(show[n].id)));
}
async function print() {
  const pages = $("pages");
  let n = 0;
  pages.replaceChildren(...slides.filter((s) => !s.section.hidden).map((s) => drawSlide(deck, s.section, ++n).host));
  const pictures = [...pages.children].flatMap((h) => [...h.shadowRoot!.querySelectorAll("img")]);
  await Promise.race([Promise.all([document.fonts.ready, ...pictures.map((x) => x.decode().catch(() => {}))]), new Promise((r) => setTimeout(r, 4000))]);
  window.print();
}
addEventListener("afterprint", () => $("pages").replaceChildren());

/* ---------- changed here ---------- */

// What can be taken back: the slides as they were, with the one that was shown.
type Was = { slides: { id: string; html: string }[]; here: string };
const undone: Was[] = [];
const redone: Was[] = [];
const now = (): Was => ({ slides: slides.map(({ id, html }) => ({ id, html })), here: slides[here]?.id || "" });
function back(from: Was[], to: Was[]) {
  const w = from.pop();
  if (!w) return;
  to.push(now());
  const old = new Map(slides.map((s) => [s.id, s]));
  slides = w.slides.map((s) => (old.get(s.id)?.html === s.html ? old.get(s.id)! : { ...s, section: sectionOf(s.html) }));
  pick(Math.max(0, at(w.here)));
  changed();
}
function change(fn: () => void) {
  undone.push(now());
  if (undone.length > 60) undone.shift();
  redone.length = 0;
  fn();
  changed();
}
const write = (s: Slide) => void (s.html = fileOf(s.section, s.html));

const fresh = () => {
  let id = "";
  do id = `s${Math.random().toString(36).slice(2, 8)}`;
  while (slides.some((s) => s.id === id));
  return id;
};
function insert(html: string, id: string) {
  change(() => slides.splice(here + 1, 0, { id, html, section: sectionOf(html) }));
  pick(at(id));
}
function addSlide() {
  const id = fresh();
  insert(newSlide(id, slides[here]?.section || null), id);
}
function copySlide() {
  const id = fresh();
  const copy = slides[here].section.cloneNode(true) as HTMLElement;
  copy.id = id;
  insert(fileOf(copy, ""), id);
}
function move(from: number, to: number) {
  if (to < 0 || to >= slides.length || from === to) return;
  const id = slides[here].id;
  change(() => slides.splice(to, 0, ...slides.splice(from, 1)));
  pick(at(id));
}
function hide() {
  const s = slides[here];
  change(() => {
    s.section.hidden = !s.section.hidden;
    write(s);
  });
  pick(here);
}
function remove() {
  if (slides.length < 2) return;
  change(() => slides.splice(here, 1));
  pick(Math.min(here, slides.length - 1));
}

function menu(by: HTMLElement) {
  const was = document.querySelector(".menu");
  if (was) return was.remove();
  const box = document.createElement("div");
  box.className = "menu";
  box.setAttribute("role", "menu");
  const row = (label: string, run: () => void, off = false) => {
    const b = button(label, "", () => (shut(), run()));
    b.setAttribute("role", "menuitem");
    b.disabled = off;
    box.append(b);
  };
  row("Duplicate", copySlide);
  row("Move up", () => move(here, here - 1), !here);
  row("Move down", () => move(here, here + 1), here === slides.length - 1);
  row(slides[here].section.hidden ? "Show" : "Hide", hide);
  row("Delete", remove, slides.length < 2);
  const shut = () => {
    box.remove();
    document.removeEventListener("pointerdown", away, true);
    document.removeEventListener("keydown", esc, true);
  };
  const away = (e: Event) => !box.contains(e.target as Node) && !by.contains(e.target as Node) && shut();
  const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), shut(), by.focus());
  document.addEventListener("pointerdown", away, true);
  document.addEventListener("keydown", esc, true);
  by.after(box);
  box.querySelector("button")!.focus();
}

// A slide dragged to another place in the strip.
function drag(row: HTMLElement) {
  const b = row.querySelector("button")!;
  let y = 0;
  let moving = false;
  b.addEventListener("pointerdown", (e) => {
    if (!canEdit || narrow.matches || e.button) return;
    y = e.clientY;
    const go = (m: PointerEvent) => {
      if (!moving && Math.abs(m.clientY - y) < 6) return;
      moving = true;
      row.classList.add("is-moving");
      const over = [...strip.children].filter((x) => x !== row);
      const before = over.find((x) => m.clientY < x.getBoundingClientRect().top + x.clientHeight / 2);
      if ((before || null) !== row.nextElementSibling) strip.insertBefore(row, before || null);
      const r = strip.getBoundingClientRect();
      strip.scrollTop += m.clientY < r.top + 40 ? -12 : m.clientY > r.bottom - 40 ? 12 : 0;
    };
    const end = () => {
      removeEventListener("pointermove", go);
      removeEventListener("pointerup", end);
      removeEventListener("pointercancel", end);
      row.classList.remove("is-moving");
      if (!moving) return;
      // Its click, which follows, isn't one.
      setTimeout(() => (moving = false));
      const to = [...strip.children].indexOf(row);
      const from = at(row.dataset.id!);
      here = from;
      if (to === from) return pick(from);
      move(from, to);
    };
    addEventListener("pointermove", go);
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
  });
  b.addEventListener("click", (e) => moving && e.stopImmediatePropagation(), true);
}

// Words, where they are.
let typing = false;
stage.addEventListener("click", (e) => {
  const path = e.composedPath();
  const link = path.find((x): x is HTMLAnchorElement => x instanceof HTMLAnchorElement && x.hasAttribute("href"));
  const open = link && (!canEdit || e.metaKey || e.ctrlKey);
  if (link) e.preventDefault();
  if (open) return follow(link.getAttribute("href")!);
  if (!canEdit || !shown) return;
  const hit = path[0];
  const box = hit instanceof Element && shown.section.contains(hit) ? wordsAt(hit, shown.section) : null;
  if (!box || box.isContentEditable) return;
  const s = slides[here];
  let first = true;
  typing = true;
  tell({ type: "hold", on: true });
  editWords(
    shown,
    s.section,
    box,
    { x: e.clientX, y: e.clientY },
    () => {
      // One undo for what's typed in one place.
      if (first) undone.push(now()), (redone.length = 0);
      first = false;
      write(s);
      changed();
      list();
    },
    () => {
      typing = false;
      if (!saving && !timer) tell({ type: "hold", on: false });
    },
  );
});
function follow(href: string) {
  const i = /^#/.test(href) ? at(named(href)) : -1;
  if (i >= 0) pick(i);
  else if (/^https?:/i.test(href)) window.agentbook ? window.agentbook.open(href) : window.open(href, "_blank", "noopener");
}
let noted = "";
notes.addEventListener("focus", () => (noted = slides[here]?.id || ""));
notes.addEventListener("input", () => {
  const s = slides[here];
  if (noted) undone.push(now()), (noted = ""), (redone.length = 0);
  setNotes(s.section, notes.value);
  write(s);
  changed();
});

/* ---------- saved ---------- */

// What agentbook has of each file, and the version of it that a save says it replaces.
const had = new Map<string, { text: string; sha: string | null }>([[DECK_JSON, { text: data.deck || "", sha: data.shas?.[DECK_JSON] || null }], ...(data.slides || []).map((s): [string, { text: string; sha: string | null }] => [slideFile(s.id), { text: s.html, sha: data.shas?.[slideFile(s.id)] || null }])]);
let ordered = slides.map((s) => s.id);
let timer = 0;
let saving = false;
const tells = (text: string, bad = false) => {
  $("said").textContent = text;
  $("said").classList.toggle("is-bad", bad);
};
// The files that aren't as agentbook has them: null for one that's gone.
function unsaved(): Map<string, string | null> {
  const out = new Map<string, string | null>();
  const files = new Map(slides.map((s) => [slideFile(s.id), s.html]));
  for (const [p, text] of files) if (had.get(p)?.text !== text) out.set(p, text);
  for (const p of had.keys()) if (p !== DECK_JSON && !files.has(p)) out.set(p, null);
  const order = slides.map((s) => s.id);
  if (order.join() !== ordered.join()) {
    const next = { ...JSON.parse(had.get(DECK_JSON)!.text || "{}"), order };
    if (next.cover && !order.includes(next.cover)) next.cover = order[0];
    out.set(DECK_JSON, `${JSON.stringify(next, null, 2)}\n`);
  }
  return out;
}
function changed() {
  tell({ type: "hold", on: true });
  tells("Saving…");
  clearTimeout(timer);
  timer = window.setTimeout(save, 2000);
}
const flush = () => timer && save();
async function save() {
  clearTimeout(timer);
  timer = 0;
  if (saving) return void (timer = window.setTimeout(save, 600));
  const what = unsaved();
  if (!what.size) return settled();
  const order = slides.map((s) => s.id);
  saving = true;
  try {
    const app = await window.claude?.use("artifact");
    if (!app) throw { code: "not_granted" };
    const files: Record<string, object> = {};
    for (const [p, text] of what) files[p] = text === null ? { delete: true, ifMatch: had.get(p)!.sha } : { content: text, ifMatch: had.get(p)?.sha ?? null };
    const r = (await app.publish(files)) as { shas?: Record<string, string> };
    ordered = order;
    for (const [p, text] of what) text === null ? had.delete(p) : had.set(p, { text, sha: r.shas?.[p] || null });
    saving = false;
    if (!timer) settled();
  } catch (e) {
    saving = false;
    const { code, message, paths } = e as { code?: string; message?: string; paths?: { path: string }[] };
    if (code === "rate_limited") return again("Saving…", 15000);
    if (code === "unavailable" || code === "timeout") return again("Not saved: agentbook can't be reached.", 5000, true);
    const which = (paths || []).map((x) => x.path).map((p) => (p === DECK_JSON ? "the order" : slides.some((s) => slideFile(s.id) === p) ? `slide ${at(p.slice(7, -5)) + 1}` : "a slide you deleted"));
    if (code === "conflict") {
      tells(`Not saved: ${which.join(", ") || "the deck"} changed on agentbook since you opened the deck.`, true);
      $("said").append(button("Load the new version", "", () => settled("")));
    } else tells(`Not saved: ${message || "you can only view these slides."}`, true);
  }
}
const again = (text: string, ms: number, bad = false) => (tells(text, bad), void (timer = window.setTimeout(save, ms)));
function settled(text = "Saved") {
  tells(text);
  if (!typing) tell({ type: "hold", on: false });
}
document.addEventListener("visibilitychange", () => document.hidden && flush());

/* ---------- keys ---------- */

document.addEventListener("keydown", (e) => {
  if (presenting() || e.defaultPrevented) return;
  const in_ = e.composedPath()[0] as HTMLElement;
  if (in_ instanceof HTMLTextAreaElement || in_?.isContentEditable || in_?.closest?.(".menu")) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && canEdit) {
    e.preventDefault();
    return e.shiftKey ? back(redone, undone) : back(undone, redone);
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const to = { ArrowDown: here + 1, ArrowRight: here + 1, PageDown: here + 1, ArrowUp: here - 1, ArrowLeft: here - 1, PageUp: here - 1, Home: 0, End: slides.length - 1 }[e.key];
  if (to == null) return;
  e.preventDefault();
  pick(Math.max(0, Math.min(slides.length - 1, to)));
});

list();
draw();
if (here) strip.children[here]?.scrollIntoView({ block: "center" });
void window.claude
  ?.use("user")
  .then((u) => u?.canEdit())
  .then((yes) => yes && window.claude!.use("artifact"))
  .then((app) => {
    if (!app) return;
    canEdit = true;
    draw();
  })
  .catch(() => {});
