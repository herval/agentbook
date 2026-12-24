// Dragging something by a grip, pressed: the pointer is the grip's until it's let go, or taken away (a gesture of the
// phone's own, another window), which ends the drag too. `move`: each of its moves; `end`: once, and whether it was let go.
export function dragBy(grip: HTMLElement, pointerId: number, move: (e: PointerEvent) => void, end: (letGo: boolean) => void): void {
  const done = (e: PointerEvent) => {
    grip.removeEventListener("pointermove", move);
    grip.removeEventListener("pointerup", done);
    grip.removeEventListener("pointercancel", done);
    end(e.type === "pointerup");
  };
  grip.setPointerCapture(pointerId);
  grip.addEventListener("pointermove", move);
  grip.addEventListener("pointerup", done);
  grip.addEventListener("pointercancel", done);
}
