// Read only Git objects from one tree. No external diff, repository hooks,
// worktree symlinks or user-provided revision/path expressions.
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { isAbsolute } from "node:path";
import { inRepo } from "../../lib/common.ts";
import { sha256 } from "../../shared/hash.ts";
import type { Pipeline, PipelineCard, PipelineCatalog } from "../../shared/pipelines.ts";
import { cardOf, factory } from "./factory.ts";
import { repoKey } from "../../shared/repos.ts";

const exec = promisify(execFile);
const MAX_FACTORIES = 40;
const MAX_FILES = 160;
const MAX_FILE = 64 * 1024;
const MAX_FACTORY = 256 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });
const valid = (s: string) => !!s && s.length <= 1200 && !/[\0-\x1f\\]/.test(s) && s.split("/").every((part) => !!part && part !== "." && part !== "..");

const flags = ["--no-pager", "--literal-pathspecs", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];
function options(root: string, env: Record<string, string> = {}) {
  if (!isAbsolute(root)) throw Error("Choose a Git checkout.");
  return {
    cwd: root, timeout: 10000,
    env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", ...env },
  };
}

export async function git(root: string, args: string[], { maxBuffer = 64 * 1024, input, env }: { maxBuffer?: number; input?: string; env?: Record<string, string> } = {}) {
  if (!inRepo(root)) throw Error("Not a Git checkout.");
  const run = exec("git", [...flags, ...args], { ...options(root, env), encoding: "buffer", maxBuffer });
  // It can be done before it has read all of it.
  run.child.stdin.on("error", () => {});
  run.child.stdin.end(input);
  return (await run).stdout;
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

// The commit a checkout has now.
export async function newest(root: string) {
  try {
    const revision = (await git(root, ["rev-parse", "--verify", "HEAD^{commit}"])).toString().trim();
    if (/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(revision)) return revision;
  } catch {}
  throw Error("No Git commit in the workspace folder.");
}

// `expected`: the commit it still has to have. `at`: another one to read, that no branch has yet (save.ts).
export async function checkout(root: string, expected?: string, at?: string) {
  const revision = at || await newest(root);
  let tree: Buffer;
  if (expected && expected !== revision) throw Error("The checkout changed. Refresh and review the new commit.");
  try {
    tree = await git(root, ["ls-tree", "-rz", revision, "--", "."], { maxBuffer: 32 * 1024 * 1024 });
  } catch {
    throw Error("Couldn't list the Git tree within 10 seconds and 32 MB.");
  }
  const [url, ref] = await Promise.all([
    ["config", "--local", "--no-includes", "--get", "remote.origin.url"], ["symbolic-ref", "-q", "HEAD"],
  ].map((args) => git(root, args).then((s) => s.toString().trim(), () => "")));
  const origin = repoKey(url);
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

  // A definition, and the files it was read from, by their paths in its folder. `paths`: those in the folders it can have.
  async function open(path: string, readBlob: ReadBlob) {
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
    p.digest = sha256(JSON.stringify([...seen].sort(([a], [b]) => a < b ? -1 : 1)));
    if (p.repositories.length === 1 && (!origin || origin !== repoKey(p.repositories[0]))) p.needs.push("Matching Git origin");
    if (Buffer.byteLength(JSON.stringify(p)) > MAX_FACTORY * 2) throw Error(`${path} · The pipeline is over 512 KB.`);
    return { definition: p, paths, files: Object.fromEntries(seen) };
  }
  // `more`: what else its card says of one.
  async function catalog(readBlob: ReadBlob, more?: (p: Pipeline) => Partial<PipelineCard>): Promise<PipelineCatalog> {
    const pipelines = [];
    for (const path of manifests.slice(0, MAX_FACTORIES)) {
      try {
        const { definition } = await open(path, readBlob);
        const p = cardOf(definition);
        pipelines.push({ ...p, name: p.name.slice(0, 160), description: p.description?.slice(0, 300), ...more?.(definition) });
      } catch (e) {
        pipelines.push({ path, revision, name: path, workers: 0, stages: 0, gates: 0, problems: [e.message.slice(0, 300)], needs: [] });
      }
    }
    return { revision, pipelines, more: manifests.length > MAX_FACTORIES };
  }
  return {
    revision,
    // Where a commit made here goes: none while no branch is checked out.
    branch: ref.replace(/^refs\/heads\//, ""),
    // Its GitHub repository, as its origin writes it: a workflow made here is for that one.
    repository: origin?.startsWith("github.com/") ? url.match(/([^/:]+\/[^/]+?)(?:\.git)?\/*$/)?.[1] : undefined,
    has: (path: string) => manifests.includes(path),
    // Whether anything of that commit is at a path, or in it.
    taken: (at: string) => [...objects.keys()].some((name) => name === at || name.startsWith(at + "/")),
    open: (path: string) => withBlobs(root, (read) => open(path, read)),
    definition: (path: string) => withBlobs(root, async (read) => (await open(path, read)).definition),
    catalog: (more?: Parameters<typeof catalog>[1]) => withBlobs(root, (read) => catalog(read, more)),
  };
}
