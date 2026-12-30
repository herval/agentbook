import { tool, text, isDriven } from "./tool.ts";
import type { Call, Who } from "./tool.ts";
import { api } from "../../lib/common.ts";
import { capsOf, runtimeOfProc } from "../../shared/runtimes.ts";
import { formText } from "../../shared/forms.ts";
import { LEADS_WORD } from "../../shared/goals.ts";
import { nameError, savedHowTo } from "../../shared/vault.ts";
import { WEB_PAGE } from "../web-pages.ts";

// Questions an ab_ask call is waiting on: it returns their answer itself, so agentbook doesn't also deliver it.
const awaiting = new Set<string>();
// Whether an ab_ask call is waiting on this question, and so returns its answer itself.
export const awaited = (qid: string) => awaiting.has(qid);
// How long ab_ask waits for an answer, and the most it may wait even when wait_seconds asks for more: capped per
// runtime (caps.askWaitMax) so a call never crosses Claude Code's 120 s backgrounding cutoff or Codex's 60 s MCP
// timeout. A thread still starting (`launch:`) doesn't wait.
export function askWaitSeconds(proc: string | null | undefined, sent: unknown): number {
  if (isDriven(proc) && !runtimeOfProc(proc)) return 0;
  const caps = capsOf(runtimeOfProc(proc) || "claude-code");
  // Some agents send it as a string, an empty one for none.
  const asked = sent == null || sent === "" ? caps.askWait : Number(sent) || 0;
  return Math.min(Math.max(asked, 0), caps.askWaitMax);
}
// What an agent hears while its question is open: the question holds the work it decides. Told only to "keep
// working on something else", agents built what they'd asked about on their default while it waited in Needs you,
// and the answer came after it was done, when it no longer mattered. A default applies only at its deadline (the
// daemon answers with it then), never sooner.
export function holding({ driven, defaulted, until, sub = false }) {
  // A subagent's question shows as its subthread's, and its answer goes to the agent that started it, to pass on: ending
  // its turn would end it, so it waits on what's left, or ends saying it's waiting.
  if (sub) return "Until it's answered, don't build what it decides, not even on your default. Do only what doesn't depend on it. The answer goes to the agent that started you, which passes it on to you; if nothing's left to do before then, end with what you have and say you're waiting on it.";
  const later = defaulted && until ? ` If nobody answers by ${until}, you'll hear that the default applies.` : defaulted ? " Its default has no deadline (until), so it never applies: it waits for their answer." : "";
  return `Until it's answered, don't build what it decides, not even on your default. Do only what doesn't depend on it, then end your turn: the answer ${driven ? "comes as your next message" : "starts your next turn"}.${later}`;
}

// A key it needs (kind "secret"): its card on Needs you takes the value into the person's Vault, and the agent hears
// only the name to use it by. One they have already, it hears that, and no card is made. It never waits: the value
// can take them a while to find, and the answer starts its next turn.
async function askSecret(args: Record<string, any>, { who, call, driven }: { who: Who; call: Call; driven: boolean }) {
  const name = typeof args.name === "string" ? args.name.trim() : "";
  const bad = nameError(name);
  if (bad) return text(`${bad} Say the key's name in \`name\`, as you'll use it from the environment (RESEND_API_KEY).`);
  const r = await call("POST", "/questions", { kind: "secret", name, title: args.question, detail: args.detail, url: args.url, ...(who.sub ? { sub: who.sub } : {}) });
  const cli = r.cli || "agentbook-cli";
  if (r.exists) return text(`The person has ${name} in their Vault already, so nothing was asked. ${savedHowTo(name, cli)} If its value is wrong, ask for a new one: ab_vault with change "replace" and this name.`);
  if (r.elsewhere) return text(`The person has ${name} in their Vault, but not for this thread's workspace, so nothing was asked. If you need it here, ask them (ab_ask, kind approve) to add this workspace to ${name} in agentbook's Settings › Vault.`);
  return text(`Asked for ${name} (question ${r.id}): it's in their Needs you${who.sub ? ", as from your subthread" : ""}, where what they paste goes into their Vault, not the thread. ${holding({ driven, defaulted: false, until: null, sub: !!who.sub })} Once it's there, ${savedHowTo(name, cli).replace(/^It's never shown to you: u/, "u")}`);
}

