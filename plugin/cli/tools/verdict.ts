import { shape } from "./shape.ts";
import { LIMITS, STAGES, VERDICTS } from "../../shared/shapes.ts";

export default shape({
  name: "ab_verdict",
  description: "How this turn went, in one line: a colored chip and a headline over the reply that ends your turn, which is shown as written under it. The reply doesn't repeat the line. Call it right before that reply; calling it again replaces it.",
  inputSchema: {
    type: "object",
    properties: {
      verdict: { type: "string", enum: VERDICTS, description: "done: this turn's work is done (also set stage: 'done' only if the whole thread's planned work is fully finished). found: you found what was asked (a cause, an answer). needs_you: you need their decision or OK to go on. partly: some of it is done. blocked: you can't go on. nothing: you looked and there's nothing (no bug, no change needed)." },
      line: { type: "string", description: `The one line they'd read if they read nothing else, under ${LIMITS.bell} characters (their bell says it too, and keeps only the first sentence of a longer one): "Checkout p95 is 310 ms, down from 820", not "I made some changes".` },
      stage: { type: "string", enum: STAGES, description: "Thread stage after this turn. 'done': the planned work is fully finished (including merged/shipped if applicable) with no pending tasks, open to-dos, or recommendations left. 'idle' (default): work remains, changes aren't merged yet, or you have pending tasks or recommendations." },
    },
    required: ["verdict", "line"],
  },
  part: (args) => ({ verdict: args.verdict ?? "", line: args.line, ...(args.stage != null ? { stage: args.stage } : {}) }),
  said: "It shows on the reply that ends your turn.",
  brief: "ab_verdict (the one line of the reply that ends your turn, with stage 'done' only when all planned work is fully finished including merged and no pending tasks or recommendations remain, else 'idle') and ab_suggest (what they'd say next), right before that reply. ab_checks, ab_draft, ab_cards, ab_slots, ab_path, ab_highlight, ab_compare, ab_diagram, ab_chart only when text can't do the job. Your context says how to write the reply (Visual mode).",
});
