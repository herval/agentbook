import { shape } from "./shaped.ts";
import { LIMITS, STAGES, VERDICTS, WHOSE } from "../../shared/shapes.ts";

// A button on the reply: its label, and what a click sends you (its label when it doesn't say).
export const ACT = { type: "object", properties: { label: { type: "string" }, says: { type: "string" } }, required: ["label"] } as const;

// The ways a row can go, for them to pick one.
const WAYS = { type: "array", maxItems: LIMITS.ways, items: ACT } as const;

export default shape({
  name: "ab_verdict",
  description: "How this turn went, in one line: a colored chip and a headline over the reply that ends your turn, which is shown as written under it. The reply doesn't repeat the line. Call it right before that reply; calling it again replaces it.",
  inputSchema: {
    type: "object",
    properties: {
      verdict: { type: "string", enum: VERDICTS, description: "done: this turn's work is done (also set stage: 'done' only if the whole thread's planned work is fully finished). found: you found what was asked (a cause, an answer). needs_you: you need their decision or OK to go on, and they can answer here: a question you left open (ab_ask), a line of yours in open to tick, or what you send with ab_move, ab_cards or the like. It shows only once one is there. Not when another thread is the one asking them. partly: some of it is done. blocked: you can't go on. nothing: you looked and there's nothing (no bug, no change needed)." },
      line: { type: "string", description: `The one line they'd read if they read nothing else, under ${LIMITS.bell} characters (their bell says it too, and keeps only the first sentence of a longer one): "Checkout p95 is 310 ms, down from 820", not "I made some changes".` },
      stage: { type: "string", enum: STAGES, description: "Thread stage after this turn. 'done': the planned work is fully finished (including merged/shipped if applicable) with no pending tasks, open to-dos, or recommendations left. 'idle' (default): work remains, changes aren't merged yet, or you have pending tasks or recommendations." },
      calls: {
        type: "array",
        maxItems: LIMITS.calls,
        description: "What you decided on your own that they might want another way: a line each, with the other ways to pick beside yours. Instead of asking with ab_todo, or \"say if you'd rather\" in your reply.",
        items: { type: "object", properties: { what: { type: "string", description: 'In what case: "A title no playlist has".' }, chose: { type: "string", description: 'What you chose: "makes a new playlist, as visible as the video".' }, other: { ...WAYS, description: "The other ways it could go, 1 to 3, shortest first. Not yours again: it's there, picked." } }, required: ["what", "chose"] },
      },
      open: {
        type: "array",
        maxItems: LIMITS.open,
        description: "What's next once this turn ends, and whose: me (yours once they say: a line they tick, as many as they want, sent to you in one message) or you (theirs, outside agentbook). The 2 to 4 moves they'd likely ask for next, most likely first; none when nothing's left. Not a question you must have answered before going on: that's ab_ask.",
        items: {
          type: "object",
          properties: {
            text: { type: "string", description: 'For me, what you\'d do, as they\'d tell you to, with what it takes: "Push main to GitHub (4 commits), then update the laptop". Ticking it sends you that.' },
            whose: { type: "string", enum: WHOSE },
            do: { ...WAYS, description: "Only when text alone doesn't say what to do: 2 or 3 ways to do it, to pick one; or one, when text says what's wrong and not what you'd do (\"Fix the doc\"). Never text again in fewer words." },
          },
          required: ["text", "whose"],
        },
      },
    },
    required: ["verdict", "line"],
  },
  part: (args) => ({ verdict: args.verdict ?? "", line: args.line, ...(args.stage != null ? { stage: args.stage } : {}), ...(args.calls != null ? { calls: args.calls } : {}), ...(args.open != null ? { open: args.open } : {}) }),
  said: "It shows on the reply that ends your turn.",
  brief: "ab_verdict (the one line of the reply that ends your turn, with stage 'done' only when all planned work is fully finished including merged and no pending tasks or recommendations remain, else 'idle'; needs_you only with something to answer: ab_ask, open or ab_move; open: what they'd likely ask for next, lines they tick), right before that reply. Its calls, ab_move, ab_checks, ab_draft, ab_cards, ab_slots, ab_path, ab_highlight, ab_compare, ab_shape, ab_diagram, ab_chart only when text can't do the job. Your context says how to write the reply (Visual mode).",
});
