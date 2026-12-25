#!/usr/bin/env node
// A stand-in for the tailscale command, for what agentbook asks of it (plugin/cli/tailscale.ts): what's served on this
// machine's name, turning Serve (page-address.ts) or Funnel (public-address.ts) on for a port, and turning one off. Its
// state is a JSON file (FAKE_TAILSCALE), with what it was asked; `name`: this machine's on the tailnet; `dns`: false with
// MagicDNS off; `asks`: neither is allowed on the tailnet yet, which Serve waits for; `denied`: nor by this machine;
// `stopped`: it's not running; `warn`: it says beside each answer that its version isn't its daemon's, as the real one
// does; `garbled`: what's served can't be read; `mute`: nor can it once an address was opened; `stuck`: turning one off
// does nothing; `slow`: how long turning one on takes (ms).

import fs from "node:fs";

const file = process.env.FAKE_TAILSCALE!;
const s = JSON.parse(fs.readFileSync(file, "utf8"));
const args = process.argv.slice(2);
(s.asked ||= []).push(args.join(" "));
const keep = () => {
  // Whole at once: the test reads the file while this runs.
  fs.writeFileSync(`${file}.${process.pid}`, JSON.stringify(s));
  fs.renameSync(`${file}.${process.pid}`, file);
};
const done = (out: string, code = 0): never => {
  keep();
  process.stdout.write(out + "\n");
  process.exit(code);
};
const wait = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const name = s.name || "mybox.tail0.ts.net";
if (s.warn) process.stderr.write("Warning: client version \"1.98.1\" != tailscaled server version \"1.96.0\"\n");
if (s.stopped) done("Tailscale is stopped.", 1);
if (args[0] === "status") done(JSON.stringify({ BackendState: "Running", Self: { DNSName: `${name}.` }, CurrentTailnet: { MagicDNSEnabled: s.dns !== false } }));
if (args[0] === "serve" && args[1] === "status") done(s.garbled ? "? what" : JSON.stringify(s.serve));
if (args[0] === "funnel" || args[0] === "serve") {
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
  if (s.slow) wait(s.slow);
  if (s.denied) done("Access denied: serve config denied\n\nUse 'sudo tailscale serve' or 'tailscale up --operator=$USER' to not require root.", 1);
  if (s.asks) {
    const says = `${args[0] === "serve" ? "Serve" : "Funnel"} is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/${args[0]}?node=abc\n`;
    if (args[0] === "funnel") done(says, 1);
    keep();
    fs.writeSync(1, says);
    wait(60e3);
  }
  (s.serve.TCP ||= {})[port] = { HTTPS: true };
  (s.serve.Web ||= {})[at] = { Handlers: { "/": { Proxy: args.at(-1) } } };
  if (args[0] === "funnel") (s.serve.AllowFunnel ||= {})[at] = true;
  else delete s.serve.AllowFunnel?.[at];
  if (s.mute) s.garbled = true;
  done(`Available ${args[0] === "serve" ? "within your tailnet" : "on the internet"}:\n\nhttps://${at}`);
}
done(`what's ${args.join(" ")}?`, 1);
