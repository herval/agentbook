// Starting your contacts connection is agentbook-cli's to do, never the page's: nothing under server/ runs anything
// (test/server-isolation.ts). The agentbook-cli that loads the page (plugin/cli/webui.ts) hands it
// plugin/contacts-connection/spawn.ts's spawnConnection through here; a page running without one (agentbook-server on
// its own) has none.

import crypto from "node:crypto";
import path from "node:path";

// Where the page and the connection nudge each other: a socket in its folder, or in /tmp when its path there is too long
// for one.
export function nudgeSocket(dir: string): string {
  const p = path.join(dir, "nudge.sock");
  return p.length < 100 ? p : path.join("/tmp", `agentbook-contacts-${crypto.createHash("sha256").update(dir).digest("hex").slice(0, 16)}.sock`);
}

export interface ConnectionProcess {
  pid: number | undefined;
  // Resolves once it exited, with its code.
  exited: Promise<number | null>;
  stop(): Promise<void>;
}
// `iroh`: how it meets other contacts connections, as the machine's own endpoint does (plugin/shared/iroh.ts's irohHow).
export interface ConnectionStart {
  dir: string;
  account: string;
  relay: string;
  iroh: { mode: "local"; dir: string } | { mode: "relay"; relay: string };
  log: (line: string) => void;
  extra?: string[];
  probe?: string;
}
export type SpawnConnection = (o: ConnectionStart) => ConnectionProcess | null;

const KEY = Symbol.for("agentbook.contacts-connection.spawn");
const slot = globalThis as { [KEY]?: SpawnConnection };
export const setConnectionSpawner = (fn: SpawnConnection): void => {
  slot[KEY] = fn;
};
export const connectionSpawner = (): SpawnConnection | null => slot[KEY] ?? null;
