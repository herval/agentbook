// agentbook-cli updating itself: `agentbook-cli update`, and what the daemon starts when a newer release tag is out.
// An update fetches the highest v* release tag from the repo agentbook-cli was installed from (its clone's origin).
// The server only ever says a version number: the files come from that repo, never from the server, and a version
// older than the one running is never taken.
//
// One update, in order: find the highest v* tag on origin, fetch it, and check its plugin.json version matches; run
// that code once, from a folder of its own (`--version`), so one that can't start on this machine changes nothing;
// install it the way this one was installed (a clone: check the tag's commit out, and its packages; Claude Code's
// plugin: update the marketplace, pin it to the tag's commit, and update the plugin); stop the running agentbook-cli,
// keep a copy of its database, start the new one, and wait for it to answer as that version. If it doesn't, the old
// one comes back, with the database as it was, and that version is marked bad here (cli/update.json), so nothing
// tries it again and a session starting doesn't undo the going back. If it does, a clone also updates the plugin
// Claude Code installed from it.
//
// Whether it updates by itself is this machine's to say (`agentbook-cli update auto|ask|off`, in gate.json, which
// its server can't change): auto unless told otherwise. A seat on a shared machine, a machine something else keeps
// running, a folder someone develops in, and a copy that isn't a clone are never updated from here. A clone of the
// repo is also where agentbook is developed, so only one cloned as an install (INSTALL_MARK) pulls by itself.
//
// A clone can follow main instead (`agentbook-cli update main`, also in gate.json; `update releases` goes back): a dev
// mode, for a machine that should run what was just pushed without a release being cut. Main's commits share a version
// number, so there it goes by commit: it's behind when main's newest commit isn't the one it runs, and it never takes
// one whose version is older than its own. The same steps take it there (tried first, its database kept, undone if it
// doesn't start), and a commit that didn't start isn't tried again until main moves past it. Nothing tells a machine
// that main moved, so one following main asks every MAIN_CHECK_MS (daemon.ts), and only while it follows main.
//
// The agentbook that agentbook for Mac or the app for Windows and Linux runs follows main unless it's told not to
// (alpha releases): each commit comes built from GitHub, and alpha.ts puts it in. Told not to (`update releases`), it
// stays as it is until the app brings a newer version.

import { setTimeout as sleep } from "node:timers/promises";
import { execFile, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLI_LOG, PLUGIN_ROOT, SEAT, VERSION, apiCall, cleanEnv, isVersion, olderVersion, openLog, pluginVersion, stopCli } from "../lib/common.ts";
import { Storage } from "../shared/storage.ts";
import { newestOf } from "../shared/versions.ts";
import { CLI_HOME, DB_FILE, HOME } from "../shared/store.ts";
import { updateClaudePlugin } from "./claude-plugin.ts";
import { createGate } from "./gate.ts";
import { checkPage, missingPackages, npmInstall } from "./packages.ts";
import { installedByClaude } from "./uninstall.ts";
import { runtimeInfo, runtimeOf } from "../lib/mac-runtime.ts";
import { newestAlpha, putAlpha, tryAlpha, useAlpha } from "./alpha.ts";
import type { Alpha } from "./alpha.ts";

// Where an install comes from, for what it says. An update pulls v* release tags from the clone's own origin.
export const UPDATE_REPO = "https://github.com/herval/agentbook";
const TAG_GLOB = "refs/tags/v*";
const MAIN_REF = "refs/heads/main";
// What a machine updates to: the newest v* release tag, or main's newest commit (a clone that follows main, and an
// app's agentbook on alpha releases).
export const TRACKS = ["releases", "main"] as const;
export type Track = (typeof TRACKS)[number];
// What marks a clone as an install, in its git config: `git clone -c agentbook.install=clone …`.
export const INSTALL_MARK = "agentbook.install";

export const MODES = ["auto", "ask", "off"];
const STATE_FILE = () => path.join(CLI_HOME, "update.json");
const DB_COPY = () => `${DB_FILE}.before-update`;
const LOCK_MS = 15 * 60e3;
const realOr = (p: string) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
};

// Whether a child process couldn't start for not being there.
const missing = (e?: Error) => !!e && "code" in e && e.code === "ENOENT";

class UpdateError extends Error {
  // `bad`: this version can't be taken here, however often it's tried (one that won't start). Without it, it's worth
  // another try later (the network, GitHub, a version main doesn't have yet).
  bad: boolean;
  constructor(message: string, { bad = false }: { bad?: boolean } = {}) {
    super(message);
    this.bad = bad;
  }
}

