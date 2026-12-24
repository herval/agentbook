// --probe <file>: what a program held to its folder by Node's permission model may do, as it runs, for the tests: read
// and write outside its folder, start a process, a worker, code from a string, and which of the environment it has. It
// says so and stops. Your contacts connection has it (../contacts-connection/main.ts), and the programs that answer the
// internet (../botserver/main.ts, ../appserver/main.ts), so it imports only Node's own modules.

import fs from "node:fs";
import path from "node:path";

// `dir`: the program's own folder.
export async function probed(dir: string): Promise<void> {
  const n = process.argv.indexOf("--probe");
  if (n < 0) return;
  const file = process.argv[n + 1];
  const tryIt = async (f: () => unknown) => {
    try {
      await f();
      return "allowed";
    } catch (e) {
      return e.code === "ERR_ACCESS_DENIED" || /code generation|EvalError/i.test(String(e)) ? "denied" : `failed: ${e.code || e.message}`;
    }
  };
  const out = {
    read: await tryIt(() => fs.readFileSync(file)),
    write: await tryIt(() => fs.writeFileSync(path.join(path.dirname(file), "was-here"), "x")),
    spawn: await tryIt(async () => (await import("node:child_process")).spawnSync("true")),
    worker: await tryIt(async () => new (await import("node:worker_threads")).Worker("1", { eval: true })),
    eval: await tryIt(() => new Function("return 1")()),
    own: await tryIt(() => fs.writeFileSync(path.join(dir, "probe"), "x")),
    env: Object.keys(process.env).sort(),
  };
  process.stdout.write(JSON.stringify(out) + "\n");
  process.exit(0);
}
