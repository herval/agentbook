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
