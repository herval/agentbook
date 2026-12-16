// Present: a deck's slides one at a time, over everything, with their motion, their steps and how each is left. It takes
// the whole screen where the browser allows that; where none does (a phone), agentbook's own full screen.
//
// →, space, a click or a swipe go on (a step of the slide first), ← goes back, N shows what the speaker says, Esc ends it.

import { drawSlide, notesOf, srcOf } from "./slide.ts";
import type { Deck, Drawn } from "./slide.ts";

export interface Shown {
  id: string;
  section: HTMLElement;
}
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ""): HTMLElementTagNameMap[K] => Object.assign(document.createElement(tag), { className: cls, textContent: text });

/* ---------- a slide's steps ---------- */

// What a click does, one after another: fragments (a class each), or an older deck's builds (in and out).
interface Steps {
  n: number;
  to(k: number, moving: boolean): void;
}
type Build = { el: HTMLElement; out: boolean; kind: string; order: number; auto: boolean };
const FROM: Record<string, Keyframe> = { fade: {}, rise: { transform: "translateY(60px)" }, drop: { transform: "translateY(-60px)" }, left: { transform: "translateX(-90px)" }, right: { transform: "translateX(90px)" }, scale: { transform: "scale(.8)" }, pop: { transform: "scale(.4)" } };

function stepsOf(d: Deck, s: Drawn): Steps {
  if (d.says.inline) return buildsOf(s);
  const all = [...s.section.querySelectorAll<HTMLElement>(".fragment")].filter((x) => !x.closest("aside"));
  const by = new Map<number, HTMLElement[]>();
  const rest: HTMLElement[][] = [];
  for (const x of all) {
    const i = Number.parseInt(x.dataset.fragmentIndex || "", 10);
    if (Number.isFinite(i)) by.set(i, [...(by.get(i) || []), x]);
    else rest.push([x]);
  }
  const groups = [...[...by].sort((a, b) => a[0] - b[0]).map(([, g]) => g), ...rest];
  return {
    n: groups.length,
    to: (k) =>
      groups.forEach((g, i) => {
        for (const x of g) {
          x.classList.toggle("visible", i < k);
          x.classList.toggle("current-fragment", i === k - 1);
        }
      }),
  };
}
function buildsOf(s: Drawn): Steps {
  const all: Build[] = [];
  for (const x of s.section.querySelectorAll<HTMLElement>("[data-build-in],[data-build-out]"))
    for (const out of [false, true]) {
      const said = (x.getAttribute(out ? "data-build-out" : "data-build-in") || "").trim().split(/\s+/);
      if (said[0]) all.push({ el: x, out, kind: FROM[said[0]] ? said[0] : "fade", order: Number(said.find((w) => /^\d+$/.test(w))) || 51, auto: said.includes("auto") });
    }
  all.sort((a, b) => a.order - b.order);
  // What goes by itself follows the click before it, or the slide's arrival.
  const groups: Build[][] = [[]];
  for (const b of all) b.auto ? groups[groups.length - 1].push(b) : groups.push([b]);
  const there = (x: HTMLElement, on: boolean) => (x.style.visibility = on ? "" : "hidden");
  return {
    n: groups.length - 1,
    to(k, moving) {
      const first = new Map<HTMLElement, boolean>();
      for (const b of all) if (!first.has(b.el)) first.set(b.el, b.out);
      for (const [x, on] of first) there(x, on);
      groups.slice(0, k + 1).forEach((g, i) =>
        g.forEach((b, j) => {
          const now = i === k && moving && !still();
          if (!now) return there(b.el, !b.out);
          const far = { ...FROM[b.kind], opacity: 0 };
          const wait = i === 0 ? 600 + 520 * j : b.auto ? 520 * j : 0;
          if (b.out) setTimeout(() => (b.el.animate([{ opacity: 1 }, far], { duration: 420, easing: "ease-in" }).onfinish = () => there(b.el, false)), wait);
          else setTimeout(() => (there(b.el, true), b.el.animate([far, {}], { duration: 420, easing: b.kind === "pop" ? "cubic-bezier(.3,1.5,.5,1)" : "ease-out" })), wait);
        }),
      );
    },
  };
}

/* ---------- from one slide to the next ---------- */