// ---------- what this machine remembers of updating (cli/update.json) ----------
// { running: { pid, to, at }, last: { from, to, at }, bad: { version, why, at, fallback }, failed: { version, why, at },
//   checked: { at, version, error } }
// On main, `commit` says which of main's commits each is about: they share version numbers.
export interface UpdateState {
  running?: { pid: number; to: string; commit?: string; at: string };
  last?: { from: string | null; to: string; at: string; commit?: string; from_commit?: string | null };
  bad?: { version: string; commit?: string; why: string; at: string; fallback: string | null };
  failed?: { version: string; commit?: string; why: string; at: string };
  // What origin said the last time it was asked (checkRelease): its version, or why it couldn't be asked.
  checked?: Checked;
}
export interface Checked {
  at: string;
  version: string | null;
  // Main's newest commit, when it was main that was asked (`track: "main"`); a check without one is of release tags.
  commit?: string;
  // How many commits main had with it, for an app's agentbook, which has no repo to ask which of two is newer.
  build?: number;
  track?: "main";
  error?: string;
}
// What was last found for `track`: one found for the other doesn't count.
const checkedFor = (track: Track, s = updateState()) => (s.checked && (s.checked.track === "main") === (track === "main") ? s.checked : null);
// Whether a bad or failed mark is about main's commits (it has one) or a release (it hasn't).
const onMain = (mark?: { commit?: string } | null) => typeof mark?.commit === "string";
const short = (commit?: string | null) => (commit ? commit.slice(0, 7) : "?");
// A change to it: a part set, or taken out (null).
type UpdateChange = { [K in keyof UpdateState]?: UpdateState[K] | null };
export function updateState(): UpdateState {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_FILE(), "utf8"));
    return s && typeof s === "object" ? s : {};
  } catch {
    return {};
  }
}
function remember(change: UpdateChange) {
  const next = { ...updateState(), ...change };
  for (const k of Object.keys(next)) if (next[k] == null) delete next[k];
  fs.mkdirSync(CLI_HOME, { recursive: true });
  const tmp = `${STATE_FILE()}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, STATE_FILE());
  return next;
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};
// An update that's under way: its mark, while its process lives and it isn't older than any update takes.
export function updating(s = updateState()) {
  const r = s.running;
  return r && Number.isInteger(r.pid) && alive(r.pid) && Date.now() - (Date.parse(r.at) || 0) < LOCK_MS ? r : null;
}

// ---------- this machine's say ----------
export function updateMode(settings = createGate({ home: HOME }).settings()) {
  if (process.env.AGENTBOOK_AUTO_UPDATE === "0") return "off";
  return MODES.includes(settings.update) ? settings.update : "auto";
}
// What it updates to: main's newest commit where it's a clone told to follow main, or an app's not told otherwise.
// Claude Code's plugin goes by version, which main's commits share.
export function updateTrack(install: Install = installOf(), settings = createGate({ home: HOME }).settings()): Track {
  if (install.kind === "app") return settings.update_track === "releases" ? "releases" : "main";
  return install.kind === "clone" && settings.update_track === "main" ? "main" : "releases";
}
// Why this machine's agentbook-cli isn't updated from here, or null where it is. An app's is only while it follows main.
export const notFromHere = (install: Install = installOf()): string | null => (install.kind === "none" ? install.why : install.kind === "app" && updateTrack(install) !== "main" ? BY_APP : null);
// The commit a clone's agentbook-cli, or an app's, runs. A clone's: its checkout's as this was first asked, which the daemon does as it
// starts (only an update moves an install's checkout, and that starts another agentbook-cli). An app's version says its
// own. Null elsewhere.
let ranFrom: string | null | undefined;
export function runningCommit(install: Install = installOf()): string | null {
  if (ranFrom === undefined) ranFrom = install.kind === "clone" ? headOf(install.repo) : install.kind === "app" ? runtimeInfo(install.repo)?.commit || null : null;
  return ranFrom;
}
function headOf(repo: string): string | null {
  try {
    const r = git(repo, ["rev-parse", "HEAD"]);
    return r.status === 0 && /^[0-9a-f]{40,}$/.test(r.stdout.trim()) ? r.stdout.trim() : null;
  } catch {
    return null;
  }
}

// How this agentbook-cli got here, which is how it's updated: { kind, repo, why }.
//   claude  Claude Code's plugin, from its marketplace's clone (repo)
//   clone   a git clone made as an install (repo), run from its plugin/ folder, or Claude Code's plugin put in from
//           one (the welcome card does, from the clone setup made), as a session's hook starts it after a reboot
//   app     a version of one of agentbook's apps, in the folder `repo`, or Claude Code's plugin put in from one
//   none    not updated from here, and `why`
export type Install = { kind: "claude" | "clone" | "app"; repo: string; why?: undefined } | { kind: "none"; repo?: undefined; why: string };
const BY_APP = `${process.platform === "darwin" ? "agentbook for Mac" : "the agentbook app"} updates agentbook here`;
// One of an app's versions. One from changes nobody committed has no build number, and nothing but the app replaces it.
const appOf = (dir: string): Install => (runtimeInfo(dir)?.build ? { kind: "app", repo: dir } : { kind: "none", why: BY_APP });
export function installOf(root = PLUGIN_ROOT): Install {
  if (process.env.AGENTBOOK_PLUGIN_DIR) return { kind: "none", why: "it runs from a folder someone develops in" };
  const version = runtimeOf(root);
  if (version) return appOf(version);
  if (SEAT) return { kind: "none", why: "it's a seat on a shared machine, which its owner updates" };
  if (process.env.AGENTBOOK_SUPERVISED === "1") return { kind: "none", why: "something else keeps it running, and updates it" };
  if (installedByClaude(root)) {
    const dir = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "plugins");
    let market = null;
    try {
      market = JSON.parse(fs.readFileSync(path.join(dir, "known_marketplaces.json"), "utf8")).agentbook;
    } catch {}
    const repo = market?.installLocation;
    if (market?.source?.source === "directory") {
      const from = typeof market.source.path === "string" ? market.source.path : repo;
      const version = from && runtimeOf(from);
      if (version) return appOf(version);
      return from ? cloneOf(from) : { kind: "none", why: "Claude Code installed it from a folder on this machine" };
    }
    if (!repo || !fs.existsSync(path.join(repo, ".git"))) return { kind: "none", why: "Claude Code installed it from a folder on this machine" };
    return { kind: "claude", repo };
  }
  return cloneOf(path.dirname(realOr(root)));
}
function cloneOf(top: string): Install {
  const clone = `git clone -c ${INSTALL_MARK}=clone ${UPDATE_REPO}`;
  if (!fs.existsSync(path.join(top, ".git")) || !fs.existsSync(path.join(top, "bin", "agentbook-cli"))) return { kind: "none", why: `it was copied here, not cloned: install it as a clone to have it update (${clone})` };
  const mark = spawnSync("git", ["-C", top, "config", "--get", INSTALL_MARK], { encoding: "utf8", timeout: 10e3, env: GIT_ENV() });
  if (mark.stdout?.trim() !== "clone") return { kind: "none", why: `it runs from a folder someone develops in (an install is cloned with ${clone})` };
  return { kind: "clone", repo: path.resolve(top) };
}

// ---------- git ----------
const GIT_ENV = () => ({ ...cleanEnv(), GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" });
interface GitOpts {
  timeout?: number;
  // What it reads on its stdin.
  input?: string;
}
function git(repo: string, args: string[], { timeout = 120e3, input }: GitOpts = {}) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout, env: GIT_ENV(), maxBuffer: 64 << 20, input });
  if (r.error) throw new UpdateError(`git ${args[0]}: ${missing(r.error) ? "git isn't on this machine's path" : r.error.message}`);
  return r;
}
function gitOk(repo: string, args: string[], opts?: GitOpts) {
  const r = git(repo, args, opts);
  if (r.status !== 0) throw new UpdateError(`git ${args[0]} failed: ${(r.stderr || r.stdout || "").trim().split("\n").slice(-2).join(" / ")}`);
  return r.stdout.trim();
}

// The latest v* release tag on origin, fetched into `repo`, and the version its plugin says there.
export interface Head {
  version: string;
  commit: string;
  tag: string;
  // Where an app's agentbook gets it from.
  alpha?: Alpha;
}
export interface ReleaseTag {
  tag: string;
  version: string;
  commit: string;
}
// Parse `git ls-remote --tags origin refs/tags/v*` output and pick the highest numeric v* release tag.
// Annotated tags appear twice (tag object + peeled `^{}` commit); the peeled commit SHA wins when present.
// Non-numeric or prerelease tags (e.g. v1.0.0-rc1) are ignored.
export function latestReleaseTag(out: string): ReleaseTag | null {
  const tags = new Map<string, { version: string; commit: string }>();
  for (const line of out.split("\n")) {
    const m = /^([0-9a-f]{40,})\s+refs\/tags\/(v\d+(?:\.\d+)*)(\^\{\})?$/.exec(line.trim());
    if (!m) continue;
    const [, commit, tag, peel] = m;
    const version = tag.slice(1);
    if (!isVersion(version)) continue;
    if (!tags.has(tag) || peel) tags.set(tag, { version, commit });
  }
  let best: ReleaseTag | null = null;
  for (const [tag, { version, commit }] of tags) {
    if (!best || olderVersion(best.version, version)) best = { tag, version, commit };
  }
  return best;
}
const versionAt = (repo: string, commit: string) => {
  try {
    const v = JSON.parse(gitOk(repo, ["show", `${commit}:plugin/.claude-plugin/plugin.json`])).version;
    return isVersion(v) ? v : null;
  } catch {
    return null;
  }
};
export function fetchRelease(repo: string): Head {
  const target = latestReleaseTag(gitOk(repo, ["ls-remote", "--tags", "origin", TAG_GLOB]));
  if (!target) throw new UpdateError("no release tags (v*) found on origin");
  const shallow = git(repo, ["rev-parse", "--is-shallow-repository"]).stdout.trim() === "true";
  gitOk(repo, ["fetch", "-q", "--no-tags", ...(shallow ? ["--depth", "1"] : []), "origin", `refs/tags/${target.tag}`]);
  const commit = gitOk(repo, ["rev-parse", "FETCH_HEAD^{commit}"]);
  const version = versionAt(repo, commit);
  if (!version) throw new UpdateError(`tag ${target.tag}'s plugin/.claude-plugin/plugin.json says no version`);
  if (version !== target.version) throw new UpdateError(`tag ${target.tag}'s plugin/.claude-plugin/plugin.json says ${version}, not ${target.version}`);
  return { version, commit, tag: target.tag };
}
// Main's newest commit on origin, fetched into `repo`, and the version its plugin says there.
export function fetchMain(repo: string): Head {
  const shallow = git(repo, ["rev-parse", "--is-shallow-repository"]).stdout.trim() === "true";
  gitOk(repo, ["fetch", "-q", "--no-tags", ...(shallow ? ["--depth", "1"] : []), "origin", MAIN_REF]);
  const commit = gitOk(repo, ["rev-parse", "FETCH_HEAD^{commit}"]);
  const version = versionAt(repo, commit);
  if (!version) throw new UpdateError(`main's plugin/.claude-plugin/plugin.json says no version at ${short(commit)}`);
  return { version, commit, tag: "main" };
}
// For an app's agentbook: main's newest commit that's built.
async function fetchAlpha(dir: string): Promise<Head> {
  const alpha = await newestAlpha(dir);
  return { version: alpha.version, commit: alpha.commit, tag: "main", alpha };
}
const fetchHead = async (install: Install & { repo: string }, track: Track): Promise<Head> => (install.kind === "app" ? fetchAlpha(install.repo) : track === "main" ? fetchMain(install.repo) : fetchRelease(install.repo));
// What a fetch found, as it's kept.
const checkedOf = (head: Head, track: Track): Checked => ({ at: new Date().toISOString(), version: head.version, ...(track === "main" ? { commit: head.commit, ...(head.alpha ? { build: head.alpha.build } : {}), track: "main" as const } : {}) });

