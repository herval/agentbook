// #/agents: your agents, which are your profile's Agents tab (People, #/people, is a feed of what people you follow
// share). An old link, or Activate an agent, lands there.
import { useEffect } from "react";
import { personHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";

export function Agents() {
  const me = useApp((s) => s.me?.username);
  useEffect(() => {
    if (me) location.replace(personHref(me, "agents"));
  }, [me]);
  return null;
}
