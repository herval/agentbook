// Keeping a Fly.io Sprite awake while it's of use (design/sprites-machines.md). Fly suspends a Sprite 30 seconds after
// the last thing it counts as activity: a command run through its API, a connection coming in, or a hold. A program
// running there isn't one, nor is a connection going out, which is all agentbook-cli has: left alone, Fly would suspend
// a machine in the middle of a turn. So agentbook-cli takes holds, with the command every Sprite has for it, which needs
// no token: an hour (the most Fly allows) while the machine is busy, taken again well before it ends, and the
// connector's idle minutes once it isn't. When that one runs out, the Sprite sleeps, with everything on it as it was.
//
// Nothing here goes through a hub: a busy machine stays up while its hub is off. And if agentbook-cli dies and can't
// start again, the last hold runs out within the hour, so a broken machine doesn't stay on and cost money.

import { execFile } from "node:child_process";
import fs from "node:fs";
import { onWake, type Clocks } from "../shared/slept.ts";

const SPRITE_ENV = () => process.env.AGENTBOOK_SPRITE_ENV || "/.sprite/bin/sprite-env";
const BUSY_MIN = 60;
const RENEW_MS = 40 * 60e3; // a busy machine's hold is taken again with this much left
const LOOK_MS = Number(process.env.AGENTBOOK_HOLD_MS || 5e3);
// One that failed is tried again after this, then twice as long each time, up to the most. Soon, since Fly suspends a
// machine nothing holds after 30 seconds, and its command isn't there yet for a moment after each wake ("No such file
// or directory", on a real Sprite): so it's only said once it has failed a few times.
const AGAIN_MS = 1e3;
const AGAIN_MAX_MS = 30e3;
const SAY_AFTER = 3;
export const IDLE_MIN = 15; // when its hub hasn't said

// Whether this machine is a Sprite.
export const onSprite = (): boolean => fs.existsSync(SPRITE_ENV());

export interface Held {
  busy: boolean;
  until: number;
}
export interface HoldOptions {
  busy: () => boolean;
  // How long an idle machine stays up, in minutes.
  idle: () => number;
  log: (line: string) => void;
  // Takes a hold of `minutes` in place of the one there is.
  take?: (minutes: number) => Promise<void>;
  changed?: () => void;
  clocks?: Clocks;
  lookMs?: number;
  againMs?: number;
}
const takeHold = (minutes: number) =>
  new Promise<void>((ok, no) => {
    execFile(SPRITE_ENV(), ["keep-awake", "--for", `${minutes}m`], { timeout: 15e3 }, (e, _out, err) => (e ? no(new Error(String(err || e.message).trim().split("\n")[0].slice(0, 200))) : ok()));
  });

export function createHold({ busy, idle, log, take = takeHold, changed = () => {}, clocks, lookMs = LOOK_MS, againMs = AGAIN_MS }: HoldOptions) {
  const now = () => (clocks ? clocks.wall() : Date.now());
  let held: (Held & { minutes: number }) | null = null;
  let taking = false;
  let fails = 0;
  let again: NodeJS.Timeout | null = null; // the next try, after one that failed
  let said = "";

  async function look(): Promise<void> {
    if (taking || again) return;
    let b: boolean;
    try {
      b = busy();
    } catch {
      return; // agentbook-cli is still starting
    }
    const minutes = b ? BUSY_MIN : Math.min(BUSY_MIN, Math.max(1, idle()));
    // An idle machine's hold isn't taken again: it's there to run out.
    const stands = held && held.busy === b && held.minutes === minutes && (!b || held.until - now() > RENEW_MS);
    if (stands) return;
    taking = true;
    try {
      await take(minutes);
      const turned = !held || held.busy !== b;
      held = { busy: b, minutes, until: now() + minutes * 60e3 };
      fails = 0;
      said = "";
      if (turned) log(b ? "busy, so this machine is held awake" : `idle, so this machine sleeps in ${minutes} minutes unless something starts`);
      changed();
    } catch (e) {
      again = setTimeout(
        () => {
          again = null;
          void look();
        },
        Math.min(AGAIN_MAX_MS, againMs * 2 ** fails++),
      );
      again.unref?.();
      if (fails >= SAY_AFTER && said !== e.message) log(`couldn't hold this machine awake, so Fly.io may suspend it mid-turn: ${e.message}`);
      if (fails >= SAY_AFTER) said = e.message;
    } finally {
      taking = false;
    }
  }
  // It slept: the hold it had ran out, and something woke it. It's given its idle minutes again, from now.
  const awake = onWake(
    () => {
      held = null;
      fails = 0;
      clearTimeout(again);
      again = null;
      void look();
    },
    { clocks, everyMs: Math.min(1e3, lookMs) },
  );
  const timer = setInterval(() => void look(), lookMs);
  timer.unref?.();
  setTimeout(() => void look(), 0).unref?.();
  return {
    look,
    held: (): Held | null => held && { busy: held.busy, until: held.until },
    stop() {
      clearInterval(timer);
      clearTimeout(again);
      awake();
    },
  };
}
