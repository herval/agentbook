import fs from "node:fs";
import path from "node:path";

// A raw plugin copy without packages uses the default timeout. The release
// bundle and cloud CLI both include the reader, even without node_modules.
const yaml = await import("yaml").catch((e) => {
  if (e.code === "ERR_MODULE_NOT_FOUND") return null;
  throw e;
});

// How long Hermes waits for an approval before it takes none as a no: approvals.timeout in its settings, in seconds.
export function approvalMs(home: string): number {
  let secs: unknown;
  try {
    secs = yaml?.parse(fs.readFileSync(path.join(home, "config.yaml"), "utf8"))?.approvals?.timeout;
  } catch {}
  // (A longer timer than setTimeout takes would be over at once.)
  return Math.min((Number(secs) > 0 ? Number(secs) : 300) * 1000, 2 ** 31 - 2000);
}