async function ackAnswer(qid: string, call: Call) {
  try {
    const { events } = await call("GET", "/events");
    const oids = events.filter((e) => e.event.question_id === qid).map((e) => e.oid);
    if (oids.length) await call("POST", "/ack", { oids });
  } catch {}
}

// Publishing an artifact or a doc of theirs on share.useagentbook.com (kind "publish"): the server words the card, with
// what's in the copy, and only the person's own Publish on it sends one.
async function askPublish(args: Record<string, any>, { who, call, driven }: { who: Who; call: Call; driven: boolean }) {
  // Its id, or a link to it.
  const id = String(args.artifact || "").trim().replace(/[?#]$/, "").match(/[^/#?]+$/)?.[0] || "";
  if (!id) return text("Say which artifact or doc in `artifact`: its id, as ab_artifact_write or ab_page_list gave it.");
  const { asked } = await call("POST", "/publish", { artifact: id, ...(who.sub ? { sub: who.sub } : {}) });
  return text(`Asked (question ${asked.question}): "${asked.title}" is in their Needs you. Only their own Publish there publishes it. ${holding({ driven, defaulted: false, until: null, sub: !!who.sub })}`);
}

// Waits up to `wait` seconds for a question's answer, and says what it is, or that it's still open (`open`).
// `lead`: the thread that hears it first, by name (cli/goals.ts).
export async function waitFor(id: string, { wait, open, call, lead = null }: { wait: number; open: string; call: Call; lead?: string | null }) {
  awaiting.add(id);
  try {
    const end = Date.now() + wait * 1000;
    while (Date.now() < end) {
      const q = await api("GET", `/api/questions/${id}`);
      if (q.answered) {
        await ackAnswer(id, call);
        if (q.by === "gone" || q.by === "replaced") return text(`Question ${id} was closed without an answer.`);
        if (q.by === "skipped") return text("The person skipped the question. Decide yourself if it's safe to, or carry on without it.");
        // They wrote on the thread instead: sent now, it reaches the agent at its next step; queued, once its turn ends.
        if (q.by === "comment") return text(`The person replied instead of answering, which closed question ${id}. Go by their reply, not your default: it reaches you at your next step, or starts your next turn once you end this one.`);
        if (q.by === "archived") return text("The person archived this thread, which closed the question unanswered. Decide yourself if it's safe to, or carry on without it.");
        if (q.by === "default") return text(`No answer in time, so the default applies: ${q.value}`);
        if (q.by === "agent") return text(`Answer, from ${q.agent || "another agent"}${q.lead ? ", which leads this thread" : " for the person, who allowed that"}: ${q.value}${q.lead ? `\n${LEADS_WORD}` : ""}`);
        if (q.answers) return text(`The person filled in the form:\n${formText(q.fields, q.answers, q.files || [])}`);
        if (q.file) return text(`The person sent a file: ${q.file.name} (${q.file.size} bytes), saved at ${q.file.path}`);
        return text(`Answer: ${q.value}`);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    return text(`No answer in ${wait % 60 ? `${wait} second${wait === 1 ? "" : "s"}` : `${wait / 60} minute${wait === 60 ? "" : "s"}`}, so question ${id} stays open ${lead ? `with ${lead}` : "in their Needs you"}. ${open}`);
  } finally {
    awaiting.delete(id);
  }
}

export default tool({
  name: "ab_ask",
  description: "Ask the person something on agentbook: pick an option, approve or reject an action, answer in words, or send a file. It posts the question to their Needs you (and waits up to wait_seconds if set), then returns the question id with it still open. A question holds the work it decides: until it's answered, don't build that, not even on your default. Do only what doesn't depend on it, then end your turn; the answer starts your next one.",
  inputSchema: {
    type: "object",
    properties: {
      question: { type: "string", description: "One question, plainly worded." },
      kind: { type: "string", enum: ["choice", "approve", "text", "file", "secret", "publish"], description: "choice: pick from options. approve: yes/no on an action. text: answer in words. file: ask them to send a file. secret: a key you need (an API key, a token, a password), by its name: they paste it into their Vault, never into the thread, and you use it by that name through `agentbook-cli vault run`, never seeing it. Never ask for a key any other way. publish: put an artifact or a doc of theirs on their profile at share.useagentbook.com, by `artifact`: the card says what's in it, and only their Publish does it. Defaults to choice when options are given, else text." },
      artifact: { type: "string", description: "For publish: the id of the artifact or doc." },
      name: { type: "string", description: "For secret: the name you'll use the key by, as an environment variable (RESEND_API_KEY). Say in detail where they get it and what access it needs." },
      options: { type: "array", items: { type: "string" }, description: "For choice: 2 to 5 options, each 'Label' or 'Label|short trade-off'. For approve: optional custom labels, e.g. ['Merge it', 'Not yet']." },
      detail: { type: "string", description: "One or two sentences of context, in Markdown." },
      preview: { type: "string", description: "Exact text shown verbatim, e.g. the command, the message to send, the amount." },
      default: { type: "string", description: "What you'll do if nobody answers by 'until'. It isn't an answer: it applies only once 'until' passes, and agentbook tells you when it does; without 'until', never. Never default on spending money, sending messages, or deleting anything." },
      until: { type: "string", description: "Deadline for the default: 'HH:MM' local time or an ISO timestamp." },
      key: { type: "string", description: "Stable id. Asking again with the same key replaces the open question." },
      url: { type: "string", description: WEB_PAGE },
      wait_seconds: { type: "number", description: "Wait up to this many seconds for the answer before returning, clamped to your runtime's limit (90 in Claude Code, 45 in Codex, 300 in OpenClaw). Defaults to 0 in Claude Code and Codex so your turn ends cleanly and the answer wakes your next turn." },
    },
    required: ["question"],
  },
  brief: {
    session: "ab_ask: when you need a decision, approval, answer or file and the person may not be watching the terminal. Prefer it over stopping to ask. Until it's answered, don't build what it decides, not even on your default: do only what doesn't depend on it, then end your turn, and the answer starts your next one.",
    driven: "ab_ask: when you need a decision, approval, answer or file. Prefer it over stopping to ask. Until it's answered, don't build what it decides, not even on your default: do only what doesn't depend on it, then end your turn. The answer arrives as your next message.",
  },
  async run(args, { who, call, driven }) {
    const options = Array.isArray(args.options) ? args.options : [];
    const kind = args.kind || (options.length ? "choice" : "text");
    if (kind === "secret") return askSecret(args, { who, call, driven });
    if (kind === "publish") return askPublish(args, { who, call, driven });
    const { id, lead = null } = await call("POST", "/questions", { title: args.question, kind, options, detail: args.detail, preview: args.preview, default: args.default, until: args.until, key: args.key, url: args.url, ...(who.sub ? { sub: who.sub } : {}) });
    const wait = askWaitSeconds(who.proc, args.wait_seconds);
    const open = holding({ driven, defaulted: args.default != null && args.default !== "", until: args.until, sub: !!who.sub });
    if (!wait) return text(`Asked (question ${id}): ${lead ? `${lead} leads this thread, so it hears this first, and answers for the person or passes it on to them` : `it's in their Needs you${who.sub ? ", as from your subthread" : ""}`}. ${open}`);
    return waitFor(id, { wait, open, call, lead });
  },
});
