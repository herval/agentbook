// OpenCode (opencode.ai's coding agent, the `opencode` command), as an app agentbook finds and installs here but
// can't drive yet: its v2 server is a new API, and a driver that starts, streams and resumes its sessions (opencode
// run / opencode serve) is a change of its own. Until then this adapter says what's installed and refuses every
// thread action in words, so nothing spawns an opencode that would fail silently.
//
// Its global config is ~/.config/opencode/opencode.json (and its credentials are its own, under ~/.local/share); no
// thread of it runs here, so none of that is read. The installer (cli/runtime-install.ts) puts its binary where the
// official script does, ~/.opencode/bin/opencode.

import os from "node:os";
import path from "node:path";
import { RUNTIMES } from "../../../shared/runtimes.ts";
import { onPath } from "../kit/spawn.ts";
import type { Runtime, RuntimeContext } from "../runtime.ts";

const AGENT = "opencode";
const NAME = "OpenCode";
const MISSING = "OpenCode isn't installed here (the opencode command). Install it from Settings → Agents.";
const NOT_YET = "OpenCode threads aren't supported yet. Run opencode in a terminal for now.";
const refuse = () => Promise.reject(new Error(NOT_YET));

// The opencode command: AGENTBOOK_OPENCODE_BIN, else opencode on PATH, else where its installer puts it, for an
// agentbook whose PATH hasn't ~/.opencode/bin (one launchd started).
const opencodeBin = () =>
  onPath(process.env.AGENTBOOK_OPENCODE_BIN || "opencode") ||
  (process.env.AGENTBOOK_OPENCODE_BIN ? null : onPath(path.join(os.homedir(), ".opencode", "bin", "opencode")));

export function createOpenCode(): Runtime {
  let ctx: RuntimeContext = null;
  const enabled = process.env.AGENTBOOK_OPENCODE !== "0";

  return {
    id: AGENT,
    info: RUNTIMES.opencode,
    voice: NAME,
    // Nothing is said on a thread of it: there are none to echo.
    echoes: "self",
    owns: (id) => id === AGENT && ctx?.state.agents[id]?.kind === AGENT,
    // No agent is announced from here: one exists when someone installed it from agentbook, and it has no thread to
    // show until the driver does. The row still finds an opencode that was already here.
    connect(c) {
      ctx = c;
    },
    health: () => ({ enabled, installed: !!opencodeBin(), connected: false, error: null }),
    // Installed is all it is: the app is here, and its threads aren't agentbook's yet.
    row: () => {
      const here = !!opencodeBin();
      return {
        ok: enabled && here,
        status: !enabled ? "Off" : here ? "Installed" : "Not found",
        detail: !enabled ? "AGENTBOOK_OPENCODE=0 leaves it off." : !here ? MISSING : `${NAME} is installed here, but agentbook can't start its threads yet. Run it in a terminal for now.`,
      };
    },
    start: refuse,
    send: refuse,
    answer: refuse,
    interrupt: refuse,
    read: async () => null,
    live: () => null,
    summary: () => null,
    working: () => false,
    blocked: () => NOT_YET,
    resumeCommand: () => null,
  };
}
