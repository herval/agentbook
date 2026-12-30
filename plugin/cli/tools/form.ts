import { tool, text } from "./tool.ts";
import { askWaitSeconds, holding, waitFor } from "./ask.ts";
import { FIELD_KINDS, FIELDS_MAX, OPTIONS_MAX } from "../../shared/forms.ts";
import { WEB_PAGE } from "../web-pages.ts";

export default tool({
  name: "ab_form",
  description: `Ask the person several things at once, as one form on your thread and their Needs you: up to ${FIELDS_MAX} fields, one Send, and all the answers come back together, a line each by label. Use it when you need 2 or more answers; for one, ab_ask. Fill in what you can guess (value), so often all that's left is Send. A form holds the work it decides, as a question does: do only what doesn't depend on it, then end your turn; the answers start your next one. A key never goes in a form: ab_ask, kind secret.`,
  inputSchema: {
    type: "object",
    properties: {
      title: { type: "string", description: "What the form is about, in a few words: \"Winter release details\"." },
      detail: { type: "string", description: "One sentence of context, in Markdown, only when the fields don't say enough." },
      fields: {
        type: "array",
        minItems: 1,
        maxItems: FIELDS_MAX,
        description: "The fields, the ones that matter most first.",
        items: {
          type: "object",
          properties: {
            label: { type: "string", description: "A plain noun of one to three words, different for each field: \"Ship date\". With its unit, if it has one: \"Budget in dollars\"." },
            kind: { type: "string", enum: [...FIELD_KINDS], description: "text: a line. long: a few lines. number. date. choice: pick one of options. several: pick any of options. switch: yes or no. file: they send one, and you get its path. Defaults to choice when options are given, else text." },
            options: { type: "array", items: { type: "string" }, description: `For choice and several: 2 to ${OPTIONS_MAX}, each 'Label' or 'Label|what it means'.` },
            value: { type: "string", description: "What it starts with, for them to keep or change: text, a number, a date as YYYY-MM-DD, an option's label, labels joined by commas, or on/off. Never fill in a yes to spending, sending or deleting." },
            placeholder: { type: "string", description: "What to type, shown in the empty box." },
            optional: { type: "boolean", description: "They can leave it empty." },
            min: { type: "number", description: "For number: the least it can be." },
            max: { type: "number", description: "For number: the most it can be." },
          },
          required: ["label"],
        },
      },
      key: { type: "string", description: "Stable id. Asking again with the same key replaces the open form." },
      url: { type: "string", description: WEB_PAGE },
      wait_seconds: { type: "number", description: "Wait up to this many seconds for the answers before returning, as ab_ask does. Leave it out to end your turn and be woken by them." },
    },
    required: ["title", "fields"],
  },
  brief: "ab_form: when you need 2 or more answers at once: one form with a field each (text, number, date, picks, a switch, a file), filled in with your guesses, instead of several ab_ask or a list of questions in your reply.",
  async run(args, { who, call, driven }) {
    const { id } = await call("POST", "/questions", { kind: "form", title: args.title, detail: args.detail, fields: args.fields, key: args.key, url: args.url, ...(who.sub ? { sub: who.sub } : {}) });
    const wait = askWaitSeconds(who.proc, args.wait_seconds);
    const open = holding({ driven, defaulted: false, until: null, sub: !!who.sub });
    if (!wait) return text(`Asked (form ${id}): it's in their Needs you${who.sub ? ", as from your subthread" : ""}. ${open}`);
    return waitFor(id, { wait, open, call });
  },
});
