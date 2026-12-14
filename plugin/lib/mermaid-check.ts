// Whether Mermaid can parse a diagram, asked of Mermaid itself, the version the page draws with (mermaid-engine.ts).
// It runs in a worker thread, as it holds some 50 MB once loaded: the worker starts at the first diagram, and stops once
// it has had none for a minute. In the one-file build it's carried inside (AGENTBOOK_MERMAID, from build.ts), and
// written out to agentbook's folder the first time it's needed, once per build. When it can't be asked (it doesn't
// start, or takes too long), the answer is that it can't tell, never that a diagram is wrong.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { HOME } from "../shared/home.ts";
import { MERMAID_TIPS, mermaidInArgs, mermaidWhy } from "../shared/mermaid.ts";

declare const AGENTBOOK_MERMAID: string | undefined;

const IDLE_MS = 60e3;
// The first answer waits for Mermaid to load, about half a second.
const WAIT_MS = 10e3;
// An engine an older build wrote out, left a day in case a process of that build still starts one.
const STALE_MS = 24 * 3600e3;

// Where the engine is: from the source, its own file; in the one-file build, the file it's written out to.
function engine(): URL {
  if (typeof AGENTBOOK_MERMAID === "undefined") return new URL("./mermaid-engine.ts", import.meta.url);
  const dir = path.join(HOME, "cli");
  const name = `mermaid-${crypto.createHash("sha256").update(AGENTBOOK_MERMAID).digest("hex").slice(0, 12)}.mjs`;
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (/^mermaid-[0-9a-f]{12}\.mjs$/.test(f) && Date.now() - fs.statSync(p).mtimeMs > STALE_MS) fs.rmSync(p, { force: true });
    }
    const tmp = `${file}.${process.pid}`;
    fs.writeFileSync(tmp, zlib.gunzipSync(Buffer.from(AGENTBOOK_MERMAID, "base64")));
    fs.renameSync(tmp, file);
  }
  return pathToFileURL(file);
}

let worker: Worker | null = null;
let idle: NodeJS.Timeout | null = null;
let asked = 0;
const waiting = new Map<number, (error: string | null) => void>();

function started(): Worker | null {
  if (worker) return worker;
  try {
    worker = new Worker(engine());
  } catch {
    return null;
  }
  const w = worker;
  w.on("message", ({ id, error }: { id: number; error: string | null }) => {
    waiting.get(id)?.(error);
    waiting.delete(id);
    quiet();
  });
  const gone = () => {
    if (worker !== w) return;
    worker = null;
    for (const done of waiting.values()) done(null);
    waiting.clear();
  };
  w.on("error", gone);
  w.on("exit", gone);
  return w;
}

// Nothing waiting: the worker doesn't keep the process going, and stops after a minute.
function quiet() {
  if (waiting.size || !worker) return;
  worker.unref();
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => {
    const w = worker;
    worker = null;
    void w?.terminate();
  }, IDLE_MS);
  idle.unref();
}

// Mermaid's error for a diagram's source, or null when it parses (or when Mermaid can't be asked).
export function mermaidError(src: string): Promise<string | null> {
  const w = started();
  if (!w) return Promise.resolve(null);
  if (idle) clearTimeout(idle);
  idle = null;
  w.ref();
  const id = ++asked;
  return new Promise((resolve) => {
    const late = setTimeout(() => {
      waiting.delete(id);
      resolve(null);
      quiet();
    }, WAIT_MS);
    waiting.set(id, (error) => {
      clearTimeout(late);
      resolve(error);
    });
    w.postMessage({ id, src });
  });
}

// What an agent hears when what it sent a tool holds a diagram Mermaid can't parse (cli/mcp.ts): the first one,
// where it is, and Mermaid's error. Null when there's none.
export async function mermaidRefusal(args: unknown): Promise<string | null> {
  for (const d of mermaidInArgs(args)) {
    const error = await mermaidError(d.src);
    if (error) return `Mermaid can't parse the diagram in ${d.at}${d.offset ? ` (its block at line ${d.line})` : ""}, so it would show as an error, not a diagram. ${mermaidWhy(error, d.offset, d.at)}. ${MERMAID_TIPS}`;
  }
  return null;
}
