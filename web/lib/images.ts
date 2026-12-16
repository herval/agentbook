// An image for cloud machines, as its page draws it (server/images.ts keeps
// it). The image is a draft its owner edits: every change here is saved at once, and Build makes the draft a
// version. One sorted list of what agentbook can install, the picked ones first, with a chip per kind; the owner's
// own lists, repos, steps, settings and secrets under it; then each build, with what its script said.
//
// Here: what the page reads of them, and the words it says, as data. components/machines/ draws them.

import type { ImageBuild, ImageDef } from "../../plugin/shared/types.ts";

export type { CloudView, ImageSummary } from "../../plugin/shared/api.ts";
import type { CloudView, ImageSummary } from "../../plugin/shared/api.ts";

// Something agentbook can install on an image (server/integrations/connectors/boat-catalog.ts's catalogView).
export interface CatalogEntry {
  id: string;
  label: string;
  kind: string;
  about: string;
  versions?: string[];
  always?: boolean;
}
// A part of a build's script, as its log says it went (server/image-script.ts's LogStep).
export interface BuildStep {
  label: string;
  state: "ok" | "failed" | "running";
  seconds: number | null;
  out: string;
}
// A build, as its image's page shows it (server/images.ts's view).
export interface BuildView {
  v: number;
  state: ImageBuild["state"];
  started: string;
  ended: string | null;
  error: string | null;
  sandbox: string | null;
  snapshot: string | null;
  cli: string | null;
  size: string;
  step: string | null;
  steps: BuildStep[];
  outcome: "ok" | "failed" | null;
  seconds: number | null;
  changes: string[];
}
// An image of yours, whole (server/images.ts's view): its draft, its newest built version, and its builds.
export interface ImageView {
  id: string;
  name: string;
  connector: string | null;
  def: ImageDef;
  v: number;
  updated: string;
  built: { v: number; at: string | null; snapshot: string | null; def: ImageDef } | null;
  building: number | null;
  // What Build would change, since the newest built version.
  changes: string[] | null;
  // A build that failed, with the draft as it is now.
  tried: number | null;
  builds: BuildView[];
}
// A connector of yours that runs machines (boat's, exe.dev's or Fly.io's), as the forms read it.
export interface BoatChoice {
  id: string;
  kind?: string;
  name: string;
  off?: boolean;
  settings?: { size?: string; idle?: string; org?: string; limit?: string };
}
export interface MachineSeen {
  name: string;
  online?: boolean;
  cloud?: CloudView | null;
}
// What the page knows besides the image: agentbook's catalog and sizes, your boat connectors and machines, whether
// GitHub is connected, and whether this agentbook-server can build at all.
export interface ImagesCtx {
  catalog?: CatalogEntry[];
  sizes?: Record<string, string>;
  cli?: string | null;
  unreachable?: string | null;
  boat?: BoatChoice[];
  machines?: MachineSeen[];
  github?: boolean;
  busy?: boolean;
  images?: ImageView[] | null;
  signs?: boolean;
  repos?: string[];
}
// What's open on an image's page: the catalog's filter and More, each build's whole log and whether it's open, and
// Delete pressed once.
export interface ImageUi {
  id?: string;
  f?: string | null;
  more?: boolean;
  logs?: Record<number, string>;
  open?: Record<number, boolean>;
  busy?: boolean;
  deleting?: boolean;
}
// New machine, In the cloud, as typed so far.
export interface CloudFormState {
  connector: string;
  image: string;
  size: string;
  repo: string;
  name: string;
  secrets: Record<string, string>;
  // On exe.dev: how Claude Code there signs in ("signin", as you, or "gateway", through exe.dev's).
  claude?: string;
  busy: boolean;
  error: string | null;
}


