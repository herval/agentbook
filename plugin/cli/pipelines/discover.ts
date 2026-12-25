// Read only Git objects from one tree. No checkout, external diff, repository
// hooks, worktree symlinks or user-provided revision/path expressions.
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { isAbsolute } from "node:path";
import { inRepo } from "../../lib/common.ts";
import type { Pipeline, PipelineCatalog } from "../../shared/pipelines.ts";
import { cardOf, factory } from "./factory.ts";
import { repoKey } from "../../shared/repos.ts";

const exec = promisify(execFile);
const MAX_FACTORIES = 40;
const MAX_FILES = 160;
const MAX_FILE = 64 * 1024;
const MAX_FACTORY = 256 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });
const valid = (s: string) => !!s && s.length <= 1200 && !/[\0-\x1f\\]/.test(s) && s.split("/").every((part) => !!part && part !== "." && part !== "..");

const flags = ["--no-pager", "-c", "core.fsmonitor=false"];
function options(root: string) {
  if (!isAbsolute(root)) throw Error("Choose a Git checkout.");
  return {
    cwd: root, timeout: 10000,
    env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  };
}

async function git(root: string, args: string[], maxBuffer: number) {
  if (!inRepo(root)) throw Error("Not a Git checkout.");
  const { stdout } = await exec("git", [...flags, ...args], { ...options(root), encoding: "buffer", maxBuffer });
  return stdout;
}

type ReadBlob = (oid: string) => Promise<Buffer>;

// One batch per request. The parser asks for one object at a time, by
// ls-tree ID, so a reply can never contain part of another file.
async function withBlobs<T>(root: string, use: (read: ReadBlob) => Promise<T>) {
  function open() {
    const child = spawn("git", [...flags, "cat-file", "--batch"], { ...options(root), stdio: ["pipe", "pipe", "ignore"] });
    child.on("error", () => child.stdout.destroy());
    child.stdin.on("error", () => child.stdout.destroy());
    return { child, chunks: child.stdout[Symbol.asyncIterator]() };
  }
  let batch: ReturnType<typeof open> | undefined;
  const deadline = Date.now() + 10000;
  async function read(oid: string) {
    if (Date.now() >= deadline) throw Error("Git read timed out.");
    const { child, chunks } = batch ??= open();
    try {
      child.stdin.write(oid + "\n");
      let data = Buffer.alloc(0);
      while (data.length <= MAX_FILE + 128) {
        const chunk = await chunks.next();
        if (chunk.done) break;
        data = Buffer.concat([data, chunk.value]);
        const nl = data.indexOf(10);
        if (nl < 0 && data.length < 128) continue;
        if (nl < 0 || nl >= 128) break;
        const [id, type, size] = data.toString("ascii", 0, nl).split(" ");
        if (id !== oid || type !== "blob" || !/^\d+$/.test(size) || Number(size) > MAX_FILE) break;
        const end = nl + 1 + Number(size);
        if (data.length <= end) continue;
        if (data.length === end + 1 && data[end] === 10) return data.subarray(nl + 1, end);
        break;
      }
      throw Error("Invalid or oversized Git blob.");
    } catch (e) {
      // Never drain a huge blob or let an incomplete reply leak into the
      // next factory. The next read gets a new stream.
      child.kill();
      batch = undefined;
      throw e;
    }
  }
  try {
    return await use(read);
  } finally {
    batch?.child.stdin.end();
  }
}

