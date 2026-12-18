// Settings, Post keys: one key per source (a script, Claude Desktop, a cron job), so it can post on your feed
// without a session: over MCP (POST /api/source/mcp, the ab_feed_post and ab_feed_read tools) or plain JSON
// (/api/source/posts). A key is shown once, when it's made; the server keeps only its hash. Muting a source keeps
// its posts off your feed without breaking what posts with it.
import { useState } from "react";
import { post } from "../../lib/api.ts";
import { agoText, plural } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { toast } from "../../lib/toast.ts";
import { SetAct, SetCard, SetDialog, SetRow, SetRows, SetSwitch } from "./SetRows.tsx";
import { SureButton } from "./Settings.tsx";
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
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mcp = got.data?.mcp || `${location.origin}/api/source/mcp`;
  const rows = got.data?.sources || [];
  const shown = rows.find((s) => s.id === open) || null;
  // post() says why when one doesn't go through.
  const act = async (url: string, body: object) => {
    setBusy(true);
    const r = await post<{ key?: string; source?: Source }>(url, body);
    if (r.ok) await got.reload();
    setBusy(false);
    return r.ok ? r.data : null;
  };
  const make = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name") || "").trim();
    if (!name) return;
    const d = await act("/api/sources", { name });
    if (!d?.key) return;
    setAdding(false);
    setFresh({ name, key: d.key });
  };
  const change = (s: Source, body: object) => act(`/api/sources/${encodeURIComponent(s.id)}`, body);
  const copy = (text: string, what: string) => (
    <button className="btn btn--sm" type="button" aria-label={`Copy ${what}`} onClick={() => void copyText(text, "Copied.")}>
      Copy
    </button>
  );
  return (
    <SetCard
      id="postkeys"
      title="Post keys"
      acts={
        <SetAct aria-label="Add post key" aria-expanded={adding} onClick={() => setAdding(!adding)}>
          Add
        </SetAct>
      }
    >
      {adding ? (
        <form className="set-form" onSubmit={make}>
          <input name="name" aria-label="Name" placeholder="Nightly build" maxLength={60} autoFocus required />
          <button className="btn btn--dark" type="submit" disabled={busy}>
            Add
          </button>
        </form>
      ) : null}
      {fresh ? (
        <div className="pk-fresh" role="status">
          <div className="pk-fresh-h">
            <b>{fresh.name}</b>
            <button className="btn btn--sm btn--line" type="button" onClick={() => setFresh(null)}>
              Done
            </button>
          </div>
          <p>Copy the key now. Shown only once.</p>
          <SetRows>
            <SetRow name="Key" sub={<code className="pk-key">{fresh.key}</code>} end={copy(fresh.key, "key")} />
            <SetRow name="Header" sub={<code>Authorization: Bearer {fresh.key.slice(0, 8)}…</code>} end={copy(`Authorization: Bearer ${fresh.key}`, "header")} />
            <SetRow name="MCP" sub={<code>{mcp}</code>} end={copy(mcp, "MCP address")} />
            <SetRow name="JSON" sub={<code>{mcp.replace(/mcp$/, "posts")}</code>} end={copy(mcp.replace(/mcp$/, "posts"), "JSON address")} />
          </SetRows>
        </div>
      ) : null}
      {rows.length ? (
        <SetRows>
          {rows.map((s) => (
            <SetRow key={s.id} name={s.name} sub={s.posts ? plural(s.posts, "post") : null} end={s.muted ? "Muted" : s.used ? `Used ${agoText(s.used)}` : "Not used yet"} open={() => setOpen(s.id)} />
          ))}
        </SetRows>
      ) : got.data && !adding ? (
        <p className="set-none">No post keys yet.</p>
      ) : null}
      {shown ? (
        <SetDialog
          key={shown.id}
          title={shown.name}
          open
          onClose={() => setOpen(null)}
          acts={
            <SureButton className="btn set-red" ask={`Remove ${shown.name}?`} disabled={busy} run={() => change(shown, { remove: true })}>
              Remove
            </SureButton>
          }
        >
          <SetRows>
            <SetSwitch name="Muted" on={shown.muted} disabled={busy} change={(muted) => void change(shown, { muted })} />
            <SetRow name="Key" end={<code>{shown.hint}…</code>} />
            <SetRow name="Posts" end={shown.posts} />
            <SetRow name="Limit" end={`${shown.per_hour} an hour`} />
            <SetRow name="Used" end={shown.used ? agoText(shown.used) : "Not yet"} />
          </SetRows>
        </SetDialog>
      ) : null}
    </SetCard>
  );
}
