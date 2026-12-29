import { tool, text, served } from "./tool.ts";
import type { Call, Who } from "./tool.ts";
import { holding } from "./ask.ts";
import { ASK_NAMES_MAX, VAULT_CHANGES, savedHowTo } from "../../shared/vault.ts";

// The keys in its person's Vault an agent may use, by name (design/vault.md): never a value. It uses one through its
// shell, with `agentbook-cli vault run`, which puts the key in one command's environment and masks it in what that
// prints, so the value never reaches the agent's context, its transcript or the thread. It can't change one: `change`
// asks its person to, on their Needs you, and agentbook makes the change on their yes.
async function askChange(args: Record<string, any>, { who, call, driven }: { who: Who; call: Call; driven: boolean }) {
  const names = Array.isArray(args.names) ? args.names : typeof args.names === "string" ? [args.names] : [];
  const r = await call("POST", "/vault", { change: { do: args.change, names, to: args.to }, why: args.why, ...(who.sub ? { sub: who.sub } : {}) });
  if (r.declined) return text("Your person said no to that within the last hour, so nothing was asked and nothing changed. Leave it unless they bring it up.");
  const next = args.change === "replace" ? ` What they paste goes into their Vault, not the thread. Once it's there, ${savedHowTo(String(names[0]), r.cli || "agentbook-cli").replace(/^It's never shown to you: u/, "u")}` : "";
  return text(`Asked "${r.title}" (question ${r.id}): it's in their Needs you${who.sub ? ", as from your subthread" : ""}. Nothing has changed yet, and only they can say yes: don't try another way. ${holding({ driven, defaulted: false, until: null, sub: !!who.sub })}${next}`);
}

export default tool({
  name: "ab_vault",
  description:
    "List the keys in your person's Vault that this thread may use (API keys, tokens, database URLs), by name, with their notes. It never shows a value: you use a key by running a command with it in its environment, through `agentbook-cli vault run NAME [NAME…] -- command` (this tool gives agentbook-cli's path), and what the command prints has the key masked. When a key goes in an argument, let the command's own shell put it there: `vault run NAME -- sh -c 'curl -H \"Authorization: Bearer $NAME\" …'`. Never print, write or paste a key, and never ask your person to paste one into the thread: they add it in agentbook's Settings › Vault.\n\nTo have a key removed, renamed, given another note or a new value, call it with `change`: it asks your person, on their Needs you, and agentbook makes the change once they say yes. Nothing changes without that, in any mode. Ask only for what they asked you to do, or for a key you know is wrong or unused, and say which in `why`.",
  inputSchema: {
    type: "object",
    properties: {
      change: { type: "string", enum: VAULT_CHANGES, description: "Leave out to list the keys. remove: delete keys, for good. rename: a new name, with no alias for the old one. note: another note, which you and their other agents read. replace: a new value, which they paste themselves; you never see or send one." },
      names: { type: "array", items: { type: "string" }, description: `With change: the key, by its name. Only remove takes several, ${ASK_NAMES_MAX} at most.` },
      to: { type: "string", description: "For rename, the new name, as an environment variable. For note, the whole new note (\"\" clears it)." },
      why: { type: "string", description: "With change: one or two sentences your person reads beside the question. For replace, where they get the new value and what it looks like." },
    },
  },
  async run(args, { who, call, driven }) {
    if (args.change) return askChange(args, { who, call, driven });
    const r = await call("GET", "/vault");
    const cli = r.cli || "agentbook-cli";
    if (r.why) return text(r.why);
    const keys = (r.keys || []).filter((k) => /^[A-Z_][A-Z0-9_]*$/.test(k?.name || ""));
    if (!keys.length) return text("Your person's Vault has no keys for this thread. If you need one, ask them (ab_ask) to add it in agentbook's Settings › Vault, by the name you'll use, and never to paste it here.");
    const lines = keys.map((k) => `- ${k.name}${k.note ? `: ${String(k.note).replace(/\s+/g, " ").slice(0, 200)}` : ""}`);
    return text(served(r, `${lines.join("\n")}\n\nRun a command with them: ${cli} vault run ${keys[0].name} -- <command>. What it prints has each key masked; never print or write one. To have one removed, renamed or replaced, ask with \`change\`.`));
  },
});
