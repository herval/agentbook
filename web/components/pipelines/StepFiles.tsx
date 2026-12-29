// What a step handed over with its result, where it's read and where it's approved: pictures whole, one above the other
// on a phone, a video that plays in place, and any other file as a chip. A click on a picture opens the viewer, its
// arrows going through the step's pictures.
import type { PipelineFile } from "../../../plugin/shared/pipelines.ts";
import { FileChip, fileData, isPicFile, openOnClick } from "../thread/FileChip.tsx";

const isVideo = (name: string) => /\.(mp4|mov|m4v|webm)$/i.test(name);

export function StepFiles({ files = [], post }: { files?: PipelineFile[]; post?: string }) {
  if (!files.length) return null;
  const all = files.map((f) => ({ ...f, post }));
  const pics = all.filter(isPicFile), videos = all.filter((f) => isVideo(f.name));
  const rest = all.filter((f) => !pics.includes(f) && !videos.includes(f));
  const url = (id: string) => `/api/files/${encodeURIComponent(id)}`;
  return <div className="pipe-files">
    {videos.map((f) => <video key={f.id} src={url(f.id)} title={f.name} controls playsInline preload="metadata" />)}
    {pics.length > 0 && <div className={`pipe-pics${pics.length > 1 ? " is-many" : ""}`} data-file-set>
      {pics.map((f) => <a key={f.id} href={url(f.id)} target="_blank" rel="noopener" title={f.name} {...fileData(f)} onClick={openOnClick}><img src={url(f.id)} alt={f.name} loading="lazy" decoding="async" /></a>)}
    </div>}
    {rest.length > 0 && <div className="pipe-group" data-file-set>{rest.map((f) => <FileChip key={f.id} f={f} />)}</div>}
  </div>;
}
