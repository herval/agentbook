// The tailscale command, as agentbook runs it, and what it says this machine serves on its Tailscale name. The routes
// agentbook turns on there are public-address.ts's (Funnel: on the internet) and page-address.ts's (Serve: for the
// person's own devices). Neither resets anything: Tailscale keeps every other address of this machine's in the same
// settings. What can't be read is said to be so, never taken for nothing being there.

import { execFile } from "node:child_process";
import fs from "node:fs";

const BINS = ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale", "/usr/bin/tailscale"];
const bin = () => process.env.AGENTBOOK_TAILSCALE || BINS.find((b) => fs.existsSync(b)) || "tailscale";

export interface Ran {
  ok: boolean;
  out: string;
  // What it said beside its answer: a warning (its version isn't its daemon's), or why it failed.
  err: string;
  missing: boolean;
}
// `until`: what it may say that ends the wait: it asks for the person's approval, then stays for the answer.
export const run = (args: string[], { ms = 20e3, until }: { ms?: number; until?: RegExp } = {}): Promise<Ran> =>
  new Promise((resolve) => {
    // On a Mac, Tailscale's command is its app's own program, and is the app unless its environment has a terminal's
    // variables or this one: started from the Dock, agentbook has none of a terminal's.
    const env = { ...process.env, TAILSCALE_BE_CLI: "1" };
    const child = execFile(bin(), args, { timeout: ms, maxBuffer: 4 * 1024 * 1024, env }, (e, stdout, stderr) => resolve({ ok: !e, out: String(stdout), err: String(stderr), missing: (e as NodeJS.ErrnoException)?.code === "ENOENT" }));
    // A question it would ask gets no answer.
    child.stdin?.end();
    if (!until) return;
    let said = "";
    const heard = (s: unknown) => {
      said += String(s);
      if (until.test(said)) child.kill();
    };
    child.stdout?.on("data", heard);
    child.stderr?.on("data", heard);
  });

export interface Served {
  TCP?: Record<string, { HTTPS?: boolean; TCPForward?: string } | null>;
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>;
  AllowFunnel?: Record<string, boolean>;
  // What a tailscale command open in a terminal serves meanwhile.
  Foreground?: Record<string, Served>;
}
const isObject = (x: unknown): x is object => !!x && typeof x === "object" && !Array.isArray(x);
// What it answered, or undefined when that isn't an object.
function json<T extends object>(r: Ran): T | undefined {
  try {
    const x = JSON.parse(r.out);
    return isObject(x) ? (x as T) : undefined;
  } catch {
    return undefined;
  }
}
export async function served(): Promise<{ r: Ran; s: Served | null }> {
  const r = await run(["serve", "status", "--json"]);
  if (!r.ok) return { r, s: null };
  // With nothing ever served, it's null.
  return { r, s: r.out.trim() === "null" ? {} : (json<Served>(r) ?? null) };
}
// This machine on its tailnet: its name there, and whether other devices find it by that name. Null while Tailscale
// isn't running here, or isn't signed in.
export async function onTailnet(): Promise<{ name: string; found: boolean } | null> {
  const s = json<{ BackendState?: string; Self?: { DNSName?: string }; CurrentTailnet?: { MagicDNSEnabled?: boolean } }>(await run(["status", "--json"]));
  const name = s?.Self?.DNSName?.replace(/\.$/, "");
  return name && (s!.BackendState ?? "Running") === "Running" ? { name, found: s!.CurrentTailnet?.MagicDNSEnabled !== false } : null;
}

export const portOf = (at: string) => Number(at.slice(at.lastIndexOf(":") + 1));
export const urlAt = (name: string, port: number) => `https://${name}${port === 443 ? "" : `:${port}`}`;
export const all = (s: Served): Served[] => [s, ...Object.values(s.Foreground || {}).filter(isObject)];
// A route to a program on this machine's port `target`, however it's written.
export const leadsThere = (to: string | undefined, target: number) => !!to && new RegExp(`^(https?(\\+insecure)?://)?(127\\.0\\.0\\.1|localhost|\\[::1\\]):${target}(/|$)`).test(to);
export const isPublic = (s: Served, port: number) => all(s).some((x) => Object.entries(x.AllowFunnel || {}).some(([k, v]) => v && portOf(k) === port));
export const isFree = (s: Served, port: number) => all(s).every((x) => !(String(port) in (x.TCP || {})) && !Object.keys(x.Web || {}).some((k) => portOf(k) === port)) && !isPublic(s, port);

export const MISSING = "Tailscale isn't installed on this machine.";
export const ASLEEP = "Tailscale isn't running on this machine, or isn't signed in.";
export const unread = (r: Ran) => (r.missing ? MISSING : /not running|stopped|logged out|NeedsLogin|failed to connect/i.test(`${r.out}${r.err}`) ? ASLEEP : "Tailscale didn't say what this machine serves, so nothing was changed.");
// Where its person says yes, when a tailnet doesn't allow yet what was asked: printed as a link.
export const APPROVAL = /https:\/\/login\.tailscale\.com\/[^\s"'<>]+(?=\s)/;
export const approvalIn = (r: Ran): string | null => APPROVAL.exec(`${r.out}\n${r.err}\n`)?.[0] || null;
export const refused = (r: Ran) => /access denied|denied|permission/i.test(`${r.out}\n${r.err}`);
export const lastLine = (r: Ran) => `${r.out}\n${r.err}`.trim().split("\n").pop()?.slice(0, 200) || "no reason given";

// One at a time: each reads what's there, then changes it.
export function turns() {
  let turn: Promise<unknown> = Promise.resolve();
  return <T>(f: () => Promise<T>): Promise<T> => {
    const p = turn.then(f, f);
    turn = p.catch(() => {});
    return p;
  };
}
