// Under who's on an artifact or a doc of yours, in its Share: whether whoever has the link can open it on the public site
// (server/api/public-site.ts). Turning that on makes the copy and says what's in it; Publish sends it. It stays at the
// version you published until you publish a newer one. Nothing shows where the site doesn't answer, or isn't open to you.
// Copy link, at the foot, gives the best address there is for who's on it.
import { useCallback, useEffect, useRef, useState } from "react";
import { asSaid } from "../../../plugin/shared/public-share.ts";
import type { PublicCheck, PublicShare as Now } from "../../../plugin/shared/public-share.ts";
import { getJSON, post } from "../../lib/api.ts";
import { clock } from "../../lib/format.ts";
import { copyUrl, shareHref } from "../../lib/links.ts";
import { Icon } from "../Icon.tsx";

type Kind = "page" | "note";
export function PublicShare({ kind, id, version }: { kind: Kind; id: string; version: number }) {
  const at = `/api/site/${kind}s/${encodeURIComponent(id)}`;
  const [now, setNow] = useState<Now | null>(null);
  // What's in the copy that Publish would send; `wants`: the switch is on, with nothing published yet.
  const [check, setCheck] = useState<PublicCheck | null>(null);
  const [wants, setWants] = useState(false);
  const [listed, setListed] = useState(true);
  const [doing, setDoing] = useState<"check" | "publish" | "off" | "list" | null>(null);
  const [no, setNo] = useState("");
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const load = useCallback(
    async (fresh = false) => {
      const r = await getJSON<Now>(`${at}${fresh ? "?fresh=1" : ""}`).catch(() => null);
      if (r && here.current) setNow(r);
    },
    [at],
  );
  useEffect(() => void load(), [load, version]);
  // Back from making a profile on the site.
  const start = now?.start;
  useEffect(() => {
    if (!start) return;
    const back = () => document.visibilityState === "visible" && void load(true);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [start, load]);
  // On its way there: looked at again until it's done.
  useEffect(() => {
    if (!now?.busy) return;
    const t = setTimeout(() => void load(), now.why ? 5000 : 1200);
    return () => clearTimeout(t);
  }, [now, load]);

  const say = async (act: string, body: object = {}) => {
    setNo("");
    const r = await post<Now & { check?: PublicCheck }>(at, { act, ...body }, { quiet: true });
    if (!here.current) return null;
    if (!r.ok) setNo(r.data.error || "agentbook didn't answer.");
    return r;
  };
  const look = useCallback(async () => {
    setDoing("check");
    const r = await say("check");
    if (!here.current) return;
    setCheck(r?.ok ? r.data.check || null : null);
    setDoing(null);
  }, [at]);
  const copy = now?.copy && !now.copy.off ? now.copy : null;
  // A newer version than the public one: what's in it shows before its button is pressed.
  const newer = !!copy && !now?.sending && (now?.version || 0) > copy.v;
  const v = now?.version;
  useEffect(() => {
    if (newer) void look();
  }, [newer, v, look]);

  if (!now?.open) return null;
  const sending = now.sending != null;
  const on = !!copy || sending || wants;
  const profile = copy ? copy.listed : sending ? !!now.listed : listed;
  const flip = async () => {
    if (doing) return;
    if (!on) return setWants(true), void look();
    if (!copy && !sending) return setWants(false), setCheck(null), setNo("");
    setDoing("off");
    const r = await say("off");
    if (!here.current) return;
    if (r?.ok) setNow(r.data), setWants(false), setCheck(null);
    setDoing(null);
  };
  const flipProfile = async () => {
    if (!copy) return setListed(!listed);
    setDoing("list");
    const r = await say("list", { listed: !copy.listed });
    if (!here.current) return;
    if (r?.ok) setNow(r.data);
    setDoing(null);
  };
  const publish = async () => {
    if (!check) return;
    setDoing("publish");
    const r = await say("publish", { ...check, listed: profile });
    if (!here.current) return;
    // It changed since: what's in it now shows, and Publish is pressed again.
    if (r && !r.ok && r.data.check) setCheck(r.data.check);
    if (r?.ok) setNow(r.data), setWants(false), setCheck(null);
    setDoing(null);
  };
  const url = copy && (copy.listed && copy.page ? copy.page : copy.url);
  const best = now.link || shareHref(kind, id);
  const what = check ? `Version ${check.v}, with ${asSaid(check)}.` : "";
  return (
    <div className="share-link">
      <label className={`switch${now.start ? " is-off" : ""}`}>
        <span className={`share-globe${on ? " is-on" : ""}`}>
          <Icon name="globe" />
        </span>
        <b>{now.accounts ? "Any account with the link" : "Anyone with the link"}</b>
        <input type="checkbox" role="switch" checked={on} disabled={!!now.start || doing === "off"} onChange={() => void flip()} />
        <span className="track" />
      </label>
      {now.start && !on ? (
        <div className="pubrow">
          <span>No public profile yet</span>
          <a className="btn btn--sm btn--dark" href={now.start} target="_blank" rel="noopener">
            Set up profile
          </a>
        </div>
      ) : null}
      {what && !sending ? <p>{what}</p> : null}
      {on ? (
        <label className="switch sub">
          <b>On your profile</b>
          <input type="checkbox" role="switch" checked={profile} disabled={sending || doing === "list"} onChange={() => void flipProfile()} />
          <span className="track" />
        </label>
      ) : null}
      {sending ? (
        <div className="pubrow" role="status">
          <span>{copy ? `Version ${copy.v} is published` : `Publishing version ${now.sending}…`}</span>
          {copy ? <span className="muted">Publishing version {now.sending}…</span> : null}
        </div>
      ) : newer ? (
        <div className="pubrow">
          <span>Version {copy!.v} is published</span>
          <button className="btn btn--sm btn--dark" type="button" disabled={!check || !!doing} onClick={() => void publish()}>
            {doing === "publish" ? "Publishing…" : `Publish version ${now.version}`}
          </button>
        </div>
      ) : wants ? (
        <button className="btn btn--dark share-copy" type="button" disabled={!check || !!doing} onClick={() => void publish()}>
          {doing === "check" ? "Checking…" : doing === "publish" ? "Publishing…" : "Publish"}
        </button>
      ) : null}
      {url && !newer ? <Address url={url} /> : null}
      {no || (now.why && !wants) ? (
        <p className="share-no" role="alert">
          {no || now.why}
          {!no && now.next ? ` Next try at ${clock(now.next)}.` : ""}
        </p>
      ) : null}
      {wants ? null : (
        <button className={`btn ${url ? "btn--dark" : "btn--line"} share-copy`} type="button" onClick={() => void copyUrl(best)}>
          <Icon name="link" />
          Copy link
        </button>
      )}
    </div>
  );
}
// The public address, its page's name on a line of its own.
function Address({ url }: { url: string }) {
  const u = new URL(url);
  const cut = u.pathname.lastIndexOf("/") + 1;
  return (
    <a className="share-addr" href={url} target="_blank" rel="noopener">
      {u.host}
      {u.pathname.slice(0, cut)}
      <br />
      {u.pathname.slice(cut)}
    </a>
  );
}
