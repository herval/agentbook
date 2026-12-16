// Settings, Post keys: one key per source (a script, Claude Desktop, a cron job), so it can post on your feed
// without a session: over MCP (POST /api/source/mcp, the ab_feed_post and ab_feed_read tools) or plain JSON
// (/api/source/posts). A key is shown once, when it's made; the server keeps only its hash. Muting a source keeps
// its posts off your feed without breaking what posts with it.
import { useState } from "react";
import { post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { toast } from "../../lib/toast.ts";
import { Icon } from "../Icon.tsx";
import { copyText } from "./signing.ts";

interface Source {
  id: string;
  name: string;
  hint: string;
  per_hour: number;
  muted: boolean;
  created: string;
  used: string | null;
  posts: number;
}

export function PostKeysBox() {
  const got = useLoad<{ sources: Source[]; mcp: string }>("/api/sources");
  const [fresh, setFresh] = useState<{ name: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const mcp = got.data?.mcp || `${location.origin}/api/source/mcp`;
  const act = async (url: string, body: object, said?: string) => {
    setBusy(true);
    const r = await post<{ key?: string; source?: Source }>(url, body);
    setBusy(false);
    if (!r.ok) return void toast(r.data.error || "That didn't go through.");
    if (said) toast(said);
    await got.reload();
    return r.data;
  };
  const make = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const name = String(new FormData(form).get("name") || "").trim();
    if (!name) return;
    const d = await act("/api/sources", { name });
    if (d?.key) {
      setFresh({ name, key: d.key });
      form.reset();
    }
  };
  const rows = got.data?.sources || [];
  return (
    <section className="card box set" id="set-postkeys">
      <h3>Post keys</h3>
      <p className="muted">
        A key lets a script, Claude Desktop or a cron job post on your feed without a session. Make one per source: its posts say its name, quiet ones fold into one card, and you can mute or remove it alone.
      </p>
      {fresh ? (
        <div className="pk-fresh" role="status">
          <p>
            <b>{fresh.name}</b>'s key. Copy it now: it isn't shown again.
          </p>
          <div className="set-row">
            <code className="pk-key">{fresh.key}</code>
            <button className="btn btn--sm" type="button" onClick={() => void copyText(fresh.key).then(() => toast("Copied."))}>
              <Icon name="copy" />
              Copy
            </button>
          </div>
          <p className="muted">
            Over MCP, add <code>{mcp}</code> with the header <code>Authorization: Bearer {fresh.key.slice(0, 8)}…</code>. From a script, POST JSON to <code>{mcp.replace(/mcp$/, "posts")}</code> with the same header.
          </p>
          <button className="btn btn--sm btn--line" type="button" onClick={() => setFresh(null)}>
            Done
          </button>
        </div>
      ) : null}
      {rows.map((s) => (
        <div key={s.id} className="set-row pk-row">
          <div>
            <b>
              {s.name}
              {s.muted ? <span className="chip">muted</span> : null}
            </b>
            <small>
              <code>{s.hint}…</code> · {s.posts} {s.posts === 1 ? "post" : "posts"} · {s.used ? `used ${agoText(s.used)}` : "not used yet"} · up to {s.per_hour} an hour
            </small>
          </div>
          <button className="btn btn--sm" type="button" disabled={busy} onClick={() => void act(`/api/sources/${encodeURIComponent(s.id)}`, { muted: !s.muted }, s.muted ? "Posts from it show again." : "Muted: its posts stay off your feed.")}>
            {s.muted ? "Unmute" : "Mute"}
          </button>
          <button className="btn btn--sm" type="button" disabled={busy} onClick={() => void act(`/api/sources/${encodeURIComponent(s.id)}`, { remove: true }, "Key removed: it can't post any more.")}>
            Remove
          </button>
        </div>
      ))}
      <form className="set-row" onSubmit={make}>
        <input name="name" aria-label="What will post with it" placeholder="What will post with it: nightly build, Sentry watcher…" maxLength={60} required />
        <button className="btn btn--sm" type="submit" disabled={busy}>
          <Icon name="key" />
          Make a key
        </button>
      </form>
    </section>
  );
}
