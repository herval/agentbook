// The profile menu can set a picture, emoji or agent bird. Reset restores the runtime's
// avatar or a bird for agents, an initial for people, and an emoji for pages,
// groups and notes.
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AVATAR_BIRDS, type AvatarBird } from "../../../plugin/shared/avatar-birds.ts";
import { pickFile, post } from "../../lib/api.ts";
import { birdSrc, flock } from "../../lib/birds.ts";
import { useDismiss } from "../../lib/hooks.ts";
import { signedOut } from "../../lib/session.ts";
import { getApp, ME, setApp, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { Person } from "../../lib/types.ts";
import { AgentPortrait, Avatar, faceOf, PersonAvatar, ThingFace } from "../Avatar.tsx";
import type { FaceKind } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import type { AgentRow } from "./types.ts";
import { AVATAR_FROM } from "./words.ts";

// A picture you pick, as an avatar: the square in its middle, at most 256 pixels across.
async function squarePicture(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 256;
    const h = img.naturalHeight || 256;
    const side = Math.min(w, h);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.min(256, side);
    canvas.getContext("2d").drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((done, failed) => canvas.toBlob((b) => (b ? done(b) : failed(new Error("no picture"))), "image/webp", 0.9));
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Set an avatar: picture bytes, an emoji, a bird, or none ({ avatar: null }). An agent's comes back with the state;
// yours is only in what this page knows about you.
// `key`: ME, an agent's id, or the address of a page's, a group's or a note's (/api/<kind>s/<id>/avatar).
async function setAvatar(key: string, body: Blob | object): Promise<{ ok: boolean }> {
  const url = key === ME ? "/api/me/avatar" : key.startsWith("/api/") ? key : `/api/agents/${encodeURIComponent(key)}/avatar`;
  let r: { ok: boolean; data?: { user?: Person; error?: string } };
  if (!(body instanceof Blob)) r = await post<{ user?: Person }>(url, body);
  else {
    const res = await fetch(url, { method: "POST", headers: { "content-type": body.type || "image/png" }, body });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) signedOut();
    else if (!res.ok) toast(data.error || `Something went wrong (HTTP ${res.status})`);
    r = { ok: res.ok, data };
  }
  const user = r.data?.user;
  if (r.ok && key === ME && user) setApp((s) => ({ me: user, people: s.people ? s.people.map((u) => (u.id === user.id ? user : u)) : s.people }));
  return r;
}

// The menu: Upload a picture, an emoji, and back to its own (`back`, when there's one to go back to). `more`: a row of
// its own, given what closes the menu.
function AvatarMenu({ k, face, title, emoji, back, more, btn = "av-btn", done }: { k: string; face: ReactNode; title: string; emoji: string; back: ReactNode; more?: (close: () => void) => ReactNode; btn?: string; done?: () => void }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(emoji);
  // Leave the emoji box before closing, and give keyboard focus back to the opener.
  const close = useCallback(() => {
    if (document.activeElement?.closest(".av-menu")) ref.current?.querySelector("button")?.focus({ preventScroll: true });
    setOpen(false);
  }, []);
  const ref = useDismiss<HTMLDivElement>(open, close);
  return (
    <div className="av-pick" ref={ref}>
      <button
        className={btn}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={title}
        title={title}
        onClick={() => {
          setTyped(emoji);
          setOpen(!open);
        }}
      >
        {face}
      </button>
      {open && (
        <div className="av-menu" role="menu" aria-label={title}>
          <button
            className="av-opt"
            type="button"
            role="menuitem"
            onClick={() =>
              pickFile(async (file) => {
                const picture = await squarePicture(file).catch(() => null);
                if (!picture) return toast("That file isn't a picture this browser can open.");
                if ((await setAvatar(k, picture)).ok) {
                  close();
                  done?.();
                }
              }, "image/*")
            }
          >
            <Icon name="image" />
            Upload a picture
          </button>
          <form
            className="av-emoji"
            onSubmit={async (e) => {
              e.preventDefault();
              const v = typed.trim();
              if (v && (await setAvatar(k, { emoji: v })).ok) {
                close();
                done?.();
              }
            }}
          >
            <Icon name="smile" />
            <input name="emoji" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type an emoji" title="⌃⌘Space opens the emoji picker on a Mac" aria-label="An emoji" autoComplete="off" spellCheck={false} />
            <button className="btn btn--sm" type="submit">
              Use
            </button>
          </form>
          {more?.(close)}
          {back && (
            <button
              className="av-opt"
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                setAvatar(k, { avatar: null }).then((r) => r.ok && done?.());
              }}
            >
              {back}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// One stop in the tab order. The arrow keys move around the six-column grid without saving.
const birdStep: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -6, ArrowDown: 6 };
function BirdPicker({ agent, close }: { agent: AgentRow; close: () => void }) {
  const selected = agent.avatar?.bird;
  const grid = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState(Math.max(0, AVATAR_BIRDS.indexOf(selected)));
  const [saving, setSaving] = useState(false);
  const pick = async (name: AvatarBird) => {
    if (saving) return;
    if (selected === name) return close();
    setSaving(true);
    try {
      if ((await setAvatar(agent.id, { bird: name })).ok) close();
    } catch {
      toast("Couldn't reach agentbook.");
    } finally {
      setSaving(false);
    }
  };
  useLayoutEffect(() => {
    grid.current.closest(".av-menu")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    grid.current.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={grid} className="av-birds" role="group" aria-label="Birds" aria-busy={saving}>
      {AVATAR_BIRDS.map((name, i) => (
        <button
          key={name}
          type="button"
          role="menuitemradio"
          aria-disabled={saving}
          aria-checked={selected === name}
          aria-label={name}
          aria-description={flock[name].alt}
          title={name}
          tabIndex={i === cursor ? 0 : -1}
          onFocus={() => setCursor(i)}
          onKeyDown={(e) => {
            const step = birdStep[e.key];
            if (!step) return;
            e.preventDefault();
            const buttons = grid.current.querySelectorAll("button");
            buttons[(i + step + buttons.length) % buttons.length].focus();
          }}
          onClick={() => pick(name)}
        >
          <img src={birdSrc({ name })} alt="" draggable={false} />
        </button>
      ))}
    </div>
  );
}

export function AgentAvatarPicker({ agent: a, on }: { agent: AgentRow; on: string }) {
  const from = a.avatar_default && AVATAR_FROM[a.kind];
  const back = a.avatar ? (
    <>
      <AgentPortrait agent={a.id} pic={a.avatar_default} size="av--xs" />
      {from ? `Use ${from}'s avatar` : "Use default"}
    </>
  ) : null;
  return (
    <AvatarMenu
      k={a.id}
      face={<Avatar agent={a.id} size="av--hero" on={on} />}
      title="Change avatar"
      emoji={a.avatar?.emoji || ""}
      back={back}
      more={(close) => <BirdPicker agent={a} close={close} />}
    />
  );
}

export function YourAvatarPicker() {
  const me = useApp((s) => s.me);
  const back = me?.avatar ? (
    <>
      <PersonAvatar who={{ ...me, avatar: null }} size="av--xs" />
      Use your letter
    </>
  ) : null;
  return <AvatarMenu k={ME} face={<PersonAvatar who={me} size="av--hero" />} title="Change your picture" emoji={me?.avatar?.emoji || getApp().me?.avatar?.emoji || ""} back={back} />;
}

// The face of a page, a group or a note, as a button that opens the same menu, for whoever can change it: a picture,
// an emoji, or back to its emoji once it has a picture. `className`: its box (.pg-hero, .gr-hero, …); `btn`: the
// button's; `more`: a row of the menu's own (a note's emoji picker).
export function ThingFacePicker({ kind, of, className, btn, more, done }: { kind: FaceKind; of: { id: string; emoji?: string | null; picture?: { image: string; type: string } | null }; className: string; btn?: string; more?: (close: () => void) => ReactNode; done?: () => void }) {
  const back = of.picture?.image ? (
    <>
      <ThingFace kind={kind} of={{ ...of, picture: null }} className="av av--xs" />
      Use its emoji
    </>
  ) : null;
  return <AvatarMenu k={`/api/${kind}s/${encodeURIComponent(of.id)}/avatar`} face={<ThingFace kind={kind} of={of} className={className} />} title="Change its picture" emoji={faceOf(kind, { ...of, picture: null }).emoji || ""} back={back} more={more} btn={btn} done={done} />;
}
