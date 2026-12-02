// What a thread has running, beside its conversation (the Workbench's Preview tab): the servers that listen from its
// folder on its machine (a dev server it started), as its machine says (read.ports, plugin/cli/ports.ts), one of them
// in a frame at http://localhost:<port>, with its address to change, Reload and Open in a new tab. The frame loads it
// as this browser sees localhost, so it's the thread's server where the browser runs on the thread's machine; for a
// thread on another machine it says where it runs instead. Asked again when the thread changes (its turn ends, a step)
// and with Look again, never on a timer.
import { useEffect, useState } from "react";
import { getJSON } from "../../lib/api.ts";
import { useApp } from "../../lib/store.ts";
import type { Thread } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";

interface Server {
  port: number;
  host: string;
  pid: number;
  command: string;
}

const urlOf = (port: number, path = "/") => `http://localhost:${port}${path.startsWith("/") ? path : `/${path}`}`;
// What's after the port in an address typed into its bar ("localhost:5173/admin", "/admin", "admin"), or null for one
// that isn't on localhost.
function pathIn(typed: string, port: number): { port: number; path: string } | null {
  const t = typed.trim();
  const m = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1)(?::(\d+))?(\/.*)?$/i.exec(t);
  if (m) return { port: m[1] ? Number(m[1]) : port, path: m[2] || "/" };
  if (/^[a-z]+:\/\//i.test(t) || /^[\w-]+\.[\w.-]+/.test(t)) return null;
  return { port, path: t.startsWith("/") ? t : `/${t}` };
}

export function PreviewPane({ s }: { s: Thread }) {
  const here = useApp((st) => st.data?.machine);
  const [got, setGot] = useState<{ ports: Server[] } | null | "asking">("asking");
  const [asked, ask] = useState(0);
  const [port, setPort] = useState(0);
  const [path, setPath] = useState("/");
  const [typed, setTyped] = useState("");
  const [load, reload] = useState(0);
  // Asked as it opens, when the thread changes, and with Look again.
  useEffect(() => {
    let on = true;
    getJSON<{ ports: Server[] }>(`/api/sessions/${encodeURIComponent(s.id)}/ports`)
      .catch(() => null)
      .then((r) => on && setGot(r && Array.isArray(r.ports) ? r : null));
    return () => void (on = false);
  }, [s.id, s.updated, asked]);
  const ports = got && got !== "asking" ? got.ports : [];
  const at = ports.find((p) => p.port === port) || ports[0];
  useEffect(() => {
    if (at && at.port !== port) {
      setPort(at.port);
      setPath("/");
    }
  }, [at?.port]);
  const url = at ? urlOf(at.port, path) : "";
  useEffect(() => setTyped(url.replace(/^http:\/\//, "")), [url]);
  // A thread on another machine: its localhost isn't this browser's.
  const elsewhere = !!s.machine && !!here && s.machine !== here;
  if (got === "asking") return <p className="wb-note muted">Looking for what it has running…</p>;
  if (!got)
    return (
      <div className="pv-none">
        <p className="wb-note">{s.machine || "Its machine"} didn't say what it has running.</p>
        <button type="button" className="btn btn--line btn--sm" onClick={() => ask((n) => n + 1)}>
          Look again
        </button>
      </div>
    );
  if (!at)
    return (
      <div className="pv-none">
        <Icon name="globe" />
        <p>
          Nothing listens from <code>{s.cwd || s.root}</code> on {s.machine || "its machine"}. A server it starts there (a dev server, say) shows here.
        </p>
        <button type="button" className="btn btn--line btn--sm" data-pv-again onClick={() => ask((n) => n + 1)}>
          <Icon name="sync" />
          Look again
        </button>
      </div>
    );
  const go = () => {
    const to = pathIn(typed, at.port);
    if (!to) return setTyped(url.replace(/^http:\/\//, ""));
    if (to.port !== at.port && ports.some((p) => p.port === to.port)) setPort(to.port);
    setPath(to.path);
    reload((n) => n + 1);
  };
  return (
    <section className="pv" aria-label="Preview">
      <header className="pv-bar">
        {ports.length > 1 && (
          <span className="pv-ports" role="tablist" aria-label="Its servers">
            {ports.map((p) => (
              <button
                key={p.port}
                type="button"
                role="tab"
                aria-selected={p.port === at.port}
                className={p.port === at.port ? "is-on" : undefined}
                title={`${p.command}, process ${p.pid}`}
                onClick={() => {
                  setPort(p.port);
                  setPath("/");
                }}
              >
                {p.port}
              </button>
            ))}
          </span>
        )}
        <button type="button" className="term-btn" title="Reload" aria-label="Reload" data-pv-reload onClick={() => reload((n) => n + 1)}>
          <Icon name="sync" />
        </button>
        <form
          className="pv-addr"
          onSubmit={(e) => {
            e.preventDefault();
            go();
          }}
        >
          <input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Its address" spellCheck={false} title={`${at.command}, process ${at.pid}, on ${s.machine || "its machine"}`} />
        </form>
        <a className="term-btn" href={url} target="_blank" rel="noreferrer" title="Open in a new tab" aria-label="Open in a new tab">
          <Icon name="external" />
        </a>
      </header>
      {elsewhere ? (
        <div className="pv-none">
          <Icon name="laptop" />
          <p>
            It runs on {s.machine}: <code>{url}</code> there. This browser's localhost is {here}'s.
          </p>
        </div>
      ) : (
        <iframe key={`${at.port}:${load}`} className="pv-frame" src={url} title={`Preview of ${url}`} data-pv-frame />
      )}
    </section>
  );
}
