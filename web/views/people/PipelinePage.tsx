// One pipeline, where it's changed, a new one, or a run from before runs had a thread (#/people/<you>/pipelines?pipeline=…,
// ?view=new, ?run=…). The list is a tab of your profile (PersonPage.tsx), and so is someone else's address of one.
import { useEffect } from "react";
import { Pipelines } from "../../components/pipelines/Pipelines.tsx";
import { pipelinesHref, replaceHash, useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { PersonPage } from "./PersonPage.tsx";

export function PipelinePage() {
  const route = useRoute();
  const mine = useApp((s) => s.me?.username === route.id);
  // It was under Settings.
  useEffect(() => {
    if (mine && route.old) replaceHash(pipelinesHref({ workspace: route.workspace, machine: route.machine, ...route.pipeline }));
  }, [mine, route]);
  if (!mine) return <PersonPage />;
  return (
    <div className="pw-page">
      <Pipelines />
    </div>
  );
}
