// Hermes's profiles: Hermes homes of their own under its root's profiles/ folder, each with its own database, memory,
// skills and channels. Each one Hermes has is an agent here (hermesProfiles), and runs as one added with its folder.
//
// Which of Hermes's profiles a `hermes` agentbook runs answers from. Told none, Hermes follows `hermes profile use`
// (its root's active_profile file), so after a switch there `hermes acp` would answer from a profile other than the one
// whose database agentbook reads. A folder under profiles/ as HERMES_HOME is that profile already; any other is a
// root, pinned to its default profile. Only once the root has that file: a Hermes without profiles takes no --profile.

import fs from "node:fs";
import path from "node:path";
import { agentDirectory } from "../../agent-context.ts";

export function hermesProfileArgs(dir = agentDirectory("hermes")): string[] {
  if (!dir) return [];
  const home = path.resolve(dir);
  if (path.basename(path.dirname(home)) === "profiles") return [];
  return fs.existsSync(path.join(home, "active_profile")) ? ["--profile=default"] : [];
}

// As Hermes has it (hermes_constants.py): a folder named as a profile id, with something that marks it as one, and no
// tombstone in profiles/.deleted (left by `hermes profile delete`, also while one is half deleted).
const PROFILE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MARKS = ["config.yaml", ".env", "SOUL.md", "profile.yaml", "auth.json", "state.db"];
export function hermesProfileLive(dir: string) {
  const name = path.basename(dir);
  if (fs.existsSync(path.join(path.dirname(dir), ".deleted", name))) return false;
  return MARKS.some((m) => {
    try {
      const st = fs.lstatSync(path.join(dir, m));
      return st.isFile() || st.isSymbolicLink();
    } catch {
      return false;
    }
  });
}
// A home is a profile's when it's a folder under profiles/: live only as long as Hermes has that profile.
export const hermesHomeLive = (dir: string) => path.basename(path.dirname(path.resolve(dir))) !== "profiles" || hermesProfileLive(path.resolve(dir));

// The profiles a Hermes root has, by name: each one's folder, named as Hermes names it.
export function hermesProfiles(root: string): { key: string; name: string; dir: string }[] {
  const dir = path.join(root, "profiles");
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return entries
    .filter((e) => e.isDirectory() && PROFILE_ID.test(e.name) && hermesProfileLive(path.join(dir, e.name)))
    .map((e) => ({ key: e.name, name: `Hermes ${e.name}`, dir: path.join(dir, e.name) }))
    .sort((a, b) => a.key.localeCompare(b.key));
}
