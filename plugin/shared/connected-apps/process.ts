// Starting the app server, and opening its address through Tailscale, is agentbook-cli's to do, never the page's: nothing
// under server/ runs anything (test/server-isolation.ts). The agentbook-cli that loads the page (plugin/cli/webui.ts)
// hands it both through here; a page running without one (agentbook-server on its own) has neither.

import type { PasskeyKey } from "../signed.ts";
import type { FromAppServer, ToAppServer } from "./wire.ts";

export interface AppServer {
  pid: number | undefined;
  tell(m: ToAppServer): void;
  // Resolves once it exited, with its code.
  exited: Promise<number | null>;
  stop(): Promise<void>;
}
// The address as it was turned on: its port on this machine's Tailscale name, and the app server's port it leads to.
export interface Opened {
  port: number;
  url: string;
  target: number;
}
// plugin/cli/public-address.ts's createPublicAddress.
export interface AppsAddress {
  // Why it isn't open, and where to let Tailscale open it, when that's why.
  error(): string | null;
  link(): string | null;
  open(target: number, keep: (x: Opened) => void): Promise<void>;
  close(now: () => Opened | null, target: number, keep: (x: null) => void, still?: () => boolean): Promise<void>;
  recheck(now: () => Opened | null, target: number): Promise<void>;
}
// The passkeys this machine keeps of its person's (plugin/cli/gate.ts), and the page and site they sign on. The page's
// own list isn't enough to connect an app by: a stolen session adds a passkey to that, and only a passkey this machine
// keeps adds one here. Nor is the page a request says it's from: the app server's address has the page's host name, so a
// passkey signs there too.
export interface KeptPasskeys {
  keys: PasskeyKey[];
  origin: string;
  rpId: string;
}
export interface AppsHost {
  // Null while this machine keeps none.
  passkeys(): KeptPasskeys | null;
  // agentbook's, for the MCP server to say.
  version: string;
  spawn(o: { dir: string; heard: (m: Exclude<FromAppServer, { t: "log" }>) => void; log: (line: string) => void }): AppServer;
  address(o: { log: (line: string) => void }): AppsAddress;
}

const KEY = Symbol.for("agentbook.connected-apps.host");
const slot = globalThis as { [KEY]?: AppsHost };
export const setAppsHost = (host: AppsHost): void => {
  slot[KEY] = host;
};
export const appsHost = (): AppsHost | null => slot[KEY] ?? null;
