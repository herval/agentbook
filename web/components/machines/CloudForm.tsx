// A machine in the cloud: a sandbox on your boat account, from an image of yours, with a repo to start in; or a VM on
// your exe.dev account or a Sprite on your Fly.io one, which installs agentbook and joins your account through the relay
// (SetupForm). On Add a
// workspace it's under In the cloud; on a connector's card and in Add machine it's a modal of its own (`step`).
// What's typed so far stays in this tab's memory (secrets' values too) until the machine is made, wherever it shows.
import type { FormEvent, ReactNode } from "react";
import { create } from "zustand";
import { post } from "../../lib/api.ts";
import { useLoad } from "../../lib/hooks.ts";
import { CLOUDS, askedOf, cloudName, cloudNameOf, cloudOf, sizeFace } from "../../lib/images.ts";
import type { BoatChoice, CloudFormState } from "../../lib/images.ts";
import { connectorsHref, go } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { ImagesView } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { ModalForm, ModalHead, ModalSec } from "../ModalForm.tsx";
import type { ModalStep } from "../ModalForm.tsx";
import { ConnectorBrand } from "../tasks/connectors.tsx";
import { Opt } from "./Opt.tsx";
import type { OptChoice } from "./Opt.tsx";

const useCloudForm = create<{ form: CloudFormState | null }>(() => ({ form: null }));
const blank = (image: string): CloudFormState => ({ connector: "", image, size: "", repo: "", name: "", secrets: {}, busy: false, error: null });

