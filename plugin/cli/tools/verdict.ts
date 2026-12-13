import { shape } from "./shaped.ts";
import { LIMITS, STAGES, VERDICTS, WHOSE } from "../../shared/shapes.ts";

// A button on the reply: its label, and what a click sends you (its label when it doesn't say).
export const ACT = { type: "object", properties: { label: { type: "string" }, says: { type: "string" } }, required: ["label"] } as const;

export default shape({
  name: "ab_verdict",
  description: "How this turn went, in one line: a colored chip and a headline over the reply that ends your turn, which is shown as written under it. The reply doesn't repeat the line. Call it right before that reply; calling it again replaces it.",
  inputSchema: {
    type: "object",
    properties: {
      verdict: { type: "string", enum: VERDICTS, description: "done: this turn's work is done (also set stage: 'done' only if the whole thread's planned work is fully finished). found: you found what was asked (a cause, an answer). needs_you: you need their decision or OK to go on. partly: some of it is done. blocked: you can't go on. nothing: you looked and there's nothing (no bug, no change needed)." },
      line: { type: "string", description: `The one line they'd read if they read nothing else, under ${LIMITS.bell} characters (their bell says it too, and keeps only the first sentence of a longer one): "Checkout p95 is 310 ms, down from 820", not "I made some changes".` },
      stage: { type: "string", enum: STAGES, description: "Thread stage after this turn. 'done': the planned work is fully finished (including merged/shipped if applicable) with no pending tasks, open to-dos, or recommendations left. 'idle' (default): work remains, changes aren't merged yet, or you have pending tasks or recommendations." },
      stands: {
        type: "array",
        maxItems: LIMITS.stands,
        description: "How far work that ships got (code, a deploy, a post), as stops on a line. agentbook adds Branch, Main and Pushed from your folder's git, so [] shows just those; add the stops past them, in order, each reached or not. The first one not reached shows its do as a button.",
        items: { type: "object", properties: { stop: { type: "string", description: '"Running", "Live", "Tried for real".' }, ok: { type: "boolean", description: "Reached." }, ref: { type: "string", description: 'Where: "v50", "94f25ed".' }, note: { type: "string", description: '"needs a restart", "no real sign-in yet".' }, do: ACT }, required: ["stop", "ok"] },
      },
      calls: {
        type: "array",
        maxItems: LIMITS.calls,
        description: "Calls you made on your own that they might want the other way, each with that way as a button. Instead of asking with ab_todo, or \"say if you'd rather\" in your reply.",
        items: { type: "object", properties: { what: { type: "string", description: 'In what case: "A title no playlist has".' }, chose: { type: "string", description: 'What you chose: "makes a new playlist, as visible as the video".' }, other: ACT }, required: ["what", "chose"] },
      },
      open: {
        type: "array",
        maxItems: LIMITS.open,
        description: "What's still open once this turn ends, and whose: you (theirs, outside agentbook) or me (yours once they say; do is its button).",
        items: { type: "object", properties: { text: { type: "string" }, whose: { type: "string", enum: WHOSE }, do: ACT }, required: ["text", "whose"] },
      },
    },
    required: ["verdict", "line"],
  },
  part: (args) => ({ verdict: args.verdict ?? "", line: args.line, ...(args.stage != null ? { stage: args.stage } : {}), ...(args.stands != null ? { stands: args.stands } : {}), ...(args.calls != null ? { calls: args.calls } : {}), ...(args.open != null ? { open: args.open } : {}) }),
  said: "It shows on the reply that ends your turn.",
  brief: "ab_verdict (the one line of the reply that ends your turn, with stage 'done' only when all planned work is fully finished including merged and no pending tasks or recommendations remain, else 'idle') and ab_suggest (what they'd say next), right before that reply. Its stands, calls and open, ab_move, ab_checks, ab_draft, ab_cards, ab_slots, ab_path, ab_highlight, ab_compare, ab_shape, ab_diagram, ab_chart only when text can't do the job. Your context says how to write the reply (Visual mode).",
});
