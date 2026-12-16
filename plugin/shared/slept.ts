// A machine that slept: a cloud sandbox its provider suspended with its memory, or a Linux machine that was suspended.
// Its programs go on where they were, with nothing to tell them, but every connection they had is dead at the other
// end. What gives it away is its two clocks: the wall clock jumps by how long it slept, and the one its timers run on
// doesn't count it. A program that was only kept busy sees both move alike, so it's never taken for a sleep. (On a
// Mac both count a sleep, so one isn't seen here: what it was connected to finds out by itself, later.)

// The wall clock this far ahead of the other is a sleep, and not the clock being set right.
const SLEPT_MS = 5e3;
const LOOK_MS = 1e3;

export interface Clocks {
  wall(): number;
  mono(): number;
}
const CLOCKS: Clocks = { wall: () => Date.now(), mono: () => performance.now() };

// Calls `woke(ms)` soon after each sleep, with how long it was. -> what stops it.
export function onWake(woke: (ms: number) => void, { clocks = CLOCKS, everyMs = LOOK_MS }: { clocks?: Clocks; everyMs?: number } = {}): () => void {
  let ahead = clocks.wall() - clocks.mono();
  const t = setInterval(() => {
    const now = clocks.wall() - clocks.mono();
    const slept = now - ahead;
    ahead = now;
    if (slept > SLEPT_MS) woke(slept);
  }, everyMs);
  t.unref?.();
  return () => clearInterval(t);
}
