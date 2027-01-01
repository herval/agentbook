#!/usr/bin/env node
// agentbook as one file: esbuild bundles agentbook-cli, its hooks, its MCP server, the page's server and the page
// itself into plugin/agentbook.mjs, which runs on Node with nothing installed (plugin/main.ts says which part runs).
// The page (web/) is built first and carried inside it (server/web-assets.ts).
//
//   node build.ts [--out FILE] [--minify]
//   node build.ts --cli-archive FILE
//
// By itself it makes dist/plugin/: the plugin folder with agentbook.mjs in it, which runs anywhere Node does
// (`node dist/plugin/agentbook.mjs webui`). Never into this checkout's plugin/: the launchers there (cli/main.mjs,
// hooks/hook.mjs, mcp/server.mjs) run agentbook.mjs when it's beside them, and would run it instead of the code you edit.
// --out FILE builds just the file (a plugin copy). --web DIR builds only the page, into DIR, for a server that can't
// build it itself (bin/agentbook-server, under Node's permission model: AGENTBOOK_WEB_DIR).
// From the source, nothing needs this: Node runs the .ts files as they are, and the server builds the page itself.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { buildWeb } from "./server/web-assets.ts";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(ROOT, "dist", "plugin");
// yaml's Node entry uses CommonJS to load the built-in process and buffer modules.
const REQUIRE = 'import { createRequire as bundleRequire } from "node:module"; const require = bundleRequire(import.meta.url);';

// A cloud machine receives the source plugin without node_modules. Compile
// the readers in a temporary copy. Never write generated code into the
// checkout that is serving the page or replace its CLI launchers.
export async function buildCliArchive(out: string) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-archive-"));
  try {
    const plugin = path.join(ROOT, "plugin");
    const readers = ["cli/pipelines/schema.ts", "cli/runtimes/hermes/settings.ts"];
    fs.cpSync(plugin, path.join(tmp, "plugin"), {
      recursive: true, verbatimSymlinks: true,
      filter: (p) => ![".DS_Store", "node_modules"].includes(path.basename(p)),
    });
    if (!fs.existsSync(path.join(plugin, "agentbook.mjs"))) {
      const esbuild = await import("esbuild");
      await esbuild.build({
        entryPoints: readers.map((reader) => path.join(plugin, reader)), outbase: plugin,
        outdir: path.join(tmp, "plugin"), outExtension: { ".js": ".ts" },
        platform: "node", format: "esm", target: "node22", bundle: true, minify: true, banner: { js: REQUIRE },
      });
    }
    execFileSync("tar", [
      "-czf", path.resolve(out), "--exclude", ".DS_Store", "--exclude", "node_modules",
      ".claude-plugin", "bin/agentbook-cli", "package.json", "-C", tmp, "plugin",
    ], { cwd: ROOT });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Build it into `out`. -> its size in bytes.
export async function buildBundle({ out = path.join(ROOT, "plugin", "agentbook.mjs"), minify = false }: { out?: string; minify?: boolean } = {}): Promise<number> {
  const esbuild = await import("esbuild");
  const web = await buildWeb();
  // Mermaid's parser for Node (plugin/lib/mermaid-engine.ts, which a worker runs), built on its own and carried
  // gzipped: as large as all the rest, and only a diagram to check needs it (plugin/lib/mermaid-check.ts writes it
  // out then).
  const engine = await esbuild.build({ absWorkingDir: ROOT, entryPoints: [path.join(ROOT, "plugin", "lib", "mermaid-engine.ts")], bundle: true, platform: "node", format: "esm", target: "node22", minify: true, write: false, legalComments: "none", logLevel: "warning" });
  const define: Record<string, string> = {
    AGENTBOOK_MERMAID: JSON.stringify(zlib.gzipSync(engine.outputFiles[0].contents, { level: 9 }).toString("base64")),
    AGENTBOOK_BUNDLE: "true",
    // Its text and WebAssembly gzipped (a third of the size: Mermaid alone is 5.5 MB of code), as the server sends its text
    // anyway; fonts and pictures, already compressed, as they are.
    AGENTBOOK_WEB: JSON.stringify(Object.fromEntries([...web].map(([k, v]) => [k, /^(text\/|application\/(json|manifest|wasm))/.test(v.type) ? { type: v.type, gz: zlib.gzipSync(v.body, { level: 9 }).toString("base64") } : { type: v.type, b64: v.body.toString("base64") }]))),
  };
  const r = await esbuild.build({
    absWorkingDir: ROOT,
    entryPoints: [path.join(ROOT, "entry.ts")],
    outfile: out,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    // Keep identifiers and line breaks for stack traces in a default build.
    // Drop indentation so the bundled YAML and JSON Schema readers fit.
    minify,
    minifyWhitespace: true,
    lineLimit: minify ? 0 : 160,
    define,
    banner: { js: "#!/usr/bin/env node\n// agentbook, built by build.ts: the source is at https://github.com/herval/agentbook.\n" + REQUIRE },
    legalComments: "none",
    // iroh is native, and loaded only where it's installed (plugin/shared/iroh.ts): a bundle without it links machines
    // over HTTP.
    external: ["@number0/iroh"],
    metafile: true,
    logLevel: "warning",
  });
  return Object.values(r.metafile.outputs)[0].bytes;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const archive = args.indexOf("--cli-archive");
  if (archive >= 0) {
    await buildCliArchive(args[archive + 1]);
    process.exit(0);
  }
  const web = args.indexOf("--web");
  if (web >= 0) {
    await buildWeb({ dir: path.resolve(args[web + 1]) });
    process.exit(0);
  }
  const at = args.indexOf("--out");
  let out = at >= 0 ? path.resolve(args[at + 1]) : null;
  if (!out) {
    fs.rmSync(DIST, { recursive: true, force: true });
    fs.cpSync(path.join(ROOT, "plugin"), DIST, { recursive: true, filter: (p) => path.basename(p) !== "agentbook.mjs" });
    out = path.join(DIST, "agentbook.mjs");
  }
  const t = Date.now();
  const bytes = await buildBundle({ out, minify: args.includes("--minify") });
  console.log(`${path.relative(process.cwd(), out)}: ${(bytes / 1048576).toFixed(1)} MB in ${Date.now() - t} ms`);
}
