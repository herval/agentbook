// A checkout serves the page from source. Both the updater and the development checkout's
// watcher need the new packages before handing over to the next daemon.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { cleanEnv } from "../lib/common.ts";

const run = promisify(execFile);

// A pull while stopped, or an older watcher, can leave the checkout on the new commit with
// the old node_modules. Compare npm's installed versions, independent of checkout timestamps.
// Optional packages include binaries for other platforms.
export function missingPackages(repo: string): boolean {
  if (!fs.existsSync(path.join(repo, "web/main.tsx")) || !fs.existsSync(path.join(repo, "package-lock.json"))) return false;
  try {
    const locked = JSON.parse(fs.readFileSync(path.join(repo, "package-lock.json"), "utf8")).packages;
    const installed = JSON.parse(fs.readFileSync(path.join(repo, "node_modules/.package-lock.json"), "utf8")).packages;
    return Object.keys(locked).some((p) => {
      if (!p || locked[p].optional) return false;
      return installed[p]?.version !== locked[p].version || !fs.existsSync(path.join(repo, p, "package.json"));
    });
  } catch {
    return true;
  }
}

// Keep the current daemon responsive during a download. Use setup's private npm when
// running on its Node, and leave both tracked manifests untouched in a developer's checkout.
export async function npmInstall(repo: string, label: string) {
  const env = cleanEnv();
  const sibling = path.join(path.dirname(process.execPath), "npm");
  const npm = process.env.AGENTBOOK_NPM || (fs.existsSync(sibling) ? sibling : "npm");
  if (!process.env.AGENTBOOK_NPM && npm === sibling) env.PATH = `${path.dirname(process.execPath)}${path.delimiter}${env.PATH || ""}`;
  try {
    // esbuild is a dev dependency and its platform binary is optional. A background
    // install shouldn't run lifecycle scripts from a checkout being edited.
    await run(npm, ["install", "--include=dev", "--include=optional", "--ignore-scripts", "--no-save", "--no-audit", "--no-fund", "--loglevel=error"], { cwd: repo, timeout: 10 * 60e3, env });
  } catch (e) {
    const why = e.code === "ENOENT" ? "npm isn't on this machine's path" : (e.stderr || e.stdout || "").trim().split("\n").at(-1) || e.message;
    throw new Error(`npm install didn't work for ${label}: ${why.slice(0, 300)}`);
  }
}

// --version and the health endpoint both work even when a browser import is missing.
// Try the checkout's own page build before stopping the daemon.
export async function checkPage(repo: string) {
  if (!fs.existsSync(path.join(repo, "build.ts")) || !fs.existsSync(path.join(repo, "web/main.tsx"))) return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-page-"));
  try {
    await run(process.execPath, ["build.ts", "--web", path.join(tmp, "web")], { cwd: repo, env: cleanEnv(), timeout: 120e3 });
  } catch (e) {
    const lines = (e.stderr || e.message).trim().split("\n");
    throw new Error(`couldn't build the page: ${(lines.find((l) => l.includes("ERROR:")) || lines.find((l) => /Error:/.test(l)) || lines[0]).slice(0, 400)}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
