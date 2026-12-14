// Hermes's own files, as its agent's workspace (its profile's Files tab): who it is (SOUL.md), what it remembers
// (memories/: MEMORY.md, USER.md) and the skills it has (skills/), in its home (~/.hermes, or a profile's folder),
// read here, as Hermes runs on this machine. Only those: the rest of its home is its databases, logs, caches and keys
// (.env, auth.json, config.yaml). A link in them is followed only to somewhere else among those.

import fs from "node:fs";
import path from "node:path";
import type { RuntimeFile } from "../runtime.ts";

const SHOWN = ["SOUL.md", "memories", "skills"];
const MAX_FILES = 5000;
const MAX_DIRS = 500;
const MAX_TEXT = 256 << 10; // bytes
const MAX_PICTURE = 8 << 20;
const PICTURE = /\.(png|jpe?g|gif|webp|ico|avif)$/i;

const refused = (status: number, message: string) => Object.assign(new Error(message), { status });
const iso = (ms: number) => new Date(ms).toISOString();
const realOr = (p: string) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
};

export function hermesWorkspace({ agent, home }: { agent: string; home: () => string }) {
  // Where a path in what it shows really is (a path from the page is a full one, else one from its home), or null.
  function shown(asked: string): { full: string; real: string } | null {
    const root = home();
    const rel = path.isAbsolute(asked) ? path.relative(root, asked) : path.normalize(asked);
    const parts = rel.split(/[\\/]/).filter((p) => p && p !== ".");
    if (!parts.length || parts.some((p) => p === ".." || p.startsWith(".")) || !SHOWN.includes(parts[0])) return null;
    const full = path.join(root, ...parts);
    const real = realOr(full);
    return real && within(real) ? { full, real } : null;
  }
  function within(real: string) {
    const root = realOr(home());
    if (!root) return false;
    const rel = path.relative(root, real);
    return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel) && SHOWN.includes(rel.split(path.sep)[0]);
  }

  // When it last changed who it is or what it remembers, or learned a skill: what its profile reads again on.
  function of(id: string) {
    if (id !== agent) return null;
    const root = home();
    let at = 0;
    for (const p of [path.join(root, "SOUL.md"), path.join(root, "memories"), path.join(root, "skills")]) {
      try {
        at = Math.max(at, fs.statSync(p).mtimeMs);
      } catch {}
    }
    try {
      for (const f of fs.readdirSync(path.join(root, "memories"))) at = Math.max(at, fs.statSync(path.join(root, "memories", f)).mtimeMs);
    } catch {}
    return at ? { at: iso(at) } : null;
  }

  // What's in it, or in one of its folders (`dir`, from its home), every folder down.
  async function list(id: string, dir = ""): Promise<Record<string, unknown> | null> {
    if (id !== agent) return null;
    const root = home();
    if (!fs.existsSync(root)) return null;
    const from = dir ? shown(dir) : { full: root, real: root };
    if (!from || !fs.statSync(from.real).isDirectory()) throw refused(404, `There's no ${dir} in ${root}.`);
    const files = [];
    const dirs = [];
    let more = false;
    for (const queue = [from.full]; queue.length; ) {
      const d = queue.shift();
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(d, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        if (e.name.startsWith(".") || (d === root && !SHOWN.includes(e.name))) continue;
        const full = path.join(d, e.name);
        const real = realOr(full);
        if (!real || !within(real)) continue;
        const st = fs.statSync(real);
        const rel = path.relative(root, full).split(path.sep).join("/");
        if (st.isDirectory()) {
          const opens = dirs.length < MAX_DIRS;
          dirs.push({ path: rel, modified: iso(st.mtimeMs), listed: opens });
          if (opens) queue.push(full);
        } else if (!st.isFile()) continue;
        else if (files.length < MAX_FILES) files.push({ path: rel, size: st.size, modified: iso(st.mtimeMs) });
        else more = true;
      }
    }
    return { root, files, dirs, more, core: false, ...(dir ? { dir } : {}) };
  }

  // One of its files (or folders).
  async function read(id: string, asked: string): Promise<RuntimeFile> {
    if (id !== agent) throw refused(404, "No such agent");
    const root = home();
    const p = shown(asked.replace(/\/+$/, ""));
    if (!p) throw refused(404, `There's no ${asked} in ${root}: agentbook shows only Hermes's SOUL.md, memories and skills.`);
    const st = fs.statSync(p.real);
    const head = { root, path: p.full, name: path.basename(p.full), size: st.size, modified: iso(st.mtimeMs) };
    if (st.isDirectory()) {
      const entries = fs
        .readdirSync(p.real, { withFileTypes: true })
        .filter((e) => !e.name.startsWith("."))
        .map((e) => ({ name: e.name, dir: e.isDirectory() || (e.isSymbolicLink() && !!realOr(path.join(p.real, e.name)) && fs.statSync(path.join(p.real, e.name)).isDirectory()) }));
      return { ...head, entries };
    }
    if (PICTURE.test(p.full)) {
      if (st.size > MAX_PICTURE) throw refused(413, `${asked} is too big to show here.`);
      return { ...head, bytes: fs.readFileSync(p.real) };
    }
    if (st.size > MAX_TEXT) throw refused(413, `${asked} is too big to open here (${Math.ceil(st.size / 1024)} KB): it opens files up to 256 KB.`);
    const buf = fs.readFileSync(p.real);
    return buf.includes(0) ? head : { ...head, text: buf.toString("utf8") };
  }

  return { of, list, read };
}
