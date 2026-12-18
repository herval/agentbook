import type { PipelineSummary } from "../../../plugin/shared/pipelines.ts";

export type Runs = { runs: PipelineSummary[]; next?: string };

// PipelineHistory orders each checkout by (updated, id), newest first. The
// same cursor works on every machine. Don't pass a boundary another machine
// hasn't loaded yet, even if that machine returns a smaller page.
export function mergeHistory(pages: (Runs | undefined)[]) {
  const rows = pages.flatMap((page, source) => (page?.runs || []).map((run) => ({ source, run, cursor: run.updated + "/" + run.id })))
    .sort((a, b) => a.cursor < b.cursor ? 1 : a.cursor > b.cursor ? -1 : 0);
  const limit = 50;
  let next = rows.length > limit ? rows[limit - 1].cursor : undefined;
  for (const page of pages) {
    if (page?.next && (!next || page.next > next)) next = page.next;
  }
  return { rows: next ? rows.filter((row) => row.cursor >= next) : rows, next };
}
