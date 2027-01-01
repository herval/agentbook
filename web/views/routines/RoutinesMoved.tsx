// Keep Repeat and old bookmarks on the same route as a new flow.
import { useEffect } from "react";
import { useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { routinesHref } from "../../components/routines/routines.ts";

export function RoutinesMoved() {
  const route = useRoute();
  const me = useApp((s) => s.me?.username);
  const form = route.name === "routines" ? route.form : null;
  useEffect(() => {
    if (!me) return;
    const query = new URLSearchParams();
    for (const [kind, value] of Object.entries(form || {})) if (value) query.set(kind, value);
    location.replace(routinesHref() + (form ? "/new" + (query.size ? "?" + query : "") : ""));
  }, [me, form?.thread, form?.page, form?.note]);
  return null;
}
