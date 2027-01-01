import { useEffect, useRef, useState } from "react";
import { checkedValue, codeRoute } from "../../../plugin/shared/flow-values.ts";
import { checkRun } from "../../../plugin/shared/routines.ts";
import type { DraftStep } from "../../../plugin/shared/pipeline-draft.ts";

type Sample = { input?: unknown; replies?: Record<string, unknown> };
type Preview = { ok?: boolean; error?: string; memo?: object; out?: { output?: unknown }; requests?: unknown[]; log?: string[] };
const shown = (value: unknown) => JSON.stringify(value, null, 2);

function tryModule(step: DraftStep, sample: Sample, signal: AbortSignal) {
  return new Promise<Preview>((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.sandbox.add("allow-scripts");
    const { port1, port2 } = new MessageChannel();
    const clear = () => {
      frame.remove();
      clearTimeout(timer);
      port1.close();
      signal.removeEventListener("abort", cancel);
    };
    const cancel = () => { clear(); reject(Error("Preview stopped.")); };
    const timer = setTimeout(() => { clear(); reject(Error("Preview exceeded 5 seconds.")); }, 5000);
    signal.addEventListener("abort", cancel);
    port1.onmessage = (e) => {
      clear();
      try { resolve(JSON.parse(e.data)); } catch { reject(Error("Preview needs a JSON result.")); }
    };
    frame.onload = () => frame.contentWindow?.postMessage({ code: step.script.code, reach: step.script.reach, sample }, "*", [port2]);
    frame.src = "/flow-step-preview";
    document.body.append(frame);
  });
}

// An example, never an imported module in the app's own origin. Use the same
// validators and route evaluator as the CLI, without writing to a store.
export function TestStep({ step, steps }: { step: DraftStep; steps: DraftStep[] }) {
  const [input, type] = useState("");
  const [replies, respond] = useState("");
  const [result, display] = useState<{ error?: string; data?: string }>();
  const [busy, setBusy] = useState(false);
  const current = useRef<AbortController>(null);
  useEffect(() => {
    setBusy(false);
    display(undefined);
    return () => current.current?.abort();
  }, [JSON.stringify(step), input, replies]);
  const run = async () => {
    const controller = current.current = new AbortController();
    const details: Record<string, unknown> = {};
    setBusy(true);
    display(undefined);
    try {
      const sample = { input: checkedValue(input.trim() ? JSON.parse(input) : null), replies: replies.trim() ? JSON.parse(replies) : {} };
      if (!sample.replies || typeof sample.replies !== "object" || Array.isArray(sample.replies)) throw Error("Enter a JSON object for sample responses.");
      const raw = await tryModule(step, sample, controller.signal);
      if (raw?.requests?.length) details.requests = raw.requests;
      if (raw?.log?.length) details.log = raw.log;
      if (!raw?.ok) throw Error(raw?.error || "No result.");
      const grant = step.script.dashboard;
      const result = checkRun(raw, { page: grant?.page, keeps: grant?.keeps, checkWrite: (_, { widgets }) => ({ widgets, changes: [] }) });
      if (!result.ok) throw Error(result.error);
      if (result.ask && steps.length > 1) throw Error("Add an approval step to ask for a decision.");
      const output = checkedValue(raw.out?.output, step.outputType);
      const { edge, reason } = codeRoute(step, output);
      const next = step.to[(edge || 1) - 1];
      const destination = step.gates[0]?.name || (next.stage === "end" ? "End" : steps.find((s) => s.id === next.stage)?.name);
      display({ data: shown({
        summary: result.summary || undefined, output, route: [reason, destination].filter(Boolean).join(" → "),
        widgets: result.widgets?.length ? result.widgets : undefined, memo: raw.memo && Object.keys(raw.memo).length ? raw.memo : undefined,
        notable: result.notable || undefined, question: result.ask || undefined, ...details,
      }) });
    } catch (e) {
      if (!controller.signal.aborted) display({ error: e.message, data: Object.keys(details).length ? shown(details) : "" });
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  return <details className="step-preview">
    <summary>Test step</summary>
    <label className="pw-f">Sample input<textarea rows={2} value={input} spellCheck={false} onChange={(e) => type(e.target.value)} placeholder={'{"failed": 2}'} /></label>
    <label className="pw-f">Sample responses<textarea rows={2} value={replies} spellCheck={false} onChange={(e) => respond(e.target.value)} placeholder={'{"sh git": {"stdout": "main"}, "server/tool": {"data": []}}'} /></label>
    <button type="button" className="btn btn--line btn--sm" onClick={run} disabled={busy || !step.script.code.trim()}>{busy ? "Testing…" : "Run sample"}</button>
    {result?.error && <p role="alert" className="pipe-error">{result.error}</p>}
    {result?.data && <pre className="rt-code rt-code--wrap">{result.data}</pre>}
  </details>;
}
