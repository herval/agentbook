// Preview uses the same checked file map as Import. Only the Import button sends that map to the server.
import { useEffect, useRef, useState } from "react";
import { typeOfFiles } from "../../../plugin/shared/artifact-type.ts";
import { fileType } from "../../../plugin/shared/artifacts.ts";
import { MODEL_JSON } from "../../../plugin/shared/model.ts";
import type { ReaderState } from "../../relic/reader.tsx";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { importArtifact, type ArtifactUpload } from "../pages/artifact.tsx";

// Kept separate from app.js by web-assets.ts. Closing the dialog releases the package data.
const READER_JS = "/relic/relic.js";

// The reader has no 3D: a 3D model's own picture stands for one (`poster`), as a data: address, or "" with none.
function posterOf(files: ArtifactUpload["files"]): string | null {
  if (typeOfFiles(files) !== "3D model") return null;
  try {
    const { poster } = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(files[MODEL_JSON]), (c) => c.charCodeAt(0)))) as { poster?: unknown };
    return typeof poster === "string" && files[poster] && /^image\//.test(fileType(poster)) ? `data:${fileType(poster)};base64,${files[poster]}` : "";
  } catch {
    return "";
  }
}

export function RelicPreview({ upload, onClose }: { upload: ArtifactUpload; onClose: () => void }) {
  const container = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<ReaderState | "loading">("loading");
  const [busy, setBusy] = useState(false);
  const poster = posterOf(upload.files);
  useEffect(() => {
    if (poster != null) return setState("ready");
    let closed = false;
    let unmount: (() => void) | undefined;
    void (import(READER_JS) as Promise<typeof import("../../relic/reader.tsx")>).then((reader) => {
      if (closed) return;
      try {
        unmount = reader.mount(container.current!, upload.files, setState);
      } catch {
        setState("invalid");
      }
    }, () => !closed && setState("unavailable"));
    return () => {
      closed = true;
      unmount?.();
    };
  }, [upload, poster]);

  const save = async () => {
    setBusy(true);
    try {
      await importArtifact(upload);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open label="Preview .relic" className="viewer" onClose={onClose}>
      <header className="viewer-h">
        <div className="viewer-t"><b>{upload.title || upload.filename || "Open Relics"}</b></div>
        <button className="btn btn--dark btn--sm" type="button" disabled={busy || state === "loading"} onClick={save}>Import</button>
        <button className="icon-btn" type="button" aria-label="Close" title="Close" onClick={onClose}><Icon name="x" /></button>
      </header>
      <div className="viewer-body">
        <div className="viewer-text">
          {state === "loading" ? <p role="status">Loading preview…</p> : null}
          {state === "unavailable" ? <p role="alert" className="err">Couldn't load the Open Relics reader.</p> : null}
          {state === "invalid" ? <p role="alert" className="err">Couldn't read the Open Relics data.</p> : null}
          {poster ? <img className="rp-poster" src={poster} alt={upload.title} /> : poster === "" ? <p>No preview for 3D models.</p> : null}
          <div ref={container} data-relic-preview="" />
        </div>
      </div>
    </Dialog>
  );
}