export async function checkout(root: string, expected?: string) {
  let revision: string;
  let tree: Buffer;
  try {
    revision = (await git(root, ["rev-parse", "--verify", "HEAD^{commit}"], 1024)).toString().trim();
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(revision)) throw Error();
  } catch {
    throw Error("No Git commit in the workspace folder.");
  }
  if (expected && expected !== revision) throw Error("The checkout changed. Refresh and review the new commit.");
  try {
    tree = await git(root, ["ls-tree", "-rz", revision, "--", "."], 32 * 1024 * 1024);
  } catch {
    throw Error("Couldn't list the Git tree within 10 seconds and 32 MB.");
  }
  const origin = await git(root, ["config", "--local", "--no-includes", "--get", "remote.origin.url"], 4096)
    .then((s) => repoKey(s.toString().trim()), () => null);
  const objects = new Map<string, string>();
  const manifests: string[] = [];
  for (const row of tree.toString().split("\0")) {
    const m = /^(\d+) (?:blob|commit) ([0-9a-f]+)\t(.+)$/.exec(row);
    if (!m || m[3].includes("\ufffd") || !valid(m[3])) continue;
    objects.set(m[3], /^100(644|755)$/.test(m[1]) ? m[2] : "");
    if (/(^|\/)factory\.yaml$/.test(m[3])) manifests.push(m[3]);
  }
  const priority = (s: string) => s === "factory.yaml" || s.startsWith(".agents/pipelines/") ? 0 : 1;
  manifests.sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));

  async function definition(path: string, readBlob: ReadBlob): Promise<Pipeline> {
    if (!manifests.includes(path)) throw Error("No factory at the selected path.");
    const prefix = path.slice(0, -"factory.yaml".length);
    const paths: string[] = [];
    for (const name of objects.keys()) {
      if (name.startsWith(prefix) && /^(?:imports|automations|workers|runners|scorers|routers|webhooks|benchmarks|skills)\//.test(name.slice(prefix.length))) paths.push(name.slice(prefix.length));
    }
    if (paths.length > MAX_FILES) throw Error("More than 160 files in factory folders.");
    let bytes = 0;
    const seen = new Map<string, string>();
    async function read(file: string) {
      if (!valid(file)) throw Error(`${file} · Expected a relative path inside the factory.`);
      const oid = objects.get(prefix + file);
      if (oid == null) throw Error(`${file} · Missing file.`);
      if (!oid) throw Error(`${file} · Expected a regular file.`);
      if (seen.has(file)) return seen.get(file)!;
      if (seen.size >= MAX_FILES || bytes >= MAX_FACTORY) throw Error(`${file} · Factory exceeds 160 files or 256 KB.`);
      let b: Buffer;
      try {
        b = await readBlob(oid);
      } catch {
        throw Error(`${file} · Couldn't read a Git file up to 64 KB.`);
      }
      bytes += b.length;
      if (bytes > MAX_FACTORY) throw Error(`${file} · Factory exceeds 256 KB.`);
      let contents: string;
      try {
        contents = decoder.decode(b);
        if (contents.includes("\0")) throw Error();
      } catch {
        throw Error(`${file} · Expected UTF-8 text.`);
      }
      seen.set(file, contents);
      return contents;
    }
    const p = await factory(path, revision, { paths, read });
    if (p.repositories.length === 1 && (!origin || origin !== repoKey(p.repositories[0]))) p.needs.push("Matching Git origin");
    if (Buffer.byteLength(JSON.stringify(p)) > MAX_FACTORY * 2) throw Error(`${path} · Workflow exceeds 512 KB.`);
    return p;
  }
  async function catalog(readBlob: ReadBlob): Promise<PipelineCatalog> {
    const pipelines = [];
    for (const path of manifests.slice(0, MAX_FACTORIES)) {
      try {
        const p = cardOf(await definition(path, readBlob));
        pipelines.push({ ...p, name: p.name.slice(0, 160), description: p.description?.slice(0, 300) });
      } catch (e) {
        pipelines.push({ path, revision, name: path, workers: 0, stages: 0, gates: 0, problems: [e.message.slice(0, 300)], needs: [] });
      }
    }
    return { revision, pipelines, more: manifests.length > MAX_FACTORIES };
  }
  return {
    revision,
    definition: (path: string) => withBlobs(root, (read) => definition(path, read)),
    catalog: () => withBlobs(root, catalog),
  };
}
