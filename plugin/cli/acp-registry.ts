// Client and safe installer for the official Agent Client Protocol Registry
// (https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json).
//
// The machine fetches the registry itself and resolves archive URLs, SHA-256 digests, and pinned package specs from
// it; the web UI only ever sends a registry agent id. Installs stay inside `${CLI_HOME}/runtimes/acp/<id>/` (0700),
// safe on both single-user and multi-seat Linux machines.

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanEnv } from "../lib/common.ts";
import type { RuntimeId } from "../shared/runtimes.ts";
import { onPath } from "./runtimes/kit/spawn.ts";

export const DEFAULT_REGISTRY_URL = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
const CACHE_TTL_MS = 6 * 3600e3;
const MAX_ARCHIVE_BYTES = 250 * 1024 * 1024;
const MAX_ICON_BYTES = 128 * 1024;

export interface RegistryBinaryTarget {
  archive: string;
  cmd: string;
  args?: string[];
  env?: Record<string, string>;
  sha256?: string;
}
export interface RegistryPackageDist {
  package: string;
  args?: string[];
  env?: Record<string, string>;
}
export interface RegistryDistribution {
  binary?: Record<string, RegistryBinaryTarget>;
  npx?: RegistryPackageDist;
  uvx?: RegistryPackageDist;
}
export interface RegistryAgent {
  id: string;
  name: string;
  version: string;
  description?: string;
  repository?: string;
  website?: string;
  authors?: string[];
  license?: string;
  icon?: string;
  distribution: RegistryDistribution;
}
export interface RegistryCatalog {
  version: string;
  agents: RegistryAgent[];
}

export const NATIVE_KINDS: Record<string, { kind: RuntimeId; label: string }> = {
  "claude-acp": { kind: "claude-code", label: "Claude Code" },
  "codex-acp": { kind: "codex", label: "Codex" },
  "antigravity-acp": { kind: "antigravity", label: "Antigravity" },
  devin: { kind: "devin", label: "Devin" },
  "grok-build": { kind: "grok", label: "Grok" },
};

export function platformKeys(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string[] {
  const a = arch === "arm64" ? "aarch64" : arch === "x64" ? "x86_64" : arch;
  if (platform === "darwin") return [`darwin-${a}`];
  if (platform === "linux") return [`linux-${a}`, `linux-${a}-musl`];
  if (platform === "win32") return [`windows-${a}`];
  return [];
}

export function pickDistribution(
  agent: RegistryAgent,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): { dist: "binary"; target: RegistryBinaryTarget } | { dist: "npx"; pkg: RegistryPackageDist } | { dist: "uvx"; pkg: RegistryPackageDist } | null {
  const d = agent.distribution || {};
  if (d.binary) {
    for (const key of platformKeys(platform, arch)) {
      if (d.binary[key]) return { dist: "binary", target: d.binary[key] };
    }
  }
  if (d.npx?.package) return { dist: "npx", pkg: d.npx };
  if (d.uvx?.package) return { dist: "uvx", pkg: d.uvx };
  return null;
}

function isLocalUrl(u: URL): boolean {
  const h = u.hostname.replace(/^\[|\]$/g, "");
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

function checkDownloadUrl(raw: string, allowLocal: boolean): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`Invalid archive URL: ${raw}`);
  }
  if (u.protocol === "https:") return u;
  if (allowLocal && u.protocol === "http:" && isLocalUrl(u)) return u;
  throw new Error(`Refusing non-HTTPS archive URL: ${raw}`);
}