function swap(was: Drawn, now: Drawn, how: string, back: boolean): void {
  const gone = () => was.host.remove();
  const t = { duration: 480, easing: "cubic-bezier(.4,0,.2,1)" };
  if (still() || !how) return gone();
  if (how === "push") {
    const [a, b] = back ? ["100%", "-100%"] : ["-100%", "100%"];
    now.host.animate([{ transform: `translateX(${b})` }, { transform: "none" }], t);
    was.host.animate([{ transform: "none" }, { transform: `translateX(${a})` }], t).onfinish = gone;
    return;
  }
  if (how !== "magic") {
    now.host.animate([{ opacity: 0 }, { opacity: 1 }], t).onfinish = gone;
    return;
  }
  // Magic: what both slides have by one id goes from where it was to where it is; the rest fades.
  const z = now.host.getBoundingClientRect().width / now.host.offsetWidth || 1;
  const old = new Map([...was.section.querySelectorAll<HTMLElement>("[id]")].map((x) => [x.id, x]));
  const pairs = [...now.section.querySelectorAll<HTMLElement>("[id]")].filter((x) => old.has(x.id)).map((x) => [old.get(x.id)!, x] as const);
  const slow = { ...t, duration: 640 };
  const at = new Map(pairs.map(([a, b]) => [b, [a.getBoundingClientRect(), b.getBoundingClientRect()]]));
  for (const [a, b] of pairs) {
    const [r, q] = at.get(b)!;
    if (!q.width || !q.height) continue;
    const own = getComputedStyle(b);
    const rest = own.transform === "none" ? "" : own.transform;
    b.animate([{ transformOrigin: "0 0", transform: `translate(${(r.left - q.left) / z}px,${(r.top - q.top) / z}px) scale(${r.width / q.width},${r.height / q.height}) ${rest}`, opacity: getComputedStyle(a).opacity }, { transformOrigin: "0 0", transform: rest || "none", opacity: own.opacity }], slow);
    a.style.visibility = "hidden";
  }
  const has = (x: Element, id: (y: Element) => boolean) => id(x) || [...x.querySelectorAll("[id]")].some(id);
  for (const x of now.section.children) if (!has(x, (y) => old.has(y.id))) x.animate([{ opacity: 0 }, {}], slow);
  now.section.animate([{ backgroundColor: getComputedStyle(was.section).backgroundColor }, {}], slow);
  was.host.style.zIndex = "1";
  was.section.style.background = "none";
  was.section.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: "forwards" }).onfinish = gone;
}

/* ---------- the show ---------- */

const tell = (m: object) => parent !== window && parent.postMessage({ agentbook: 1, ...m }, "*");
let on = false;
export const presenting = () => on;

