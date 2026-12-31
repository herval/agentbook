// The panel's box: the Feed's, with what a page adds. Point to the page, a screenshot, and what the agent may do in the
// window's tabs (Browser) are in the box. Under it are the Feed's chips; a thread that's going has only what switches.
import { Children } from "react";
import type { ReactNode, RefObject } from "react";
import type { ThreadQ } from "../plugin/shared/api.ts";
import { threadName } from "../web/lib/agents.ts";
import { pickFile } from "../web/lib/api.ts";
import { useAgent } from "../web/lib/store.ts";
import { ChipRow } from "../web/components/bar/SettingsChip.tsx";
import { Icon as AppIcon } from "../web/components/Icon.tsx";
import { MenuPick } from "../web/components/MenuPick.tsx";
import type { MenuRow } from "../web/components/MenuPick.tsx";
import { MsgBox } from "../web/components/MsgBox.tsx";
import { stage, StagedChips } from "../web/components/thread/staged.tsx";
import { RunChip, threadRun } from "../web/components/thread/ThreadChips.tsx";
import type { Mode } from "./actions.ts";
import { askAgain, useAlways } from "./always.ts";
import { Kit } from "./kit.tsx";
import type { Launch } from "./launch.ts";
import { Icon } from "./parts.tsx";
import type { Tabs } from "./tabs.ts";

type Thread = ThreadQ["records"][ThreadQ["thread"]];

const Tool = ({ label, icon, off, onClick }: { label: string; icon: ReactNode; off: boolean; onClick: () => void }) =>
  <button className="icon-btn" type="button" aria-label={label} title={label} disabled={off} onClick={onClick}>{icon}</button>;

export function Composer({ profile, input, draft, site, thread, launch, busy, running, stopping, canPoint, canSend, tabs, mode, setMode, full, locked, point, screenshot, review, focus, changed, send, stop }: {
  // The connection to agentbook, by its id.
  profile: string;
  input: RefObject<HTMLElement | null>;
  // Where the box's text and files are kept.
  draft: string;
  // The page in front, by its host.
  site?: string;
  thread?: Thread; launch?: Launch;
  busy: boolean; running: boolean; stopping: boolean; canPoint: boolean; canSend: boolean;
  // `full`: whether the hub takes files and a thread's settings from Chrome. An older one doesn't.
  full: boolean;
  // `locked`: something waits for an answer under the current Browser setting.
  tabs: Tabs; mode: Mode; setMode: (m: Mode) => void; locked: boolean;
  point: () => void; screenshot: () => void; review: () => void; focus: (tab: number) => void; changed: () => void;
  send: () => void; stop: () => void;
}) {
  const { selected, attachment } = tabs;
  const who = thread && threadName(thread);
  const models = useAgent(thread?.agent).models;
  const name = thread && { agent: thread.agent, name: who };

  return <Kit data-pops="">
    <form className="card compose compose--rail" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <div className="text-box">
        <MsgBox boxRef={input} draft={draft} stageKey={full ? draft : null} label="Message" off={busy} onSend={send} links presets onPreset={launch?.preset}
          page={launch?.how?.page || null} thread={thread?.id} placeholder={[who ? "Ask " + who : "Ask", site && "about " + site].filter(Boolean).join(" ")} />
        <div className="text-acts">
          <Tool label="Point to page" icon={<Icon name="target" />} off={!canPoint} onClick={point} />
          <Tool label="Screenshot" icon={<Icon name="camera" />} off={!canPoint} onClick={screenshot} />
          {full && <Tool label="Attach files" icon={<AppIcon name="clip" />} off={busy} onClick={() => pickFile((list: File[]) => stage(draft, list), true)} />}
          <BrowserPick profile={profile} mode={mode} setMode={setMode} running={running} locked={locked} />
          <span className="cp-gap" />
          {running && <button className="compose-send cp-stop" type="button" aria-label="Stop" title="Stop" disabled={stopping} onClick={stop}><AppIcon name="stop" /></button>}
          {(!running || canSend) && <button className="compose-send" type="submit" disabled={!canSend}><AppIcon name="arrowUp" /><span className="q-lbl">{thread ? "Send" : "Start"}</span></button>}
        </div>
      </div>
      <StagedChips draftKey={draft}>
        {attachment && <span className="staged-pic">
          <button className="cp-pic" type="button" aria-label="Screenshot" title="Screenshot" disabled={running} onClick={review}><img src={"data:image/jpeg;base64," + attachment.image.data} alt="" /></button>
          <button type="button" aria-label="Remove screenshot" onClick={() => { tabs.attachment = undefined; changed(); }}>×</button>
        </span>}
        {selected && <span className="staged-file">
          <span className="ext"><Icon name="target" /></span>
          <span><b><button className="cp-at" type="button" onClick={() => focus(selected.tab.tab)}>{selected.target.label}</button></b></span>
          <button type="button" aria-label="Remove selection" onClick={() => { tabs.selected = undefined; changed(); }}>×</button>
        </span>}
      </StagedChips>
      <div className="compose-bar"><div className="compose-opts"><ChipRow label="Thread settings">
        {thread ? <RunChip id={`thread:${thread.id}`} run={full ? threadRun({ r: thread, models, who: name }) : { says: name, settings: [] }} /> : launch && Children.toArray(launch.chips)}
      </ChipRow></div></div>
    </form>
  </Kit>;
}

const browserIcon = { Auto: "screen", Manual: "hand", Unattended: "clock" } as const;
function BrowserPick({ profile, mode, setMode, running, locked }: { profile: string; mode: Mode; setMode: (m: Mode) => void; running: boolean; locked: boolean }) {
  const always = Object.entries(useAlways(profile));
  return <MenuPick id="browser" label="Browser" what="site" set={mode !== "Auto"} onPick={(v) => { if (v in browserIcon) setMode(v as Mode); }} onRemove={(site) => void askAgain(profile, site)}
    btnClass={"icon-btn cp-browser" + (mode === "Auto" ? "" : " is-set") + (mode === "Unattended" ? " is-risk" : "")} title={"Browser: " + mode}
    face={<><Icon name={browserIcon[mode]} />{mode !== "Auto" && <span>{mode}</span>}</>}
    rows={[
      ...(["Auto", "Manual", "Unattended"] as const).map((m): MenuRow => ({ value: m, text: m, face: <Icon name={browserIcon[m]} />, on: m === mode, off: locked || (m === "Unattended" && running) })),
      ...(always.length ? [{ divider: "Always allowed" }] : []),
      ...always.map(([site, verbs]): MenuRow => ({ value: site, text: new URL(site).host, sub: verbs.join(", "), title: site, remove: "Ask again" })),
    ]} />;
}
