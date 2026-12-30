// Read only Git objects from one tree. No external diff, repository hooks,
// worktree symlinks or user-provided revision/path expressions.
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { isAbsolute } from "node:path";
import { inRepo } from "../../lib/common.ts";
import { sha256 } from "../../shared/hash.ts";
import type { FoundPipeline, PipelineCatalog } from "../../shared/pipelines.ts";
import type { PipelineOrigin } from "../../shared/saved-pipelines.ts";
import { cardOf, factory } from "./factory.ts";
import { repoKey } from "../../shared/repos.ts";

const exec = promisify(execFile);
const MAX_FACTORIES = 40;
const MAX_FILES = 160;
const MAX_FILE = 64 * 1024;
const MAX_FACTORY = 256 * 1024;
// How long to look for the commit that changed a pipeline last.
const LOG_MS = 5000;
// The folders a factory can have beside its factory.yaml.
const FOLDERS = ["imports", "automations", "workers", "runners", "scorers", "routers", "webhooks", "benchmarks", "skills"];
const INSIDE = new RegExp(`^(?:${FOLDERS.join("|")})/`);
const decoder = new TextDecoder("utf-8", { fatal: true });
const valid = (s: string) => !!s && s.length <= 1200 && !/[\0-\x1f\\]/.test(s) && s.split("/").every((part) => !!part && part !== "." && part !== "..");

const flags = ["--no-pager", "--literal-pathspecs", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];
function options(root: string) {
  if (!isAbsolute(root)) throw Error("Choose a Git checkout.");
  return {
    cwd: root, timeout: 10000,
    env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  };
}

async function git(root: string, args: string[], { maxBuffer = 64 * 1024, timeout = 10000 } = {}) {
  if (!inRepo(root)) throw Error("Not a Git checkout.");
  return (await exec("git", [...flags, ...args], { ...options(root), timeout, encoding: "buffer", maxBuffer })).stdout;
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
async function newest(root: string) {
  try {
    const revision = (await git(root, ["rev-parse", "--verify", "HEAD^{commit}"])).toString().trim();
    if (/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(revision)) return revision;
  } catch {}
  throw Error("No Git commit in the workspace folder.");
}

// `expected`: the commit it still has to have.
export async function checkout(root: string, expected?: string) {
  const revision = await newest(root);
  let tree: Buffer;
  if (expected && expected !== revision) throw Error("The checkout changed. Refresh and review the new commit.");
  try {
    tree = await git(root, ["ls-tree", "-rz", revision, "--", "."], { maxBuffer: 32 * 1024 * 1024 });
  } catch {
    throw Error("Couldn't list the Git tree within 10 seconds and 32 MB.");
  }
  const [url, ref, shallow] = await Promise.all([
    ["config", "--local", "--no-includes", "--get", "remote.origin.url"], ["symbolic-ref", "-q", "HEAD"], ["rev-parse", "--is-shallow-repository"],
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

  // A definition, as its files have it.
  async function open(path: string, readBlob: ReadBlob) {
    if (!manifests.includes(path)) throw Error("No factory at the selected path.");
    const prefix = path.slice(0, -"factory.yaml".length);
    const paths = [...objects.keys()].filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length)).filter((name) => INSIDE.test(name));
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
    const digest = sha256(JSON.stringify([...seen].sort(([a], [b]) => a < b ? -1 : 1)));
    if (p.repositories.length === 1 && (!origin || origin !== repoKey(p.repositories[0]))) p.needs.push("Matching Git origin");
    if (Buffer.byteLength(JSON.stringify(p)) > MAX_FACTORY * 2) throw Error(`${path} · The pipeline is over 512 KB.`);
    return { ...p, digest };
  }
  const branch = ref.replace(/^refs\/heads\//, "");
  // The last commit that changed a factory's folder: which version of the pipeline this is, and since when. Git can't say
  // (`about`) where the history is too long to go through soon, or a clone hasn't all of it: that's the checkout's own
  // commit then, or the oldest a shallow clone has, whose subject is about something else.
  async function last(path: string): Promise<(Omit<PipelineOrigin, "digest"> & { about?: true }) | undefined> {
    const folder = path.slice(0, -"/factory.yaml".length);
    const log = async (...of: string[]) => (await git(root, ["log", "-1", "--format=%H%x00%cI%x00%P%x00%s", revision, ...of], { timeout: LOG_MS })).toString().trimEnd().split("\0");
    const said = await log("--", ...(folder ? [folder] : ["factory.yaml", ...FOLDERS])).catch(() => null);
    const [commit, at, parents, subject] = said || await log();
    const about = !said || (shallow === "true" && !parents);
    return at ? { commit, at: new Date(at).toISOString(), ...(about ? { about: true } : subject ? { subject: subject.slice(0, 200) } : {}), ...(branch ? { branch } : {}) } : undefined;
  }
  async function catalog(readBlob: ReadBlob): Promise<PipelineCatalog> {
    const pipelines: FoundPipeline[] = [];
    for (const path of manifests.slice(0, MAX_FACTORIES)) {
      try {
        const p = await open(path, readBlob);
        pipelines.push({ ...cardOf(p), digest: p.digest, name: p.name.slice(0, 160), description: p.description?.slice(0, 300) });
      } catch (e) {
        pipelines.push({ path, name: path, stages: 0, problems: [e.message.slice(0, 300)], needs: [] });
      }
    }
    const since = await Promise.all(pipelines.map((p) => last(p.path).catch(() => undefined)));
    return { revision, branch, pipelines: pipelines.map((p, i) => ({ ...p, ...since[i] })), more: manifests.length > MAX_FACTORIES };
  }
  return {
    catalog: () => withBlobs(root, catalog),
    // One to import, and which version of the pipeline that is.
    async read(path: string) {
      const definition = await withBlobs(root, (blob) => open(path, blob));
      const from = await last(path).catch(() => undefined);
      return { definition, ...(from ? { from: { ...from, digest: definition.digest } } : {}) };
    },
  };
}
