// Where a box that opens beside something goes (a menu under its word, a mark's comment box): inside what's on screen.
//
// With a phone's keyboard up the screen shows only part of the page's window, and browsers count from different
// places. iOS Safari's getBoundingClientRect counts from what's on screen, but it puts a fixed box by the page's
// window, the keyboard's pan apart (309 or 337px in iOS 26: a box put by the numbers alone opened that far up, its top
// rows off the screen); Chrome counts both from the window. innerHeight is no guide either (506, 521 or 714 in iOS 26
// with the keyboard up). So neither is assumed: what's on screen is found from where the page itself is, and a fixed
// box's corner from where it lands.

export type Box = { left: number; top: number; right: number; bottom: number };

// What's on screen, in getBoundingClientRect's numbers: the window less a phone's keyboard, wherever it was panned to.
export function onScreen(): Box {
  const vv = window.visualViewport;
  if (!vv) return { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const page = document.documentElement.getBoundingClientRect();
  const left = page.left + vv.pageLeft;
  const top = page.top + vv.pageTop;
  return { left, top, right: left + vv.width, bottom: top + vv.height };
}

// Whether there's room taken for a phone's keyboard, by how much less is on screen than the window has. What's under the
// part on screen doesn't say: iOS pans down to the window's foot, and then nothing is. innerHeight can be only what's
// left over the keyboard, too. Not while the page is zoomed in, which leaves less of it on screen as well.
export function keyboardRoom(): boolean {
  const vv = window.visualViewport;
  return !!vv && Math.abs(vv.scale - 1) < 0.01 && Math.max(innerHeight, document.documentElement.clientHeight) - vv.height > 100;
}

// Calls `place` as a phone's keyboard comes up or goes, and as the page is panned for it, which can end after the last
// scroll it says (the timer). Not while the page is zoomed in: then it's you who moves it. -> stops it.
export function onKeyboard(place: () => void): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  let settle: ReturnType<typeof setTimeout> | undefined;
  const put = () => void (Math.abs(vv.scale - 1) < 0.01 && place());
  const moved = () => {
    put();
    clearTimeout(settle);
    settle = setTimeout(put, 300);
  };
  vv.addEventListener("resize", moved);
  vv.addEventListener("scroll", moved);
  return () => {
    clearTimeout(settle);
    vv.removeEventListener("resize", moved);
    vv.removeEventListener("scroll", moved);
  };
}

// Puts a fixed box's top left corner at x, y, given in getBoundingClientRect's numbers.
export function putFixed(el: HTMLElement, x: number, y: number) {
  el.style.left = el.style.top = "0px";
  const at = el.getBoundingClientRect();
  el.style.left = `${x - at.left}px`;
  el.style.top = `${y - at.top}px`;
}
// How tall the rows of a box's list get (.mp-rows).
const TALL = 368;
// Puts the list of a box you write in (what @ names, what / runs) over the box, as wide as it (`min` to `max`), or under
// it when there's no room above; `under`, the other way round. With room on neither side, on the bigger one, its rows cut
// down to fit.
export function putByBox(el: HTMLElement, box: HTMLElement, min: number, { max = Infinity, under = false } = {}) {
  const r = box.getBoundingClientRect();
  const s = onScreen();
  const width = Math.min(Math.max(min, r.width), s.right - s.left - 24, max);
  el.style.width = `${width}px`;
  const list = el.querySelector<HTMLElement>(".mp-rows");
  const rest = el.offsetHeight - (list?.offsetHeight || 0);
  const h = rest + Math.min(TALL, list?.scrollHeight || 0);
  const above = r.top - s.top - 16;
  const below = s.bottom - r.bottom - 16;
  const first = under ? below : above;
  const other = under ? above : below;
  const up = under !== (h <= first || (h > other && first >= other));
  if (list) list.style.maxHeight = `${Math.max(80, Math.min(TALL, (up ? above : below) - rest))}px`;
  putFixed(el, Math.max(s.left + 12, Math.min(r.left, s.right - width - 12)), up ? r.top - el.offsetHeight - 8 : r.bottom + 8);
}
// Calls `place` as what the list `el` is by moves: the page scrolls (not the list's own rows), the window changes size, or
// a phone's keyboard comes up or pans the page, which can end after the last scroll it says (the timer). -> stops it.
export function follow(el: () => HTMLElement | null, place: () => void): () => void {
  const moved = (e: Event) => void (el()?.contains(e.target as Node) || place());
  const vv = window.visualViewport;
  document.addEventListener("scroll", moved, true);
  addEventListener("resize", place);
  vv?.addEventListener("resize", place);
  vv?.addEventListener("scroll", place);
  const settle = setTimeout(place, 300);
  return () => {
    clearTimeout(settle);
    document.removeEventListener("scroll", moved, true);
    removeEventListener("resize", place);
    vv?.removeEventListener("resize", place);
    vv?.removeEventListener("scroll", place);
  };
}
