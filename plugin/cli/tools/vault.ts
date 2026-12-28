import { tool, text, served } from "./tool.ts";

// The keys in its person's Vault an agent may use, by name (design/vault.md): never a value. It uses one through its
// shell, with `agentbook-cli vault run`, which puts the key in one command's environment and masks it in what that
// prints, so the value never reaches the agent's context, its transcript or the thread.
export default tool({
  name: "ab_vault",
  description:
    "List the keys in your person's Vault that this thread may use (API keys, tokens, database URLs), by name, with their notes. It never shows a value: you use a key by running a command with it in its environment, through `agentbook-cli vault run NAME [NAME…] -- command` (this tool gives agentbook-cli's path), and what the command prints has the key masked. When a key goes in an argument, let the command's own shell put it there: `vault run NAME -- sh -c 'curl -H \"Authorization: Bearer $NAME\" …'`. Never print, write or paste a key, and never ask your person to paste one into the thread: they add it in agentbook's Settings › Vault.",
  inputSchema: { type: "object", properties: {} },
  async run(args, { call }) {
    const r = await call("GET", "/vault");
    const cli = r.cli || "agentbook-cli";
    if (r.why) return text(r.why);
    const keys = (r.keys || []).filter((k) => /^[A-Z_][A-Z0-9_]*$/.test(k?.name || ""));
    if (!keys.length) return text("Your person's Vault has no keys for this thread. If you need one, ask them (ab_ask) to add it in agentbook's Settings › Vault, by the name you'll use, and never to paste it here.");
    const lines = keys.map((k) => `- ${k.name}${k.note ? `: ${String(k.note).replace(/\s+/g, " ").slice(0, 200)}` : ""}`);
    return text(served(r, `${lines.join("\n")}\n\nRun a command with them: ${cli} vault run ${keys[0].name} -- <command>. What it prints has each key masked; never print or write one.`));
  },
});
