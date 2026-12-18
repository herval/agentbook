// Where you are on a whiteboard, and how close: a wheel or two fingers move over it, a pinch or a wheel with Ctrl goes
// closer, and a drag moves it unless the drag is for something on the board (`press`).

import type { Point, Rect } from "./route.ts";

export interface Press {
  move?(e: PointerEvent): void;
  up?(e: PointerEvent): void;
  cancel?(): void;
}
const [FAR, CLOSE] = [0.05, 4];
export class View {
  z = 1;
  x = 0;
  y = 0;
  // Space held: a drag moves the board, whatever's under it.
  hand = false;
  moving = false;
  #host: HTMLElement;
  #stage: SVGGElement;
  #placed: () => void;
  #press: (e: PointerEvent) => Press | null;
  #down = new Map<number, PointerEvent>();
  #on: { id: number; press: Press } | null = null;
  constructor(host: HTMLElement, stage: SVGGElement, { placed, press }: { placed: () => void; press: (e: PointerEvent) => Press | null }) {
    this.#host = host;
    this.#stage = stage;
    this.#placed = placed;
    this.#press = press;
    host.addEventListener("wheel", (e) => {
      e.preventDefault();
      const by = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) this.zoom(Math.exp((-e.deltaY * by) / (Math.abs(e.deltaY) < 40 ? 100 : 300)), e.clientX, e.clientY);
      else this.pan(-(e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * by, e.shiftKey && !e.deltaX ? 0 : -e.deltaY * by);
    }, { passive: false });
    host.addEventListener("pointerdown", (e) => this.#began(e));
    host.addEventListener("pointermove", (e) => this.#moved(e));
    for (const t of ["pointerup", "pointercancel"] as const) host.addEventListener(t, (e) => this.#ended(e, t === "pointercancel"));
  }
  #began(e: PointerEvent): void {
    if (this.#down.size >= 2) return;
    this.#down.set(e.pointerId, e);
    // A second finger: the two of them move the board, and the first one's press is off.
    if (this.#down.size === 2) {
      this.#on?.press.cancel?.();
      this.#on = null;
      this.moving = true;
      return;
    }
    const press = this.hand || e.button === 1 ? null : e.button ? undefined : this.#press(e);
    if (press === undefined) return void this.#down.delete(e.pointerId);
    this.#host.setPointerCapture(e.pointerId);
    if (press) this.#on = { id: e.pointerId, press };
    else this.moving = true;
    this.#host.classList.toggle("is-dragged", !press);
  }
  #moved(e: PointerEvent): void {
    const was = this.#down.get(e.pointerId);
    if (!was) return;
    this.#down.set(e.pointerId, e);
    if (this.#on) return void (this.#on.id === e.pointerId && this.#on.press.move?.(e));
    const [dx, dy] = [e.clientX - was.clientX, e.clientY - was.clientY];
    const other = [...this.#down.values()].find((p) => p.pointerId !== e.pointerId);
    if (!other) return this.pan(dx, dy);
    const apart = (p: PointerEvent) => Math.hypot(p.clientX - other.clientX, p.clientY - other.clientY);
    this.pan(dx / 2, dy / 2);
    this.zoom(apart(e) / Math.max(1, apart(was)), (e.clientX + other.clientX) / 2, (e.clientY + other.clientY) / 2);
  }
  #ended(e: PointerEvent, off: boolean): void {
    if (!this.#down.delete(e.pointerId)) return;
    if (this.#on?.id === e.pointerId) {
      const { press } = this.#on;
      this.#on = null;
      if (off) press.cancel?.();
      else press.up?.(e);
    }
    if (!this.#down.size) this.moving = false;
    this.#host.classList.remove("is-dragged");
  }
  // Escape, while something's dragged: it goes back.
  stop(): boolean {
    const on = this.#on;
    this.#on = null;
    on?.press.cancel?.();
    return !!on;
  }

  at(e: { clientX: number; clientY: number }): Point {
    const r = this.#host.getBoundingClientRect();
    return [(e.clientX - r.left - this.x) / this.z, (e.clientY - r.top - this.y) / this.z];
  }
  // A place on the board, on the screen.
  on(r: Rect): Rect {
    return { x: r.x * this.z + this.x, y: r.y * this.z + this.y, w: r.w * this.z, h: r.h * this.z };
  }
  get shown(): Rect {
    return { x: -this.x / this.z, y: -this.y / this.z, w: this.#host.clientWidth / this.z, h: this.#host.clientHeight / this.z };
  }
  pan(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
    this.#place();
  }
  zoom(k: number, cx = this.#host.clientWidth / 2, cy = this.#host.clientHeight / 2): void {
    const z = Math.min(CLOSE, Math.max(FAR, this.z * k));
    this.x = cx - (cx - this.x) * (z / this.z);
    this.y = cy - (cy - this.y) * (z / this.z);
    this.z = z;
    this.#place();
  }
  // All of a box in view, no closer than `most`, clear of what's over the board at its top and bottom.
  fit(r: Rect | null, { most = 1, top = 24, bottom = 24 } = {}): void {
    const [w, h] = [this.#host.clientWidth, this.#host.clientHeight];
    if (!w || !h) return;
    const to = r || { x: 0, y: 0, w: 0, h: 0 };
    const edge = Math.min(32, w * 0.05);
    this.z = Math.max(FAR, Math.min(most, (w - 2 * edge) / Math.max(1, to.w), (h - top - bottom) / Math.max(1, to.h)));
    this.x = (w - to.w * this.z) / 2 - to.x * this.z;
    this.y = top + (h - top - bottom - to.h * this.z) / 2 - to.y * this.z;
    this.#place();
  }
  // Far enough that a box shows, when none of it does.
  show(r: Rect): void {
    const s = this.shown;
    if (r.x < s.x + s.w && r.x + r.w > s.x && r.y < s.y + s.h && r.y + r.h > s.y) return;
    this.x = this.#host.clientWidth / 2 - (r.x + r.w / 2) * this.z;
    this.y = this.#host.clientHeight / 2 - (r.y + r.h / 2) * this.z;
    this.#place();
  }
  #place(): void {
    this.#stage.setAttribute("transform", `translate(${this.x} ${this.y}) scale(${this.z})`);
    // The dots are 24 apart on the board, and further where they'd run together.
    let gap = 24 * this.z;
    while (gap < 14) gap *= 2;
    this.#host.style.backgroundSize = `${gap}px ${gap}px`;
    this.#host.style.backgroundPosition = `${this.x - gap / 2}px ${this.y - gap / 2}px`;
    this.#placed();
  }
}
