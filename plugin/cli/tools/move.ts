import { shape } from "./shaped.ts";
import { ACT } from "./verdict.ts";
import { LIMITS } from "../../shared/shapes.ts";
import { WEB_PAGE } from "../web-pages.ts";

export default shape({
  name: "ab_move",
  description: "Steps only the person can do now (type a code you can't, click what only they can, sign in), on the reply that ends your turn: where they do them, each step with what to copy or the link to open, what you do after, and one button for when they're done, whose click tells you. Instead of a to-do on their Tasks. Calling it again replaces it.",
  inputSchema: {
    type: "object",
    properties: {
      where: { type: "string", description: '"In the Chrome tab, on Meta\'s Business Verification".' },
      steps: {
        type: "array",
        maxItems: LIMITS.moves,
        items: { type: "object", properties: { text: { type: "string", description: '"Type the tax ID in the empty field".' }, copy: { type: "string", description: "What to type or paste, with a copy button." }, link: { type: "string", description: "An https address the step opens." } }, required: ["text"] },
      },
      then: { type: "string", description: 'What you do once they\'re done: "Then I fill in the address and stop before Submit".' },
      done: { ...ACT, description: 'The button, "Done, go on" unless it says.' },
      url: { type: "string", description: WEB_PAGE },
    },
    required: ["steps"],
  },
  part: (args) => ({ move: { where: args.where, steps: args.steps ?? [], then: args.then, done: args.done }, url: args.url }),
  said: "It shows on the reply that ends your turn.",
});