export function present(d: Deck, slides: Shown[], first: number, end: (at: number) => void): void {
  if (on || !slides.length) return;
  on = true;
  const box = el("div", "show");
  const stage = el("div", "show-s");
  const bar = el("div", "show-b");
  const count = el("span", "show-n");
  const notes = el("p", "show-t");
  notes.hidden = true;
  const button = (label: string, text: string, run: () => void) => {
    const b = el("button", "", text);
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.title = label;
    b.onclick = (e) => (e.stopPropagation(), run());
    return b;
  };
  const notesBtn = button("Notes (N)", "☰", () => say(!!notes.hidden));
  bar.append(button("Back (←)", "‹", () => go(-1)), count, button("Next (→)", "›", () => go(1)), notesBtn, button("End (Esc)", "✕", () => done()));
  box.append(stage, notes, bar);
  document.body.append(box);
  const [w, h] = d.says.size;
  const fit = () => {
    const z = Math.min(box.clientWidth / w, box.clientHeight / h);
    stage.style.cssText = `width:${w}px;height:${h}px;transform:translate(-50%,-50%) scale(${z})`;
  };
  fit();
  const sized = new ResizeObserver(fit);
  sized.observe(box);

  let at = first;
  let k = 0;
  let now: Drawn;
  let steps: Steps;
  const draw = (i: number, how: string, back: boolean) => {
    const was = now;
    at = i;
    now = drawSlide(d, slides[i].section, i + 1, { live: !still() });
    play(d, now);
    stage.append(now.host);
    steps = stepsOf(d, now);
    k = back ? steps.n : 0;
    steps.to(k, !back);
    if (was) swap(was, now, how, back);
    count.textContent = `${i + 1} / ${slides.length}`;
    notes.textContent = notesOf(slides[i].section) || "No notes.";
    const said = now.section.getAttribute("aria-label") || `Slide ${i + 1}`;
    now.host.setAttribute("role", "img");
    now.host.setAttribute("aria-label", said);
  };
  const go = (by: number) => {
    if (by > 0 && k < steps.n) return steps.to(++k, true);
    if (by < 0 && k > 0) return steps.to(--k, false);
    const i = at + by;
    if (i < 0 || i >= slides.length) return;
    // How a slide is left is its own to say; going back undoes the one before's.
    draw(i, slides[Math.min(at, i)].section.dataset.transition || "", by < 0);
  };
  const say = (show: boolean) => void (notes.hidden = !show);
  const jump = (i: number) => i >= 0 && i < slides.length && i !== at && draw(i, "", false);

  const keys = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const how = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, " ": 1, Enter: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Backspace: -1 }[e.key];
    if (how) go(how);
    else if (e.key === "Home") jump(0);
    else if (e.key === "End") jump(slides.length - 1);
    else if (e.key === "n" || e.key === "N") say(!!notes.hidden);
    else if (e.key === "Escape") done();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  let from: { x: number; y: number } | null = null;
  let swiped = false;
  const down = (e: PointerEvent) => {
    from = { x: e.clientX, y: e.clientY };
    swiped = false;
  };
  const up = (e: PointerEvent) => {
    const dx = from ? e.clientX - from.x : 0;
    if (e.pointerType !== "mouse" && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.clientY - from!.y)) (swiped = true), go(dx < 0 ? 1 : -1);
  };
  const click = (e: MouseEvent) => {
    if (swiped) return void (swiped = false);
    const path = e.composedPath();
    if (path.includes(bar) || path.includes(notes)) return;
    const a = path.find((x): x is HTMLAnchorElement => x instanceof HTMLAnchorElement && x.hasAttribute("href"));
    if (a) {
      const to = /^#(?:slide-(\d+)|(.+))$/.exec(a.getAttribute("href")!);
      if (to) e.preventDefault(), jump(to[1] ? Number(to[1]) - 1 : slides.findIndex((s) => s.id === to[2]));
      return;
    }
    if (path.some((x) => x instanceof HTMLVideoElement)) return;
    // With a finger, the left of the screen goes back.
    go((e as PointerEvent).pointerType === "touch" && e.clientX < innerWidth * 0.3 ? -1 : 1);
  };
  let idle = 0;
  const wake = () => {
    box.classList.add("is-awake");
    clearTimeout(idle);
    idle = window.setTimeout(() => box.classList.remove("is-awake"), 2200);
  };

  // The whole screen, where the browser gives one to a frame.
  let whole = false;
  const full = async () => {
    try {
      await document.documentElement.requestFullscreen({ navigationUI: "hide" });
      whole = true;
    } catch {
      tell({ type: "full", on: true });
    }
  };
  const left = () => whole && !document.fullscreenElement && done();
  const done = () => {
    if (!on) return;
    on = false;
    sized.disconnect();
    document.removeEventListener("keydown", keys, true);
    document.removeEventListener("fullscreenchange", left);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    if (!whole) tell({ type: "full", on: false });
    box.remove();
    end(at);
  };
  document.addEventListener("keydown", keys, true);
  document.addEventListener("fullscreenchange", left);
  box.addEventListener("pointerdown", down);
  box.addEventListener("pointerup", up);
  box.addEventListener("click", click);
  box.addEventListener("pointermove", wake);
  box.addEventListener("pointerdown", wake);
  draw(first, "", false);
  wake();
  (document.activeElement as HTMLElement | null)?.blur();
  if (document.documentElement.requestFullscreen) void full();
  else tell({ type: "full", on: true });
}

// A clip on a slide: a picture until it's presented (data-video), then the clip in its place.
function play(d: Deck, s: Drawn) {
  for (const img of s.section.querySelectorAll<HTMLImageElement>("img[data-video]")) {
    const v = document.createElement("video");
    for (const name of ["class", "style", "id", "width", "height"]) if (img.hasAttribute(name)) v.setAttribute(name, img.getAttribute(name)!);
    v.poster = img.getAttribute("src") || "";
    v.src = srcOf(d, img.dataset.video || "");
    v.muted = img.dataset.videoSound !== "on";
    v.loop = img.dataset.videoLoop !== "off";
    v.playsInline = true;
    v.setAttribute("aria-label", img.alt);
    if (img.dataset.videoStart !== "click") setTimeout(() => void v.play().catch(() => {}), Math.min(60, Number(img.dataset.videoDelay) || 0) * 1000);
    v.onclick = () => (v.paused ? void v.play().catch(() => {}) : v.pause());
    img.replaceWith(v);
  }
}
