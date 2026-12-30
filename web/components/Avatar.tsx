import { useShallow } from "zustand/react/shallow";
import { isAvatarBird } from "../../plugin/shared/avatar-birds.ts";
import { PIPELINE_AGENT } from "../../plugin/shared/pipelines.ts";
import { birdFor, birdSrc } from "../lib/birds.ts";
import { baseId, esc, hueVars } from "../lib/format.ts";
import { agentOf, isAddress, personOf, useApp } from "../lib/store.ts";
import type { AgentSeen, Person } from "../lib/types.ts";
import type { Avatar as Pic } from "../../plugin/shared/types.ts";
import { Icon } from "./Icon.tsx";
import { offlineWhy } from "../lib/agents.ts";

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
export const avatarOf = (a: AgentSeen | null | undefined) => a?.avatar || a?.avatar_default || null;
// Chrome's side panel is sent the picture itself.
const sent = (pic: Pic | null | undefined) => !!pic?.image?.startsWith("data:");
export function avatarUrl(agentId: string, pic: Pic | null | undefined): string | undefined {
  if (sent(pic)) return pic.image;
  if (pic?.image) return `/api/agents/${encodeURIComponent(agentId)}/avatar?v=${encodeURIComponent(pic.image)}`;
  if (pic?.emoji) return undefined;
  return birdSrc(isAvatarBird(pic?.bird) ? { name: pic.bird } : birdFor(agentId));
}

// A picture (including a bird), an emoji, or a person's initial.
function Face({ pic, src, letter = "", bare = false }: { pic: { image?: string; emoji?: string } | null; src?: string; letter?: string; bare?: boolean }) {
  if (src) return <img src={src} alt="" draggable={false} />;
  if (pic?.emoji) return EMOJI.test(pic.emoji) && !bare ? <span className="em">{pic.emoji}</span> : <>{pic.emoji}</>;
  return <>{letter}</>;
}

// Pages, groups and notes have faces of the same shape as an avatar (Pic): a picture (`picture`, by its hash), or
// else their emoji, or else their kind's. Their picture is served at /api/<kind>s/<id>/avatar (server/api/faces.ts).
export type FaceKind = "page" | "group" | "note";
type HasFace = { id?: string; emoji?: string | null; picture?: { image?: string; type?: string } | null; kind?: string } | null | undefined;
const KIND_EMOJI: Record<FaceKind, string> = { page: "📄", group: "👥", note: "📄" };
export const faceOf = (kind: FaceKind, r: HasFace): Pic => (r?.picture?.image && r.id ? { image: r.picture.image, type: r.picture.type } : { emoji: r?.emoji || (r?.kind === "dashboard" ? "📊" : KIND_EMOJI[kind]) });
export const faceUrl = (kind: FaceKind, id: string, pic: { image?: string }) => `/api/${kind}s/${encodeURIComponent(id)}/avatar?v=${encodeURIComponent(pic.image)}`;
// The face of a page, a group or a note, in the box `className` gives it (.pg-ico, .gr-ico, .pg-hero, …), or inline in
// a line of text (`inline`: as big as the text, before its title).
export function ThingFace({ kind, of, className = "", style, title, inline = false }: { kind: FaceKind; of: HasFace; className?: string; style?: React.CSSProperties; title?: string; inline?: boolean }) {
  const pic = faceOf(kind, of);
  const cls = [className, inline ? `face-in face-in--${kind}` : "", pic.image ? "has-pic" : ""].filter(Boolean).join(" ");
  return (
    <span className={cls || undefined} style={style} title={title}>
      <Face pic={pic} src={pic.image ? faceUrl(kind, of.id, pic) : undefined} bare />
    </span>
  );
}
// The same, as HTML, for what's written as HTML (a note's chips): inside a box of `className`'s.
export function faceHtml(kind: FaceKind, of: HasFace, className = ""): string {
  const pic = faceOf(kind, of);
  const cls = [className, pic.image ? "has-pic" : ""].filter(Boolean).join(" ");
  const inner = pic.image ? `<img src="${esc(faceUrl(kind, of.id, pic))}" alt="" draggable="false">` : esc(pic.emoji);
  return `<span${cls ? ` class="${cls}"` : ""}>${inner}</span>`;
}

