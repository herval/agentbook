// Which cloud provider's VM this machine is. agentbook-cli tells its hubs: they label it with that, and offer to delete
// the VM as it's unlinked. Only agentbook on the machine can tell, for one that joined by hand or was made on another
// hub. agentbook-server asks for itself, so it never deletes the VM it runs in (server/api/cloud-machines.ts). It's
// read from what's on the machine: nothing is asked of a provider, and no key is read.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cloudByHome, type RunsOn } from "./clouds.ts";

// The command every Sprite has to hold itself awake (plugin/cli/hold.ts), and whether this machine is one.
export const SPRITE_ENV = () => process.env.AGENTBOOK_SPRITE_ENV || "/.sprite/bin/sprite-env";
export const onSprite = (): boolean => fs.existsSync(SPRITE_ENV());

interface Here {
  env?: NodeJS.ProcessEnv;
  platform?: string;
  home?: string;
  hostname?: string;
  sprite?: () => boolean;
  exists?: (p: string) => boolean;
}
export function whereHere({ env = process.env, platform = os.platform(), home = os.homedir(), hostname = os.hostname(), sprite = onSprite, exists = fs.existsSync }: Here = {}): RunsOn | null {
  // One agentbook made says which it is (server/exe-setup.ts): "exe/ab-1". Just "exe" says only whose.
  const told = /^(boat|exe|sprites)(?:\/([A-Za-z0-9_-]{1,64}))?$/.exec(env.AGENTBOOK_VM || "");
  if (told) return { kind: told[1], ...(told[2] ? { sandbox: told[2] } : {}) };
  if (platform !== "linux") return null;
  if (sprite()) return { kind: "sprites" };
  // boat names each sandbox in its shells' environment, and keeps that sandbox's own key in its user's home (its user
  // is `user`; a laptop with boat's command has that file too, under another name).
  if (/^bx_[a-z0-9]{6,20}$/.test(env.BOAT_ID || "")) return { kind: "boat", sandbox: env.BOAT_ID };
  if (home === "/home/user" && exists(path.join(home, ".config/ascii/boat/config.json"))) return { kind: "boat" };
  const kind = /\.exe\.xyz$/.test(hostname) ? "exe" : cloudByHome(home);
  if (!kind) return null;
  // An exe.dev VM is called what its host is.
  const vm = kind === "exe" ? hostname.split(".")[0].toLowerCase() : "";
  return { kind, ...(/^[a-z0-9][a-z0-9-]{0,62}$/.test(vm) ? { sandbox: vm } : {}) };
}