// ---------- what the latest release tag has now, asked of the repo itself ----------
// Each person's page is their own server, which nobody tells of a release, so a machine asks the repo it was
// installed from what v* release tag it has: when agentbook-cli starts, when a session starts here and it last asked
// more than CHECK_MS ago, and when its page asks (read.update). A newer one is then taken as one its server said
// would be. The daemon runs this, so git runs as a child it doesn't wait on. One that follows main asks main.
const CHECK_MS = (track: Track = "releases") => Number(process.env.AGENTBOOK_UPDATE_CHECK_MS || (track === "main" ? MAIN_CHECK_MS() : 6 * 3600e3));
// How often a machine that follows main asks it, as nothing tells it main moved.
export const MAIN_CHECK_MS = () => Number(process.env.AGENTBOOK_MAIN_CHECK_MS || 10 * 60e3);
const gitAsync = (repo: string, args: string[], timeout = 120e3) =>
  new Promise<string>((resolve, reject) =>
    execFile("git", ["-C", repo, ...args], { encoding: "utf8", timeout, env: GIT_ENV(), maxBuffer: 16 << 20 }, (e, stdout, stderr) => {
      if (!e) return resolve(stdout.trim());
      const why = missing(e) ? "git isn't on this machine's path" : (stderr || e.message || "").trim().split("\n").slice(-2).join(" / ");
      reject(new UpdateError(`git ${args[0]} failed: ${why}`));
    }),
  );
