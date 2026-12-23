import { useEffect, useRef, useState } from "react";
import { appNetwork } from "../../../plugin/shared/mcp-apps.ts";
import type { McpAppCall, McpAppList, McpAppResult, McpAppView } from "../../../plugin/shared/mcp-apps.ts";
import { post } from "../../lib/api.ts";
import { plural } from "../../lib/format.ts";
import { toast } from "../../lib/toast.ts";
import { getDraft, setDraft } from "../../lib/hooks.ts";
import type { Step } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { base64 } from "../pages/artifact.tsx";
import { pageHref } from "../../lib/route.ts";
import { heardMade } from "../../lib/side.ts";
import type { PageRow } from "../../lib/types.ts";
import { keptApp } from "./mcp-relic.ts";
import { hostApp } from "./mcp-host.ts";
import type { AppAction } from "./mcp-host.ts";
import { notionPageTool, notionPreview, recentPages } from "./mcp-notion.ts";

const endpoint = (thread: string) => "/api/sessions/" + encodeURIComponent(thread) + "/mcp-app";

// Claude Code omits UI descriptors from the transcript. Looking them up starts a local Claude
// process, so wait for a click. Keep the reply in this conversation only, even on navigation.
export function useAppFinder(thread: string, candidates: Step[]) {
  const [reply, found] = useState<(McpAppList & { thread: string }) | null>(null);
  const list = reply?.thread === thread ? reply : null;
  const [busy, checking] = useState(false);
  const [message, report] = useState("");
  const current = useRef(0);
  useEffect(() => {
    found(null);
    checking(false);
    report("");
    return () => { current.current++; };
  }, [thread]);

  async function find() {
    const ticket = ++current.current;
    checking(true);
    report("");
    try {
      const { data } = await post<McpAppList>(endpoint(thread), { find: true }, { quiet: true });
      if (ticket !== current.current) return;
      if (!data?.apps) return report(data?.error || "Claude Code couldn't check for apps.");
      found({ thread, apps: data.apps, instance: data.instance });
      const matches = new Set(data.apps.map((a) => a.step));
      const last = candidates.findLast((st) => matches.has(st.id));
      if (!last) return report("No apps found.");
      requestAnimationFrame(() => {
        if (ticket === current.current) document.querySelector('[data-mcp-app="' + CSS.escape(last.id) + '"]')?.scrollIntoView({ block: "nearest" });
      });
    } catch {
      if (ticket === current.current) report("Couldn't reach agentbook.");
    } finally {
      if (ticket === current.current) checking(false);
    }
  }

  const labels = new Map(list?.apps.map(({ step, label }) => [step, label]));
  const control = candidates.length > 0 && (
    <div className="mcp-find">
      <button type="button" className="more-c" data-mcp-find disabled={busy} onClick={() => void find()}>
        <Icon name="grid" /> {busy ? "Finding apps…" : labels.size ? "Refresh apps" : "Find apps"}
      </button>
      <span role="status">{message}</span>
    </div>
  );
  return { labels, instance: list?.instance, control };
}

// Keep the list in this open card only. Reading titles goes through the same one-call
// confirmation and signed, connector-scoped endpoint as a request from a sandboxed app.
function NotionCard({ preview, confirm, call }: {
  preview: ReturnType<typeof notionPreview>;
  confirm: (action: AppAction | null) => void;
  call: (request: McpAppCall) => Promise<McpAppResult>;
}) {
  const [pages, setPages] = useState<ReturnType<typeof recentPages>>(null);
  const [status, setStatus] = useState<"idle" | "review" | "loading" | "failed">("idle");
  function ask() {
    const request = preview.recent;
    if (!request || status === "review" || status === "loading") return;
    setStatus("review");
    let answered = false;
    confirm({ call: request, answer: async (allow) => {
      if (answered) return;
      answered = true;
      confirm(null);
      if (!allow) return setStatus("idle");
      setStatus("loading");
      const rows = await call(request).then(recentPages).catch(() => null);
      setPages(rows);
      setStatus(rows ? "idle" : "failed");
    } });
  }
  return (
    <div className="mcp-confirm mcp-notion">
      {pages ? <>
        <strong>Recent pages</strong>
        {pages.length ? <ul>{pages.map(({ href, title }) => (
          <li key={href}><a href={href} target="_blank" rel="noopener noreferrer"><Icon name="file" /><bdi>{title}</bdi><Icon name="external" /></a></li>
        ))}</ul> : <p>No recent pages.</p>}
      </> : status === "loading" ? <p role="status">Loading recent pages…</p>
        : status === "failed" ? <p role="alert">Notion couldn’t load recent pages.</p>
        : <p>Notion blocks {preview.dashboard ? "the full dashboard" : "embedded pages"} in Agentbook.</p>}
      <div>
        {preview.recent && !pages && (status === "idle" || status === "failed") &&
          <button type="button" className="btn btn--dark btn--sm" onClick={ask}>{status === "failed" ? "Retry" : "Show recent pages"}</button>}
        <a href={preview.href} target="_blank" rel="noopener noreferrer" className="btn btn--line btn--sm">Open in Notion <Icon name="external" /></a>
      </div>
    </div>
  );
}

