#!/usr/bin/env node
// A stand-in for the tailscale command, for what agentbook asks of it (plugin/cli/public-address.ts): what's
// served on this machine's name, turning Funnel on for a port, and turning one off. Its state is a JSON file
// (FAKE_TAILSCALE), with what it was asked; `asks`: Funnel isn't allowed on the tailnet yet; `stopped`: it's not running;
// `warn`: it says beside each answer that its version isn't its daemon's, as the real one does; `garbled`: what's served
// can't be read; `mute`: nor can it once an address was opened; `stuck`: turning one off does nothing;
// `slow`: how long turning one on takes (ms).

import fs from "node:fs";

const file = process.env.FAKE_TAILSCALE!;
const s = JSON.parse(fs.readFileSync(file, "utf8"));
const args = process.argv.slice(2);
(s.asked ||= []).push(args.join(" "));
const done = (out: string, code = 0): never => {
  // Whole at once: the test reads the file while this runs.
  fs.writeFileSync(`${file}.${process.pid}`, JSON.stringify(s));
  fs.renameSync(`${file}.${process.pid}`, file);
  process.stdout.write(out + "\n");
  process.exit(code);
};
const name = "mybox.tail0.ts.net";
if (s.warn) process.stderr.write("Warning: client version \"1.98.1\" != tailscaled server version \"1.96.0\"\n");
if (s.stopped) done("Tailscale is stopped.", 1);
if (args[0] === "status") done(JSON.stringify({ Self: { DNSName: `${name}.` } }));
if (args[0] === "serve" && args[1] === "status") done(s.garbled ? "? what" : JSON.stringify(s.serve));
if (args[0] === "funnel") {
  const port = /--https=(\d+)/.exec(args.join(" "))?.[1] || "443";
  const at = `${name}:${port}`;
  if (args.at(-1) === "off") {
    if (s.stuck) done("");
    const mount = /--set-path=(\S+)/.exec(args.join(" "))?.[1];
    if (mount) {
      delete s.serve.Web[at].Handlers[mount];
      done("");
    }
    delete s.serve.TCP?.[port];
    delete s.serve.Web?.[at];
    delete s.serve.AllowFunnel?.[at];
    done("");
  }
  if (s.slow) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s.slow);
  if (s.asks) done("Funnel is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/funnel?node=abc\n", 1);
  (s.serve.TCP ||= {})[port] = { HTTPS: true };
  (s.serve.Web ||= {})[at] = { Handlers: { "/": { Proxy: args.at(-1) } } };
  (s.serve.AllowFunnel ||= {})[at] = true;
  if (s.mute) s.garbled = true;
  done(`Available on the internet:\n\nhttps://${at}`);
}
done(`what's ${args.join(" ")}?`, 1);