async function fetchHeadAsync(repo: string, track: Track): Promise<Head> {
  const target = track === "main" ? null : latestReleaseTag(await gitAsync(repo, ["ls-remote", "--tags", "origin", TAG_GLOB]));
  if (track !== "main" && !target) throw new UpdateError("no release tags (v*) found on origin");
  const shallow = (await gitAsync(repo, ["rev-parse", "--is-shallow-repository"])) === "true";
  await gitAsync(repo, ["fetch", "-q", "--no-tags", ...(shallow ? ["--depth", "1"] : []), "origin", target ? `refs/tags/${target.tag}` : MAIN_REF]);
  const commit = await gitAsync(repo, ["rev-parse", "FETCH_HEAD^{commit}"]);
  let version = null;
  try {
    version = JSON.parse(await gitAsync(repo, ["show", `${commit}:plugin/.claude-plugin/plugin.json`])).version;
  } catch {}
  const where = target ? `tag ${target.tag}'s` : "main's";
  if (!isVersion(version)) throw new UpdateError(`${where} plugin/.claude-plugin/plugin.json says no version`);
  if (target && version !== target.version) throw new UpdateError(`tag ${target.tag}'s plugin/.claude-plugin/plugin.json says ${version}, not ${target.version}`);
  return { version, commit, tag: target ? target.tag : "main" };
}
let checking: Promise<Checked | null> | null = null;
const asksRelease = (install: ReturnType<typeof installOf>) => !notFromHere(install) && process.env.AGENTBOOK_UPDATE_CHECK !== "0";
// The version the latest release tag had as it was last asked, where it's asked at all. Not on main: its commits go
// by commit (mainAhead).
export const releaseSaid = (install = installOf()): string | null => (asksRelease(install) && updateTrack(install) === "releases" ? checkedFor("releases")?.version || null : null);
export const mainSaid = releaseSaid;
// Commits a clone has of its own, that origin doesn't: in `from` (its checkout, or the commit it runs) and not in
// `target` (what it would go to) or anything of origin's. Someone who develops on a clone's main commits there before
// pushing, and going to origin's would reset the branch past them. A shallow clone (an install's) can't tell, and
// nobody commits there: it has none.
const ownSeen = new Map<string, number>();
export function ownCommits(repo: string, target: string, from = "HEAD"): number {
  const k = `${repo}|${target}|${from}`;
  if (from !== "HEAD" && ownSeen.has(k)) return ownSeen.get(k);
  let n = 0;
  try {
    if (git(repo, ["rev-parse", "--is-shallow-repository"], { timeout: 10e3 }).stdout.trim() !== "true") {
      const r = git(repo, ["rev-list", "--count", from, "--not", target, "--remotes=origin"], { timeout: 10e3 });
      n = r.status === 0 ? Number(r.stdout.trim()) || 0 : 0;
    }
  } catch {}
  if (from !== "HEAD") {
    ownSeen.set(k, n);
    if (ownSeen.size > 50) ownSeen.delete(ownSeen.keys().next().value);
  }
  return n;
}
const ownText = (repo: string, n: number) => `${repo} has ${n === 1 ? "a commit" : `${n} commits`} of its own that origin doesn't have, so it stays as it is: push ${n === 1 ? "it" : "them"}, and it updates from there`;

// Whether the commit main has `build` commits with came after the app's version in `dir`: the app can bring a release that
// isn't built as an alpha yet.
const newerBuild = (dir: string, build?: number) => (build || 0) > (runtimeInfo(dir)?.build || 0);
// Main's newest commit as it was last asked, where this machine follows main and runs another one: what it would go
// to. Never one whose version is older than the one it runs, nor one the clone has commits of its own past.
export function mainAhead(install: Install = installOf(), running = runningCommit(install)): (Checked & { commit: string; version: string }) | null {
  if (!asksRelease(install) || updateTrack(install) !== "main") return null;
  const c = checkedFor("main");
  if (!c?.commit || !isVersion(c.version) || !running || c.commit === running) return null;
  if (VERSION && olderVersion(c.version, VERSION)) return null;
  if (install.kind === "app" && !newerBuild(install.repo, c.build)) return null;
  return install.kind === "clone" && ownCommits(install.repo, c.commit, running) ? null : (c as Checked & { commit: string; version: string });
}
// What the latest release tag has (or main, on main), from the last ask if it's newer than `within` ms, else asked
// now. -> null where it isn't updated from here (nothing to ask), or while it's updating (that asks origin itself).
export function checkRelease({ install = installOf(), within }: { install?: ReturnType<typeof installOf>; within?: number } = {}): Promise<Checked | null> {
  if (!asksRelease(install)) return Promise.resolve(null);
  const track = updateTrack(install);
  const s = updateState();
  const had = checkedFor(track, s);
  if (had && Date.now() - (Date.parse(had.at) || 0) < (within ?? CHECK_MS(track))) return Promise.resolve(had);
  if (updating(s)) return Promise.resolve(had);
  checking ??= (install.kind === "app" ? fetchAlpha(install.repo) : fetchHeadAsync(install.repo, track))
    .then(
      (head): Checked => checkedOf(head, track),
      // Why it couldn't ask is kept with what it found before, which still holds.
      (e): Checked => {
        const before = checkedFor(track);
        return { at: new Date().toISOString(), version: before?.version || null, ...(track === "main" ? { ...(before?.commit ? { commit: before.commit, ...(before.build ? { build: before.build } : {}) } : {}), track: "main" as const } : {}), error: e.message };
      },
    )
    .then((c) => (remember({ checked: c }), c))
    .finally(() => (checking = null));
  return checking;
}
export const checkMain = checkRelease;

