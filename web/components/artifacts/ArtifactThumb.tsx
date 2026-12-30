// An artifact's thumbnail: a window with what it opens on, the picture a machine took of it (server/api/app-pictures.ts),
// or its emoji while there's none.
import { useState, useSyncExternalStore } from "react";
import { effectiveTheme, onThemeChange } from "../../lib/theme.ts";
import { ThingFace } from "../Avatar.tsx";
import type { PageRow } from "../../lib/types.ts";

export function ArtifactThumb({ p }: { p: Pick<PageRow, "id" | "title" | "shot"> & Parameters<typeof ThingFace>[0]["of"] }) {
  const theme = useSyncExternalStore(onThemeChange, effectiveTheme);
  const src = p.shot ? `/api/pages/${encodeURIComponent(p.id)}/shot?theme=${theme}&v=${p.shot}` : "";
  const [bad, setBad] = useState("");
  return (
    <span className="vz-pt-thumb vz-pt-art">
      <span className="win">
        <i />
        <i />
        <i />
      </span>
      {src && bad !== src ? <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBad(src)} /> : <ThingFace kind="page" of={p} className="vz-pt-empty" />}
    </span>
  );
}
