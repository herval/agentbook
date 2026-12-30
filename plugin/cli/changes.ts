// What a session changed, worked out on the machine: the diff helpers (plugin/shared/diff.ts), with the file as
// it is on disk now as the last resort.

import fs from "node:fs";
import { createChanges as changesFrom } from "../shared/diff.ts";

export * from "../shared/diff.ts";

const MAX_DISK = 4 << 20;
// A file as it is on disk now: null when it isn't there, undefined when it can't be read as text.
export function readDisk(abs) {
  try {
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size > MAX_DISK) return undefined;
    const text = fs.readFileSync(abs, "utf8");
    return text.includes("\u0000") ? undefined : text;
  } catch (e) {
    return e.code === "ENOENT" ? null : undefined;
  }
}

// Whether a file is another than it was: when it was written, its size, and which file it is.
export function stampOf(abs: string): string {
  try {
    const st = fs.statSync(abs, { bigint: true });
    return `${st.mtimeNs} ${st.ctimeNs} ${st.size} ${st.ino}`;
  } catch (e) {
    return String(e.code);
  }
}

export const createChanges = ({ load, disk = readDisk, stamp = disk === readDisk ? stampOf : null }: Parameters<typeof changesFrom>[0]) => changesFrom({ load, disk, stamp });
