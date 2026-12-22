// A widget on someone else's page, from the copy their agentbook sent: drawn from its data, or in a frame for one with
// code of its own. A connector's panel has the numbers it had when they were sent, and says when that was: its range and
// its filters are its owner's to change.

import { HtmlPanel } from "@open-relics/react";
import { agoText, dayTime } from "../../lib/format.ts";
import { unpictured } from "../../lib/their-text.ts";
import type { Widget, WidgetData, WidgetType } from "../../../plugin/shared/types.ts";
import { dashData } from "../pages/dash.tsx";
import { WidgetBody } from "../pages/widgets.tsx";
import { TheirWidgetFrame } from "./their-frames.tsx";

// The widgets that draw from their data alone (none that loads a picture, runs a query or is theirs to act on).
export const THEIRS_DRAWN = new Set(["metric", "chart", "table", "list", "note", "doc", "link", "diagram", "html"]);
export type TheirWidgetRow = { id: string; type: string; title?: string | null; width?: string | null; stack?: string | null; data?: unknown; dataFile?: { sha: string; size: number }; invalidData?: boolean; code?: { sha: string }; panel?: boolean; at?: string | null; thresholds?: Widget["thresholds"] | null; cut?: boolean };

export function TheirWidget({ username, page, w }: { username: string; page: string; w: TheirWidgetRow }) {
  const type = w.type as WidgetType;
  const drawn = () => {
    const data = unpictured(w.data || {}) as WidgetData;
    return <WidgetBody w={{ type, title: w.title || "", data: (w.panel ? dashData({ id: "" }, { type, thresholds: w.thresholds || undefined }, data) : data) as never }} />;
  };
  return (
    <>
      <header className="wg-h their-w-h">
        {w.title ? <h3>{w.title}</h3> : null}
        {w.panel && w.at ? (
          <time dateTime={w.at} title={dayTime(w.at)}>
            {agoText(w.at)}
          </time>
        ) : null}
      </header>
      {w.dataFile ? (
        <p className="muted">Waiting for @{username}'s agentbook.</p>
      ) : w.invalidData ? (
        <p className="muted">Invalid widget data.</p>
      ) : w.panel && !w.at ? (
        <p className="muted">No numbers yet.</p>
      ) : type === "html" ? (
        <HtmlPanel panel={{ id: w.id, title: w.title || w.id }} data={{ height: 160, ...(w.data as WidgetData) }} host={{
          renderFrame: (frame) => frame.kind === "live" && (
            <TheirWidgetFrame key={`${username}/${page}/${w.id}/${w.code?.sha}`} username={username} page={page}
              w={{ id: frame.path, title: frame.title, data: { data: frame.data, height: frame.height } }} />
          ),
        }} />
      ) : THEIRS_DRAWN.has(type) ? drawn() : (
        <p className="muted">Open {type} on the owner's agentbook.</p>
      )}
      {w.cut ? <p className="muted">Fewer points or rows than the original.</p> : null}
    </>
  );
}
