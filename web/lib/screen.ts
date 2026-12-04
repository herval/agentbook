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

// Puts a fixed box's top left corner at x, y, given in getBoundingClientRect's numbers.
export function putFixed(el: HTMLElement, x: number, y: number) {
  el.style.left = el.style.top = "0px";
  const at = el.getBoundingClientRect();
  el.style.left = `${x - at.left}px`;
  el.style.top = `${y - at.top}px`;
}
