#!/usr/bin/env node
// The servers a thread has running, as the Workbench's Preview lists them (plugin/cli/ports.ts): the ports listening
// from its folder, each once, a worktree's server its threads' and not the main checkout's, never agentbook's own or
// a browser's. And for real: a server started in a folder is found there, and gone once it stops.
// Run: node test/ports.ts

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { ownerOf, parseCwds, parseListen, serversIn, serversOf } from "../plugin/cli/ports.ts";

let failed = 0;
const check = (ok: unknown, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const listen = parseListen(["p100", "R1", "cnode", "f20", "n127.0.0.1:5173", "f21", "n[::1]:5173", "p200", "R1", "cPython", "f3", "n*:8000", "p300", "R100", "cnode", "f9", "n*:9229", "p400", "R1", "cGoogle Chrome", "f5", "n127.0.0.1:9222", "p500", "R1", "cnode", "f7", "n127.0.0.1:4310", ""].join("\n"));
check(listen.length === 5 && listen[0].port === 5173 && listen[0].host === "127.0.0.1" && listen[0].command === "node", `each process's ports, once each (${JSON.stringify(listen)})`);
check(listen[2].ppid === 100 && listen[1].host === "*", "with its parent, and the address it listens on");
const cwds = parseCwds(["p100", "fcwd", "n/Users/x/dev/app/.claude/worktrees/fix", "p200", "fcwd", "n/Users/x/dev/app/web", "p300", "fcwd", "n/Users/x/dev/app", "p400", "fcwd", "n/Users/x/dev/app", "p500", "fcwd", "n/Users/x/dev/app", ""].join("\n"));
check(cwds.get(100) === "/Users/x/dev/app/.claude/worktrees/fix" && cwds.get(200) === "/Users/x/dev/app/web", "where each works");

const folders = ["/Users/x/dev/app", "/Users/x/dev/app/.claude/worktrees/fix", "/Users/x/dev/other"];
check(ownerOf("/Users/x/dev/app/.claude/worktrees/fix/web", folders) === "/Users/x/dev/app/.claude/worktrees/fix", "a folder belongs to the thread folder that holds it most closely");
check(ownerOf("/Users/x/dev/apple", folders) === null, "and not to one whose name it only starts with");
const main = serversOf(listen, cwds, "/Users/x/dev/app", { folders, spare: [500] });
check(main.map((s) => s.port).join(",") === "8000,9229", `the main checkout's: what runs in it, not the worktree's (${main.map((s) => s.port)})`);
check(!main.some((s) => s.port === 9222), "never a browser's debugging port");
check(!main.some((s) => s.port === 4310), "never agentbook's own");
const fix = serversOf(listen, cwds, "/Users/x/dev/app/.claude/worktrees/fix", { folders, spare: [500] });
check(fix.length === 1 && fix[0].port === 5173 && fix[0].pid === 100, "the worktree's: its dev server");
check(serversOf(listen, cwds, "/Users/x/dev/other", { folders, spare: [500] }).length === 0, "a folder nothing runs in has none");
const spared = serversOf(listen, cwds, "/Users/x/dev/app", { folders, spare: [500, 200] });
check(spared.map((s) => s.port).join(",") === "9229", `never agentbook's own process (${spared.map((s) => s.port)})`);
const run = serversOf(listen, cwds, "/Users/x/dev/app/.claude/worktrees/fix", { folders, spare: [1] });
check(run.length === 1 && run[0].pid === 100, "but what it started counts: a ▶ run's server is its child");

// For real, where there's lsof: a server in a folder is that folder's, and gone once it stops.
const hasLsof = await new Promise((r) => spawn("lsof", ["-v"], { stdio: "ignore" }).on("error", () => r(false)).on("exit", () => r(true)));
if (!hasLsof) console.log("skip no lsof here");
else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-ports-"));
  const port = await new Promise<number>((r) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => r(p));
    });
  });
  const child = spawn(process.execPath, ["-e", `require("node:http").createServer((q, s) => s.end("hi")).listen(${port}, "127.0.0.1")`], { cwd: dir, stdio: "ignore" });
  try {
    let got = [];
    for (let i = 0; i < 50 && !got.length; i++) {
      await sleep(100);
      got = await serversIn(dir, { folders: [dir] });
    }
    check(got.length === 1 && got[0].port === port && got[0].pid === child.pid, `a server started in a folder is found there (${JSON.stringify(got)})`);
    check((await serversIn(os.tmpdir(), { folders: [os.tmpdir(), dir] })).every((s) => s.port !== port), "and not in the folder around it, when that's a thread's too");
  } finally {
    child.kill();
  }
  await sleep(300);
  check(!(await serversIn(dir, { folders: [dir] })).some((s) => s.port === port), "and gone once it stops");
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
