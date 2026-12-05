import { hueVars } from "../lib/format.ts";
import { agentOf, getApp, personOf, useApp } from "../lib/store.ts";
import type { AgentSeen, Person } from "../lib/types.ts";
import { Icon } from "./Icon.tsx";
import { seniority } from "../lib/agents.ts";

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

function Face({ pic, src, letter }: { pic: { image?: string; emoji?: string } | null; src?: string; letter: string }) {
  if (pic?.image) return <img src={src} alt="" draggable={false} />;
  if (pic?.emoji) return EMOJI.test(pic.emoji) ? <span className="em">{pic.emoji}</span> : <>{pic.emoji}</>;
  return <>{letter}</>;
}

// An agent's avatar, with a dot in its corner: green when `on` is true or "active", a green ring when "idle", grey when
// "offline". `size`: "av--sm", "av--lg", …
export function Avatar({ agent, size = "", on = false }: { agent: string | null | undefined; size?: string; on?: boolean | string }) {
  // What it shows of its agent, each by itself: an agent's record changes on each of its threads' turns (its `used`),
  // and the page's data on every update, which drew every avatar on the page again.
  const image = useApp((st) => (agent == null ? null : avatarOf(agentOf(agent, st.data))?.image || null));
  const emoji = useApp((st) => (agent == null ? null : avatarOf(agentOf(agent, st.data))?.emoji || null));
  const letter = useApp((st) => (agent == null ? "" : glyph(agent, st.data)));
  const dot = !on ? null : on === true || on === "active" ? <i className="on" /> : <i className={`on on--${on}`} />;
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