// The kinds of thing the catalog has: each one's chip, and the pills that narrow the list to one.
export const KINDS: Record<string, string> = { agent: "Agent", version: "Version", service: "Service", tool: "Tool" };
export const KIND_PILLS: [string, string][] = [["agent", "Agents"], ["version", "Versions"], ["service", "Services"], ["tool", "Tools"]];
export const BOAT_HAS = "Ubuntu 24.04 with passwordless sudo · Node 24, 22, 20 · Python 3.12 and uv · Go 1.23 · Rust · Java 11 · Bun · Deno · pnpm · Ruby · PHP · .NET 8 · Docker with Compose · Google Chrome · git · gh · ripgrep · jq · ffmpeg · Claude Code · Codex · OpenClaw · Hermes, and more. agentbook adds to that list; it doesn't install them again.";
// How many of the catalog show under All before More.
export const SHOWN = 15;

// What's picked of the catalog in a definition: { id: version | true }.
export function pickedOf(def: Pick<ImageDef, "agents" | "picks">): Record<string, string | true> {
  const on: Record<string, string | true> = {};
  for (const a of def.agents || []) on[a] = true;
  for (const p of def.picks || []) {
    const [id, v] = p.split("@");
    on[id] = v || true;
  }
  return on;
}
export const span = (seconds: number | null): string => (seconds == null ? "" : seconds < 90 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`);
// What's typed in one of the lists (apt, npm, uv), as its words.
export const imWords = (v: unknown): string[] =>
  String(v || "")
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);
export const sizeFace = (size: string, sizes: Record<string, string> | undefined): string => `${size} · ${(sizes?.[size] || "").split(",").slice(0, 2).join(",")}`;
// A change since the built version, as its name and what happened to it: ["Redis", " added"].
export const changeParts = (c: string): [string, string] => {
  const m = c.match(/^(.*?)( added| removed| changed|$)/);
  return [m?.[1] ?? c, m?.[2] ?? ""];
};
export const goingOf = (img: ImageView): BuildView | undefined => img.builds.find((b) => b.state === "building" || b.state === "saving");

// The catalog as one list: agentbook itself first (always on it), then what agentbook can install; the picked ones
// first, narrowed to `f` ("all", "picked" or a kind).
export function catalogOf(img: ImageView, ctx: Pick<ImagesCtx, "catalog" | "cli">, f: string) {
  const on = pickedOf(img.def);
  const items: CatalogEntry[] = [{ id: "agentbook", label: "agentbook", kind: "always", about: `agentbook-cli and the plugin at this server's version${ctx.cli ? ` (${ctx.cli})` : ""}, downloaded from it, with their systemd unit, so they're back at every wake.`, always: true }, ...(ctx.catalog || [])];
  const picked = (c: CatalogEntry): boolean => !!c.always || c.id in on;
  const sorted = [...items].sort((a, b) => Number(picked(b)) - Number(picked(a)));
  const shown = sorted.filter((c) => f === "all" || (f === "picked" ? picked(c) : c.kind === f));
  return { on, items, picked, shown, n: items.filter(picked).length };
}
export const kindChip = (c: CatalogEntry): string => (c.kind === "always" || c.always ? (c.kind === "agent" ? "Agent, always" : "Always") : KINDS[c.kind]);

export const cloudState = (m: MachineSeen): string => (m.cloud.updating ? "Updating" : m.cloud.setting ? "Setting up" : m.online ? "On" : m.cloud.waking ? "Waking" : "Asleep");
export const behindOf = (img: Pick<ImageView, "built">, m: MachineSeen): boolean => !!img.built && m.cloud.v != null && m.cloud.v < img.built.v;

// A build's whole log, its script's markers as lines a person reads.
export const logText = (full: string): string => full.replace(/^::(step|ok|failed|end).*$/gm, (l) => l.replace(/^::step /, "\n# ").replace(/^::ok (\d+)/, "# ok, $1 s").replace(/^::failed /, "# failed: ").replace(/^::end /, "# ended: "));
// What a build's row says of it: when, how long, how big, which agentbook.
export function buildFacts(b: BuildView, ago: (iso: string) => string, day: (iso: string) => string): string {
  const when = b.ended || b.started;
  return [when ? (Date.now() - Date.parse(when) < 86400e3 ? ago(when) : day(when)) : "", span(b.seconds), b.size, b.cli ? `agentbook ${b.cli}` : ""].filter(Boolean).join(" · ");
}

export const summaryState = (i: ImageSummary): string => (i.state === "building" || i.state === "saving" ? `building v${i.v}${i.step ? `: ${i.step}` : ""}` : i.built ? `v${i.built} built` : i.state === "failed" ? `v${i.v} failed` : "not built yet");

// The secrets a machine made from `img` asks for: its own, and Claude Code's token when it signs in with one.
export const askedOf = (img: ImageView | null): string[] => (img ? [...new Set([...(img.def.secrets || []), ...(img.def.claude === "token" ? ["CLAUDE_CODE_OAUTH_TOKEN"] : [])])] : []);
// What the page says of each kind of connector that runs machines (server/integrations/connectors/machines.ts), and
// what each can do: one place for it, so no page asks "is it exe.dev?" and takes the rest for boat. In the order Add
// machine lists them.
export interface CloudWords {
  name: string;
  // One of its machines, several, and the plain word for one.
  one: string;
  them: string;
  tab: string;
  // The start of a new machine's name.
  prefix: string;
  // How one sleeps and wakes, on its machine's page.
  runs: string;
  // A wallet pays for it, and images make it (boat's).
  wallet?: boolean;
  images?: boolean;
  // It installs agentbook and signs in by itself, with a code to say yes to (exe-setup.ts): how you get a shell on one,
  // the sizes it comes in, what it bills, and whether Claude Code there can go through the provider's own gateway.
  setup?: { shell: (id: string) => string; bills?: string; sizes?: Record<string, string>; gateway?: boolean };
}
export const CLOUDS: Record<string, CloudWords> = {
  exe: {
    name: "exe.dev",
    one: "an exe.dev VM",
    them: "exe.dev VMs",
    tab: "VM",
    prefix: "exe",
    runs: "Stays on until it's paused there, and resumes when you send it something",
    setup: { shell: (id) => `ssh ${id}.exe.xyz`, gateway: true },
  },
  boat: {
    name: "boat",
    one: "a boat sandbox",
    them: "boat sandboxes",
    tab: "Sandbox",
    prefix: "boat",
    runs: "Stops when idle, and wakes when you send it something",
    wallet: true,
    images: true,
  },
  sprites: {
    name: "Fly.io",
    one: "a Fly.io Sprite",
    them: "Fly.io Sprites",
    tab: "Sprite",
    prefix: "sprite",
    runs: "Sleeps when idle, and wakes when you send it something",
    setup: {
      shell: (id) => `fly sprites console -s ${id}`,
      bills: "Bills your Fly.io account while it's awake.",
      // At Fly.io's list price, with all its CPU and memory in use the whole hour.
      sizes: { small: "2 vCPU, 4 GB · up to $0.16 an hour", default: "4 vCPU, 8 GB · up to $0.33 an hour", large: "8 vCPU, 16 GB · up to $0.66 an hour" },
    },
  },
};
export const CLOUD_KINDS = Object.keys(CLOUDS);
// A machine linked before there was more than boat has no kind: it's boat's.
export const cloudOf = (kind?: string | null): CloudWords => CLOUDS[kind || "boat"] || { name: kind, one: `a ${kind} machine`, them: `${kind} machines`, tab: "Machine", prefix: kind, runs: "Wakes when you send it something" };
export const cloudName = (kind?: string | null): string => cloudOf(kind).name;
// The name a new machine gets when none is typed: boat-<its repo's name> (exe-<…> on exe.dev, sprite-<…> on Fly.io).
export const cloudNameOf = (repo: string, kind = "boat"): string => {
  const name = String(repo || "")
    .trim()
    .split("/")
    .pop()
    .replace(/\.git$/, "");
  const { prefix } = cloudOf(kind);
  return name ? `${prefix}-${name.toLowerCase()}` : `${prefix}-machine`;
};