export async function fetchRegistry({
  cacheFile,
  url = process.env.AGENTBOOK_ACP_REGISTRY_URL || DEFAULT_REGISTRY_URL,
  refresh = false,
  fetchImpl = fetch,
}: {
  cacheFile?: string;
  url?: string;
  refresh?: boolean;
  fetchImpl?: typeof fetch;
} = {}): Promise<{ catalog: RegistryCatalog; fetchedAt: string; cached: boolean }> {
  let cached: { fetchedAt: string; catalog: RegistryCatalog } | null = null;
  if (cacheFile) {
    try {
      const raw = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
      if (Array.isArray(raw?.catalog?.agents) && typeof raw.fetchedAt === "string") cached = raw;
    } catch {}
  }
  if (cached && !refresh && Date.now() - Date.parse(cached.fetchedAt) < CACHE_TTL_MS) {
    return { catalog: cached.catalog, fetchedAt: cached.fetchedAt, cached: true };
  }
  try {
    const res = await fetchImpl(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15e3) });
    if (!res.ok) throw new Error(`Registry returned HTTP ${res.status}`);
    const data = (await res.json()) as RegistryCatalog;
    if (!data || !Array.isArray(data.agents)) throw new Error("Registry JSON is missing agents[]");
    const fetchedAt = new Date().toISOString();
    if (cacheFile) {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true, mode: 0o700 });
      const tmp = `${cacheFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ fetchedAt, catalog: data }), { mode: 0o600 });
      fs.renameSync(tmp, cacheFile);
    }
    return { catalog: data, fetchedAt, cached: false };
  } catch (e) {
    if (cached) return { catalog: cached.catalog, fetchedAt: cached.fetchedAt, cached: true };
    throw new Error(`Couldn't load the ACP Registry: ${(e as Error).message}`);
  }
}

