// The kinds of connector that run machines (a kind with `machines`: boat, exe.dev, Fly.io Sprites), and what agentbook
// asks of each, whichever it is. cloud.ts wakes and tends machines through these, api/machines.ts lists and links
// them, and api/cloud-machines.ts makes and deletes them. What only one has stays its own: boat's auto-stop, images
// and environments. What the page says of each is web/lib/images.ts's CLOUDS.

import * as boat from "./boat.ts";
import * as exe from "./exe.ts";
import * as sprites from "./sprites.ts";
import type { Sandbox } from "./boat.ts";

// How a provider's machines are made when they install agentbook and log in by themselves (exe-setup.ts): a script
// started on one, whose log is read until it's On.
export interface SelfSetup {
  // What a new machine is called before its repo's name ("exe-web").
  prefix: string;
  nameOk: RegExp;
  nameHint: string;
  // `size` and `settings`: what was picked for it, and its connector's, for a provider with sizes and limits.
  create(key: string, machine: { name: string; size?: string | null; settings?: Record<string, string> }): Promise<Sandbox & { size: string | null }>;
  start(key: string, id: string, path: string, script: string): Promise<void>;
  readFile(key: string, id: string, path: string): Promise<string | null>;
  // Claude Code there can use the provider's own gateway, with no login (exe.dev's).
  gateway?: boolean;
}
export interface Provider {
  kind: string;
  name: string;
  sandboxes(key: string): Promise<Sandbox[]>;
  sandbox(key: string, id: string): Promise<Sandbox>;
  resume(key: string, id: string): Promise<true>;
  remove(key: string, id: string): Promise<true>;
  // It stops a machine this long from now by itself (boat's auto-stop), which is how agentbook puts an idle one to
  // sleep (cloud.ts's pace). Without it, a machine stays on until someone pauses it, or sleeps by itself (`holds`).
  stopIn?(key: string, id: string, seconds: number): Promise<{ seconds: number }>;
  // It puts a machine to sleep unless something holds it awake, which agentbook-cli there does (plugin/cli/hold.ts).
  holds?: boolean;
  // How many days it keeps a stopped machine's disk, when it doesn't keep it for good.
  keepDays?: number;
  setup?: SelfSetup;
  // What a machine cost this month, and the most it may, where the provider counts and caps each one.
  spend?(key: string, id: string): Promise<sprites.Spend>;
  setLimit?(key: string, id: string, dollars: number): Promise<void>;
  // How its owner gets a shell on it, to look at it by hand.
  shell(id: string): string;
  idOk(id: string): boolean;
  idHint: string;
}

export const PROVIDERS: Record<string, Provider> = {
  boat: {
    kind: "boat",
    name: "boat",
    sandboxes: boat.sandboxes,
    sandbox: boat.sandbox,
    resume: boat.resume,
    remove: boat.remove,
    stopIn: boat.stopIn,
    keepDays: 14,
    shell: (id) => `boat ssh ${id}`,
    idOk: (id) => boat.SANDBOX_ID.test(id),
    idHint: "A boat sandbox's id looks like bx_5shgkzgn.",
  },
  exe: {
    kind: "exe",
    name: "exe.dev",
    sandboxes: exe.sandboxes,
    sandbox: exe.sandbox,
    resume: exe.resume,
    remove: exe.remove,
    setup: {
      prefix: "exe",
      nameOk: exe.VM_NAME,
      nameHint: "an exe.dev VM's name: lowercase letters, digits and -, 63 at most",
      create: (key, { name }) => exe.create(key, { name }),
      start: exe.start,
      readFile: exe.readFile,
      gateway: true,
    },
    shell: (id) => `ssh ${id}.exe.xyz`,
    idOk: (id) => exe.VM_NAME.test(id),
    idHint: "An exe.dev VM is named by its name, like ab-1.",
  },
  sprites: {
    kind: "sprites",
    name: "Fly.io",
    sandboxes: sprites.sandboxes,
    sandbox: sprites.sandbox,
    resume: sprites.resume,
    remove: sprites.remove,
    holds: true,
    setup: {
      prefix: "sprite",
      nameOk: sprites.SPRITE_NAME,
      nameHint: "a Sprite's name: lowercase letters, digits and -, with no two - together, 63 at most",
      create: (key, { name, size, settings }) => sprites.create(key, { name, size: sprites.SIZES[size] ? size : settings?.size, limit: Number(settings?.limit) || undefined }),
      start: sprites.start,
      readFile: sprites.readFile,
    },
    spend: sprites.spend,
    setLimit: sprites.setLimit,
    shell: (id) => `fly sprites console -s ${id}`,
    idOk: (id) => sprites.SPRITE_NAME.test(id),
    idHint: "A Sprite is named by its name, like ab-1.",
  },
};
export const MACHINE_KINDS = Object.keys(PROVIDERS);
// A machine linked before there was more than boat has no kind: it's boat's.
export const providerOf = (kind: string | null | undefined): Provider | null => PROVIDERS[kind || "boat"] || null;
