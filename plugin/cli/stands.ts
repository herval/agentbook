// Where a thread's work stands in git, for the stops on its reply (ab_verdict's stands): Branch (its commits, with what
// isn't committed yet), Main (all of them on the branch work lands on, by what they change, so a cherry-pick counts)
// and Pushed (the furthest of those on origin). Read from its folder when its agent sends stands, so it's as of the
// reply; the stops its agent names itself (Running, Live, Tried for real) go after these, and one it names the same
// takes the place of git's.

import { execFile } from "node:child_process";
import { plural } from "../shared/text.ts";
import type { Stand } from "../shared/types.ts";

const git = (cwd: string, args: string[]) =>
  new Promise<string>((resolve, reject) => {
    execFile("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout.replace(/\s+$/, ""))));
  });
const tryGit = (cwd: string, args: string[]) => git(cwd, args).catch(() => null);
const has = async (cwd: string, ref: string) => (await tryGit(cwd, ["rev-parse", "--verify", "--quiet", ref])) != null;

// The branch work lands on: the one origin's HEAD names, else main or master.
async function baseOf(cwd: string): Promise<string | null> {
  const origin = (await tryGit(cwd, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"])) || "";
  for (const b of [origin.replace(/^origin\//, ""), "main", "master"]) if (b && (await has(cwd, `refs/heads/${b}`))) return b;
  return null;
}
// How many commits `ref` has that `upstream` doesn't, by what they change.
const notIn = async (cwd: string, upstream: string, ref: string) => ((await tryGit(cwd, ["cherry", upstream, ref])) || "").split("\n").filter((l) => l.startsWith("+")).length;
const ahead = async (cwd: string, from: string, to: string) => Number(await tryGit(cwd, ["rev-list", "--count", `${from}..${to}`])) || 0;

// The git stops of the folder `cwd`, or none when it isn't a checkout on a branch.
export async function gitStands(cwd: string | null | undefined): Promise<Stand[]> {
  if (!cwd) return [];
  const branch = await tryGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (!branch || branch === "HEAD") return [];
  const base = await baseOf(cwd);
  const dirty = ((await tryGit(cwd, ["status", "--porcelain", "--untracked-files=no"])) || "").split("\n").filter(Boolean).length;
  const uncommitted = dirty ? `${plural(dirty, "file")} not committed` : "";
  const short = async (ref: string) => (await tryGit(cwd, ["rev-parse", "--short", ref])) || undefined;
  const origin = (await tryGit(cwd, ["remote"]))?.split("\n").includes("origin");
  const out: Stand[] = [];
  // Pushed: `ref` on origin, as far as it got.
  const pushed = async (ref: string): Promise<Stand> => {
    if (!(await has(cwd, `refs/remotes/origin/${ref}`))) return { stop: "Pushed", ok: false, note: "not on origin", git: true };
    const n = await ahead(cwd, `origin/${ref}`, ref);
    return n ? { stop: "Pushed", ok: false, note: `${n} ahead of origin`, git: true } : { stop: "Pushed", ok: true, ref: `origin/${ref}`, git: true };
  };
  if (!base || branch === base) {
    out.push({ stop: "Main", ok: !dirty, ...(dirty ? { note: uncommitted } : { ref: await short("HEAD") }), git: true });
    if (origin && !dirty) out.push(await pushed(branch));
    return out;
  }
  out.push({ stop: "Branch", ok: !dirty, ref: branch, ...(dirty ? { note: uncommitted } : {}), git: true });
  // A branch on origin (for a pull request) is pushed before it's on main.
  const branchOut = origin && (await has(cwd, `refs/remotes/origin/${branch}`));
  if (branchOut) out.push(await pushed(branch));
  const left = await notIn(cwd, base, "HEAD");
  out.push({ stop: "Main", ok: !left, ...(left ? { note: `${plural(left, "commit")} not on ${base}` } : { ref: await short(base) }), git: true });
  if (origin && !left && !branchOut) out.push(await pushed(base));
  return out;
}

// What a click on the first stop not reached yet asks, when its agent didn't say.
const NEXT: Record<string, { label: string; says: string }> = {
  Branch: { label: "Commit it", says: "Commit it" },
  Main: { label: "Land it", says: "Land it on main" },
  Pushed: { label: "Push it", says: "Push it" },
};

// The stops on a reply: git's, then its agent's (one named like a git stop takes its place, where git had it); the
// first one not reached gets its button.
export function mergeStands(fromGit: Stand[], given: Stand[]): Stand[] {
  const named = new Set(given.map((s) => s.stop.toLowerCase()));
  const own = new Map(given.map((s) => [s.stop.toLowerCase(), s]));
  const out = fromGit.map((s) => own.get(s.stop.toLowerCase()) || s);
  for (const s of given) if (!fromGit.some((g) => g.stop.toLowerCase() === s.stop.toLowerCase())) out.push(s);
  const next = out.find((s) => !s.ok);
  if (next && !next.do && next.git && !named.has(next.stop.toLowerCase()) && NEXT[next.stop]) next.do = NEXT[next.stop];
  return out.slice(0, 8);
}