// `kind`, `connector`: only that kind of cloud, or that one connection; every one you have otherwise. `image`: the
// image to start from, from an image's New machine from it. `repos`: your repos on GitHub (owner/repo), offered as you
// type. `step`: it's a modal's. A dialog supplies onMade to handle completion on its own page.
interface CloudProps {
  kind?: string;
  connector?: string;
  image?: string;
  repos?: string[];
  step?: ModalStep;
  onMade?: () => void;
}
export function CloudForm({ kind, connector, image = "", repos = [], step, onMade }: CloudProps) {
  const data = useApp((s) => s.data);
  const L = useLoad<ImagesView>("/api/images", data?.images || []);
  const f = useCloudForm((s) => s.form) || blank(image);
  const setForm = (x: Partial<CloudFormState>) => useCloudForm.setState((s) => ({ form: { ...(s.form || f), ...x } }));
  const d = L.data;
  const failed = L.error && !d ? L.error : null;
  const boat: BoatChoice[] = d?.boat || (data?.connectors || []).filter((c) => c.kind === "boat").map((c) => ({ id: c.id, name: c.name, off: c.off, settings: {} }));
  // Those whose machines set themselves up, with nothing of /api/images (exe.dev, Fly.io).
  const others: BoatChoice[] = (data?.connectors || []).filter((c) => CLOUDS[c.kind]?.setup).map((c) => ({ id: c.id, kind: c.kind, name: c.name, off: c.off, settings: { size: c.settings?.size } }));
  const images = failed ? [] : d?.images || null;
  const conns = [...boat, ...others].filter((c) => !c.off && (!kind || (c.kind || "boat") === kind) && (!connector || c.id === connector));
  // In a modal, what it says while it has no form to show is under the same head.
  const say = (words: ReactNode) =>
    step ? (
      <>
        <ModalHead mark={<ConnectorBrand kind={kind} cat="cloud" size="sm" />} title={`New machine on ${cloudName(kind)}`} {...step} />
        <div className="modal-body">
          <ModalSec>{words}</ModalSec>
        </div>
      </>
    ) : (
      <>{words}</>
    );
  if (!conns.length)
    // One connected a moment ago isn't in what this page last read yet.
    return step
      ? say(<p className="muted">Reading your {cloudName(kind)} account…</p>)
      : say(
          <p className="muted">
            <a href={connectorsHref()}>Connect exe.dev, boat or Fly.io</a> first.
          </p>,
        );
  const conn = conns.find((c) => c.id === f.connector) || conns[0];
  const pick = conns.length > 1 && <Pick step={step} name="connector" label="connector" at="Account" face={conn.name} value={conn.id} options={conns.map((c) => ({ value: c.id, text: kind ? c.name : `${c.name} · ${cloudName(c.kind)}` }))} onChange={(v) => setForm({ connector: v, image: "", size: "" })} />;
  if (cloudOf(conn.kind).setup) return <SetupForm conn={conn} pick={pick} repos={repos} step={step} onMade={onMade} />;
  if (!images) return say(<p className="muted">Reading your images…</p>);
  const unreachable = d?.unreachable || failed;
  if (unreachable) return say(<p className="auth-err">{unreachable}</p>);
  const mine = images.filter((i) => i.connector === conn.id);
  const img = mine.find((i) => i.id === f.image) || null;
  const size = f.size || (img ? img.def.size : conn.settings?.size) || "default";
  const asked = askedOf(img);
  // The same field, typed or picked.
  const field = (name: keyof CloudFormState) => (v: string) => setForm(name === "image" ? { image: v, size: "" } : { [name]: v });

  const make = async (e: FormEvent) => {
    e.preventDefault();
    if (f.busy) return;
    const connector = conn.id;
    const repo = f.repo.trim();
    setForm({ busy: true, error: null });
    // With a passkey, the server answers with what to sign, and post() signs it and sends it again.
    const r = await post<{ machine: string; folder?: string; setting?: boolean }>("/api/cloud/machines", { connector, ...(f.image ? { image: f.image } : {}), ...(f.size ? { size: f.size } : {}), ...(repo ? { repo } : {}), ...(f.name.trim() ? { name: f.name.trim() } : {}), secrets: Object.fromEntries(Object.entries(f.secrets).filter(([, v]) => v)) });
    if (!r.ok) return setForm({ busy: false, error: r.data.passkey ? null : r.data.error || "Couldn't make it." });
    const made = r.data;
    useCloudForm.setState({ form: null });
    // Its repo is a workspace of yours, with its checkout there: its machine trusts that folder once it's on.
    if (repo && made.folder) await post("/api/workspaces", { repo, folder: { machine: made.machine, path: made.folder } });
    toast(`${made.machine} is starting on boat. ${made.setting ? "It sets itself up first, which takes a few minutes." : "It's On in a moment."}`);
    if (onMade) onMade();
    else go(`#/machines/${encodeURIComponent(made.machine)}`);
  };

  const picks = (
    <>
      <Pick step={step} name="image" label="image" at="Image" face={img ? img.name : "Basic"} value={img?.id || ""} options={[{ value: "", text: "Basic · Claude Code" }, ...mine.map((i) => ({ value: i.id, text: `${i.name} · ${i.built ? `v${i.built.v} built` : "not built"}` }))]} onChange={field("image")} />
      <Pick step={step} name="size" label="size" at="Size" face={sizeFace(size, d?.sizes)} value={size} options={Object.entries(d?.sizes || {}).map(([k, v]) => ({ value: k, text: `${k} · ${v}` }))} onChange={field("size")} />
    </>
  );
  return (
    <Frame
      kind="boat"
      step={step}
      note={`Bills your boat account${conn.settings?.org && conn.settings.org.toLowerCase() !== "personal" ? ` (${conn.settings.org}'s wallet)` : ""} while it's on.`}
      f={f}
      onSubmit={make}
    >
      {step && pick}
      <RepoField f={f} repos={repos} label="Repo (optional)" onChange={field("repo")} />
      {step ? (
        <div className="two">{picks}</div>
      ) : (
        <div className="cloud-row">
          {picks}
          {pick}
        </div>
      )}
      <label className="field">
        <span>Name</span>
        <input name="name" value={f.name} onChange={(e) => field("name")(e.target.value)} placeholder={cloudNameOf(f.repo)} maxLength={60} autoCapitalize="off" autoComplete="off" spellCheck={false} />
      </label>
      {asked.length > 0 && (
        <>
          <p className="ws-sub">Secrets</p>
          {asked.map((k) => (
            <label key={k} className="field">
              <span>
                <code>{k}</code>
              </span>
              {k === "CLAUDE_CODE_OAUTH_TOKEN" && (
                <small>
                  From <code>claude setup-token</code>
                </small>
              )}
              <input type="password" name={`secret:${k}`} value={f.secrets?.[k] || ""} onChange={(e) => setForm({ secrets: { ...f.secrets, [k]: e.target.value } })} autoComplete="off" spellCheck={false} placeholder="Paste it here, or later on the machine's page" />
            </label>
          ))}
        </>
      )}
    </Frame>
  );
}

// What's around either cloud's fields: on a page, the button under them; in a modal (`step`), its head and its foot.
// `note`: what it'll cost.
function Frame({ kind, step, note, f, onSubmit, children }: { kind: string; step?: ModalStep; note?: string; f: CloudFormState; onSubmit: (e: FormEvent) => void; children: ReactNode }) {
  const made = f.busy ? "Making it…" : "Make the machine";
  if (step)
    return (
      <ModalForm
        mark={<ConnectorBrand kind={kind} cat="cloud" size="sm" />}
        title={`New machine on ${cloudName(kind)}`}
        {...step}
        onSubmit={onSubmit}
        note={note}
        acts={
          <>
            <button className="btn" type="button" onClick={step.onClose}>
              Cancel
            </button>
            <button className="btn btn--dark" type="submit" disabled={f.busy}>
              {made}
            </button>
          </>
        }
      >
        <ModalSec>
          {children}
          {f.error && (
            <p className="auth-err" role="alert">
              {f.error}
            </p>
          )}
        </ModalSec>
      </ModalForm>
    );
  return (
    <form className="stack cloud-form" onSubmit={onSubmit}>
      {children}
      {f.error && <p className="auth-err">{f.error}</p>}
      <div className="row-acts">
        <button className="btn btn--dark" type="submit" disabled={f.busy}>
          <Icon name="plus" />
          {made}
        </button>
      </div>
      {note && <p className="muted ws-note">{note}</p>}
    </form>
  );
}
// A pick: a chip on a page, a box with its name over it (`at`) in a modal.
function Pick({ step, at, ...opt }: { step?: ModalStep; at: string; name: string; label: string; face: string; value: string; options: OptChoice[]; onChange: (v: string) => void }) {
  if (!step) return <Opt className="cloud-opt" {...opt} />;
  return (
    <label className="field">
      <span>{at}</span>
      <select name={opt.name} value={opt.value} onChange={(e) => opt.onChange(e.target.value)}>
        {opt.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.text}
          </option>
        ))}
      </select>
    </label>
  );
}
function RepoField({ f, repos, label, onChange }: { f: CloudFormState; repos: string[]; label: string; onChange: (v: string) => void }) {
  return (
    <>
      <label className="field">
        <span>{label}</span>
        <input name="repo" value={f.repo} onChange={(e) => onChange(e.target.value)} placeholder="acme/platform" autoCapitalize="off" autoComplete="off" spellCheck={false} list={repos.length ? "cloud-repos" : undefined} />
      </label>
      {repos.length > 0 && (
        <datalist id="cloud-repos">
          {repos.map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
      )}
    </>
  );
}

// A machine on exe.dev or Fly.io: a VM (a Sprite) named as the machine, which installs agentbook (Node, its release repo,
// systemd) and joins your account through the relay. Its page then shows the code to say yes to (Machine.tsx's
// MadeMachine). There are no images there. exe.dev bills a pool of VMs by the month, and every VM is the same, so only
// Fly.io's have a size.
function SetupForm({ conn, pick, repos, step, onMade }: { conn: BoatChoice; pick: ReactNode; repos: string[]; step?: ModalStep; onMade?: () => void }) {
  const f = useCloudForm((s) => s.form) || blank("");
  const setForm = (x: Partial<CloudFormState>) => useCloudForm.setState((s) => ({ form: { ...(s.form || f), ...x } }));
  const { name, setup } = cloudOf(conn.kind);
  const size = setup.sizes?.[f.size] ? f.size : setup.sizes?.[conn.settings?.size] ? conn.settings.size : "default";
  const claude = setup.gateway && f.claude === "gateway" ? "gateway" : "signin";
  const make = async (e: FormEvent) => {
    e.preventDefault();
    if (f.busy) return;
    const repo = f.repo.trim();
    setForm({ busy: true, error: null });
    const r = await post<{ machine: string }>("/api/cloud/machines", { connector: conn.id, ...(repo ? { repo } : {}), ...(f.name.trim() ? { name: f.name.trim() } : {}), ...(setup.sizes ? { size } : {}), claude });
    if (!r.ok) return setForm({ busy: false, error: r.data.passkey ? null : r.data.error || "Couldn't make it." });
    useCloudForm.setState({ form: null });
    toast(`${r.data.machine} is on ${name}, setting itself up. In a few minutes this page shows a code to say yes to.`);
    if (onMade) onMade();
    else go(`#/machines/${encodeURIComponent(r.data.machine)}`);
  };
  const how = setup.gateway ? (
    <Pick step={step} name="claude" label="Claude Code" at="Claude Code" face={claude === "gateway" ? "Claude Code through exe.dev's gateway" : "Claude Code signs in as you"} value={claude} options={[{ value: "signin", text: "Signs in as you · your Claude plan" }, { value: "gateway", text: "exe.dev's gateway · billed by exe.dev" }]} onChange={(v) => setForm({ claude: v })} />
  ) : setup.sizes ? (
    <Pick step={step} name="size" label="size" at="Size" face={sizeFace(size, setup.sizes)} value={size} options={Object.entries(setup.sizes).map(([k, v]) => ({ value: k, text: `${k} · ${v}` }))} onChange={(v) => setForm({ size: v })} />
  ) : null;
  return (
    <Frame
      kind={conn.kind}
      note={setup.bills}
      step={step}
      f={f}
      onSubmit={make}
    >
      {step && pick}
      <RepoField f={f} repos={repos} label="Public repo (optional)" onChange={(v) => setForm({ repo: v })} />
      {step ? (
        how
      ) : (
        <div className="cloud-row">
          {how}
          {pick}
        </div>
      )}
      <label className="field">
        <span>Name</span>
        <input name="name" value={f.name} onChange={(e) => setForm({ name: e.target.value })} placeholder={cloudNameOf(f.repo, conn.kind)} maxLength={60} autoCapitalize="off" autoComplete="off" spellCheck={false} />
      </label>
    </Frame>
  );
}
