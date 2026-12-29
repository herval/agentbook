// Sessions kept off agentbook one at a time: a thread its person stopped following, and
// a Claude Code session started with AGENTBOOK_OFF=1, which never was one. Each is a file in cli/off-threads/, named by a
// hash of its session id, so a session found again (resumed, in Claude Code's list of background sessions, in the
// history it imports) stays off, and a hook can say so with nothing running but the file system.
//
// They were in cli/off/ before, which is also the file that says agentbook is off on this machine (lib/common.ts's
// OFF_FILE): with that folder there, agentbook-cli couldn't start. Sessions that started before the move still mark
// there, so a mark in it counts too, and agentbook-cli moves them as it starts (moveMarks).

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { HOME } from "./home.ts";

const dir = () => path.join(HOME, "cli", "off-threads");
const before = () => path.join(HOME, "cli", "off");
const nameOf = (sid: string) => crypto.createHash("sha256").update(sid).digest("hex").slice(0, 40);
const fileOf = (sid: string) => path.join(dir(), nameOf(sid));
const oldFileOf = (sid: string) => path.join(before(), nameOf(sid));

export function markOff(sid: string | null | undefined): void {
  if (!sid || markedOff(sid)) return;
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(fileOf(sid), "");
}
export function unmarkOff(sid: string | null | undefined): void {
  if (!sid || !markedOff(sid)) return;
  for (const f of [fileOf(sid), oldFileOf(sid)]) if (fs.existsSync(f)) fs.rmSync(f, { force: true });
}
export const markedOff = (sid: string | null | undefined): boolean => !!sid && (fs.existsSync(fileOf(sid)) || fs.existsSync(oldFileOf(sid)));

// The marks from cli/off/ into their own folder, and that folder away, so its path is the off switch's alone.
export function moveMarks(): void {
  if (!fs.statSync(before(), { throwIfNoEntry: false })?.isDirectory()) return;
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  for (const name of fs.readdirSync(before())) fs.renameSync(path.join(before(), name), path.join(dir(), name));
  fs.rmdirSync(before());
}
