import { esc, hueVars } from "../lib/format.ts";
import { agentOf, getApp, personOf, useApp } from "../lib/store.ts";
import type { AgentSeen, Person } from "../lib/types.ts";
import type { Avatar as Pic } from "../../plugin/shared/types.ts";
import { Icon } from "./Icon.tsx";
import { offlineWhy, seniority } from "../lib/agents.ts";

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
// An agent's letter. Agents that share one get two letters, except the one that had it first; Claude always keeps
// its "C".
export function glyph(id: string, data = getApp().data): string {
  // Kept per state of the chrome: every avatar asks on each update of the page (Avatar's selector), not only when it draws.
  const seen = data ? glyphs.get(data) || glyphs.set(data, new Map()).get(data) : null;
  if (seen?.has(id)) return seen.get(id);
  const g = glyphOf(id, data);
  seen?.set(id, g);
  return g;
}
const glyphs = new WeakMap<object, Map<string, string>>();
function glyphOf(id: string, data: ReturnType<typeof getApp>["data"]): string {
  const a = agentOf(id, data);
  const first = (a.name || "?")[0].toUpperCase();
  const before = (data?.agents || []).filter((x) => x.name !== a.name && seniority(x, data) < seniority(a, data) && (x.name || "?")[0].toUpperCase() === first);
  return before.length ? first + (a.name[1] || "").toLowerCase() : first;
}
export const avatarOf = (a: AgentSeen | null | undefined) => a?.avatar || a?.avatar_default || null;
export const avatarUrl = (agentId: string, pic: { image?: string }) => `/api/agents/${encodeURIComponent(agentId)}/avatar?v=${encodeURIComponent(pic.image)}`;

// What every avatar shows, of an agent, a person, a page, a group or a note: its picture, its emoji, or its letter.
function Face({ pic, src, letter = "", bare = false }: { pic: { image?: string; emoji?: string } | null; src?: string; letter?: string; bare?: boolean }) {
  if (pic?.image) return <img src={src} alt="" draggable={false} />;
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

// An agent's avatar, with a dot in its corner: green when `on` is true or "active", a green ring when "idle", grey when
// "offline", saying `onTitle` when you point at it. `size`: "av--sm", "av--lg", …
export function Avatar({ agent, size = "", on = false, onTitle }: { agent: string | null | undefined; size?: string; on?: boolean | string; onTitle?: string }) {
  // What it shows of its agent, each by itself: an agent's record changes on each of its threads' turns (its `used`),
  // and the page's data on every update, which drew every avatar on the page again.
  const image = useApp((st) => (agent == null ? null : avatarOf(agentOf(agent, st.data))?.image || null));
  const emoji = useApp((st) => (agent == null ? null : avatarOf(agentOf(agent, st.data))?.emoji || null));
  const letter = useApp((st) => (agent == null ? "" : glyph(agent, st.data)));
  const dot = !on ? null : on === true || on === "active" ? <i className="on" title={onTitle} /> : <i className={`on on--${on}`} title={onTitle} />;
  if (agent == null)
    return (
      <span className={`av av--private ${size}`} title="A private agent">
        <Icon name="lock" />
        {dot}
      </span>
    );
  const pic = image ? { image } : emoji ? { emoji } : null;
  return (
    <span className={`av ${size}${image ? " av--pic" : ""}`} style={hueVars(agent)}>
      <Face pic={pic} src={image ? avatarUrl(agent, { image }) : undefined} letter={letter} />
      {dot}
    </span>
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

// A person's avatar. `who`: a username, or the person; `letter`: the one to show when they have no picture.
export function PersonAvatar({ who, size = "av--sm", letter = "" }: { who: string | Person | null | undefined; size?: string; letter?: string }) {
  const u = useApp((s) => personOf(who, s));
  const me = useApp((s) => s.me);
  const pic = u?.avatar;
  const you = !!u?.username && u.username === me?.username;
  return (
    <span className={`av ${size}${pic?.image ? " av--pic" : ""}${you ? " you" : ""}`} style={you ? undefined : ({ "--hue": "#4a5462", "--tint": "#eef0f3" } as React.CSSProperties)} title={u?.username ? (you ? "You" : `@${u.username}`) : undefined}>
      <Face pic={pic} src={pic?.image ? `/api/people/${encodeURIComponent(u.username)}/avatar?v=${encodeURIComponent(pic.image)}` : undefined} letter={letter || (u?.display_name || u?.username || "?")[0].toUpperCase()} />
    </span>
  );
}
export const YouAvatar = ({ size = "av--sm" }: { size?: string }) => {
  const me = useApp((s) => s.me);
  return <PersonAvatar who={me} size={size} letter="Y" />;
};
