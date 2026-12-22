// What an app's frame asks agentbook for (`claude.use`, server/app-bridge.ts): each call it makes comes here as a
// message, goes to the server as whoever is looking (POST /api/pages/:id/use, server/api/app-data.ts), and its answer
// goes back. Only for the app as it is: an older version, shown from Versions, gets nothing. Two things are done here:
// saving a file (downloads), which is the browser's, and turning the bytes a frame sends into what a request holds.
import { opOf } from "../../../plugin/shared/relic.ts";
import { onHello, onStream } from "../../lib/live.ts";
import { fileSize } from "../../lib/format.ts";
import { getApp } from "../../lib/store.ts";
import { signedOut } from "../../lib/session.ts";
import { toast } from "../../lib/toast.ts";
import type { PageRec } from "./pages.ts";

type Fault = { code: string; message: string; [k: string]: unknown };
type Answer = { value?: unknown; error?: Fault };
export type Asked = { id?: unknown; op?: unknown; args?: unknown };
const no = (code: string, message: string): Answer => ({ error: { code, message } });

async function ask(page: string, op: string, args: object, more: object = {}): Promise<Answer> {
  try {
    const res = await fetch(`/api/pages/${encodeURIComponent(page)}/use`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, args, ...more }) });
    if (res.status === 401) signedOut();
    const data = await res.json().catch(() => null);
    return res.ok && data ? data : no(res.status === 404 || res.status === 403 || res.status === 401 ? "revoked" : "unavailable", data?.error || "agentbook couldn't answer.");
  } catch {
    return no("unavailable", "agentbook can't be reached.");
  }
}
const base64 = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });

/* ---------- a file saved to your device ---------- */

// What a file may be: pictures, sounds, documents and data, never a program.
const SAVED = /\.(gif|png|jpe?g|webp|mp4|webm|txt|json|md|docx|pptx|epub|csv|ttf|html|svg|pdf|xlsx|zip|fig|ics|mp3|m4a|tiff?|otf|woff2|psd|ai|sketch|step|stp|stl)$/i;
let offered = false;
// Right after a click in the app, the file is saved; otherwise you're asked (it took the app a while to make, or it
// wasn't your click).
function save(p: PageRec, filename: unknown, blob: unknown): Promise<Answer> {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: what a file's name can't have
  const name = String(filename || "").replace(/[\u0000-\u001f\u007f\u200b-‏‪-‮⁦-⁩/\\:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(-160);
  if (!(blob instanceof Blob) || !blob.size || !name) return Promise.resolve(no("bad_request", "save takes { filename, data }."));
  if (!SAVED.test(name)) return Promise.resolve(no("rejected_extension", `Couldn't save "${name}": a page can't save that kind of file.`));
  const go = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([blob], { type: "application/octet-stream" }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  };
  if (navigator.userActivation?.isActive) {
    go();
    return Promise.resolve({ value: { status: "saved" } });
  }
  if (offered) return Promise.resolve(no("rate_limited", "You're being asked about a file already."));
  offered = true;
  return new Promise((resolve) => {
    const done = (a: Answer) => {
      offered = false;
      clearTimeout(t);
      resolve(a);
    };
    const t = setTimeout(() => done(no("declined", "It wasn't saved.")), 5200);
    toast(`${p.title} made a file: ${name} (${fileSize(blob.size)}).`, {
      label: "Save",
      run: () => {
        go();
        done({ value: { status: "saved" } });
      },
    });
  });
}

/* ---------- a call ---------- */

// The frames that read rows, each with its app: told when the app's change, and all of them again after the stream was
// lost (what changed meanwhile isn't known).
const reading = new Map<HTMLIFrameElement, string>();
const say = (f: HTMLIFrameElement, m: object) => f.contentWindow?.postMessage({ relic: 1, agentbook: 1, ...m }, "*");
const watch = (page: string) => ask(page, "db.watch", {}, { live: getApp().liveId || undefined });
onStream("app", (raw) => {
  const d = raw as { page?: string; at?: string[] };
  for (const [f, page] of reading) if (page === d.page) say(f, { type: "changed", at: d.at || null });
});
onHello(() => {
  for (const page of new Set(reading.values())) void watch(page);
  for (const f of reading.keys()) say(f, { type: "changed", at: null });
});
export const readsNoMore = (f: HTMLIFrameElement) => void reading.delete(f);

// `old`: the older version its frame shows, which is given nothing but its own queries' answers. `shown`: the version its frame is running, which is what it saves over. `saving(on)`: it's saving some of its files
// itself, after which the frame stays as it is (`stay`), as its page goes on from what it has.
export async function answerUse(f: HTMLIFrameElement, p: PageRec, m: Asked, { old, shown, saving }: { old: number; shown: number; saving: (on: boolean, stay?: number) => void }) {
  const op = opOf(String(m.op || ""));
  const args = (m.args && typeof m.args === "object" ? m.args : {}) as Record<string, unknown>;
  const got = await (async (): Promise<Answer> => {
    if (op === "dash.query") return ask(p.id, op, args, old ? { v: old } : {});
    if (old) return op === "use" ? { value: null } : no("not_granted", "Only the latest version does that.");
    if (op === "downloads.save") return save(p, args.filename, args.blob);
    if (op === "db.watch") {
      reading.set(f, p.id);
      return watch(p.id);
    }
    if (op === "assets.upload") return args.blob instanceof Blob ? ask(p.id, op, { type: args.type, b64: await base64(args.blob) }) : no("invalid_request", "upload takes a Blob.");
    if (op !== "artifact.publish") return ask(p.id, op, args);
    if (typeof args.html === "string") return ask(p.id, op, { html: args.html, base: shown });
    const files: Record<string, object | null> = {};
    for (const [path, x] of Object.entries((args.files || {}) as Record<string, { blob?: unknown; delete?: boolean; ifMatch?: unknown } | null>)) files[path] = !x ? null : { ...("ifMatch" in x ? { ifMatch: x.ifMatch } : {}), ...(x.delete ? { delete: true } : { b64: x.blob instanceof Blob ? await base64(x.blob) : "" }) };
    saving(true);
    const r = await ask(p.id, op, { files, base: shown });
    const v = r.value as { version?: string; alone?: boolean } | undefined;
    saving(false, v?.alone ? Number(v.version) : undefined);
    return r;
  })().catch((e): Answer => no("unavailable", e?.message || "It failed."));
  const value = got.value as { alone?: boolean } | undefined;
  if (op === "artifact.publish" && value) delete value.alone;
  say(f, { type: "used", id: m.id, ...(got.error ? { error: got.error } : { value: got.value ?? null }) });
}