// Keep the view out of previews and shared feeds. Opening is deliberate: an app runs third-party code
// and may need a passkey. Reopening replays the original result, never the last button press.
export function McpApp({ thread, step, instance }: { thread: string; step: Step; instance?: string }) {
  const [view, show] = useState<McpAppView | null>(null);
  const [online, allow] = useState<boolean | null>(null);
  const sites = [...new Set(Object.values(appNetwork(view?.ui?.csp, location.hostname)).flat())];
  const [busy, loading] = useState(false);
  const [error, fail] = useState("");
  const [action, confirm] = useState<AppAction | null>(null);
  const [review, reviewSave] = useState(false);
  const [saving, save] = useState(false);
  const [saved, kept] = useState("");
  const ref = useRef<HTMLIFrameElement>(null);
  const label = step.mcpApp;
  const notion = view && notionPreview(view, label.server);
  const name = notion ? (notion.dashboard ? "Dashboard" : "Page") : label.tool.replace(notionPageTool, "Pages").replace(/[_-]+/g, " ");
  const url = endpoint(thread);

  async function keep() {
    reviewSave(false);
    save(true);
    try {
      const files = Object.fromEntries(await Promise.all(Object.entries(keptApp(view, label.server)).map(async ([file, data]) => [file, await base64(new TextEncoder().encode(data))])));
      const r = await post<{ id: string; page: PageRow; web?: { missed: unknown[] } }>("/api/pages/artifact", { files, appResources: online ? appNetwork(view.ui?.csp, location.hostname).resourceDomains : [], title: label.title + " · " + name });
      if (r.ok) {
        heardMade("page", r.data.page);
        kept(r.data.id);
        const missed = r.data.web?.missed.length;
        if (missed) toast("Saved without " + plural(missed, "external file") + ".");
      }
    } catch {
      fail("Couldn't save the app.");
    } finally {
      save(false);
    }
  }

  async function open() {
    fail("");
    loading(true);
    try {
      const { data } = await post<{ view: McpAppView }>(url, { step: step.id, instance }, { quiet: true });
      if (data?.view) {
        const network = appNetwork(data.view.ui?.csp, location.hostname);
        allow(Object.values(network).some((list) => list.length) ? null : false);
        show(data.view);
      }
      else fail(data?.error || "The machine didn't return the app.");
    } catch {
      fail("Couldn't reach agentbook.");
    } finally {
      loading(false);
    }
  }

  async function callTool(call: McpAppCall) {
    const { data } = await post<{ result: McpAppResult }>(url, { step: step.id, instance, call }, { quiet: true }).catch(() => ({ data: null }));
    if (data?.result) return data.result;
    throw new Error(data?.error || "No confirmation received. Check before repeating the call.");
  }

  useEffect(() => {
    if (!view || online === null || !ref.current) return;
    return hostApp(ref.current, view, online, {
      confirm,
      fail: (why) => { fail(why); show(null); confirm(null); reviewSave(false); },
      async call(call: McpAppCall) {
        try { return await callTool(call); }
        catch (e) { fail(e.message); throw e; }
      },
      draft: (text) => {
        const key = "c:" + thread;
        setDraft(key, [getDraft(key), text].filter(Boolean).join("\n\n"));
        requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-draft="' + CSS.escape(key) + '"]')?.focus());
      },
    });
  }, [view, online, thread, url, step.id, instance]);

  return (
    <section className="mcp-app" aria-label={label.title} data-mcp-app={step.id}>
      <div className="mcp-head">
        <Icon name="grid" />
        <strong>{label.title}</strong>
        <span>{name}</span>
        {saved ? <a className="btn btn--line btn--sm" href={pageHref(saved)}>Saved copy</a> : view && !notion && online !== null && <button type="button" className="btn btn--line btn--sm" disabled={saving} onClick={() => reviewSave(!review)}>{saving ? "Saving…" : "Save copy"}</button>}
        <button className="btn btn--line btn--sm" type="button" disabled={busy} aria-expanded={!!view} onClick={() => {
          if (view) { show(null); confirm(null); reviewSave(false); fail(""); }
          else void open();
        }}>{view ? "Close" : busy ? "Opening…" : error ? "Retry" : "Open"}</button>
      </div>
      {review && <div className="mcp-save mcp-confirm">
        <p>Anyone you share the copy with can read the tool inputs and original result.</p>
        <button type="button" className="btn btn--dark btn--sm" onClick={keep}>Save to Artifacts</button>
      </div>}
      {error && <p role="alert">{error}</p>}
      {notion ? <NotionCard preview={notion} confirm={confirm} call={callTool} /> : view && (online === null ? (
        <div className="mcp-confirm mcp-network">
          <strong>Allow the app to exchange data with these sites?</strong>
          <pre>{sites.join("\n")}</pre>
          <button type="button" className="btn btn--line btn--sm" onClick={() => allow(false)}>Block sites</button>
          <button type="button" className="btn btn--dark btn--sm" onClick={() => allow(true)}>Allow once</button>
        </div>
      ) : <iframe ref={ref} title={label.title + " · " + name} sandbox="allow-scripts" referrerPolicy="no-referrer" />)}
      {action && (
        <div className="mcp-confirm" role="group" aria-label="App request">
          <strong>{"call" in action ? label.server + " · " + action.call.name : "text" in action ? "Add to reply?" : "Open link?"}</strong>
          <pre>{"call" in action ? JSON.stringify(action.call.arguments, null, 2) : "text" in action ? action.text : action.link}</pre>
          <button type="button" className="btn btn--line btn--sm" onClick={() => action.answer(false)}>Decline</button>
          <button type="button" className="btn btn--dark btn--sm" onClick={() => { fail(""); action.answer(true); }}>{"call" in action ? "Allow once" : "text" in action ? "Add to reply" : "Open link"}</button>
        </div>
      )}
    </section>
  );
}