// Run a commit once before trusting it, from a folder of its own with a data folder of its own: it must say its
// version. One that needs a newer Node, or doesn't load, stops here with nothing changed.
export function tryVersion(repo: string, { commit, version }: Head) {
  const tmp = realOr(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-cli-try-")));
  try {
    const tar = path.join(tmp, "version.tar");
    gitOk(repo, ["archive", "--format=tar", "-o", tar, commit, "plugin", "bin"], { timeout: 60e3 });
    const x = spawnSync("tar", ["-xf", tar, "-C", tmp], { encoding: "utf8", timeout: 60e3 });
    if (x.status !== 0) throw new UpdateError(`couldn't unpack ${version}: ${(x.stderr || x.error?.message || "").trim()}`);
    const r = spawnSync(process.execPath, [path.join(tmp, "plugin", "cli", "main.mjs"), "--version"], { encoding: "utf8", timeout: 30e3, env: cleanEnv({ AGENTBOOK_HOME: path.join(tmp, "home") }) });
    const out = (r.stdout || "").trim();
    if (r.status !== 0 || out !== `agentbook-cli ${version}`) {
      const lines = (r.stderr || "").trim().split("\n").filter(Boolean);
      const why = lines.findLast((l) => /error|needs Node|cannot|can't/i.test(l)) || lines.at(-1) || out || r.error?.message || `exit ${r.status}`;
      throw new UpdateError(`${version} doesn't start on this machine: ${why.trim().slice(0, 300)}`, { bad: true });
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------- installing it ----------
// What installing it did: where the new version is (`root`), where the one before it is (`oldRoot`), and undoing it.
interface Installed {
  root: string;
  oldRoot: string | null;
  undo: () => void | Promise<void>;
}
// Older installs ran npm without --no-save, which could rewrite package-lock.json
// (the "peer" lines some versions add). Count it only alongside another change.
function ownChanges(repo: string): string[] {
  const files = gitOk(repo, ["status", "--porcelain", "--untracked-files=no"])
    .split("\n")
    .map((l) => l.trim().replace(/^\S+\s+/, ""))
    .filter(Boolean);
  return files.every((f) => f === "package-lock.json") ? [] : files;
}
// A clone: leave local changes alone. Install changed or missing packages before the
// handover, and restore the previous commit's packages on rollback.
async function installClone(repo: string, head: Head, print: (line: string) => void): Promise<Installed> {
  const own = ownChanges(repo);
  if (own.length) throw new UpdateError(`${repo} has changes of its own (${own.slice(0, 3).join(", ")}${own.length > 3 ? ` and ${own.length - 3} more` : ""}), so it isn't updated: undo them, or update it by hand`);
  const was = gitOk(repo, ["rev-parse", "HEAD"]);
  gitOk(repo, ["reset", "-q", "--hard", head.commit]);
  const root = path.join(repo, "plugin");
  const packages = git(repo, ["diff", "--quiet", was, head.commit, "--", "package.json", "package-lock.json"]).status !== 0 || missingPackages(repo);
  const undo = async () => {
    gitOk(repo, ["reset", "-q", "--hard", was]);
    if (packages) await npmInstall(repo, was.slice(0, 7));
  };
  if (packages) {
    print(`Installing agentbook's packages for ${head.version}: npm install…`);
    try {
      await npmInstall(repo, head.version);
      await checkPage(repo);
    } catch (e) {
      try {
        await undo();
      } catch (back) {
        throw new UpdateError(`${e.message}. Couldn't restore the previous install: ${back.message}`);
      }
      throw new UpdateError(e.message);
    }
  }
  return { root, oldRoot: root, undo };
}

const claudeDir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "plugins");
const installedPlugin = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(claudeDir(), "installed_plugins.json"), "utf8")).plugins?.["agentbook@agentbook"]?.[0] || null;
  } catch {
    return null;
  }
};
// Claude Code's plugin: its marketplace's clone pulled, pinned to the verified release tag commit (so unreleased
// commits on main aren't installed), then the plugin updated from it by Claude Code.
function installClaude(repo: string, head: Head, _print: (line: string) => void): Installed {
  const claude = process.env.AGENTBOOK_CLAUDE || "claude";
  const run = (...a: string[]) => spawnSync(claude, a, { encoding: "utf8", timeout: 180e3, env: cleanEnv() });
  const said = (r) => (r.stderr || r.stdout || r.error?.message || "").trim().split("\n").pop();
  const before = installedPlugin();
  const m = run("plugin", "marketplace", "update", "agentbook");
  if (missing(m.error)) throw new UpdateError("Claude Code isn't on this machine's path, so its plugin can't be updated from here");
  if (m.status !== 0) throw new UpdateError(`claude plugin marketplace update didn't work: ${said(m)}`);
  if (git(repo, ["cat-file", "-e", `${head.commit}^{commit}`]).status !== 0) {
    const shallow = git(repo, ["rev-parse", "--is-shallow-repository"]).stdout.trim() === "true";
    gitOk(repo, ["fetch", "-q", "--no-tags", ...(shallow ? ["--depth", "1"] : []), "origin", `refs/tags/${head.tag}`]);
  }
  const at = gitOk(repo, ["rev-parse", "HEAD"]);
  if (at !== head.commit) gitOk(repo, ["reset", "-q", "--hard", head.commit]);
  const u = run("plugin", "update", "agentbook@agentbook");
  if (u.status !== 0) throw new UpdateError(`claude plugin update didn't work: ${said(u)}`);
  const now = installedPlugin();
  if (!now || now.version !== head.version || !now.installPath) throw new UpdateError(`Claude Code has ${now?.version || "no agentbook plugin"} installed after its update, not ${head.version}`);
  // Claude Code keeps the old version's folder for the sessions still on it: that's what going back starts.
  return { root: now.installPath, oldRoot: before?.installPath && before.installPath !== now.installPath ? before.installPath : null, undo: () => {} };
}

