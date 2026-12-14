// Mermaid's parser, in a worker thread of its own (mermaid-check.ts starts it and asks it): Mermaid as the page draws
// with it, but with the HTML sanitizer it brings, DOMPurify, made to do nothing, as in Node it has no page to work in
// and parsing doesn't need it. One diagram at a time, as Mermaid keeps the one it's reading in itself.
// Asked { id, src }, it answers { id, error }: Mermaid's error, or null when the diagram parses, or when what failed
// was Node's (a TypeError, a ReferenceError: no page here), not the diagram's.
// The one-file build carries it built on its own (build.ts), as Mermaid is as large as all the rest.

import { parentPort } from "node:worker_threads";
import DOMPurify from "dompurify";
import mermaid from "mermaid";

const purify = DOMPurify as unknown as Record<string, unknown>;
for (const k of ["addHook", "removeHook", "removeHooks", "removeAllHooks", "setConfig", "clearConfig"]) purify[k] ??= () => {};
purify.sanitize ??= (s: unknown) => String(s ?? "");
mermaid.initialize({ startOnLoad: false, securityLevel: "strict", logLevel: "fatal" });

let queue: Promise<void> = Promise.resolve();
parentPort?.on("message", ({ id, src }: { id: number; src: string }) => {
  queue = queue.then(async () => {
    let error: string | null = null;
    try {
      await mermaid.parse(String(src));
    } catch (e) {
      error = e instanceof TypeError || e instanceof ReferenceError ? null : String(e?.message || e);
    }
    parentPort.postMessage({ id, error });
  });
});