function runProc(cmd: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal; output?: (t: string) => void } = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    opts.signal?.throwIfAborted();
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env || cleanEnv({ CI: "1", NO_COLOR: "1" }), stdio: ["ignore", "pipe", "pipe"] });
    const kill = () => {
      try { child.kill("SIGKILL"); } catch {}
    };
    opts.signal?.addEventListener("abort", kill, { once: true });
    let errTail = "";
    child.stdout?.on("data", (d) => opts.output?.(d.toString()));
    child.stderr?.on("data", (d) => {
      const s = d.toString();
      errTail = (errTail + s).slice(-2000);
      opts.output?.(s);
    });
    child.on("error", (e) => {
      opts.signal?.removeEventListener("abort", kill);
      reject(e);
    });
    child.on("close", (code) => {
      opts.signal?.removeEventListener("abort", kill);
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(cmd)} exited ${code ?? "aborted"}${errTail.trim() ? `: ${errTail.trim().split("\n").at(-1)}` : ""}`));
    });
  });
}

// Verify every extracted file and symlink stays inside `root` (blocks zip-slip and symlink traversal).
export function assertContainedTree(root: string): void {
  const realRoot = fs.realpathSync(root);
  const prefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const lstat = fs.lstatSync(full);
      if (lstat.isSymbolicLink()) {
        const link = fs.readlinkSync(full);
        const resolved = path.resolve(dir, link);
        if (resolved !== realRoot && !resolved.startsWith(prefix)) {
          throw new Error(`Archive contains a symlink escaping its install folder (${entry.name} -> ${link}).`);
        }
        if (fs.existsSync(full)) {
          const targetReal = fs.realpathSync(full);
          if (targetReal !== realRoot && !targetReal.startsWith(prefix)) {
            throw new Error(`Archive contains a symlink escaping its install folder (${entry.name}).`);
          }
        }
      } else if (lstat.isDirectory()) {
        walk(full);
      }
    }
  };
  walk(realRoot);
}

async function listArchiveEntries(archiveFile: string, archiveUrl: string, signal?: AbortSignal): Promise<string[]> {
  const lower = archiveUrl.toLowerCase();
  const cmd = lower.endsWith(".zip") ? "unzip" : "tar";
  const args = lower.endsWith(".zip") ? ["-Z1", archiveFile] : ["-tf", archiveFile];
  let out = "";
  await runProc(cmd, args, { signal, output: (t) => (out += t) });
  return out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

export function assertSafeArchivePaths(entries: string[]): void {
  for (const raw of entries) {
    const normalized = raw.replace(/\\/g, "/");
    if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
      throw new Error(`Archive contains an absolute path entry: ${raw}`);
    }
    const parts = normalized.split("/");
    if (parts.includes("..")) {
      throw new Error(`Archive contains a path traversal entry: ${raw}`);
    }
  }
}

async function extractArchive(archiveFile: string, archiveUrl: string, dest: string, signal?: AbortSignal, output?: (t: string) => void): Promise<void> {
  const entries = await listArchiveEntries(archiveFile, archiveUrl, signal);
  assertSafeArchivePaths(entries);
  const lower = archiveUrl.toLowerCase();
  fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
  if (lower.endsWith(".zip")) {
    await runProc("unzip", ["-oq", archiveFile, "-d", dest], { signal, output });
  } else if (lower.endsWith(".tar.bz2") || lower.endsWith(".tbz2")) {
    await runProc("tar", ["-xjf", archiveFile, "-C", dest], { signal, output });
  } else if (lower.endsWith(".tar.xz") || lower.endsWith(".txz")) {
    await runProc("tar", ["-xJf", archiveFile, "-C", dest], { signal, output });
  } else if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz") || lower.endsWith(".tar")) {
    await runProc("tar", ["-xf", archiveFile, "-C", dest], { signal, output });
  } else {
    throw new Error(`Unsupported archive format: ${archiveUrl}`);
  }
  assertContainedTree(dest);
}

function resolveBinInside(installDir: string, cmd: string): string {
  const realRoot = fs.realpathSync(installDir);
  const normalized = cmd.replace(/\\/g, "/").replace(/^\.\//, "");
  const candidate = path.resolve(realRoot, normalized);
  const prefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
  if (!candidate.startsWith(prefix)) throw new Error(`Binary path escapes install directory: ${cmd}`);
  if (!fs.existsSync(candidate)) throw new Error(`Expected binary not found after extract: ${cmd}`);
  const realBin = fs.realpathSync(candidate);
  if (!realBin.startsWith(prefix)) throw new Error(`Binary symlink escapes install directory: ${cmd}`);
  try { fs.chmodSync(realBin, 0o755); } catch {}
  return realBin;
}

function resolveInstalledNpmBin(prefixDir: string, packageSpec: string): string | null {
  // Extract package name without trailing @version (supports @scope/name@1.2.3 and name@1.2.3).
  const pkgName = packageSpec.startsWith("@")
    ? `@${packageSpec.slice(1).split("@")[0]}`
    : packageSpec.split("@")[0];
  const pkgJsonPath = path.join(prefixDir, "node_modules", ...pkgName.split("/"), "package.json");
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
    const binDir = path.join(prefixDir, "node_modules", ".bin");
    if (typeof pkg.bin === "string") {
      const name = pkgName.includes("/") ? pkgName.split("/")[1] : pkgName;
      const p = path.join(binDir, name);
      if (fs.existsSync(p)) return p;
    } else if (pkg.bin && typeof pkg.bin === "object") {
      const first = Object.keys(pkg.bin)[0];
      if (first) {
        const p = path.join(binDir, first);
        if (fs.existsSync(p)) return p;
      }
    }
  } catch {}
  try {
    const binDir = path.join(prefixDir, "node_modules", ".bin");
    const bins = fs.readdirSync(binDir).filter((f) => !f.startsWith("."));
    if (bins.length === 1) return path.join(binDir, bins[0]);
  } catch {}
  return null;
}

export interface InstalledAcpDist {
  dist: "binary" | "npx" | "uvx";
  command: string;
  args: string[];
  env: Record<string, string>;
}

export async function installRegistryAgent(
  agent: RegistryAgent,
  {
    root,
    platform = process.platform,
    arch = process.arch,
    allowLocal = !!process.env.AGENTBOOK_ACP_REGISTRY_URL,
    fetchImpl = fetch,
    signal,
    output = () => {},
  }: {
    root: string;
    platform?: NodeJS.Platform;
    arch?: string;
    allowLocal?: boolean;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    output?: (text: string) => void;
  },
): Promise<InstalledAcpDist> {
  const chosen = pickDistribution(agent, platform, arch);
  if (!chosen) throw new Error(`${agent.name} has no compatible distribution for ${platform}/${arch}.`);
  const safeId = agent.id.replace(/[^a-z0-9._-]+/gi, "-");
  const safeVer = (agent.version || "latest").replace(/[^a-z0-9._-]+/gi, "-");
  const agentRoot = path.join(root, safeId);
  fs.mkdirSync(agentRoot, { recursive: true, mode: 0o700 });

  if (chosen.dist === "binary") {
    const { target } = chosen;
    const url = checkDownloadUrl(target.archive, allowLocal);
    output(`Downloading ${agent.name} ${agent.version}...\n`);
    const res = await fetchImpl(url.href, { signal: signal || AbortSignal.timeout(120e3) });
    if (!res.ok) throw new Error(`Download failed (HTTP ${res.status}): ${url.href}`);
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength > MAX_ARCHIVE_BYTES) throw new Error(`Archive exceeds ${MAX_ARCHIVE_BYTES} bytes.`);
    const buf = Buffer.from(arrayBuf);
    if (target.sha256) {
      const actual = crypto.createHash("sha256").update(buf).digest("hex");
      if (actual.toLowerCase() !== target.sha256.toLowerCase()) {
        throw new Error(`SHA-256 mismatch for ${agent.name} archive (expected ${target.sha256.slice(0, 12)}…, got ${actual.slice(0, 12)}…).`);
      }
      output(`Verified SHA-256 (${actual.slice(0, 12)}…).\n`);
    }
    const ext = url.pathname.endsWith(".zip") ? ".zip" : url.pathname.endsWith(".tar.bz2") ? ".tar.bz2" : url.pathname.endsWith(".tar.xz") ? ".tar.xz" : ".tar.gz";
    const tmpArchive = path.join(os.tmpdir(), `agentbook-acp-${safeId}-${crypto.randomBytes(6).toString("hex")}${ext}`);
    const staging = path.join(agentRoot, `.staging-${crypto.randomBytes(4).toString("hex")}`);
    const finalDir = path.join(agentRoot, safeVer);
    try {
      fs.writeFileSync(tmpArchive, buf, { mode: 0o600 });
      output(`Extracting ${agent.name}...\n`);
      await extractArchive(tmpArchive, url.pathname, staging, signal, output);
      fs.rmSync(finalDir, { recursive: true, force: true });
      fs.renameSync(staging, finalDir);
      const command = resolveBinInside(finalDir, target.cmd);
      return { dist: "binary", command, args: target.args || [], env: target.env || {} };
    } catch (e) {
      fs.rmSync(staging, { recursive: true, force: true });
      throw e;
    } finally {
      fs.rmSync(tmpArchive, { force: true });
    }
  }

  if (chosen.dist === "npx") {
    const npm = onPath("npm");
    const npx = onPath("npx");
    if (!npm && !npx) throw new Error("npm/npx is required on this machine to install this ACP agent.");
    const prefixDir = path.join(agentRoot, "node");
    if (npm) {
      fs.mkdirSync(prefixDir, { recursive: true, mode: 0o700 });
      output(`Installing ${chosen.pkg.package} into ${prefixDir}...\n`);
      await runProc(npm, ["install", "--prefix", prefixDir, "--no-audit", "--no-fund", chosen.pkg.package], { cwd: prefixDir, signal, output });
      const bin = resolveInstalledNpmBin(prefixDir, chosen.pkg.package);
      if (bin) return { dist: "npx", command: bin, args: chosen.pkg.args || [], env: chosen.pkg.env || {} };
    }
    return { dist: "npx", command: npx || "npx", args: ["--yes", "--package", chosen.pkg.package, ...(chosen.pkg.args || [])], env: chosen.pkg.env || {} };
  }

  // uvx distribution
  const uvx = onPath("uvx");
  if (!uvx) throw new Error("uv (uvx) is required on this machine to run this ACP agent. Install uv from https://docs.astral.sh/uv/.");
  output(`Configured ${chosen.pkg.package} via uvx.\n`);
  return { dist: "uvx", command: uvx, args: [chosen.pkg.package, ...(chosen.pkg.args || [])], env: chosen.pkg.env || {} };
}

export async function fetchRegistryIcon(iconUrl: string | undefined, { allowLocal = !!process.env.AGENTBOOK_ACP_REGISTRY_URL, fetchImpl = fetch } = {}): Promise<{ buf: Buffer; type: string } | null> {
  if (!iconUrl) return null;
  try {
    const u = new URL(iconUrl);
    const trusted = (u.protocol === "https:" && u.hostname === "cdn.agentclientprotocol.com") || (allowLocal && u.protocol === "http:" && isLocalUrl(u));
    if (!trusted) return null;
    const res = await fetchImpl(u.href, { signal: AbortSignal.timeout(8e3) });
    if (!res.ok) return null;
    const raw = Buffer.from(await res.arrayBuffer());
    if (!raw.length || raw.length > MAX_ICON_BYTES) return null;
    const ct = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const type = ct.startsWith("image/") ? ct : iconUrl.endsWith(".svg") ? "image/svg+xml" : iconUrl.endsWith(".png") ? "image/png" : "image/svg+xml";
    return { buf: raw, type };
  } catch {
    return null;
  }
}