// Also used for the default in the picker and for a contact's published agent.
export function AgentPortrait({ agent, pic, size = "", title, children }: { agent: string; pic?: Pic | null; size?: string; title?: string; children?: React.ReactNode }) {
  const src = avatarUrl(agent, pic);
  return (
    <span className={`av ${size}${src ? " av--pic" : ""}`} style={hueVars(agent)} title={title}>
      <Face pic={pic} src={src} />
      {children}
    </span>
  );
}

// An agent's avatar, with a dot in its corner: green when `on` is true or "active", a green ring when "idle", grey when
// "offline", saying `onTitle` when you point at it. `size`: "av--sm", "av--lg", …
export function Avatar({ agent, size = "", on = false, onTitle }: { agent: string | null | undefined; size?: string; on?: boolean | string; onTitle?: string }) {
  // A turn updates the agent record. Redraw only when the avatar fields change.
  const pic = useApp(useShallow((st) => avatarOf(agentOf(agent, st.data))));
  const dot = !on ? null : on === true || on === "active" ? <i className="on" title={onTitle} /> : <i className={`on on--${on}`} title={onTitle} />;
  if (agent == null)
    return (
      <span className={`av av--private ${size}`} title="A private agent">
        <Icon name="lock" />
        {dot}
      </span>
    );
  // A pipeline's run: no agent's, so a mark and not a bird.
  if (baseId(agent) === PIPELINE_AGENT)
    return (
      <span className={`av av--run ${size}`}>
        <Icon name="branch" />
        {dot}
      </span>
    );
  return (
    <AgentPortrait agent={agent} pic={pic} size={size}>
      {dot}
    </AgentPortrait>
  );
}

// An agent's face with whether it's online, the dot in its corner: green while it is, grey while its machine is off or
// its link is down, the tooltip saying what happens then.
export function AgentFace({ agent, size = "av--xs" }: { agent: string; size?: string }) {
  const off = useApp((st) => {
    const a = agentOf(agent, st.data);
    return !!(a.offline || a.machine_off);
  });
  const a = agentOf(agent);
  const why = !off ? "Online" : a.machine_off ? `${a.machine || "The machine"} is offline: a thread starts when it's back` : offlineWhy(a);
  return <Avatar agent={agent} size={size} on={off ? "offline" : true} onTitle={why} />;
}

export const personPic = (u: Person | null | undefined): string | undefined =>
  sent(u?.avatar) ? u.avatar.image : u?.avatar?.image ? `/api/people/${encodeURIComponent(u.username)}/avatar?v=${encodeURIComponent(u.avatar.image)}` : undefined;
// A person's avatar, with a green dot in its corner while they're online (your contacts: server/presence.ts), but for
// the smallest, which the dot would cover. `who`: a username, the address you invited someone by, or the person;
// `letter`: the one to show when they have no picture. `self`: yours, with a grey dot while you're invisible.
export function PersonAvatar({ who, size = "av--sm", letter = "", self = false }: { who: string | Person | null | undefined; size?: string; letter?: string; self?: boolean }) {
  const u = useApp((s) => personOf(who, s));
  const me = useApp((s) => s.me);
  const pic = u?.avatar;
  const you = !!u?.username && u.username === me?.username;
  const dot = useApp((s) => (you ? (self && s.auth.prefs?.invisible ? "Invisible" : "") : !size.startsWith("av--xs") && u?.username && s.data?.online?.includes(u.username) ? "Online" : ""));
  if (u?.username && isAddress(u.username))
    return (
      <span className={`av av--mail ${size}`} title={u.username}>
        <Icon name="mail" />
      </span>
    );
  return (
    <span className={`av ${size}${pic?.image ? " av--pic" : ""}${you ? " you" : ""}`} style={you ? undefined : ({ "--hue": "#4a5462", "--tint": "#eef0f3" } as React.CSSProperties)} title={u?.username ? (you ? "You" : `@${u.username}`) : undefined}>
      <Face pic={pic} src={personPic(u)} letter={letter || (u?.display_name || u?.username || "?")[0].toUpperCase()} />
      {dot && <i className={you ? "on on--offline" : "on"} role="img" aria-label={dot} title={dot} />}
    </span>
  );
}
export const YouAvatar = ({ size = "av--sm" }: { size?: string }) => {
  const me = useApp((s) => s.me);
  return <PersonAvatar who={me} size={size} letter="Y" />;
};