// ---------- swapping the running one ----------
export const health = async () => (await apiCall("GET", "/api/health", null, { timeout: 1500 }).catch(() => null)) || null;
// `webui`: the one it replaces served this machine's page (`agentbook webui`), which the new one serves as well.
export function startFrom(root: string, webui = false) {
  const log = openLog(CLI_LOG);
  spawn(process.execPath, [path.join(root, "cli", "main.mjs"), "run", ...(webui ? ["--webui"] : [])], { detached: true, stdio: ["ignore", log, log], env: cleanEnv() }).unref();
  fs.closeSync(log);
}
export async function stopRunning(ms = 10e3) {
  for (let i = 0; i < 3; i++) {
    const h = await health();
    if (!h) return true;
    await stopCli(h.data, ms, (h.how === "own" && h.pid) || h.data?.pid);
  }
  return !(await health());
}
// A copy of its own store as it is now, whole (one is kept: the last update's), and putting it back. Only its own
// rows (scope "cli"): the rest of storage.db is its page's, which a page running on its own has open as it updates.
const withStorage = (fn) => {
  const s = Storage.at(DB_FILE);
  try {
    return fn(s);
  } finally {
    s.close();
  }
};
export function copyDatabase() {
  if (!fs.existsSync(DB_FILE)) return false;
  withStorage((s) => s.copyScope("cli", DB_COPY()));
  return true;
}
export function restoreDatabase() {
  if (fs.existsSync(DB_COPY())) withStorage((s) => s.restoreScope("cli", DB_COPY()));
}
export const logTail = () => {
  try {
    const text = fs.readFileSync(CLI_LOG, "utf8");
    return text.slice(-4000).trim().split("\n").filter((l) => /error|Error|cannot|can't|needs Node/i.test(l)).slice(-2).join(" / ").slice(0, 400);
  } catch {
    return "";
  }
};
// Start `root` and wait for it to answer as `version` (and as `commit`, on main, where versions repeat). An older one
// that got the port first (a session's hook started it in the gap) is stopped, and this one started again.
// -> whether it came up
async function comeUp(root: string, version: string, ms: number, webui = false, commit: string | null = null) {
  startFrom(root, webui);
  let starts = 1;
  for (const until = Date.now() + ms; Date.now() < until; ) {
    await sleep(300);
    const h = await health();
    if (h?.data?.version === version && (!commit || h.data.commit === commit)) return true;
    const older = commit ? h?.data?.commit !== commit : !h?.data?.version || olderVersion(h.data.version, version);
    if (h?.data?.cli && older && starts < 4) {
      await stopRunning(5000);
      startFrom(root, webui);
      starts++;
    }
  }
  return false;
}

// ---------- one update ----------
// `to`: the version its server said, or none for whatever main has. `print`: what it says as it goes.
// -> { updated, from, to } | { updated: false, why }. Throws what stopped it.
export async function update({ to = null, print = () => {}, waitMs = Number(process.env.AGENTBOOK_UPDATE_WAIT_MS || 30e3) }: { to?: string | null; print?: (line: string) => void; waitMs?: number } = {}): Promise<{ updated: false; why: string } | { updated: true; from: string | null; to: string; started: boolean }> {
  const install = installOf();
  if (install.kind === "none" || notFromHere(install)) throw new UpdateError(`This agentbook-cli isn't updated from here: ${notFromHere(install)}.`);
  const other = updating();
  if (other && other.pid !== process.pid) throw new UpdateError(`An update to ${other.to} is already under way (pid ${other.pid}).`);
  if (to && !isVersion(to)) throw new UpdateError(`${to} isn't a version.`);
  const track = updateTrack(install);
  const main = track === "main";
  // What it updates from: the one that's running, else the one installed.
  const was = await health();
  const from = was?.data?.version || (install.kind === "claude" && installedPlugin()?.version) || VERSION;
  // On main, the commit too: the running one's word, else the checkout's.
  const fromCommit = main ? (typeof was?.data?.commit === "string" ? was.data.commit : headOf(install.repo)) : null;
  const newest = (v: string): { updated: false; why: string } | null => (from && !olderVersion(from, v) ? { updated: false, why: `agentbook-cli ${from} is ${from === v ? "the newest there is" : `newer than ${v}`}.` } : null);
  if (!main && to && newest(to)) return newest(to);
  let head: Head | null = null;
  try {
    head = await fetchHead(install, track);
    remember({ checked: checkedOf(head, track) });
    if (main) {
      if (head.commit === fromCommit) return { updated: false, why: `agentbook-cli ${from} runs main's newest commit (${short(head.commit)}) already.` };
      if (from && olderVersion(head.version, from)) return { updated: false, why: `main has agentbook-cli ${head.version} (${short(head.commit)}), older than the ${from} this runs, so it isn't taken.` };
      if (head.alpha && !newerBuild(install.repo, head.alpha.build)) return { updated: false, why: `main's newest commit that's built (${short(head.commit)}) is older than the one this runs${fromCommit ? ` (${short(fromCommit)})` : ""}.` };
    } else {
      // Its server said a version no release tag has yet: one said before it was tagged and pushed.
      if (to && olderVersion(head.version, to)) throw new UpdateError(`latest release tag ${head.tag} has agentbook-cli ${head.version}, not ${to} yet`);
      if (newest(head.version)) return newest(head.version);
    }
    const own = install.kind === "clone" ? ownCommits(install.repo, head.commit) : 0;
    if (own) return { updated: false, why: `${ownText(install.repo, own)}.` };
    remember({ running: { pid: process.pid, to: head.version, ...(main ? { commit: head.commit } : {}), at: new Date().toISOString() } });
    print(`${main ? "main" : head.tag} has agentbook-cli ${head.version}, at ${head.commit.slice(0, 10)}.`);
    if (head.alpha) {
      // One of the app's versions like any other, but for where it came from: `runtime use` does the rest.
      if (!was) return (remember({ running: null }), { updated: false, why: "agentbook isn't running here, so nothing was updated: start it first." });
      const dir = await putAlpha(head.alpha, install.repo, print);
      tryAlpha(dir, head.alpha);
      const used = useAlpha(dir, Number(process.env.AGENTBOOK_ALPHA_WAIT_MS || 300e3));
      if (used.state === "busy") return (remember({ running: null }), { updated: false, why: `Agents are mid-turn: main's ${short(head.commit)} waits.` });
      remember({ running: null, failed: null, bad: null, last: { from, to: head.version, at: new Date().toISOString(), commit: head.commit, from_commit: fromCommit } });
      print(`agentbook ${head.version} is running, at main's ${short(head.commit)}${fromCommit ? `, updated from ${short(fromCommit)}` : ""}.`);
      return { updated: true, from, to: head.version, started: true };
    }
    tryVersion(install.repo, head);
    const put = install.kind === "clone" ? await installClone(install.repo, head, print) : installClaude(install.repo, head, print);
    const oldRoot = put.oldRoot || (was?.data?.root && fs.existsSync(path.join(was.data.root, "cli", "main.mjs")) ? was.data.root : null);
    // What happened, kept: on main, with the commits.
    const last = () => ({ from, to: head.version, at: new Date().toISOString(), ...(main ? { commit: head.commit, from_commit: fromCommit } : {}) });
    if (!was) {
      if (install.kind === "clone") updateClaudePlugin(install.repo, print);
      print(`Installed agentbook-cli ${head.version}${main ? ` (main's ${short(head.commit)})` : ""}. It wasn't running, so it isn't started.`);
      remember({ running: null, failed: null, bad: null, last: last() });
      return { updated: true, from, to: head.version, started: false };
    }
    if (!(await stopRunning())) throw new UpdateError("the running agentbook-cli didn't stop");
    let copied = false;
    try {
      copied = copyDatabase();
    } catch (e) {
      print(`Couldn't keep a copy of its database first (${e.message}): going on without one.`);
    }
    const webui = !!was?.data?.page;
    if (await comeUp(put.root, head.version, waitMs, webui, main ? head.commit : null)) {
      remember({ running: null, failed: null, bad: null, last: last() });
      print(main ? `agentbook-cli ${head.version} is running, at main's ${short(head.commit)}${fromCommit ? `, updated from ${short(fromCommit)}` : ""}.` : `agentbook-cli ${head.version} is running${from ? `, updated from ${from}` : ""}.`);
      // Only once the new one answers: a clone that goes back would leave Claude Code a plugin newer than it.
      if (install.kind === "clone") updateClaudePlugin(install.repo, print);
      return { updated: true, from, to: head.version, started: true };
    }
    // It didn't come up: back to the one that was running, with its database as it was.
    const why = `it didn't start within ${Math.round(waitMs / 1000)} seconds${logTail() ? `: ${logTail()}` : ""}`;
    await stopRunning(5000);
    if (copied) restoreDatabase();
    let undone = true;
    try {
      await put.undo();
    } catch {
      undone = false;
    }
    remember({ bad: { version: head.version, ...(main ? { commit: head.commit } : {}), why, at: new Date().toISOString(), fallback: oldRoot && oldRoot !== put.root ? oldRoot : null } });
    const back = install.kind === "clone" ? (undone ? put.root : null) : oldRoot;
    const came = back ? await comeUp(back, pluginVersion(back), waitMs, webui) : false;
    const what = main ? `main's ${short(head.commit)}` : head.version;
    throw new UpdateError(`agentbook-cli ${what} was installed but ${why}. ${came ? `agentbook-cli ${from || "from before"} is running again` : "The one from before couldn't be started again: agentbook-cli up"}, and ${what} won't be tried again here.`, { bad: true });
  } catch (e) {
    const at = new Date().toISOString();
    // A bad mark is for the version that was tried (on main, the commit); a failed one for the version its server
    // said, which it's asked again for.
    const tried = head?.version || to;
    const commit = main && head ? { commit: head.commit } : {};
    const marked = updateState().bad;
    if (e.bad && tried && (main ? marked?.commit !== head?.commit : marked?.version !== tried || onMain(marked))) remember({ bad: { version: tried, ...commit, why: e.message, at, fallback: null } });
    const asked = to || head?.version;
    remember({ running: null, ...(asked ? { failed: { version: asked, ...commit, why: e.message, at } } : {}) });
    throw e;
  }
}

// ---------- the command ----------
export async function updateCommand(args: string[], { print = (s) => console.log(s) }: { print?: (line: string) => void } = {}) {
  const [first] = args.filter((a) => !a.startsWith("--"));
  const gate = createGate({ home: HOME });
  if (MODES.includes(first)) {
    gate.agree({ update: first });
    return said(first);
  }
  if ((TRACKS as readonly string[]).includes(first)) {
    const install = installOf();
    if (first === "main" && install.kind === "none") throw new Error(`This agentbook-cli isn't updated from here: ${install.why}.`);
    if (first === "main" && install.kind === "claude") throw new Error("Only a clone follows main: Claude Code's plugin goes by version, which main's commits share. Install agentbook as a clone to follow main (docs/install.md).");
    gate.agree({ update_track: first });
    // The running one asks now, rather than at its next check.
    await apiCall("POST", "/api/local/update/check", {}, { timeout: 3000 }).catch(() => null);
    return said(updateMode());
  }
  if (first === "status" || args.includes("--status")) return [said(updateMode()), ...history()].join("\n");
  if (first && !isVersion(first)) throw new Error("usage: agentbook-cli update [<version> | auto | ask | off | main | releases | status]");
  try {
    const r = await update({ to: first || null, print });
    return "why" in r ? r.why : "";
  } catch (e) {
    if (e instanceof UpdateError) throw new Error(e.message);
    throw e;
  }
}
function said(mode: string) {
  const install = installOf();
  const not = notFromHere(install);
  if (not) return `This agentbook-cli isn't updated from here: ${not}.${install.kind === "app" ? " agentbook-cli update main has it follow main, a commit at a time." : ""}`;
  const main = updateTrack(install) === "main";
  const app = install.kind === "app";
  const back = app ? "agentbook-cli update releases leaves updates to the app" : "agentbook-cli update releases goes back to release tags";
  const follows = main ? ` It follows main, a commit at a time: ${back}.` : "";
  if (process.env.AGENTBOOK_AUTO_UPDATE === "0") return `Updates are off here (AGENTBOOK_AUTO_UPDATE=0): agentbook-cli update does one.${follows}`;
  if (mode === "auto") return main ? `agentbook-cli updates itself here, to main's newest commit once no agent is mid-turn: it asks ${app ? "GitHub" : "main in the repo it was cloned from"} every few minutes. ${back}, agentbook-cli update off stops it.` : "agentbook-cli updates itself here, when a newer release tag (v*) is out and no agent is mid-turn: it pulls release tags from the repo it was cloned from. agentbook-cli update off stops that.";
  return (mode === "ask" ? "agentbook-cli updates here only when you say: agentbook-cli update, or Update on this machine's page." : "Updates are off here: agentbook-cli update does one, agentbook-cli update auto turns them on.") + follows;
}
function history(s = updateState()) {
  const when = (at: string) => new Date(at).toLocaleString();
  // A version, and on main which of main's commits.
  const what = (v: string, commit?: string | null) => (commit ? `${v} (${short(commit)})` : v);
  const lines = [];
  const u = updating(s);
  const running = runningCommit();
  if (updateTrack() === "main") lines.push(`It runs ${what(VERSION || "?", running)}${s.checked?.track === "main" && s.checked.commit ? `; main had ${short(s.checked.commit)} when last asked` : ""}.`);
  if (u) lines.push(`Updating to ${what(u.to, u.commit)} now.`);
  if (s.last) lines.push(`Last updated ${when(s.last.at)}${s.last.from ? `, from ${what(s.last.from, s.last.from_commit)}` : ""} to ${what(s.last.to, s.last.commit)}.`);
  if (s.bad) lines.push(`${what(s.bad.version, s.bad.commit)} isn't tried again here: ${s.bad.why}`);
  else if (s.failed) lines.push(`The update to ${what(s.failed.version, s.failed.commit)} on ${when(s.failed.at)} didn't work: ${s.failed.why}`);
  return lines;
}

// ---------- the daemon's side ----------
// What decides, as its server says a version, whether to start an update now, and starts it: detached, so it outlives
// the agentbook-cli it replaces, with its output in agentbook-cli's log. `busy()`: whether an agent is mid-turn.
// `asked`: a person said to (their signed Update), which `ask` waits for and `off` refuses.
// -> why not, or null when it started one
const RETRY_MS = 60 * 60e3;
// `commit`: main's newest, where this machine follows main (mainAhead), with `latest` its version: then it goes by
// commit, as main's commits share versions. `install`: how it got here, for the daemon, which asks with each poll of its
// server and found that out as it started (installOf waits on git).
export function maybeUpdate({ latest, commit = null, install = installOf(), busy = () => false, asked = false, log = () => {}, started = Date.now() }: { latest?: string | null; commit?: string | null; install?: Install; busy?: () => boolean; asked?: boolean; log?: (line: string) => void; started?: number } = {}) {
  const running = commit ? runningCommit(install) : null;
  if (commit ? !isVersion(latest) || !running || commit === running || (VERSION && olderVersion(latest, VERSION)) : !isVersion(latest) || !VERSION || !olderVersion(VERSION, latest)) return "up to date";
  const mode = updateMode();
  if (mode === "off" || (mode === "ask" && !asked)) return mode;
  const not = notFromHere(install);
  if (not) return not;
  const s = updateState();
  if (updating(s)) return "updating";
  // A version that didn't work here holds until its server says a newer one than that; on main, a commit that didn't
  // until main has another.
  if (commit ? s.bad?.commit === commit : s.bad?.version && !onMain(s.bad) && !olderVersion(s.bad.version, latest)) return "bad";
  // One that didn't work (the network, GitHub) is tried again when this agentbook-cli next starts, or an hour on.
  const same = commit ? s.failed?.commit === commit : s.failed?.version === latest && !onMain(s.failed);
  if (!asked && same && Date.parse(s.failed.at) > started && Date.now() - Date.parse(s.failed.at) < RETRY_MS) return "failed";
  if (busy()) return "busy";
  const out = openLog(CLI_LOG);
  // On main, `update` goes to whatever main has by then.
  const child = spawn(process.execPath, [path.join(PLUGIN_ROOT, "cli", "main.mjs"), "update", ...(commit ? [] : [latest])], { detached: true, stdio: ["ignore", out, out], env: cleanEnv() });
  child.unref();
  fs.closeSync(out);
  remember({ running: { pid: child.pid, to: latest, ...(commit ? { commit } : {}), at: new Date().toISOString() } });
  log(commit ? `main has ${short(commit)} (agentbook-cli ${latest}), and this runs ${short(running)}: updating (pid ${child.pid})` : `agentbook-cli ${latest} is out, and this is ${VERSION}: updating (pid ${child.pid})`);
  return null;
}

// What this machine says of its updates, for its page and `status`: { mode, can, why, state, to, at, error }.
// `mode`: auto, ask or off, or "none" when it isn't updated from here (and `why`). `state`: where it stands against
// the newest version its server said: `to` that one, `at` when it last changed, `error` why the last try failed.
// One that follows main says `track: "main"`, the commit it runs (`commit`), and main's it would go to (`head`).
export interface UpdateInfo {
  mode: string;
  why?: string;
  state: "updating" | "failed" | "behind" | "current";
  to?: string;
  at?: string;
  from?: string | null;
  error?: string;
  // When origin's release tags (or main) were last checked (checkRelease), and why that didn't work if it didn't.
  checked?: { at: string; error?: string };
  track?: "main";
  commit?: string;
  head?: string;
  // Where one of agentbook's apps runs it: whether it takes alpha releases (main's commits), which its person switches.
  alpha?: boolean;
}
export function updateInfo({ latest = null, install = installOf() }: { latest?: string | null; install?: ReturnType<typeof installOf> } = {}): UpdateInfo {
  const s = updateState();
  const u = updating(s);
  const main = updateTrack(install) === "main";
  const found = checkedFor(main ? "main" : "releases", s);
  const checked = asksRelease(install) && found ? { checked: { at: found.at, ...(found.error ? { error: found.error } : {}) } } : {};
  const running = main ? runningCommit(install) : null;
  const not = notFromHere(install);
  const out = { mode: not ? "none" : updateMode(), ...(not ? { why: not } : {}), ...(install.kind === "app" ? { alpha: main } : {}), ...checked, ...(main ? { track: "main" as const, ...(running ? { commit: running } : {}) } : {}) };
  if (u) return { ...out, state: "updating", to: u.to, ...(u.commit ? { head: u.commit } : {}), at: u.at };
  if (main) {
    const ahead = mainAhead(install, running);
    const at = ahead ? { to: ahead.version, head: ahead.commit } : {};
    if (ahead && s.bad?.commit === ahead.commit) return { ...out, ...at, state: "failed", at: s.bad.at, error: s.bad.why };
    if (ahead && s.failed?.commit === ahead.commit) return { ...out, ...at, state: "failed", at: s.failed.at, error: s.failed.why };
    if (ahead) return { ...out, ...at, state: "behind" };
    return { ...out, state: "current", ...(s.last?.commit && s.last.commit === running ? { at: s.last.at, from: s.last.from } : {}) };
  }
  latest = newestOf(latest, releaseSaid(install));
  const behind = isVersion(latest) && VERSION && olderVersion(VERSION, latest);
  const bad = onMain(s.bad) ? null : s.bad;
  const failed = onMain(s.failed) ? null : s.failed;
  if (bad?.version && behind && !olderVersion(bad.version, latest)) return { ...out, state: "failed", to: bad.version, at: bad.at, error: bad.why };
  if (failed && behind && failed.version === latest) return { ...out, state: "failed", to: failed.version, at: failed.at, error: failed.why };
  if (behind) return { ...out, state: "behind", to: latest };
  return { ...out, state: "current", ...(s.last?.to === VERSION ? { at: s.last.at, from: s.last.from } : {}) };
}
