// What the machine pages say in words: a command's kind, how a machine's gate dealt with one, machine time and
// boat's dollars, and the dates these pages show. Ported from the old page as they were.

export const day = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

// How a machine's gate dealt with a command: its word and its chip's class.
export const OUTCOME: Record<string, [string, string]> = { ran: ["Ran", "chip--done"], refused: ["Refused", "chip--off"], asked: ["Asked there", ""], approved: ["OK'd there", "chip--done"] };
export const KIND_WORDS: Record<string, string> = { "term.lease": "Keep typing in a terminal", "agent.fallbacks": "Change an agent's fallbacks", "chatgpt.list": "List what's in ChatGPT", "chatgpt.page": "Import a ChatGPT page", "chatgpt.site": "Import a ChatGPT site", "history.pick": "Pick what comes in from before", "history.seen": "Dismiss what came in from before", "bot.add": "Add a bot", "bot.change": "Change a bot", "bot.tell": "Tell a bot what you said", "bot.address": "Open or close the address bots call", "post.start": "Start a thread", "post.pipeline": "Act on a pipeline", "post.deliver": "Deliver a message", "post.answer": "Answer", "post.goal": "Set a thread's goal", "post.goal_news": "Wake a thread with a goal", "post.agent_answer": "Answer from an agent", "post.notify": "Tell a thread", "post.stop": "Stop", "post.takeover": "Take a thread over from Desktop", "post.model": "Switch model", "post.effort": "Switch effort", "post.mode": "Switch mode", "post.sleep": "Archive", "post.apply": "Apply a cloud change", "cli.update": "Update agentbook-cli", "cli.alpha": "Turn alpha releases on or off", "post.resend": "Send a message again", "post.discard": "Delete a message that wasn't delivered", "folder.restore": "Put a thread's folder back", "post.pickup": "Retry a turn an API error cut off", "cloud.pull": "Pull from the cloud", "routine.do": "Act on a routine", "page_routine.run": "Run a page's routine", "wip.clean": "Clean up a branch", "wip.discard": "Discard a branch", "workspace.clone": "Clone a repo", "workspace.forget": "Forget a deleted workspace", "pipeline.forget": "Forget a deleted pipeline", "folder.trust": "Trust a folder in Claude Code", "claude.full": "Accept Full access in Claude Code", "openclaw.pair": "Pair with OpenClaw", "keys.pin": "Keep your passkeys", "keys.change": "Change passkeys", "keys.vouch": "Take signatures from another page of yours", "claude.login": "Sign Claude Code in", "cloud.setup": "Update to the image's newest version", "members.change": "Change who's on the machine", "members.enroll": "Sign in a member's seat", "seat.secret": "Set one of your secrets there", "post.wip": "Set a thread's task", "post.group": "Set a thread's group", "post.page": "Set a thread's page", "mesh.hubs": "Change which machines are hubs", "post.mcp_app": "Use a thread’s MCP app", "post.run": "Run a code block", "post.run_stop": "Stop a code block", "post.queue": "Change a thread's queue", "post.side": "Start a side thread", "post.off": "Stop or start following a thread", "post.going_stop": "Stop what a thread has going", "post.worker_stop": "Stop a subagent", "term.open": "Open a thread's terminal", "remote.connect": "Connect an agent", "group.sync": "Sync a group's files", "keys.fetch": "Take your passkeys from another page", "agent.create": "Add an agent", "agent.dismiss": "Remove an uninstalled agent", "runtime.install": "Install an agent runtime", "runtime.update": "Update an agent runtime", "runtime.channel": "Install or remove the agentbook channel", "runtime.configure": "Set up an agent runtime", "runtime.login": "Sign an agent runtime in", "acp.install": "Install an ACP agent", "acp.update": "Update an ACP agent", "acp.configure": "Set up an ACP agent" };
export const kindWords = (k: string): string => KIND_WORDS[k] || (String(k).startsWith("read.") ? `Read ${String(k).slice(5).replace(/_/g, " ")}` : k);

// A length of machine time, as people say it: "42 minutes", "3.5 hours".
export const machineTime = (seconds: number): string => (seconds < 3600 ? `${Math.round(seconds / 60)} ${Math.round(seconds / 60) === 1 ? "minute" : "minutes"}` : `${(seconds / 3600).toFixed(seconds < 36000 ? 1 : 0)} hours`);
export const boatDollars = (n: number): string => `$${n < 1 ? n.toFixed(n < 0.1 ? 3 : 2) : n.toFixed(2)}`;

// A machine's OS as people say it: "darwin 25.5.0" is macOS 26.5 (Darwin 20 to 24 are macOS 11 to 15; Apple named the
// one after 15 for its year, 26), "linux 6.8.0-49-generic" Linux 6.8.0.
export function osWords(os?: string | null): string {
  const s = String(os || "").trim();
  const mac = /^darwin (\d+)\.(\d+)/.exec(s);
  if (mac) {
    const n = Number(mac[1]);
    const major = n >= 25 ? n + 1 : n >= 20 ? n - 9 : 0;
    if (major) return `macOS ${major}${mac[2] !== "0" ? `.${mac[2]}` : ""}`;
  }
  const linux = /^linux (\S+)/.exec(s);
  if (linux) return `Linux ${linux[1].split("-")[0]}`;
  if (/^win32/.test(s)) return "Windows";
  return s;
}
