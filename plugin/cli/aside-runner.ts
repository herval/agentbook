// The process short programs start from (aside.ts): runs what it's asked, says how it ended, and goes when the
// agentbook-cli that started it does. Its own file even where the rest is one, and with nothing to load but aside.ts,
// so it stays small.
import { runHere } from "./aside.ts";
import type { AsideAnswer, AsideAsk } from "./aside.ts";

const say = (m: AsideAnswer) => {
  if (process.connected) process.send(m, () => {});
};
process.on("message", ({ id, file, args, opts }: AsideAsk) =>
  runHere(file, args, opts, (e, stdout, stderr) => say({ id, err: e && { message: e.message, code: e.code ?? null, killed: !!e.killed, signal: e.signal ?? null }, stdout, stderr })),
);
process.on("disconnect", () => process.exit(0));
// Ctrl+C in a terminal goes to agentbook-cli too, which ends in its own time and may ask for something yet.
process.on("SIGINT", () => {});
