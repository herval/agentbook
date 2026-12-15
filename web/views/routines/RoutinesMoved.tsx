// #/routines and #/routines/new?thread=…&page=…: Routines' old address. Routines is your profile's Routines tab now,
// so this forwards there, with New routine open and linked to what the address names (a thread's Repeat…).
import { useEffect } from "react";
import { useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { openRoutineForm, routinesHref, useRoutineUi } from "../../components/routines/routines.ts";

export function RoutinesMoved() {
  const route = useRoute();
  const me = useApp((s) => s.me?.username);
  const form = route.name === "routines" ? route.form : null;
  useEffect(() => {
    if (!me) return;
    if (form && !useRoutineUi.getState().form) openRoutineForm(null, form);
    location.replace(routinesHref());
  }, [me, form?.thread, form?.page, form?.note]);
  return null;
}
