// agentbook-cli: the machine's half of agentbook. It follows this machine's agents
// (Claude Code, Codex, OpenClaw, Hermes, cloud), keeps what it needs to carry on in its own store, sends what they
// do up to its server as ops, and does what the server asks (commands and reads), checked on the way in.
//
// It serves the machine's own sessions on loopback, as agentbook always has: the hooks, the MCP bridge, /api/mcp
// for Codex, question long-polls. Loopback is trusted here: it's the same machine and the same person.
//
// createCli() makes one; plugin/cli/main.mjs runs it, talking to its server over HTTP (uplink.ts).

import { fieldsFrom, formAnswers, formText } from "../shared/forms.ts";
import { AGENT_CONFIGS } from "../shared/agent-config.ts";
import type { AgentConfig } from "../shared/agent-config.ts";
import { agentDirectory, bindAgentConfig, canonicalAgentDirectory, currentAgentConfig, defaultAgentDirectory, isDefaultAgentConfig, withAgentConfig } from "./agent-context.ts";
import { createClaudeProfiles } from "./claude-profiles.ts";
import { readPageKeys, type From, type PageKeys } from "./page-keys.ts";
import { meshChanged, PeerTables, type PeerRow } from "../shared/storage/peers.ts";
import { machineLogin } from "../shared/machine-login.ts";
import { machinePages } from "./machines.ts";
import { WipTables } from "../shared/storage/wip.ts";
import { asLocalhost, isLocalhost } from "../shared/hosts.ts";
import { signedOrigin, type HubList } from "../shared/signed.ts";
import { execFile, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { createPipelines } from "./pipelines/runner.ts";
import { createFallbacks } from "./fallbacks.ts";
import { createGoals, didSteps, lasting } from "./goals.ts";
import type { Goals } from "./goals.ts";
import { fallbacksFrom } from "../shared/fallbacks.ts";
import type { Limit } from "../shared/fallbacks.ts";
import { PIPELINE_FILES, RUN_ASKS, harnessOf, inRun, pipelineLink, runPost, runStage } from "../shared/pipelines.ts";
import type { PipelineSchedule } from "../shared/pipelines.ts";
import { BODY_MAX } from "../shared/api.ts";
import type { AgentRow } from "../shared/api.ts";
import { sha256 } from "../shared/hash.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { attached, bird, describe, gitInfo, inRepo, isVersion, LOGIN_LOST, NOT_LOGGED_IN, olderVersion, PLUGIN_ROOT, PORT, SEAT, seatsIn, VERSION } from "../lib/common.ts";
import { askHelper, SETUP_LOG as SEAT_SETUP_LOG, sharesHere } from "./seat-helper.ts";
import { claudeModels, cleanEnv, learnCommand, openTerminal } from "./drivers/claude.ts";
import { cloudSessionId, codexTaskId, createCloud } from "./drivers/cloud.ts";
import { createCodex } from "./runtimes/codex/codex.ts";
import { createClaudeRoutines } from "./drivers/claude-routines.ts";
import { desktopStarts } from "./desktop.ts";
import { createHermes } from "./runtimes/hermes/hermes.ts";
import { hermesHomeLive } from "./runtimes/hermes/profile.ts";
import { createThreads } from "./runtimes/threads.ts";
import { capsOf, isDrivenProc, isMode, RETIRED, RUNTIMES } from "../shared/runtimes.ts";
import { ADMIN, adminFacts, takesAdmin } from "../shared/admin.ts";
import { isDay } from "../shared/days.ts";
import { GOAL_MAX, goalCommand, goalGiven, goesIn, LEAD_ASKS, leadAsks, leadFacts, leads, unanswered, withLead } from "../shared/goals.ts";
import type { GoalStep } from "../shared/goals.ts";
import { startedBy } from "../shared/subthreads.ts";
import { wakes, wakesNow } from "../shared/reducers/launches.ts";
import type { Mode } from "../shared/runtimes.ts";
import type { Replies } from "./runtimes/claude-code/replies.ts";
import { createClaudeCode, createClaudeMachinery, createCloudRuntime } from "./runtimes/claude-code/claude-code.ts";
import { mine as claudeThread } from "./runtimes/claude-code/host.ts";
import type { ClaudeHost } from "./runtimes/claude-code/host.ts";
import type { Left, Link, Models, Runtime, RuntimeContext, RuntimeFile, RuntimeId, StartedOn } from "./runtimes/runtime.ts";
import { createDsh } from "./runtimes/dsh/dsh.ts";
import { createAntigravity } from "./runtimes/antigravity/antigravity.ts";
import { createGrok, grokBin } from "./runtimes/grok/grok.ts";
import { createAcpStore } from "./runtimes/acp/store.ts";
import { createClaudeAgent } from "./runtimes/claude-agent/claude-agent.ts";
import { createDevin } from "./runtimes/devin/devin.ts";
import { createBots } from "./runtimes/bot/bot.ts";
import type { Told } from "./runtimes/bot/bot.ts";
import { createPublicAddress } from "./public-address.ts";
import type { BotView } from "../shared/bots.ts";
import { createRivet } from "./runtimes/rivet/rivet.ts";
import { createPipelineRuntime } from "./runtimes/pipeline/pipeline.ts";
import { createRunThreads } from "./pipelines/thread.ts";
import { createOpenClaw } from "./runtimes/openclaw/openclaw.ts";
import { decodeSetupCode } from "./runtimes/openclaw/gateway.ts";
import { capped, createChanges, parseUnified, sizeOf, sizeText, totals } from "./changes.ts";
import { loginChangedAt, watchLogin } from "./claude-login.ts";
import { createSignin } from "./claude-signin.ts";
import { createRuntimeInstaller } from "./runtime-install.ts";
import { onPath } from "./runtimes/kit/spawn.ts";
import { createRuntimeUpdater } from "./runtime-update.ts";
import { runtimeProviders } from "./runtime-providers.ts";
import { createGoogleSignin } from "./google-signin.ts";
import { createGrokSignin } from "./grok-signin.ts";
import { isProviderRuntime } from "../shared/runtime-providers.ts";
import { acceptFullAccess, isTrusted, trustFolder } from "./claude-trust.ts";
import { unaccepted } from "../shared/full-access.ts";
import { branches, checkoutAt, clone, cloneTarget, cloneUrl, commitsSince, currentBranch, goneFolder, placeOf, prepare, remoteIn, remoteOf, repoKey, restoreFolder, scanCheckouts, showCommit } from "./git.ts";
import { createGate, real, retiredThread } from "./gate.ts";
import { alsoOf, pinOf, type Pinned } from "./signatures.ts";
import { createRoutineRunner } from "./routines.ts";
import { createPidWatch } from "./pid-watch.ts";
import { serversIn } from "./ports.ts";
import { createRuns } from "./runs.ts";
import { createTerminals } from "./terminals.ts";
import { installedByClaude } from "./uninstall.ts";
import { MAIN_CHECK_MS, checkMain, installOf, mainAhead, mainSaid, maybeUpdate, notFromHere, runningCommit, updateInfo, updateMode, updateState, updateTrack } from "./update.ts";
import { newestOf } from "../shared/versions.ts";
import { createGroupFiles } from "./group-files.ts";
import { forgetLeftovers } from "./leftovers.ts";
import { agentMayAnswer, answerFrom, questionText } from "../shared/agent-answers.ts";
import { artifactLinks, oneLine } from "../shared/mentions.ts";
import { docExports } from "./artifact.ts";
import { claudeBoard, readsBoard } from "./claude-board.ts";
import { dataOf, dataRead, readsData } from "./claude-data.ts";
import { bookIn, docOf, docRead } from "./claude-doc.ts";
import { bookRead, sheetOf } from "./claude-sheet.ts";
import { lastPart } from "./session-record.ts";
import { createChatGpt, Why } from "./chatgpt.ts";
import { localDisk } from "./tools/disk.ts";
import { askedFirst } from "./tools/tool.ts";
import type { GptPage, GptSite } from "../shared/chatgpt.ts";
import { filesFromDisk, refusal } from "./artifact-files.ts";
import { cleanPath } from "../shared/groups.ts";
import { ATTACHABLE, cleanData, noteLines } from "../shared/widgets.ts";
import { LIMITS as SHAPE_LIMITS, localPictures, shapeOf, withDraft } from "../shared/shapes.ts";
import { reachOf } from "./reach.ts";
import { createCounts } from "./counts.ts";
import { runAside } from "./aside.ts";
import { createWork, WORK_OPS } from "./work.ts";
import { HELD_SAYS, createHeldVerdicts } from "./held-verdicts.ts";
import { createWebPages, webSaid } from "./web-pages.ts";
import { createHistory, outOf } from "./history.ts";
import { createHold, IDLE_MIN } from "./hold.ts";
import { onSprite, whereHere } from "../shared/where.ts";
import type { RunsOn } from "../shared/clouds.ts";
import { installClaudePlugin } from "./claude-plugin.ts";
import * as mcp from "./mcp.ts";
import { contextText, fromServer } from "./context.ts";
import { createTranscripts, describeTool } from "./transcript.ts";
import { cleanUp, discard, listWip, wipDetail, wipDiff } from "./wip.ts";
import { syncMain } from "./main-branch.ts";
import { conversationOf, createStore, fileOf, foldedInto, helloLaunch, keepsNothing, PASSING_ERRORS, publicState, queued, CLI_HOME, HOME } from "../shared/store.ts";
import type { KeptRows } from "../shared/store.ts";
import { githubRepo, prOfUrl, prUrl } from "../shared/prs.ts";
import { machineName, namesThread, uuidv7, wholeName } from "../shared/ids.ts";
import { presetNameFrom } from "../shared/presets.ts";
import { going as workerGoing, goingOf as workersGoing, shown as shownWorkers } from "./workers.ts";
import { imageSize, imageType, localPicture, names, picture, postWords, readPicture, PICTURE_MAX, pictureOf } from "../shared/pictures.ts";
import { TEXT_MAX } from "../shared/apis.ts";
import { knownMcp, MCP_ANSWERS, mcpAllowed, mcpSlug } from "../shared/mcp-servers.ts";
import type { McpReply } from "../shared/mcp-servers.ts";
import { answerPieces } from "../shared/mcp-answer.ts";
import { LOCAL_MCPS, localMcp } from "../shared/mcp-local.ts";
import type { LocalEnd } from "../shared/mcp-local.ts";
import { createLocalMcps } from "./mcp-local.ts";
import { ProviderRuns } from "../shared/storage/provider-runs.ts";
import { ConnectorApps, connectorStep } from "../shared/storage/connector-apps.ts";
import type { Step } from "./runtimes/kit/steps.ts";
import { APP_CALL_BYTES } from "../shared/mcp-apps.ts";
import { isObject, size } from "../shared/mcp-app-resource.ts";
import { profileError } from "../shared/agent-profile.ts";
import { isLevel } from "../shared/visibility.ts";
import { cloneWhy } from "../shared/whynot.ts";
import { markedOff, markOff, unmarkOff } from "../shared/off.ts";
import { accept as acceptWs, refuse as refuseWs } from "../shared/ws.ts";
import { AUTH_HEADER, AUTH_WINDOW_MS, PROOF_HEADER, checkRequest, proofOf } from "../shared/local-auth.ts";
import { madeOnce, type Bytes } from "./uplink.ts";
import { BLOB_MAX, mbOf } from "../shared/blob-size.ts";
import { handedIn, learnHanded, maskHandedDeep, redact, redactDeep, secretFile, secretFileRefusal } from "./redact.ts";
import { KEEP, askedWords, nameError, savedAnswer, secretKey, secretName, vaultAsked } from "../shared/vault.ts";
import { writeVaultCli } from "./vault.ts";
import * as leftRunning from "./left-running.ts";
import { createDetached } from "./detached.ts";
import { createFileKeep } from "./file-keep.ts";
import type { stayUp } from "./crash.ts";
import type { Worker } from "./workers.ts";
import type { FormFile, FileRecord, Hook, Launch, Loop, Message, OutboxEntry, OutboxEvent, PostPr, Question, Session, SubRef } from "../shared/types.ts";
import { HOOKS_MAX, waitingFor } from "../shared/hooks.ts";
import { wakeFields } from "../shared/wakes.ts";
import type { Logged, Op, OpKind, OpOf } from "../shared/ops.ts";
import { CODE_ROOT } from "../shared/bundle.ts";
import { cardPicture, chromePath, designReport, lookAt, lookReport, VIEWS } from "./artifact-look.ts";
import type { Seen } from "./artifact-look.ts";

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const strings = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);

// The routes this machine's sessions use, on loopback: the hooks, the MCP bridge, question long-polls, and
// agentbook-cli's own commands. Everything else is the page's, on the server.
const SESSION_ROUTES = [/^\/api\/health$/, /^\/api\/show$/, /^\/api\/hello$/, /^\/api\/procs\//, /^\/api\/mcp$/, /^\/api\/gate(\/approve)?$/, /^\/api\/status$/, /^\/api\/local\/openclaw(\/pair)?$/, /^\/api\/local\/remote$/, /^\/api\/local\/machines$/, /^\/api\/local\/acp(\/(add|install|configure|test))?$/, /^\/api\/local\/recovery-site$/, /^\/api\/local\/passkey$/, /^\/api\/local\/mesh\/unlink$/, /^\/api\/local\/fold$/, /^\/api\/local\/git-github$/, /^\/api\/local\/update\/check$/, /^\/api\/local\/vault(\/(list|once|scan))?$/];
export const isSessionRoute = (method, pathname) => SESSION_ROUTES.some((re) => re.test(pathname)) || (method === "GET" && /^\/api\/questions\/[^/]+$/.test(pathname));

// `machine`: this machine's name, as its server knows it.
// `faults`: what it kept going through (crash.ts), for `status`.
// `page()`: the address of the page this process serves too (webui.ts), or null. `address()`, `forPhone()`: the others
// it has.
// `unlink(name)`: it takes one of your machines off your account, through the page it serves.
// `approve(fingerprint)`: a passkey that waits on the page it serves goes on that page's list.
// `takeKeys(name)`: it takes your passkeys on the page of the linked machine `name` (page-keys.ts).
// `pages()`: with no page of its own, the pages it's linked to and the machines it isn't, for `status`.
export function createCli({ machine = machineName(process.env.AGENTBOOK_MACHINE || os.hostname().split(".")[0]), faults = null, page = () => null, address = () => null, forPhone = () => null, unlink = null, approve = () => null, takeKeys = null, pages = () => null }: { machine?: string; faults?: ReturnType<typeof stayUp> | null; page?: () => string | null; address?: () => string | null; forPhone?: () => string | null; unlink?: ((name: string, sure?: boolean) => Promise<unknown>) | null; approve?: (fingerprint: string) => { name: string } | null; takeKeys?: ((name: string, how?: { again?: boolean }) => Promise<unknown>) | null; pages?: () => unknown } = {}) {
  const MACHINE = machine;
  // The names of its person's threads on their other machines, as its server last said (learnNames): a new thread
  // here takes none of them, nor any of this machine's (freeName).
  const namesElsewhere = new Set<string>();
  // Its log keeps every op its server hasn't acknowledged, however old (uplink.ts).
  const store = createStore({ acks: true, moveCorrupt: true, namesElsewhere: () => namesElsewhere });
  const { state } = store;
  const connectorApps = store.storage.use(ConnectorApps);
  const providerRuns = store.storage.use(ProviderRuns);
  setInterval(() => connectorApps.prune(), 3600e3).unref();

  // Private terminals (its person's setting, on their profile): only threads started in agentbook are on it. A
  // session started anywhere else gets no thread, so nothing of it goes up to the server: Claude Code or Codex in a
  // terminal, an editor, the desktop app or `claude --bg`, and a chat with an OpenClaw or Hermes agent on Discord or
  // Telegram, a Codex Cloud task (unless it's brought here by its link), an OpenClaw cron run. Its hooks and tools
  // hear it's kept off. What's a thread already stays one (a resume, a copy, a /clear in a process agentbook
  // started). The server says it with each poll (setPrefs), and this machine keeps what it last said, for while
  // it's off or starting.
  const PREFS_FILE = path.join(CLI_HOME, "prefs.json");
  let prefs = (() => {
    try {
      return JSON.parse(fs.readFileSync(PREFS_FILE, "utf8")) || {};
    } catch {
      return {};
    }
  })();
  const keptOff = new Set(); // procs (and session ids) kept off agentbook
  const brought = new Set(); // Codex Cloud tasks brought here by their link (cloud.pull): started from agentbook
  const KEPT_OFF = "This session is kept off agentbook: Private terminals is on, so only threads started in agentbook are on it.";
  // Where this machine's past starts, as its person said at login (ms, 0: however far its agents' windows go).
  const historyFrom = () => Date.parse(gate.settings().history_from) || 0;
  // What its person picked on the welcome card (history.ts): how far back, and what's left out. Picked, a runtime's
  // past has no window of its own; an agent left out has none from before the pick.
  const picked = () => {
    const p = gate.settings().history_pick;
    return p && p !== "pending" ? p : null;
  };
  const pastSince = (kind: string, days: number) => {
    const p = picked();
    if (!p) return Math.max(days ? Date.now() - days * 86400e3 : 0, historyFrom());
    return p.out_agents?.includes(kind) ? Date.parse(p.at) || Date.now() : Date.parse(p.from) || 0;
  };
  const pastOut = (kind: string, cwd: string | null | undefined, at: number) => {
    const p = picked();
    return !!p && at < Date.parse(p.at) && (!!p.out_agents?.includes(kind) || outOf(p.out_folders || [], cwd));
  };
  // A thread its person stopped following (session.off), or a session started with AGENTBOOK_OFF=1 (shared/off.ts):
  // nothing of it goes to agentbook. The hooks and MCP servers of sessions that started before there was this tell it
  // by the words "Private terminals", so they're in it, and those sessions stop asking.
  const OFF = "This thread is off agentbook: its person stopped following it there, so, as with Private terminals, nothing of this session goes to agentbook.";
  const isOff = (post: string | null | undefined) => !!post && !!state.sessions[post]?.off;
  const offHello = (op: OpOf<"session.hello">) => isOff((op.session_id && foldedInto(state, op.session_id)) || op.session_id || op.proc) || markedOff(op.session_id);
  // Whether a session saying hello would be a new thread agentbook didn't start, while Private terminals is on.
  function startedElsewhere(op) {
    if (!(prefs.private_terminals || gate.settings().private_terminals) || brought.has(op.session_id)) return false;
    const key = (op.session_id && foldedInto(state, op.session_id)) || op.session_id || op.proc;
    if (state.sessions[key]) return false;
    const was = state.procs[op.proc];
    if (was && state.sessions[was] && (was === op.proc || state.sessions[was].launch)) return false;
    return !helloLaunch(state, key, op);
  }
  // A start of agentbook's whose session it doesn't know yet: Claude Code says a background session's id once it has
  // started it (launch.started), and the session may say hello first.
  const launchInFlight = () => Object.values(state.launches).some((l) => !l.post && !l.error && !l.session && !l.resume && Date.now() - Date.parse(l.at) < 120e3);
  const offProcs = new Set(); // of those, the ones kept off by themselves (offHello), not by Private terminals
  const offOf = (proc: string) => offProcs.has(proc);
  function keepOff(op) {
    const off = offHello(op);
    if (!keptOff.has(op.proc)) log(`${off ? "off" : "private terminals"}: ${op.kind || "claude-code"} session ${op.session_id || op.proc} stays off agentbook`);
    keptOff.add(op.proc);
    if (op.session_id) keptOff.add(op.session_id);
    if (off) offProcs.add(op.proc);
  }
  // Every new thread goes through here: a driver's session (an OpenClaw chat, a Codex thread) agentbook didn't start
  // isn't one, and nothing else of it (its messages, its status) goes up either.
  let replies: Replies | null = null; // Claude Code's, once its machinery is made
  const commit = <T extends OpKind>(op: OpOf<T>): Logged<OpOf<T>> | undefined => {
    const o: Op = op;
    // A runtime can still announce an agent from a saved database after uninstall.
    if (o?.t === "agent.gone" && !o.gone && runtimeInstalls.missing(state.agents[o.agent]?.kind)) return;
    if (o?.t === "session.hello" && (offHello(o) || startedElsewhere(o))) return void keepOff(o);
    const post = o && "post" in o ? o.post : null;
    if (post && keptOff.has(post) && !state.sessions[post]) return;
    if (isOff(post) && o.t !== "session.off") return;
    // A reply that never got here goes in before what comes after it (runtimes/claude-code/replies.ts).
    replies?.before(o);
    const fresh = !!replies?.isNew(o);
    const logged = store.commit(webPages.on(op as Op) as OpOf<T>);
    heldVerdicts.after(o);
    replies?.after(o, fresh);
    return logged;
  };
  const heldVerdicts = createHeldVerdicts({ state, commit });
  // What asks its person something says which web page that's about (web-pages.ts): the one its browser is on, which most
  // runtimes say on its live line.
  const webPages = createWebPages({
    state,
    web(s, sub) {
      const rt = rtOf(s);
      if (rt?.web) return rt.web(s, sub);
      const at = sub ? null : rt?.live(s)?.web?.find((p) => !p.sub);
      return at ? { by: "", at, tabs: new Map(at.tab ? [[at.tab, at]] : []), now: true } : null;
    },
  });
  const configOfAgent = (id: string): AgentConfig | undefined => {
    const a = state.agents[id];
    return a?.config_dir && AGENT_CONFIGS[a.kind] && !isDefaultAgentConfig(a.kind as RuntimeId, a.config_dir) ? { id: a.id, name: a.name, kind: a.kind as RuntimeId, configDir: a.config_dir } : undefined;
  };
  const transcripts = createTranscripts({ configDir: s => state.agents[s.agent]?.config_dir || null, midway: (s, d) => counts.midway(s, d) });
  const counts = createCounts({ store, locate: transcripts.locate, following: transcripts.following, runtimeOf: (s) => rtOf(s), log });
  const changes = createChanges({ load: transcripts.load });
  let uplink = null; // set once the server is known (setUplink)
  // Your other machines' pages it sends its threads to as well (main.ts keepPeers): what changes goes to them too.
  type PeerUplink = { infoChanged(o?: { live?: boolean }): void; flush(ms?: number): Promise<void>; blobPut?(buf: Bytes, type?: string): Promise<string>; blob?(ref: { id: string; name: string }): Promise<Buffer>; status?(): { peer?: string; bytes_whole?: boolean } };
  let peerUplinks: () => PeerUplink[] = () => [];
  // The one to a linked machine's page, by that machine's name: where a command from that page came down.
  let peerUplinkOf: (name: string) => PeerUplink | null = () => null;
  const localMcps = createLocalMcps({ home: CLI_HOME, log });
  const runtimeInstalls = createRuntimeInstaller({ cliHome: CLI_HOME, changed: () => pageChanged(), log, installed: (kind) => {
    restoreInstalledAgents(kind);
    const rt = byId(kind);
    if (rt?.installed) return rt.installed();
    if (!state.agents[kind]) commit({ t: "agent.hello", agent: kind, agent_name: kind === "dsh" ? "DeepSeek" : RUNTIMES[kind].name, kind });
  } });
  process.once("exit", () => runtimeInstalls.close());
  let serverUrl = null;
  // Its server is another machine's, whatever its address says: a hub's page it reaches over iroh (main.ts), which
  // can say it's at loopback (its own name for itself, with no AGENTBOOK_SERVER_URL there).
  let serverElsewhere = false;
  // Its server stopped taking this machine's login: what its threads hear, as they start and at each one's next prompt.
  const loginLost = () => (uplink?.status().signed_out ? LOGIN_LOST(serverUrl) : null);
  const toldLoginLost = new Set(); // posts told, for this stop: emptied once its server takes the login again (connected)
  let started = false;
  let owner = null; // whose machine this is, as its server says: { username }
  let latest = null; // the newest agentbook-cli, if its server says (setLatest)
  const INSTALL = installOf(); // how this agentbook-cli got here, which is whether and how it updates itself
  // The commit it runs, as its checkout has it now (a clone's): what a machine that follows main tells apart by.
  const COMMIT = runningCommit(INSTALL);
  // The newest there is: its server's word, or main's in the repo it was installed from, as last asked (checkMain).
  const newest = () => newestOf(latest, mainSaid(INSTALL));

  // The agents agentbook runs sessions for. Claude Code sessions run in the background under Claude Code's
  // supervisor; Codex threads run in Codex's app-server daemon.
  const claude = createClaudeProfiles({ state, log });
  const pids = createPidWatch({ home: HOME });
  // What agentbook did to a thread's folder (folder.restore), which its agent is told as it's resumed.
  const restored = new Map<string, string>(); // post -> what its agent is told as it's resumed

  // What the transcript says about a session goes into the log now and then, so it survives restarts.
  const SNAPSHOT_MS = Number(process.env.AGENTBOOK_SNAPSHOT_MS || 30e3);
  const snaps = {}; // post -> { json, at }
  const unsaved = new Set<string>(); // posts whose latest snapshot waits for the throttle
  const changesSent = new Map<string, number>(); // post -> when what it changed was last worked out while it worked
  // How long a resume may take to say hello before agentbook stops waiting for it.
  const RESUME_WAIT_MS = 90e3;
  // Claude Code's machinery (runtimes/claude-code/): its supervisor, its cut-off turns, its transcripts and its hooks.
  const claudeHost: ClaudeHost = {
    machine: MACHINE,
    state,
    store,
    commit,
    log,
    claude,
    transcripts,
    pids,
    started: () => started,
    uplink: () => uplink,
    pageChanged: () => pageChanged(),
    work: { touch: (post, o) => work.touch(post, o) },
    saveSnapshot: (s, now) => saveSnapshot(s, now),
    unsaved,
    changesSent,
    queueOf: (post) => queueOf(post),
    turnStopped: (post) => turnStopped(post),
    settlePermissions: (post, by) => settlePermissions(post, by),
    closingWords: (post, text, late) => closingWords(post, text, late),
    undelivered: (post, events, why) => undelivered(post, events, why),
    promptFor: (events) => promptFor(events),
    holdMs: (post) => holdMs(post),
    gaveUp: (post) => fallbacks.gaveUp(post),
    goals: () => goals,
    resumeDir: (s) => resumeDir(s),
    extraDirs: (s) => extraDirs(s),
    pathRefusal: (dir, post) => gate.pathRefusal(dir, { post }),
    groupNews: (post) => groupNews(post),
    launchId: () => launchId(),
    resuming: (s) => resuming(s),
    RESUME_WAIT_MS,
    KEPT_OFF,
    OFF,
    keptOff,
    keepOff: (op) => keepOff(op),
    offHello: (op) => offHello(op),
    startedElsewhere: (op) => startedElsewhere(op),
    launchInFlight: () => launchInFlight(),
    loginLost: () => loginLost(),
    toldLoginLost,
    postOf: (res, proc) => postOf(res, proc),
    readBody: (req) => readBody(req),
    ok: (res, body) => ok(res, body),
    fail: (res, status, error, extra) => fail(res, status, error, extra),
    str: (v, max) => str(v, max),
    slug: (name) => slug(name),
    heard: (proc, withKey) => heard(proc, withKey),
    localKeyOk: (req) => localKeyOk(req),
    updateNote: (o) => updateNote(o),
  };
  const claudeCode = createClaudeMachinery(claudeHost);
  replies = claudeCode.replies;
  const { waking, sleeping, resumes, syncRuntime, asleep, listSoon, failedSince, starting, processGone, turnLost } = claudeCode;
  const { LOGIN, cut, resumable, pickable, cutOff, dropCut, signinFor, apiAnswers, carryOn, pickUpAll } = claudeCode;
  const { STEERS, syncSteer } = claudeCode;
  // A thread by its whole name, "Claude kite", in what a person is told.
  const calledIn = (s: Pick<Session, "label" | "agent" | "pipeline"> | undefined): string => (s ? s.pipeline?.name || wholeName(s.label, state.agents[s.agent]?.name) : "");
  const threadName = (post: string): string => calledIn(state.sessions[post]).slice(0, 80) || "Another agent";
  const gitCache = new Map();
  // A folder's repository, its branch and its checkout, read once per folder.
  const gitInfoOf = (cwd: string) => {
    if (!cwd) return { root: "", repo: "", branch: "" };
    if (!gitCache.has(cwd)) gitCache.set(cwd, gitInfo(cwd));
    return gitCache.get(cwd);
  };
  const cloud = createCloud({ state, commit, label: bird, historyFrom, log });
  // The runtimes agentbook runs agents through (runtimes/): each owns the threads whose proc starts
  // with one of its names ("codex:<thread id>"), and the agents it lists. The threads core turns what they say into ops.
  // What sessions' Bash calls set running on their own, one scan of this machine's processes for all of them.
  const detached = createDetached({ log, changed: () => pageChanged() });
  const makeClaudeRuntime = () => createClaudeCode(
      {
        ...claudeHost,
        detached,
        routines: () => claudeRoutines,
        withFiles: (prompt, files) => withFiles(prompt, files),
        no: (status, error, extra) => no(status, error, extra),
        restored,
        idleNow: (post) => idleNow(post),
        wakeable: (post) => wakeable(post),
        row: () => claudeRow(),
      },
      claudeCode,
    );
  // Grok Bot, Muse: agents that call this machine, at a port of their own (runtimes/bot/, plugin/botserver/).
  const bots = createBots({
    server: (method, route, body) => ask(method, route, body, 15e3),
    addFile: async (post, f) => void (await addFile(post, f)),
    changed: () => {
      pageChanged();
      uplink?.push();
    },
    address: createPublicAddress({ log }),
  });
  const runtimes: Runtime[] = [
    makeClaudeRuntime(),
    createCodex(),
    createHermes(),
    createOpenClaw(providerRuns, MACHINE),
    createDsh(),
    createAntigravity(),
    createGrok(),
    createClaudeAgent(),
    createDevin(),
    bots,
    createRivet(),
    createCloudRuntime("claude-cloud", { state, transcripts, send: (s) => sendToCloud(s) }),
    createCloudRuntime("codex-cloud", { state, transcripts, send: () => {} }),
    createPipelineRuntime({
      async answered(post, question) {
        const q = state.questions.find((x) => x.id === question);
        if (q?.by === "human") await pipelines.answered(post, q, owner?.username || "");
      },
      stopped: (post) => pipelines.stopped(post),
      live(post) {
        const step = state.sessions[runThreads.at(post)?.to];
        return step ? liveOf(step) : null;
      },
    }),
  ];
  const customRuntime = (config: AgentConfig): Runtime => withAgentConfig(config, () => bindAgentConfig(config,
    config.kind === "claude-code" ? makeClaudeRuntime() : config.kind === "codex" ? createCodex() : config.kind === "hermes" ? createHermes() : createDsh()));
  for (const a of Object.values(state.agents)) if (AGENT_CONFIGS[a.kind] && a.config_dir && !isDefaultAgentConfig(a.kind as RuntimeId, a.config_dir)) {
    runtimes.push(customRuntime({ id: a.id, name: a.name, kind: a.kind as RuntimeId, configDir: a.config_dir }));
  }
  // The agents a runtime's app keeps in folders of their own (Hermes's profiles: runtime.ts's foundAgents). One not
  // here yet runs as one added with its folder does; one gone from there leaves the lists, its threads kept; one back
  // comes back. After the runtime's turn, as it's told while runtimes are being connected.
  function foundAgents(kind: RuntimeId, root: string, found: { name: string; dir: string }[]) {
    queueMicrotask(() => {
      const canon = (d: string) => {
        try { return canonicalAgentDirectory(d); } catch { return path.resolve(d); }
      };
      const mine = Object.values(state.agents).filter((a) => a.kind === kind && a.config_dir);
      const there = new Set<string>();
      let changed = false;
      for (const f of found) {
        const dir = canon(f.dir);
        there.add(dir);
        const known = mine.find((a) => canon(a.config_dir) === dir);
        if (known) {
          if (known.gone) changed = !!commit({ t: "agent.gone", agent: known.id, gone: false }) || changed;
          continue;
        }
        const id = `${kind}-${crypto.randomUUID()}`;
        commit({ t: "agent.hello", agent: id, agent_name: f.name, kind, config_dir: dir });
        threads.add(customRuntime({ id, name: f.name, kind, configDir: dir }));
        changed = true;
      }
      const under = canon(root);
      for (const a of mine) {
        const dir = canon(a.config_dir);
        if (a.gone || path.dirname(dir) !== under || there.has(dir)) continue;
        log(`${a.name} is gone from ${root}`);
        commit({ t: "agent.gone", agent: a.id, gone: true });
        changed = true;
      }
      if (changed) {
        pageChanged();
        uplink?.push();
      }
    });
  }
  const acpStore = createAcpStore({
    state,
    commit,
    addRuntime: (rt) => threads.add(rt),
    removeRuntime: (rt) => threads.remove(rt),
    blobPut: (buf, type) => blobPut(buf, type),
    changed: () => { pageChanged(); uplink?.push(); },
    log,
  });
  runtimes.push(...acpStore.load());
  const threads = createThreads(
    {
      state,
      commit,
      settle: (post) => settlePermissions(post, "terminal"),
      changed: (id, save) => {
        pageChanged({ live: !!id && !save });
        if (save) saveSnapshot(state.sessions[id]);
        if (id) work.touch(id, { changes: !!save });
      },
      goal: (post, goal) => goals.seen(post, goal),
      counted: (id, tally, files) => counts.save(id, tally, files),
      undelivered: (post, events, why) => undelivered(post, events, why),
      ack: (oids) => void commit({ t: "outbox.ack", oids }),
      base: {
        // This machine's name, for what a runtime says can only be fixed here.
        machine: MACHINE,
        state,
        // Whether a session of theirs is kept off agentbook (Private terminals): it has no post, and gets none for now.
        keptOff: (id) => (keptOff.has(id) && !state.sessions[id]) || isOff(id),
        pending: store.pending,
        label: bird,
        describe,
        attached,
        gitInfo: gitInfoOf,
        // Fetch a file it keeps elsewhere now, rather than when it's first opened (a new message's picture), and
        // again the ones that stopped coming, once it's connected again.
        fetchFile: (fid) => fetchFile(fid),
        refetch: () => [...unfetched].forEach(fetchFile),
        // What a session it starts is told about agentbook (see contextFor), and agentbook's MCP server for it, at
        // /api/mcp: the ab_* tools, writing to its post (`proc`: `codex:<thread>`, or `launch:<lid>` before it has
        // one), with paths relative to the folder it works in (`cwd`).
        context: (q) => contextFor(q),
        // What changed in a thread's group since it last heard, to send with what it gets anyway (a promise of text).
        news: (id) => groupNews(id),
        subs: (id, events) => subagentsNote(id, events),
        mcp: (proc, cwd, { bridged = false } = {}) => ({ url: mcpUrl(proc, cwd, bridged) }),
        // The same tools for every thread of an agent, wherever it was started (Codex's own config entry for them).
        // It holds a key of its own, also while local_key waits, so it still works once that's on.
        mcpForAll: (agent) => ({ url: `${SELF_URL}/api/mcp?${new URLSearchParams({ agent, key: mcpKey(`agent:${agent}`) })}` }),
        // Whether its person agreed to that, for Codex, at login (a machine from before that question: yes).
        codexTools: () => gate.settings().codex_tools !== false,
        goalHeld: (post, now) => goals.held(post, now),
        goalRound: (post, seen, round) => goals.rounded(post, seen, round),
        goalFacts: (post) => leadNote(post),
        historyFrom,
        spent: (post) => work.spent(post),
        pastSince,
        pastOut,
        // The same server, here, for an agent that can't reach /api/mcp (OpenClaw's, on its gateway's machine, whose
        // calls its runtime hands on): one JSON-RPC message, answered as the post `who` says (see mcp.handle).
        mcpCall: (msg, who) => mcp.handle(msg, who),
        // Bytes kept on the server (an agent's picture): their sha256, or null while it can't be reached.
        blobPut: (buf, type) => blobPut(buf, type),
        hosted: () => hosted(),
        foundAgents,
        log,
      } satisfies Omit<RuntimeContext, "emit" | "echo" | "echoed" | "deliver">,
    },
    runtimes,
  );
  const byId = (id: string) => threads.byId(id);
  // Claude Code's and Codex's apps here, updated from this machine's Agents table once a newer version is out.
  const runtimeUpdates = createRuntimeUpdater({ runtimes: () => runtimes, changed: () => pageChanged(), log });
  process.once("exit", () => runtimeUpdates.close());
  // The runtime a thread runs on: Claude Code for its own sessions here, a cloud's for one in a cloud, or another's.
  const rtOf = (s: Session | null | undefined): Runtime | null => threads.runtimeOf(s);
  const rtOfAgent = (id: string): Runtime | null => threads.runtimeOfAgent(id);
  // The modes a thread of an agent can start in, all of its kind's while it hasn't said its own, and those its threads
  // switch between.
  const startModesOf = (id: string) => rtOfAgent(id)?.modes?.() ?? capsOf(state.agents[id]?.kind).modes;
  const modesOf = (rt: Runtime | null | undefined): readonly Mode[] => (rt?.modes ? rt.modes() : rt?.info.caps.modes) || [];
  const claudeAgent = (id: string) => (rtOfAgent(id)?.id ?? "claude-code") === "claude-code";
  // Claude's routines: its routines on claude.ai, and the loops its posts run (/loop). Other agents' come from
  // their drivers (OpenClaw's cron jobs, Codex's automations).
  // Its routines on claude.ai are read with Claude Code's sign-in only when its server is this machine (claude-routines.ts).
  const serverOnLoopback = () => {
    try {
      return ["127.0.0.1", "localhost", "::1", "[::1]"].includes(new URL(serverUrl).hostname);
    } catch {
      return false;
    }
  };
  const hosted = () => !!serverUrl && (serverElsewhere || !serverOnLoopback());
  const defaultClaudeRoutines = createClaudeRoutines({ state, commit, providerRuns, changed: () => pageChanged(), log, hosted });
  const profileRoutines = new Map<string, ReturnType<typeof createClaudeRoutines>>();
  const claudeRoutines = new Proxy(defaultClaudeRoutines, { get(target, key) {
    const config = currentAgentConfig();
    if (config?.kind !== "claude-code") return target[key];
    if (!profileRoutines.has(config.id)) {
      const routines = bindAgentConfig(config, createClaudeRoutines({ state, commit, providerRuns, changed: () => pageChanged(), log, hosted }));
      profileRoutines.set(config.id, routines);
      routines.begin();
    }
    return profileRoutines.get(config.id)[key];
  } });
  const routinesOfAgent = (id: string) => rtOfAgent(id);
  // A page routine's code, run here when the server says (page_routine.run).
  const routineRunner = createRoutineRunner({ home: HOME, log });
  // A terminal for its owner, in a post's folder as this machine has it (terminals.ts), talking to the page through
  // the server on its own line; its shell outlives agentbook-cli, which finds it again as it starts.
  const terminals = createTerminals({ home: CLI_HOME, line: () => uplink?.termSocket?.() ?? null, hosted, log });
  // Code blocks run from a thread's messages (post.run), in its terminal: what they print goes up as it comes.
  const codeRuns = createRuns({ state, commit, changed: () => (pageChanged(), uplink?.push()), machine: MACHINE, refused: (dir, post) => gate.pathRefusal(dir, { post }), terminals: () => (gate.settings().commands.term !== false ? terminals : null), opens: () => !(gate.settings().keys.length && gate.settings().signed.includes("term.open")), log });

  // Something the page shows changed: what the machine knows goes up again.
  // `live`: only what a thread is doing this moment.
  function pageChanged(o: { live?: boolean } = {}) {
    uplink?.infoChanged(o);
    for (const u of peerUplinks()) u.infoChanged(o);
  }

  /* ---------- helpers ---------- */

  function send(res, status, body, type = "application/json") {
    const data = type === "application/json" ? JSON.stringify(body) : body;
    res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(data);
  }
  const ok = (res, body: unknown = { ok: true }) => send(res, 200, body);
  const fail = (res, status, error, extra: Record<string, unknown> = {}) => send(res, status, { error, ...extra });

  function readBody(req, raw = false) {
    // A body already read (to see where a request goes) is kept on the request.
    if (req.rawBody) {
      if (raw) return Promise.resolve(req.rawBody);
      try {
        return Promise.resolve(req.rawBody.length ? JSON.parse(req.rawBody.toString("utf8")) : {});
      } catch {
        return Promise.reject(new Error("Invalid JSON"));
      }
    }
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on("data", (c) => {
        size += c.length;
        if (size > BODY_MAX) {
          reject(new Error("Body too large"));
          req.destroy();
        } else chunks.push(c);
      });
      req.on("end", () => {
        const buf = Buffer.concat(chunks);
        if (raw) return resolve(buf);
        if (!buf.length) return resolve({});
        try {
          resolve(JSON.parse(buf.toString("utf8")));
        } catch {
          reject(new Error("Invalid JSON"));
        }
      });
      req.on("error", reject);
    });
  }

  const str = (v, max = 2000) => (v == null ? "" : String(v).slice(0, max));
  const slug = (name) => String(name || "agent").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent";
  // A model's name or alias ("sonnet", "claude-opus-5-5", "opus[1m]", "gpt-6.1-sol"); it goes on a command line.
  const modelName = (v) => {
    const m = str(v, 80).trim();
    return /^[a-zA-Z0-9][\w.:@\[\]\/-]*$/.test(m) ? m : "";
  };
  const safeName = (name) => path.basename(String(name || "file")).replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";

  const storedName = (name: string) => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${safeName(name)}`;
  function storeFile(buf, name) {
    const stored = storedName(name);
    store.files.write(stored, buf);
    return stored;
  }
  // A file on this machine, copied into its files folder (a piece at a time: a video of gigabytes isn't read whole).
  function storeFileFrom(from: string, name: string) {
    const stored = storedName(name);
    store.files.copyIn(from, stored);
    return stored;
  }

  // "17:00" → today (or tomorrow) at 17:00 local; ISO strings pass through.
  function parseUntil(v) {
    if (!v) return null;
    const s = String(v).trim();
    const hm = s.match(/^(\d{1,2}):(\d{2})$/);
    if (hm) {
      const d = new Date();
      d.setHours(Number(hm[1]), Number(hm[2]), 0, 0);
      if (d < new Date()) d.setDate(d.getDate() + 1);
      return d.toISOString();
    }
    const t = Date.parse(s);
    return Number.isNaN(t) ? null : new Date(t).toISOString();
  }

  // A poll's options: "Label|what it means", or { label, detail } (or description).
  function options(list) {
    return (Array.isArray(list) ? list : []).slice(0, 6).map((o) => {
      if (o && typeof o === "object") return { label: str(String(o.label ?? "").trim(), 80), detail: str(String(o.detail ?? o.description ?? "").trim(), 140) || null };
      const [label, ...rest] = String(o).split("|");
      return { label: str(label.trim(), 80), detail: str(rest.join("|").trim(), 140) || null };
    });
  }

  /* ---------- what the machine knows right now (info, for the page) ---------- */

  const liveOf = (s: Session) => rtOf(s)?.live(s) ?? null;
  const live = () => Object.fromEntries(Object.values(state.sessions).filter((s) => s.state !== "done").map((s) => [s.id, liveOf(s)]));

  // Where a session runs: in the background (Claude Code's supervisor), in a terminal, or through a driver. Which
  // runtime it is goes beside this, as the post's `runtime`.
  function runtimeOf(s: Session) {
    if (s.cloud === "claude") return { kind: "cloud", url: s.url, teleport: cloud.teleportCommand(s.session_id) };
    if (s.cloud === "codex") return { kind: "cloud", url: s.url, apply: `codex cloud apply ${s.session_id}` };
    const d = claudeThread(s) ? null : rtOf(s);
    if (d) return { name: d.info.name, working: d.working(s.id), syncing: !!d.syncing?.(s.id), models: d.info.caps.models && !d.models?.refuse?.(s), resume: s.session_id ? d.resumeCommand(s) : null, blocked: d.blocked(s), ...(d.info.caps.switchesMode && d.switches?.refuse?.(s, "mode") ? { modes: false } : {}), ...(d.info.caps.where === "repo" || d.info.setup ? { remote: true } : {}) };
    const a = claude.info(s.session_id);
    if (!a) return null;
    return { kind: a.kind, id: a.id, state: a.state, status: a.status, waiting_for: a.waitingFor || null };
  }
  const workersOf = (s: Session) => (!s || s.cloud ? [] : shownWorkers(rtOf(s)?.workers?.list(s.id)));
  // What its agent hears of its subagents with what it takes (`events`), each subagent by its title and how its agent
  // passes a message on to it (its runtime's `workers.reach`), as they are when it takes them: one that waited in the
  // queue may find them done. Null when there's nothing to say, or none it can reach.
  // - With a message of yours, those still running, so one for them goes on to them rather than being answered with
  //   "it's busy".
  // - With the answer to a question one of them asked (ab_ask from the subagent, which shows as its subthread's): that
  //   it's that subagent's, to pass on, finished or not (a message starts one that finished again).
  function subagentsNote(post: string, events: { event: OutboxEvent | { type: string } }[]): string | null {
    const s = state.sessions[post];
    const rt = s && !s.cloud ? rtOf(s) : null;
    const reach = rt?.workers?.reach;
    if (!reach) return null;
    const all = rt.workers.list(post) || [];
    const title = (w: Worker) => String(w.title || "A subagent").slice(0, 120);
    const lines: string[] = [];
    if (events.some((e) => e.event.type === "message")) {
      const known = all.filter(workerGoing).map((w) => ({ title: title(w), how: reach(post, w) })).filter((x) => x.how);
      const list = known.map((x) => `"${x.title}" (${x.how})`).join(", ");
      if (known.length) lines.push(`Your subagent${known.length > 1 ? "s" : ""} still running: ${list}. If what the person wrote is for ${known.length > 1 ? "one of them" : "it"}, or changes what ${known.length > 1 ? "one is" : "it's"} doing, pass it on to that subagent now and tell the person you did, rather than answering that it's busy or waiting for it to finish.`);
    }
    for (const { event: e } of events) {
      if (e.type !== "answer" || !("question_id" in e)) continue;
      const q = state.questions.find((x) => x.id === e.question_id);
      const w = q?.sub && all.find((x) => x.id === q.sub.id);
      const how = w && reach(post, w);
      if (how) lines.push(`Your subagent "${title(w)}" asked "${String(q.title).slice(0, 200)}", so that answer is its: pass it on to it now (${how})${workerGoing(w) ? "" : ", which starts it again"}.`);
    }
    return lines.join("\n\n") || null;
  }
  // What a session has going beside its turns: what it left running in the background (a shell watching a CI run, a
  // monitor), as its runtime lists it (Claude Code's: what it lists for a background session, and for any other, what
  // its transcript says), from the call that started it, during its turn too, so the page can show it, read what it
  // printed and stop it as soon as it starts; and once its turn is over, its workers still going. Its turn ended, but
  // it's working on those, and hears back when they finish. A command is called what its step was.
  const leftFile = (s: Session, id) => leftRunning.outputFile({ transcript: s.transcript, sessionId: s.session_id, id });
  function goingOf(s: Session) {
    if (!s || s.cloud) return null;
    const own = rtOf(s)?.going?.(s) || [];
    // A subagent Claude Code lists too (by its id for it, or its name) is the one worker.
    const ids = new Set(own.flatMap((x) => [x.id, x.title]));
    const mine = workersOf(s);
    const workers = mine.filter((w) => !ids.has(w.agent) && !ids.has(w.title));
    // The one Claude Code lists says which worker it is too (`worker`), for its row.
    for (const x of own) {
      const w = mine.find((w) => w.agent === x.id || w.title === x.title);
      if (w) x.worker = w.id;
      // A command or a monitor whose output this machine can read, and so stop (left-running.ts): its row says so.
      else if (leftFile(s, x.id)) x.out = true;
    }
    // During its turn, a worker it started is in that turn (the page has it among its workers).
    const all = [...own, ...(s.busy ? [] : workersGoing(workers))];
    return all.length ? all : null;
  }
  // Whether stopping this machine now would cut something off: a turn
  // running or waiting on its person, a start under way, something sent that a thread hasn't taken yet, work a
  // thread left going between its turns (a background shell, a monitor, a scheduled wakeup, a worker), or a terminal
  // open. What a thread's own sleep looks at (sleepIdle), for the whole machine. Its server moves the sandbox's
  // auto-stop by it; nothing here stops anything.
  const STARTED_AT = new Date().toISOString();
  // A seat's own secrets (seat.secret, further down), read as this starts so what it starts has them.
  function seatSecrets(): Record<string, string> {
    try {
      const all = JSON.parse(fs.readFileSync(path.join(CLI_HOME, "secrets.json"), "utf8"));
      return all && typeof all === "object" ? Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(e[0]) && typeof e[1] === "string")) : {};
    } catch {
      return {};
    }
  }
  if (SEAT) for (const [k, v] of Object.entries(seatSecrets())) process.env[k] = v;
  // A shared machine's code, which every seat on it works in (seats.ts's /work).
  const WORK_DIR = process.env.AGENTBOOK_WORK_DIR || "/work";
  const realOf = (p) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return path.resolve(String(p));
    }
  };
  const sharedWork = (p) => !!SEAT && !!p && (realOf(p) === realOf(WORK_DIR) || realOf(p).startsWith(realOf(WORK_DIR) + path.sep));
  // The last time this machine ran its image's script (cloud.setup): { v, state: "running" | "ok" | "failed", step,
  // error }, or null when it never did. From the script's own log, ~/.agentbook-build.log, whose lines say each
  // part and how it ended (server/image-script.ts writes them).
  const SETUP_MARK = path.join(CLI_HOME, "cloud-setup.json");
  // In a seat, the machine's root helper ran it, as the sandbox's own first user, and its log is beside the spool.
  const SETUP_LOG = () => process.env.AGENTBOOK_BUILD_LOG || (SEAT ? SEAT_SETUP_LOG() : path.join(os.homedir(), ".agentbook-build.log"));
  function cloudSetup() {
    let mark;
    try {
      mark = JSON.parse(fs.readFileSync(SETUP_MARK, "utf8"));
    } catch {
      return null;
    }
    let text = "";
    try {
      // A log from before this run says nothing of it.
      if (fs.statSync(SETUP_LOG()).mtimeMs >= mark.started - 2000) text = fs.readFileSync(SETUP_LOG(), "utf8").slice(-20000);
    } catch {}
    const end = /^::end (ok|failed)/m.exec(text)?.[1];
    const steps = [...text.matchAll(/^::step (.*)$/gm)].map((m) => m[1]);
    const failed = /^::failed (.*)$/m.exec(text)?.[1];
    if (end === "ok") return { v: mark.v, state: "ok" };
    if (end === "failed" || failed) {
      const out = text.slice(0, text.search(/^::failed /m)).trim().split("\n").filter((l) => l && !l.startsWith("::")).at(-1) || "";
      return { v: mark.v, state: "failed", error: `It stopped at ${failed || steps.at(-1) || "its start"}${out ? `: ${out.slice(0, 300)}` : ""}` };
    }
    if (Date.now() - mark.started > 3600e3) return { v: mark.v, state: "failed", error: "The script didn't finish in an hour." };
    return { v: mark.v, state: "running", step: steps.at(-1) || null };
  }
  // `openTerminals: false` for an update, which an open terminal doesn't hold back: terminals live in a holder that
  // outlives agentbook-cli.
  function machineBusy({ openTerminals = true } = {}) {
    if (runtimeInstalls.busy() || providerSaving.size || providerSignin.busy() || grokSignin.busy()) return true;
    if (openTerminals && terminals.open() > 0) return true;
    if (Object.values(state.launches).some((l) => !l.post && !l.error && Date.now() - (Date.parse(l.at) || 0) < 10 * 60e3)) return true;
    return Object.values(state.sessions).some((s) => {
      if (s.state === "done" || s.asleep || s.cloud) return false;
      if (s.busy || s.state !== "idle" || waking.has(s.id) || sleeping.has(s.id) || starting(s) || store.pending(s.id).length) return true;
      if (goingOf(s)) return true;
      return !!rtOf(s)?.working(s.id);
    });
  }
  // What the page shows of this machine that its store doesn't have: each post's runtime and what it's doing this
  // moment, each agent's extras, the machine's folders, and the machine itself. Keys are replaced whole when they
  // change (see uplink.ts).
  // What each page it sends to has of it (by its name: your hubs', design/hubs-and-spokes.md): how many of its changes
  // it hasn't taken yet, and when it last had all of them.
  const caughtUp = new Map<string, string>();
  // How far each page's uplink has got (uplink.ts onReached): past its ops held, the ones it skips for that page.
  const reachedBy = new Map<string, number>();
  const reached = (peer: string, seq: number) => void reachedBy.set(peer, seq);
  // `sending`: the batch this goes with, to that page, which has what's in it once it has this.
  function sentNow(sending?: { peer: string; upTo: number }): Record<string, { behind: number; all_at: string | null }> {
    const seq = store.state.seq;
    const out: Record<string, { behind: number; all_at: string | null }> = {};
    for (const [name, at] of Object.entries(store.held())) {
      const got = Math.max(at, reachedBy.get(name) ?? 0, sending?.peer === name ? sending.upTo : 0);
      const behind = Math.max(0, seq - got);
      if (!behind) caughtUp.set(name, new Date().toISOString());
      out[name] = { behind, all_at: caughtUp.get(name) || null };
    }
    return out;
  }
  interface MachineInfo {
    name: string;
    os: string;
    home: string;
    clone_dir: string;
    drivers: Record<string, ReturnType<Runtime["health"]>>;
    cli: string;
    update: ReturnType<typeof updateInfo>;
    gate: ReturnType<typeof gate.summary>;
    // What each of your hubs' pages hasn't taken of it yet (sentNow).
    sent?: Record<string, { behind: number; all_at: string | null }>;
    // The cloud provider's VM it is, when it's one (where.ts).
    runs_on?: RunsOn;
    // Its agents' past, for the welcome card (history.ts).
    history?: ReturnType<typeof history.standing>;
    // A seat's: its name, whether it shares the machine's code, its secrets' names, and the machine's seats.
    seat?: string;
    shares?: ReturnType<typeof sharesHere>;
    secrets?: string[];
    seats?: string[];
  }
  interface PostInfo {
    // The runtime it runs on (plugin/shared/runtimes.ts), and how it's doing there.
    runtime: RuntimeId;
    rt: ReturnType<typeof runtimeOf>;
    loops?: Loop[];
    live?: ReturnType<typeof liveOf>;
    going?: ReturnType<typeof goingOf>;
    // What its agent set running on its own, which its runtime doesn't track: whatever it's doing, asleep or ended too.
    left?: Left[];
    workers?: (Omit<Worker, "agent" | "steps"> & { stop?: boolean })[];
    runs?: ReturnType<typeof codeRuns.live>;
    // When agentbook next tries to pick up a turn an API error cut off, or "login".
    pickup?: string;
  }
  interface AgentInfo {
    // The runtime that runs it (plugin/shared/runtimes.ts), when one of this machine's does: none runs an agent whose
    // runtime is gone from here (Codex uninstalled, say), and the page doesn't start threads on it.
    runtime?: RuntimeId;
    host?: string | null;
    here?: boolean;
    folders?: boolean;
    repos?: boolean;
    models?: Models | ReturnType<typeof claudeModels> | null;
    modes?: Mode[];
    acp?: ReturnType<NonNullable<Runtime["acpInfo"]>>;
    routines?: unknown;
    pipelines?: AgentRow["pipelines"];
    workspace?: unknown;
    link?: Link | null;
    offline?: boolean;
    // A bot's setup, how it's reached and when it last called (shared/bots.ts).
    bot?: BotView | null;
    // With agentbook's channel in its app (Hermes's): whether a thread can start in the app's gateway now.
    gateway?: boolean;
  }
  interface Info {
    machine?: MachineInfo;
    pace?: { busy: boolean; started: string; setup?: ReturnType<typeof cloudSetup> };
    pipelines?: { schedules: PipelineSchedule[] };
    folders?: { folders: ReturnType<typeof knownFolders>; cloning: { repo: string; dir: string; error: string | null }[] };
    [post: `post:${string}`]: PostInfo;
    [agent: `agent:${string}`]: AgentInfo;
  }
  // What info reads of publicState (its folders, its threads' ids and states, its agents' ids), made again once an op
  // changed the state, or after 10 s: info is made every 2 s for each page this machine sends to, and publicState
  // summing up every thread was a third of it.
  let infoKept: { seq: number; at: number; v: ReturnType<typeof publicState> } | null = null;
  const infoRows: KeptRows = new Map();
  function infoState() {
    if (infoKept && infoKept.seq === state.seq && Date.now() - infoKept.at < 10e3) return infoKept.v;
    infoKept = { seq: state.seq, at: Date.now(), v: publicState(state, { kept: infoRows }) };
    return infoKept.v;
  }
  // On a Fly.io Sprite, this machine holds itself awake while it's busy, and a while after (hold.ts).
  const hold = onSprite() ? createHold({ busy: () => machineBusy() || cloudSetup()?.state === "running", idle: () => prefs.hold || IDLE_MIN, log: (line) => log(`hold: ${line}`), changed: () => uplink?.infoChanged() }) : null;
  const WHERE = whereHere();
  // What this machine knows, for one page it sends to. They all ask at once (uplink.ts), and it's made once for all of
  // them: only what each has taken of this machine (`sent`) is its own.
  const infoNow = madeOnce(makeInfo);
  function info(sending?: { peer: string; upTo: number }): Info {
    const out = infoNow();
    return { ...out, machine: { ...out.machine, sent: sentNow(sending) } };
  }
  function makeInfo(): Info {
    const out: Info = {};
    const clones = cloneDir();
    out.machine = { name: MACHINE, os: `${os.platform()} ${os.release()}`, home: os.homedir(), clone_dir: clones, drivers: driverHealth(), cli: VERSION || "unknown", update: updateInfo({ latest, install: INSTALL }), gate: gate.summary(), history: history.standing(), ...(WHERE && !SEAT ? { runs_on: WHERE } : {}), ...(SEAT ? { seat: SEAT.name, shares: sharesHere(SEAT.name), secrets: Object.keys(seatSecrets()).sort(), ...(sharesHere(SEAT.name) ? { seats: Object.keys(seatsIn()?.seats || {}).sort() } : {}) } : {}) };
    // In a cloud sandbox (its server says so): whether stopping it now would cut something off.
    // And how its image's script went, when it ran one here (an Update).
    if (prefs.cloud) {
      const setup = cloudSetup();
      const kept = hold?.held();
      out.pace = { busy: machineBusy() || setup?.state === "running", started: STARTED_AT, ...(setup ? { setup } : {}), ...(kept && !kept.busy ? { until: new Date(kept.until).toISOString() } : {}) };
    }
    const v = infoState();
    out.folders = { folders: knownFolders(v.folders, clones), cloning: [...cloning.values()].map(({ repo, dir, error }) => ({ repo, dir, error })) };
    for (const s of v.sessions) {
      if (isOff(s.id)) continue; // what it's doing now isn't agentbook's to say
      const p: PostInfo = { runtime: threads.runtimeOf(state.sessions[s.id])?.id || "claude-code", rt: runtimeOf(s) };
      // Its loops as they stand (live, or ended today): Claude's /loop, or Codex automations' heartbeats into its thread.
      const loops = rtOf(state.sessions[s.id])?.routines?.loops?.(state.sessions[s.id]) as typeof p.loops;
      if (loops) p.loops = loops;
      if (s.state !== "done") p.live = liveOf(state.sessions[s.id]);
      // What it has going between its turns, which makes it working.
      const going = s.state !== "done" && !s.asleep ? goingOf(state.sessions[s.id]) : null;
      if (going) p.going = going;
      const left = s.cloud ? null : rtOf(state.sessions[s.id])?.left?.(state.sessions[s.id]);
      if (left?.length) p.left = left;
      // The workers its agent started, going or lately ended, each with how it's going and its last step.
      const workers = workersOf(state.sessions[s.id]);
      // One going says whether its runtime can stop it from here (`stop`).
      const stops = !!rtOf(state.sessions[s.id])?.workers?.stop;
      if (workers.length) p.workers = workers.map(({ agent, steps, ...w }) => (stops && w.state === "running" ? { ...w, stop: true } : w));
      // Its code blocks running now, with what they printed so far.
      const running = codeRuns.live(s.id);
      if (running) p.runs = running;
      // When agentbook next tries to pick up a turn an API error cut off (or did, until its next turn starts), or
      // "login": once you've signed in to Claude Code again.
      if (s.failed && cut.has(s.id)) p.pickup = cut.get(s.id).at || (s.failed.error === LOGIN ? "login" : undefined);
      out[`post:${s.id}`] = p;
    }
    // The pipelines' schedules that are on here (pipelines/schedules.ts). And what one should have started, and didn't,
    // each on the agent with its first step. One whose agent is gone from here is on the first there is.
    if (started) out.pipelines = { schedules: pipelines.on() };
    const stuck = started ? pipelines.failing() : [];
    const stuckOn = (id: string) => (v.agents.find((a) => a.id === id) || v.agents[0])?.id;
    // An agent is the agent on this machine: its skills, plugins, projects and models are this machine's.
    for (const a of v.agents) {
      const d = claudeAgent(a.id) ? null : rtOfAgent(a.id);
      const x: AgentInfo = { runtime: threads.runtimeOfAgent(a.id)?.id };
      // The machine it runs on, when that isn't this one: OpenClaw's agents run on its gateway's.
      x.host = d?.remote?.machine() || null;
      if (d?.remote?.here?.()) x.here = true; // though it may call itself something else
      if (d && d.info.caps.where !== "folder") x.folders = false; // its sessions work in the agent's own workspace, or on a repo
      if (d?.info.caps.where === "repo") x.repos = true; // or on a repo it clones where it runs (Claude Agent, Devin)
      x.models = rtOfAgent(a.id)?.models?.list(a.id) || null;
      if (d?.modes) x.modes = d.modes() || [];
      const acpMeta = d?.acpInfo?.();
      if (acpMeta) x.acp = acpMeta;
      x.routines = (routinesOfAgent(a.id)?.routines?.of(a.id) as AgentInfo["routines"]) || null; // what it does on a schedule (its routines, cron jobs, automations, loops)
      const failing = stuck.filter((s) => stuckOn(s.agent) === a.id);
      if (failing.length) x.pipelines = failing.map(({ id, name, last, root, workspace, pipeline, definition }) => ({ id, name, at: last.at, error: last.error, link: pipelineLink(owner?.username, { workspace, machine: MACHINE, folder: sha256(root).slice(0, 16), ...(definition ? { pipeline } : { path: pipeline }) }) }));
      x.workspace = (d?.workspace?.of(a.id) as AgentInfo["workspace"]) || null; // its own folder (an OpenClaw agent's), and when it last did something there
      // Whether agentbook can reach it now (OpenClaw's agents, through its gateway): when it can't, it's offline.
      x.link = d?.remote?.link() || null;
      if (x.link && x.link.state !== "connected") x.offline = true;
      if (a.kind === "bot") x.bot = bots.view(a.id);
      if (d?.channel && ["on", "waiting"].includes(d.channel.state().state)) x.gateway = d.channel.on();
      out[`agent:${a.id}`] = x;
    }
    return out;
  }

  // The folders this machine knows: where its sessions ran, the git checkouts beside those and in the clone folder
  // (~/dev/*), and its person's workspaces, each with the repo it's a clone of, so a workspace finds its checkouts on
  // every machine.
  // Folders sessions ran in carry their branches; the others only the branch they're on, and the composer asks
  // for the rest when it needs them.
  const SCAN_MS = 60e3;
  let scanned: { at: number; list: ReturnType<typeof scanCheckouts> } = { at: 0, list: [] };
  // Where temp folders go (tempDir), which aren't folders to offer as a workspace. By the real path, as Claude Code goes
  // by that, and /tmp and macOS's temp folders are behind links.
  const TEMP_DIRS = path.join(real(os.tmpdir()), "agentbook-temp-");
  const facts = new Map(); // root -> { at, remote, branch }: read from .git now and then, not on every view
  function gitFacts(root: string) {
    const c = facts.get(root);
    if (c && Date.now() - c.at < SCAN_MS) return c;
    const fresh = { at: Date.now(), remote: remoteOf(root), branch: currentBranch(root) };
    facts.set(root, fresh);
    return fresh;
  }
  // A folder sessions ran in (publicState's), or a checkout found beside them: `last`, when it was last worked in.
  interface Folder {
    root: string;
    name: string;
    sessions: number;
    live: number;
    last: string;
  }
  function knownFolders(all: Folder[], clones: string) {
    const home = os.homedir();
    const used = all.filter((f) => !f.root.startsWith(TEMP_DIRS));
    if (Date.now() - scanned.at > SCAN_MS) {
      const parents = new Set([clones]);
      for (const f of used) {
        const up = path.dirname(f.root);
        if (up === home || up.startsWith(home + path.sep)) parents.add(up);
      }
      scanned = { at: Date.now(), list: scanCheckouts([...parents]) };
    }
    const byRoot = new Map(used.map((f): [string, Folder] => [f.root, f]));
    // A clone still going isn't a checkout yet, though its .git is there.
    const going = new Set([...cloning.values()].filter((c) => !c.error).map((c) => c.dir));
    const add = (root: string, last: string) => byRoot.set(root, { root, name: path.basename(root), sessions: 0, live: 0, last });
    const known = (root: string) => byRoot.has(root) || going.has(root);
    for (const c of scanned.list) if (!known(c.root)) add(c.root, c.at);
    // And its person's workspaces, as their server says, wherever each is.
    for (const root of (prefs.workspaces || []) as string[]) {
      const at = known(root) || !gate.shares(root) ? null : checkoutAt(root);
      if (at != null) add(root, new Date(at).toISOString());
    }
    let working: string[] | null = null;
    const many = { posts: branchesByRoot(), working: () => (working ||= workingDirs()) };
    return [...byRoot.values()].map((f) => {
      const facts = gitFacts(f.root);
      return { ...f, machine: MACHINE, ...(facts.remote || {}), branch: facts.branch, ...((f.sessions && branchesOf(f.root)) || {}), ...(f.sessions ? { wip: wipOf(f.root, false, many) } : {}), ...(mains.get(f.root)?.why ? { main_stuck: mains.get(f.root).why } : {}) };
    });
  }

  // Where this machine clones a repo it has no checkout of: AGENTBOOK_CLONE_DIR, or the folder most of its
  // checkouts are in (~/dev), or ~/dev.
  function cloneDir() {
    if (process.env.AGENTBOOK_CLONE_DIR) return path.resolve(process.env.AGENTBOOK_CLONE_DIR);
    const home = os.homedir();
    const count = new Map();
    for (const root of new Set(Object.values(state.sessions).map((x) => x.root).filter(Boolean))) {
      const up = path.dirname(root);
      if (up.startsWith(home + path.sep) && fs.existsSync(path.join(root, ".git"))) count.set(up, (count.get(up) || 0) + 1);
    }
    return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || path.join(home, "dev");
  }
  // A folder you chose to work in is trusted in Claude Code, as its trust prompt there would: a background session
  // won't start in a folder it hasn't trusted, and a new repo isn't covered by the folder it's in (see
  // claude-trust.ts). That's the checkout of a repo agentbook clones for you, and a folder you add as a workspace
  // (`folder.trust`). Failing to only means its first start asks you to trust it. Not when this machine turned
  // folder.trust off, or wants to OK it here: then a start that needs it offers Trust and retry, through the gate.
  const trustHere = (dir: string, agent?: string) => {
    const g = gate.settings();
    if (g.commands["folder.trust"] === false || g.ask_here.includes("folder.trust")) return Promise.resolve();
    return withAgentConfig(agent ? configOfAgent(agent) : undefined, () => trustFolder(dir)).then(
      (was) => was && log(`trusted ${dir} in Claude Code`),
      (e) => log(`couldn't trust ${dir} in Claude Code: ${e.message}`),
    );
  };
  // The repos this machine is cloning, by repoKey: adding a workspace starts one, a post to it waits for the
  // same one, and the page shows it going, or why it failed (kept until it's tried again).
  // A clone going, or one that failed (`error`): `promise`, of the folder it's in.
  interface CloneJob {
    repo: string;
    dir: string;
    error?: string | null;
    exists?: boolean;
    promise?: Promise<string>;
  }
  const cloning = new Map<string, CloneJob>(); // by repo
  function cloneHere(url: string): CloneJob {
    const repo = repoKey(url);
    const going = cloning.get(repo);
    if (going && !going.error) return going;
    const to = cloneTarget(cloneDir(), url);
    if (to.exists) {
      if (cloning.delete(repo)) pageChanged();
      return { repo, dir: to.dir, exists: true, promise: trustHere(to.dir).then(() => to.dir) };
    }
    const job: CloneJob = { repo, dir: to.dir, error: null };
    job.promise = clone(url, to.dir).then(
      async () => {
        cloning.delete(repo);
        scanned.at = 0;
        facts.delete(to.dir);
        log(`cloned ${url} into ${to.dir}`);
        pageChanged();
        await trustHere(to.dir);
        return to.dir;
      },
      (e) => {
        job.error = cloneWhy(url, e.message, MACHINE);
        log(job.error);
        pageChanged();
        throw new Error(job.error);
      },
    );
    job.promise.catch(() => {}); // a workspace's clone has nobody waiting on it
    cloning.set(repo, job);
    pageChanged();
    return job;
  }
  // A project's branches, for the composer: read in the background and kept a little while, since this view is
  // built on every change.
  const BRANCHES_MS = 15e3;
  const branchCache = new Map(); // root -> { at, data, reading }
  function branchesOf(root: string, fresh = false) {
    const c = branchCache.get(root) || { at: 0, data: undefined, reading: false };
    branchCache.set(root, c);
    if ((fresh || Date.now() - c.at > BRANCHES_MS) && !c.reading) {
      c.reading = true;
      branches(root)
        .catch(() => null)
        .then((data) => {
          const changed = JSON.stringify(data) !== JSON.stringify(c.data);
          Object.assign(c, { at: Date.now(), data, reading: false });
          if (changed) pageChanged();
        });
    }
    return c.data;
  }
  // A project's work in progress (see wip.ts), the same way. Read again sooner when a post starts working on
  // another of its branches.
  const WIP_MS = 20e3;
  const wipCache = new Map(); // root -> { at, key, data, reading }
  // The branches its threads are on, by folder.
  const branchesByRoot = () => {
    const out = new Map<string, Set<string>>();
    for (const s of Object.values(state.sessions)) {
      if (!s.root || s.cloud || !s.branch || s.branch === "HEAD") continue;
      (out.get(s.root) || out.set(s.root, new Set()).get(s.root)).add(s.branch);
    }
    return out;
  };
  // Whether a session works in its folder now (a turn, or subagents and shells after it).
  const atWork = (s: Session) => s.cwd && !s.cloud && s.state !== "done" && (s.busy || s.state === "working" || (s.session_id && claude.backgroundWork(s.session_id, transcripts.over(s))));
  // The folders they work in: their worktrees are read fresh.
  const workingDirs = () => Object.values(state.sessions).filter(atWork).map((s) => s.cwd);
  // `many`: what every folder's wipOf needs, made once for all of them (knownFolders): looking through every thread
  // for each folder, at every info, was folders × threads.
  function wipOf(root: string, fresh = false, many?: { posts: Map<string, Set<string>>; working: () => string[] }) {
    const posts = many ? many.posts.get(root) || new Set<string>() : branchesByRoot().get(root) || new Set<string>();
    const key = [...posts].sort().join("\n");
    const c = wipCache.get(root) || { at: 0, key: null, data: undefined, reading: false };
    wipCache.set(root, c);
    if ((fresh || c.key !== key || Date.now() - c.at > WIP_MS) && !c.reading) {
      c.reading = true;
      const working = many ? many.working() : workingDirs();
      listWip(root, posts, MACHINE, working, store.storage.use(WipTables))
        .catch(() => null)
        .then((data) => {
          const changed = JSON.stringify(data) !== JSON.stringify(c.data);
          Object.assign(c, { at: Date.now(), key, data, reading: false });
          if (changed) pageChanged();
        });
    }
    return c.data;
  }

  // The main branch of each checkout its server says (prefs' `main`: those of workspaces that keep it up to date),
  // fetched and moved forward every 15 minutes, one checkout at a time (main-branch.ts). One that can't be is tried
  // less and less often, up to an hour apart, and the page says why (`why`, in its folder's row). Only checkouts this
  // machine knows and shares, whatever its server says. AGENTBOOK_MAIN_MS: how often (0: never).
  const MAIN_MS = Number(process.env.AGENTBOOK_MAIN_MS ?? 15 * 60e3);
  const MAIN_RETRY_MAX = 3600e3;
  const mains = new Map<string, { due: number; fails: number; why: string | null; who: string | null }>(); // by root
  // The threads whose agents work in a checkout, as the log names them, or null: mid-turn there (or asking, mid-turn),
  // and not in a worktree inside it.
  const workersIn = (dir: string) => {
    const at = real(dir);
    const there = Object.values(state.sessions).filter((s) => {
      if (!atWork(s) && !(s.cwd && !s.cloud && !s.asleep && s.state === "waiting")) return false;
      const top = placeOf(s.cwd)?.top;
      return !!top && real(top) === at;
    });
    return there.map((s) => `${calledIn(s)} (${s.id})`).sort().join(", ") || null;
  };
  let syncingMains = false;
  async function syncMains() {
    if (syncingMains || !started || !(MAIN_MS > 0)) return;
    syncingMains = true;
    const kept = (): string[] => prefs.main || [];
    try {
      for (const root of [...mains.keys()]) if (!kept().includes(root)) mains.delete(root);
      for (const root of kept()) {
        const was = mains.get(root);
        if (was && Date.now() < was.due) continue;
        if (!gitFacts(root).remote || (await gate.pathRefusal(root))) continue;
        const r = await syncMain(root, workersIn);
        // Turned off while it was read.
        if (!kept().includes(root)) continue;
        const why = r.state === "stuck" ? r.why : null;
        const fails = why ? (was?.fails || 0) + 1 : 0;
        const who = r.state === "busy" ? r.who : null;
        mains.set(root, { due: Date.now() + Math.min(MAIN_MS * 2 ** Math.max(0, fails - 1), Math.max(MAIN_MS, MAIN_RETRY_MAX)), fails, why, who });
        // Once for the same threads, not at every look.
        if (who && who !== was?.who) log(`${root}: ${r.branch} waits to move to ${r.to.slice(0, 7)} for ${who}`);
        if (r.state === "moved") {
          log(`${root}: ${r.branch} moved from ${r.from.slice(0, 7)} to ${r.to.slice(0, 7)}`);
          wipOf(root, true);
          branchesOf(root, true);
        }
        if (why !== (was?.why || null)) {
          if (why) log(`${root}: ${r.branch} isn't up to date: ${why}`);
          pageChanged();
        }
      }
    } catch (e) {
      log(`main branches: ${e.message}`);
    } finally {
      syncingMains = false;
    }
  }
  if (MAIN_MS > 0) setInterval(syncMains, Math.min(MAIN_MS, 30e3)).unref();

  /* ---------- a post's pull requests, as its transcript and its agent name them ---------- */

  // The repo on GitHub a post's folder is a checkout of ("github.com/owner/name"), or null.
  function repoOfPost(s: Session) {
    const remote = s?.root && gitFacts(s.root).remote?.remote;
    return remote && githubRepo(remote) ? remote : null;
  }
  // A post's pull requests as its transcript has them, with a "#12" in its folder's repo made a link (dropped when
  // the folder isn't a checkout of a repo on GitHub).
  function prsOfPost(s: Session, prs: Record<string, PostPr>) {
    const out: Record<string, PostPr> = {};
    const r = Object.values(prs || {}).some((p) => !p.url) ? githubRepo(repoOfPost(s) || "") : null;
    for (const [k, p] of Object.entries(prs || {})) {
      if (p.url) out[k] = p;
      else if (r) out[prUrl(r.slug, p.number)] = { ...p, url: prUrl(r.slug, p.number), repo: r.slug };
    }
    return out;
  }
  // A link to a pull request from its agent (a result's or an attachment's) links it to the post.
  function agentLinked(post: string, url) {
    const pr = prOfUrl(url);
    if (pr && /\/pull\/\d+\/?(?:[#?].*)?$/.test(url)) commit({ t: "session.pr", post, url: prUrl(pr.repo, pr.number), number: pr.number, repo: pr.repo, how: "agent", at: new Date().toISOString() });
  }

  // A post's queue: messages of yours that wait for its turn to end, in order. The
  // next one goes in once the turn is over and nothing holds it: the queue isn't paused (Stop, an ended session, or
  // you), its agent hasn't asked you something since you wrote it (`holds`), and nothing else of yours is on its way to
  // it (that goes first, and makes a turn of its own). It goes as any message does to an idle session: as its next
  // prompt.
  const queueOf = (post: string) => state.messages.filter((m) => m.post === post && m.queued);
  // A question its agent asked you, not an OK a routine asks on its thread (server/api/routines.ts), which it doesn't wait on.
  const asking = (q: Question) => !q.answered && q.kind !== "permission" && !q.hook && !q.routine;
  // What holds a queued message: a question asked after you wrote it, which you may want to answer first. One asked
  // before it, your reply sets aside as it goes in. A routine's run, a ping, a hook's wake or a slash command isn't a
  // reply: any question holds it.
  const reply = (m: Message) => m.from === "human" && !m.routine && !m.ping && !m.hook && !m.poll && !m.goal && !m.command;
  // (News for its goal does go in: a question about one thing doesn't keep a lead from the threads it runs.)
  const holds = (post: string, m: Message) => !m.goal && state.questions.some((q) => q.post === post && asking(q) && (!reply(m) || Date.parse(q.asked) > Date.parse(m.at)));
  // Work it has going between its turns (a shell pushing or watching CI, a monitor, a subagent), which the page shows
  // as working: it hears back when that's done, in a turn of its own, and what you queue waits for that turn too. As
  // its runtime says this moment, when it can (goingOf's list can be a refresh old). With a goal that goes on (or for
  // news of one, `goal`), only what's sure to end counts: a server it left running would hold its rounds for good.
  const goingNow = (s: Session, goal = false) => {
    const rt = !s.busy && !s.cloud && !s.asleep ? rtOf(s) : null;
    if (!rt || !(rt.goingNow ? rt.goingNow(s) : goingOf(s))) return false;
    const left = goal || s.goal?.state === "on" ? rt.going?.(s) || [] : [];
    return !left.length || left.some((g) => !lasting(g, s));
  };
  function releaseNext(post: string) {
    const s = state.sessions[post];
    if (!s || s.busy || s.state === "done" || fallbacks.holding(post)) return;
    const next = queueOf(post).find((m) => goesIn(s, m));
    if (!next || holds(post, next) || goingNow(s, next.goal)) return;
    if (store.pending(post).some((o) => o.event.type !== "permission")) return;
    if (reply(next)) setAside(post);
    commit({ t: "message.release", post, mid: next.id });
  }
  // Between two rounds of its goal (cli/goals.ts): what waits for its turn to end goes in there, with that turn going on.
  // A slash command goes alone, once the rounds are held.
  function releaseRound(post: string) {
    const s = state.sessions[post];
    if (!s?.busy || s.goal?.state !== "on" || fallbacks.holding(post)) return;
    for (const m of queueOf(post)) {
      if (!goesIn(s, m)) continue;
      if (m.command || holds(post, m)) return;
      if (reply(m)) setAside(post);
      commit({ t: "message.release", post, mid: m.id });
    }
  }
  // One of them sent now: it goes at once, as Send now's do (an ended thread its runtime resumes resumes with it), and
  // the queue goes on.
  function sendQueued(s: Session, m) {
    if (s.queue_paused) commit({ t: "session.paused", post: s.id, paused: null });
    if (s.state === "done" && rtOf(s)?.resume) {
      const o = state.outbox.find((x) => x.post === s.id && x.mid === m.id);
      const note = o && "text" in o.event && o.event.text?.startsWith(m.text) ? o.event.text.slice(m.text.length).trim() : "";
      commit({ t: "message.drop", post: s.id, mids: [m.id] });
      return resume(s, m.text, (m.files || []).map((f) => f.id), note || null);
    }
    setAside(s.id, { asks: reply(m) });
    commit({ t: "message.release", post: s.id, mid: m.id });
    return {};
  }


  // Sessions long-poll for events; wake them when something arrives.
  const waiters = new Map(); // post -> Set(resolve)
  function wake(post: string) {
    const set = waiters.get(post);
    if (!set) return;
    waiters.delete(post);
    for (const fn of set) fn();
  }

  store.onChange((op) => {
    // Its work changes nothing of what the machine says of itself.
    if (WORK_OPS.includes(op.t)) return;
    if (op.t === "session.off" && op.off) connectorApps.forget(op.post);
    pageChanged();
    for (const o of state.outbox) if (queued(o)) wake(o.post);
    if (op.t === "session.hello") waking.delete(state.procs[op.proc]);
    // (Before the next message of its queue goes in, below.)
    queueMicrotask(() => fallbacks.heard(op));
    queueMicrotask(() => goals.heard(op));
    if (op.t !== "outbox.ack" && state.outbox.some(queued)) setTimeout(deliverQueued, 50);
    if (op.post && (op.t === "session.gone" || (op.t === "session.status" && op.turn))) wake(op.post);
    // A process moved to another post (/clear, resume): its delivery loop must re-poll for the new one.
    if (op.t === "session.hello") for (const key of [...waiters.keys()]) wake(key);
    if (op.t === "session.status" && op.turn === "end") {
      queueMicrotask(() => pipelines.reap());
      saveSnapshot(state.sessions[op.post], true);
      setTimeout(() => reportTurn(op.post).catch((e) => log(`changes ${op.post}: ${e.message}`)), 1500).unref();
      setTimeout(() => work.touch(op.post, { changes: true, now: true }), 1500).unref();
    }
    if (op.t === "session.hello") work.hello(state.procs[op.proc]);
    // The thread of a run's step is there: the run's own says which one.
    const run = op.t === "session.hello" && state.sessions[state.sessions[state.procs[op.proc]]?.started_from];
    if (run && run.pipeline) setTimeout(() => pipelines.look(run.id), 0);
    // A session starting here asks main what it has, if it's been a while (update.ts, checkMain).
    if (op.t === "session.hello") checkUpdates();
    if (op.t === "session.hello") pids.saw(state.procs[op.proc], op.pid);
    // A post that ended or fell asleep: all of its work, now that it's done. One a copy folded into: the copy's.
    if (op.t === "session.gone" || op.t === "session.sleep" || op.t === "session.fold") work.touch(op.post, { changes: true, now: true });
    // Its queue: the next one goes in once its turn is over (or what held it lets go), and one that ended holds it.
    const asked = op.t === "question.answer" ? state.questions.find((q) => q.id === op.qid)?.post : null;
    if (asked || (op.post && ["session.status", "session.paused", "session.goal", "message.drop"].includes(op.t))) setTimeout(() => releaseNext(asked || op.post), 0);
    if (op.t === "session.gone" && queueOf(op.post).length && !state.sessions[op.post]?.queue_paused) setTimeout(() => commit({ t: "session.paused", post: op.post, paused: "ended" }), 0);
    if (STEERS.has(op.t)) syncSteer();
    // A thread that said hello, ended or fell asleep: local_key may turn on now (keyOnWhenDone).
    if (op.t === "session.hello" || op.t === "session.gone" || op.t === "session.sleep") setTimeout(() => keyOnWhenDone(), 0);
  });

  function saveSnapshot(s: Session, now = false) {
    if (!s) return;
    const summary = rtOf(s)?.summary(s);
    if (!summary) return;
    // Its mode goes at once: a change of it settles a pick on the page, or says it was switched in its terminal.
    const { mode, ...snap } = summary;
    if (mode && mode !== s.mode) commit({ t: "session.mode", post: s.id, mode });
    if (snap.prs) snap.prs = prsOfPost(s, snap.prs);
    const out = { ...snap, ...(snap.ai_title && prefs.agent_thread_titles === true ? { rename: true } : {}) };
    const json = JSON.stringify(out);
    const last = snaps[s.id];
    if (last?.json === json) return unsaved.delete(s.id);
    const titleChanged = !!(out.ai_title && out.ai_title !== s.ai_title && (!s.ai_title || out.rename));
    // A new model or title goes at once too, so the thread reflects it immediately.
    if (!now && last && Date.now() - last.at < SNAPSHOT_MS && (!out.model || out.model === s.model) && !titleChanged) return unsaved.add(s.id);
    unsaved.delete(s.id);
    snaps[s.id] = { ...snaps[s.id], json, at: Date.now() };
    commit({ t: "session.snapshot", post: s.id, ...out });
  }



  // Questions with a deadline and a default answer themselves when time runs out.
  setInterval(() => {
    const now = Date.now();
    for (const q of state.questions) {
      if (!unanswered(q) || !q.until || Date.parse(q.until) > now) continue;
      if (q.default != null && q.default !== "") commit({ t: "question.answer", qid: q.id, value: q.default, by: "default" });
    }
  }, 15000).unref();


  // What you send a thread waits in its outbox, and its runtime delivers it: the threads core's delivery, or its own
  // (Claude Code's: a busy session takes it at the end of its turn, through the Stop hook; an idle one in the
  // background has no turn to end, so agentbook wakes it with it).
  function promptFor(events) {
    const es = events.map((o) => o.event);
    if (es.length === 1 && es[0].type === "message") return `${es[0].text || ""}${attached(es[0].files)}`.trim();
    return `From agentbook:\n${es.map((e) => `- ${describe(e)}`).join("\n")}`;
  }

  // What couldn't reach a post's session (`events`, from its outbox; `why`: "couldn't reach OpenClaw: …"). Your
  // messages stay on the post, saying so, for you to send again or delete; anything else (an answer, a file) goes,
  // and the post says it didn't get there.
  function undelivered(post: string, events, why) {
    const said = conversationOf(state, post);
    const kept = events.filter((o) => o.event.type === "message" && o.mid && said.some((m) => m.id === o.mid));
    const rest = events.filter((o) => !kept.includes(o));
    if (kept.length) commit({ t: "message.fail", post, mids: kept.map((o) => o.mid), error: why });
    if (!rest.length) return;
    commit({ t: "outbox.ack", oids: rest.map((o) => o.oid) });
    commit({ t: "message.add", post, from: "agent", via: "dash", text: `agentbook ${why}` });
  }


  // A Claude Code cloud session takes what you send through `claude -p … --cloud <id>`.
  const sending = new Set();
  async function sendToCloud(s: Session) {
    if (sending.has(s.id)) return;
    const events = store.pending(s.id).filter((o) => o.event.type !== "permission");
    if (!events.length) return;
    sending.add(s.id);
    try {
      await cloud.send(s.session_id, promptFor(events));
      commit({ t: "outbox.ack", oids: events.map((o) => o.oid) });
    } catch (e) {
      undelivered(s.id, events, `couldn't send that to the cloud session: ${e.message}`);
    } finally {
      sending.delete(s.id);
    }
  }

  function deliverQueued() {
    for (const [post, { since }] of waking) if (Date.now() - since > RESUME_WAIT_MS) waking.delete(post);
    const posts = new Set(state.outbox.filter(queued).map((o) => o.post));
    for (const id of posts) {
      const s = state.sessions[id];
      if (!s) continue;
      const rt = rtOf(s);
      if (rt?.deliver) rt.deliver(id);
      else if (rt) threads.deliver(id);
    }
  }
  setInterval(() => started && deliverQueued(), 2000).unref();


  /* ---------- routes: this machine's sessions ---------- */

  const routes = [];
  const route = (method, pattern, handler) => routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`), handler });

  // Hooks and the MCP server address their session by Claude Code process; the server knows its post. An
  // agent agentbook runs through a driver is told its post (`codex:<thread>`), or the launch that starts it
  // (`launch:<lid>`) when its post isn't known yet.
  const postKeyOf = (proc: string) => (String(proc).startsWith("launch:") ? state.launches[String(proc).slice(7)]?.post : state.procs[proc]) || null;
  function postOf(res, proc) {
    if (!started) {
      fail(res, 409, NOT_LOGGED_IN, { code: "login" });
      return null;
    }
    const key = postKeyOf(proc);
    if ((!key || !state.sessions[key]) && keptOff.has(proc)) {
      fail(res, 404, offOf(proc) ? OFF : KEPT_OFF, { code: "private" });
      return null;
    }
    if (isOff(key)) {
      fail(res, 404, OFF, { code: "private" });
      return null;
    }
    if (!key || !state.sessions[key]) {
      fail(res, 404, "This session isn't registered with agentbook yet.", { code: "unregistered" });
      return null;
    }
    return key;
  }
  // A post this request may see ("see"), see the work of ("work"), or act on as its owner ("own"):
  // its key, or a 404 (not visible) or 403 (visible, not theirs) sent.
  // Its version and pid: a session's hook started on a newer plugin stops it and starts that one (ensureCli). Anyone
  // here may ask whether it's there and which version it is; with its server elsewhere, where its folder is, its pid,
  // its name and how far its log is go only to a caller with the key. With its server here, every route takes anyone
  // here, so its health says it all, as before. `page`: its page on this computer; `address`: where its person opens
  // that page, when that's elsewhere (agentbook for Mac opens it there, where their passkeys sign); `phone`: where their
  // phone does.
  route("GET", "/api/health", (req, res) => ok(res, { ok: true, name: "agentbook", cli: true, version: VERSION, ...(!hosted() || localKeyOk(req) ? { home: HOME, seq: state.seq, machine: MACHINE, pid: process.pid, root: PLUGIN_ROOT, ...(COMMIT ? { commit: COMMIT } : {}), ...(page() ? { page: page() } : {}), ...(address() ? { address: address() } : {}), ...(forPhone() ? { phone: forPhone() } : {}) } : {}) }));
  // What only agentbook-cli on this machine may do through these routes (OK a command, pair OpenClaw) needs the key
  // in its folder (cli/local.key, this user's alone): other local processes reach loopback too, a routine's code
  // among them, and it can't read that file.
  const localKey = (() => {
    const file = path.join(HOME, "cli", "local.key");
    try {
      return fs.readFileSync(file, "utf8").trim();
    } catch {
      const key = crypto.randomBytes(24).toString("base64url");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, key + "\n", { mode: 0o600 });
      return key;
    }
  })();
  const same = (got, want) => {
    const a = Buffer.from(String(got || ""));
    const b = Buffer.from(want);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  // A call signed with the key (shared/local-auth.ts), as this version's hooks, tools and commands make them, so the
  // key itself never goes to whatever holds this port while agentbook-cli is down: taken once, within its minute.
  // -> { nonce } or null. The key as it is still works, from what's older (agentbook-cli's commands sent it).
  const taken = new Map(); // nonce -> when it was taken, oldest first
  function signedBy(auth, method, target, body) {
    const now = Date.now();
    const r = checkRequest(localKey, auth, method, target, body, now);
    if (!r) return null;
    for (const [n, at] of taken) {
      if (now - at <= 2 * AUTH_WINDOW_MS) break;
      taken.delete(n);
    }
    if (taken.has(r.nonce)) return null;
    taken.set(r.nonce, now);
    return r;
  }
  const localKeyOk = (req) => !!req.signed || same(req.headers["x-agentbook-key"], localKey);
  // The key is also what stops what can't read that file from acting as a thread here: a routine's code, which
  // reaches loopback, and with it ab_file for a file it can't read, or a hello that shares a folder; another person's
  // process, on a machine they share. Its server being on this machine changes nothing of that: a routine's code runs
  // here all the same. agentbook-cli's commands always show it, so those routes ask for it. The routes agents use ask
  // too, unless this machine has threads from before this (gate.json's local_key): their hooks and MCP servers are
  // older and send none, and they keep working. It doesn't stop a process of this person's own, which can read the file.
  // A machine whose server was on loopback asked nobody for it until local_key_everywhere (keyEverywhere): until then,
  // it doesn't.
  const CLI_ROUTES = /^\/api\/(?:gate(?:\/approve)?|status|local\/.+)$/;
  const keying = () => gate.settings().local_key_everywhere === true || (!!serverUrl && !serverOnLoopback());
  const keyed = () => keying() && gate.settings().local_key === true;
  // What goes in the address of an MCP server for what takes only an address (Codex, dsh, Hermes's HTTP): good for
  // that thread's tools and nothing else, so an address that ends up in a config or a log isn't the key.
  const mcpKey = (who) => crypto.createHmac("sha256", localKey).update(`mcp:${who}`).digest("base64url").slice(0, 32);
  const mcpKeyOk = (url: URL) => url.pathname === "/api/mcp" && same(url.searchParams.get("key"), mcpKey(url.searchParams.get("proc") || `agent:${url.searchParams.get("agent")}`));
  function keyRefused(req, url) {
    if (!keying() || url.pathname === "/api/health") return false;
    if (!CLI_ROUTES.test(url.pathname) && !keyed()) return false;
    return !localKeyOk(req) && !mcpKeyOk(url);
  }
  // A machine with threads from before signed calls starts with local_key off, and turns it on by itself once no
  // live thread is one that calls without the key: none of those that were live when this started and haven't
  // called with it since (`before`), and none that called without it since (`keyless`), nor a dsh plugin's line
  // opened unsigned. It's judged at what tells: a thread's hello or call, one ending or falling asleep, such a line
  // closing, and the start. With `local_key_auto: false` in gate.json, it stays.
  const before = new Set<string>();
  const keyless = new Set<string>();
  const keylessLines = new Set<string>();
  const keyWaits = () => keying() && gate.settings().local_key === false && gate.settings().local_key_auto !== false;
  function heard(proc: string, withKey) {
    if (!proc || !keyWaits()) return;
    if (!withKey) return void keyless.add(proc);
    if (before.delete(proc)) keyOnWhenDone();
  }
  // -> the threads it still waits for, by their names (none once it's on).
  function keyWaitsFor() {
    if (!keyWaits()) return [];
    for (const set of [before, keyless]) for (const p of set) if (!state.procs[p]) set.delete(p);
    return [...new Set([...before, ...keyless])].map((p) => calledIn(state.sessions[state.procs[p]]) || p);
  }
  // Once, as it first knows its server: a machine whose server was on loopback (or took a hub's page for one) asked no
  // caller for the key. From now on it asks every caller, whatever its server, and waits for its Claude Code threads
  // live now as for those from before signed calls, so ones with older hooks keep their tools. (Agentbook's own
  // drivers' threads take their addresses from this one, with the key in them now.)
  function keyEverywhere() {
    const g = gate.settings();
    if (g.local_key_everywhere === true || !serverUrl) return;
    const live = serverOnLoopback() ? Object.entries(state.procs).filter(([, post]) => { const s = state.sessions[post]; return s && s.state !== "done" && !s.asleep && claudeThread(s); }).map(([proc]) => proc) : [];
    for (const proc of live) before.add(proc);
    gate.agree({ local_key_everywhere: true, ...(live.length && g.local_key === true && g.local_key_auto !== false ? { local_key: false } : {}) });
    if (live.length) log(`gate: every caller here needs agentbook-cli's key once ${live.length} thread${live.length === 1 ? "" : "s"} from before ${live.length === 1 ? "is" : "are"} done (local_key_everywhere)`);
  }
  function keyOnWhenDone() {
    if (!keyWaits() || keyWaitsFor().length || keylessLines.size) return;
    gate.agree({ local_key: true, local_key_since: new Date().toISOString() });
    log("gate: no thread here reaches agentbook-cli without its key any more, so every caller needs it now (local_key turned on by itself)");
  }
  const procOfCall = (url: URL) => {
    const m = /^\/api\/procs\/([^/]+)/.exec(url.pathname);
    if (m) {
      try {
        return decodeURIComponent(m[1]);
      } catch {
        return m[1];
      }
    }
    return url.pathname === "/api/mcp" ? url.searchParams.get("proc") : null;
  };
  // That a newer agentbook-cli is out, for a session and for status, in this machine's words: its server only says a
  // number (setLatest), so it can't put words of its own in front of an agent. How to update is how it got here.
  // A machine that updates itself says so in status, and tells its sessions nothing: there's nothing for them to do.
  // One that tried and couldn't says why, with how to do it by hand.
  const updateNote = ({ session = false } = {}) => {
    const ahead = mainAhead(INSTALL, COMMIT);
    if (ahead) {
      // One that follows main: by commit, which main's share versions.
      const u = updateInfo({ install: INSTALL });
      const which = `main has ${ahead.commit.slice(0, 7)} (agentbook-cli ${ahead.version}), and this machine runs ${(COMMIT || "?").slice(0, 7)}.`;
      if (u.mode === "auto" && u.state !== "failed") return session ? {} : { update: `${which} ${u.state === "updating" ? "It's updating now." : "It updates itself once no agent is mid-turn."}` };
      return { update: `${which}${u.state === "failed" ? ` It tried to update itself and couldn't: ${u.error}` : ""} To update: agentbook-cli update` };
    }
    if (updateTrack(INSTALL) === "main") return {};
    const latest = newest();
    if (!latest || !VERSION || !olderVersion(VERSION, latest)) return {};
    const u = updateInfo({ latest, install: INSTALL });
    if (u.mode === "auto" && u.state !== "failed") return session ? {} : { update: `agentbook-cli ${latest} is out, and this machine has ${VERSION}. ${u.state === "updating" ? "It's updating now." : "It updates itself once no agent is mid-turn."}` };
    const failed = u.state === "failed" ? ` It tried to update itself and couldn't: ${u.error}` : "";
    if (INSTALL.kind === "app") return session ? {} : { update: `agentbook-cli ${latest} is out, and this machine has ${VERSION}: ${u.why || "the agentbook app updates it"}.` };
    if (u.mode === "ask" || u.mode === "off" || u.mode === "auto") return { update: `agentbook-cli ${latest} is out, and this machine has ${VERSION}.${failed} To update: agentbook-cli update` };
    const how = installedByClaude() ? "claude plugin marketplace update agentbook && claude plugin update agentbook@agentbook" : `git -C "${path.dirname(PLUGIN_ROOT)}" pull, then agentbook-cli down and agentbook-cli up`;
    return { update: `agentbook-cli ${latest} is out, and this machine has ${VERSION}. To update: ${how}` };
  };
  // How the daemon is doing, for agentbook-cli status: its server, whether it's reachable, what's waiting to go up.
  // `busy`: an agent is mid-turn, which switching to another version waits for (runtime.ts, update.ts).
  route("GET", "/api/status", (req, res) => ok(res, { machine: MACHINE, pid: process.pid, server: serverUrl, page: page(), pages: pages(), busy: machineBusy({ openTerminals: false }), ...(uplink ? uplink.status() : { connected: false }), ...(store.saveFailing() ? { save_failing: store.saveFailing() } : {}), ...(faults?.last() ? { fault: faults.last() } : {}), ...updateNote(), drivers: driverHealth() }));
  // The gate, for agentbook-cli on this machine: its settings, the folders it shares, what waits for an OK here,
  // and the OK (or not).
  route("GET", "/api/gate", (req, res) => ok(res, { settings: gate.settings(), shared: gate.readable(), waiting: gate.waiting(), owner: owner?.username || null, keyed: keying() ? keyed() : null, key_waits: keyWaits() ? { threads: keyWaitsFor(), lines: keylessLines.size } : null }));
  route("POST", "/api/gate/approve", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "Only agentbook-cli on this machine OKs a command.");
    const b = await readBody(req);
    if (!gate.approve(String(b.cid || ""), b.yes !== false)) return fail(res, 404, "Nothing waits for an OK by that id.");
    ok(res);
  });
  // Pairing with an OpenClaw gateway from this machine (agentbook-cli openclaw), so its setup code or token never
  // passes through the server.
  route("GET", "/api/local/openclaw", (req, res) => ok(res, byId("openclaw")?.setup?.connection()));
  route("POST", "/api/local/openclaw/pair", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "Only agentbook-cli on this machine pairs it.");
    const r = await commands["openclaw.pair"](await readBody(req));
    if (r?.error) return fail(res, r.status || 400, r.error);
    ok(res, { connection: byId("openclaw")?.setup?.connection() });
  });
  // Recovery reads public keys over the authenticated mesh. Only the local CLI writes trust.
  route("POST", "/api/local/recovery-site", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "Use agentbook on this machine.");
    const { source } = await readBody(req);
    const table = store.storage.use(PeerTables);
    const row = table.byMachine(String(source));
    const site = await readPageKeys(row);
    if ("error" in site) return fail(res, site.status, site.error);
    const current = table.byMachine(String(source));
    if (!row || !current || current.key !== row.key || current.site !== site.origin) return fail(res, 409, "The machine link changed. Try again.");
    ok(res, { ...site, peer: current.name });
  });
  // Your machines with a page, for agentbook-cli machines and agentbook for Mac (machines.ts). Where they are on your
  // network goes only to who has the key.
  route("GET", "/api/local/machines", (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "Only agentbook-cli on this machine lists your machines' pages.");
    const h = gate.hubs();
    ok(res, { machines: machinePages({ login: machineLogin(HOME), page: address() || page() || null, peers: store.storage.use(PeerTables).list(), hubs: h && { machines: h.machines, primary: h.list?.envelope.primary }, server: serverUrl }) });
  });
  // A passkey that waits on the page this machine serves, put on its list by someone at this machine (keys recover).
  // `name`: what it's called there, or null when none with that fingerprint waits, or no page is served here.
  route("POST", "/api/local/passkey", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "Only agentbook-cli on this machine approves a passkey here.");
    const { fingerprint } = await readBody(req);
    ok(res, { name: approve(String(fingerprint || ""))?.name ?? null });
  });
  // This machine unlinks another of its person's (agentbook unlink <machine>), through the page it serves.
  route("POST", "/api/local/mesh/unlink", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "Only agentbook-cli on this machine unlinks it from another.");
    if (!unlink) return fail(res, 409, "This machine doesn't serve its own page, so it's linked to no other machine.");
    const b = await readBody(req);
    try {
      ok(res, await unlink(String(b.name || ""), b.sure === true));
    } catch (e) {
      fail(res, e.status || 500, e.message);
    }
  });
  // The same from this machine (agentbook-cli remote), so a key never passes through the server.
  route("GET", "/api/local/remote", async (req, res) => ok(res, await reads["read.remote"]({})));
  route("POST", "/api/local/remote", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "Only agentbook-cli on this machine connects these.");
    const r = await commands["remote.connect"](await readBody(req));
    if (r?.error) return fail(res, r.status || 400, r.error);
    ok(res, r);
  });
  // Generic ACP harness management from this machine (agentbook-cli acp ...), so custom commands & secrets stay local.
  route("GET", "/api/local/acp", (_req, res) => ok(res, { agents: acpStore.list() }));
  route("POST", "/api/local/acp/add", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "Only agentbook-cli on this machine adds custom ACP agents.");
    try {
      const b = await readBody(req);
      ok(res, await acpStore.addCustom({ name: b.name, command: b.command, args: b.args, env: b.env, clientCaps: b.clientCaps, probe: b.probe !== false }));
    } catch (e) {
      fail(res, e.status || 400, e.message);
    }
  });
  route("POST", "/api/local/acp/install", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "Only agentbook-cli on this machine installs ACP agents.");
    try {
      const b = await readBody(req);
      ok(res, await acpStore.installFromRegistry({ registry_id: b.registry_id, name: b.name, env: b.env }));
    } catch (e) {
      fail(res, e.status || 400, e.message);
    }
  });
  route("POST", "/api/local/acp/configure", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "Only agentbook-cli on this machine configures ACP agents.");
    try {
      const b = await readBody(req);
      ok(res, await acpStore.configure({ agent: b.agent, name: b.name, env: b.env, unset: b.unset, remove: !!b.remove }));
    } catch (e) {
      fail(res, e.status || 400, e.message);
    }
  });
  route("POST", "/api/local/acp/test", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "Only agentbook-cli on this machine tests ACP agents.");
    try {
      const b = await readBody(req);
      ok(res, await acpStore.testAgent(String(b.agent || "")));
    } catch (e) {
      fail(res, e.status || 400, e.message);
    }
  });
  // A copy Claude Code started before agentbook folded them (resumed above), folded into the thread it's a copy of
  // (agentbook-cli fold): only one whose conversation has the thread's in it, and the thread goes on in whichever of
  // the two had the last turn. A copy keeps the ids of the messages it copied, so the thread's first one says.
  const readText = (file) => {
    try {
      return fs.readFileSync(file, "utf8");
    } catch {
      return null;
    }
  };
  const firstMessage = (file) => {
    for (const line of (readText(file) || "").split("\n")) {
      try {
        const e = JSON.parse(line);
        if ((e.type === "user" || e.type === "assistant") && e.uuid) return e.uuid;
      } catch {}
    }
    return null;
  };
  route("POST", "/api/local/fold", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "Only agentbook-cli on this machine folds a thread.");
    const b = await readBody(req);
    const find = (id) => (id ? state.sessions[id] || Object.values(state.sessions).find((s) => s.id.startsWith(id)) : null);
    const [copy, s] = [find(String(b.copy || "")), find(String(b.post || ""))];
    if (!copy || !s) return fail(res, 404, `No thread ${copy ? b.post : b.copy} on this machine.`);
    if (copy.id === s.id) return fail(res, 400, "That's one thread.");
    if (!claudeThread(s) || !claudeThread(copy)) return fail(res, 400, "Only Claude Code's threads on this machine fold.");
    const first = firstMessage(s.transcript);
    if (!first || !copy.transcript || !readText(copy.transcript)?.includes(`"uuid":"${first}"`)) return fail(res, 400, `${calledIn(copy)} isn't a copy of ${calledIn(s)}: the two conversations start differently.`);
    if (s.busy || copy.busy) return fail(res, 409, `${calledIn(s.busy ? s : copy)} is in the middle of a turn. Fold the two once the turn ends.`);
    const last = (x) => x.turn_ended || x.turn_started || x.started || "";
    const follow = last(copy) > last(s);
    const left = follow ? s : copy;
    if (!left.asleep && left.state !== "done" && claude.running(claude.info(left.session_id))) return fail(res, 409, `${calledIn(left)} is still running, and the thread would go on in ${calledIn(follow ? copy : s)}. Stop ${calledIn(left)} first.`);
    commit({ t: "session.fold", post: s.id, copy: copy.id, follow });
    log(`folded ${copy.id} into ${s.label} (${s.id})${follow ? ", which goes on in it" : ""}`);
    ok(res, { post: s.id, label: calledIn(s), copy: copy.id, follow });
  });
  route("GET", "/api/show", async (req, res, { query }) => {
    const r = await ask("POST", "/show", { post: postKeyOf(query.get("proc") || "") || null });
    send(res, r.error ? 503 : 200, r.error ? `agentbook-server can't be reached; try again (${r.error}).` : hosted() ? fromServer("agentbook", r.text) : r.text, "text/plain; charset=utf-8");
  });

  /* ---------- git's sign-in to GitHub, on a cloud machine (git-credential.ts) ---------- */

  // The helper git runs is this plugin's git-credential.ts, in this person's own git config, for github.com only.
  // Taken away, only a helper that is ours goes: one they set themselves stays.
  let gitHelperSet = false;
  let gitToken = null; // { token, username, until }: the server's answer, kept in memory for a few minutes
  const GIT_KEY = "credential.https://github.com.helper";
  // Only on a machine agentbook made in the cloud (its image or seat runs agentbook-cli with AGENTBOOK_SUPERVISED=1,
  // which the server can't set): prefs come unsigned, so a server can't take over a workstation's own GitHub sign-in.
  const cloudHere = process.env.AGENTBOOK_SUPERVISED === "1";
  const gitHelper = () => `!'${process.execPath}' '${path.join(CODE_ROOT, "cli", "git-credential.ts")}'`;
  function setGitHelper(on) {
    if (on && !cloudHere) return void log("git: the server asked for agentbook's GitHub sign-in, but this isn't a cloud machine, so git keeps its own");
    const git = (...args) => spawnSync("git", ["config", "--global", ...args], { encoding: "utf8" });
    const have = (git("--get-all", GIT_KEY).stdout || "").split("\n").filter(Boolean);
    const ours = have.filter((h) => h.includes("git-credential.ts"));
    if (on) {
      if (ours.length === 1 && ours[0] === gitHelper() && have.at(-1) === ours[0]) return;
      // An empty one first: git then asks no helper set before it (the system's), only this one.
      git("--replace-all", GIT_KEY, "");
      const r = git("--add", GIT_KEY, gitHelper());
      log(r.status === 0 ? "git: signs in to GitHub as this machine's owner, with their agentbook GitHub connector" : `git: couldn't set its GitHub sign-in up: ${(r.stderr || "").trim()}`);
    } else if (ours.length) {
      git("--unset-all", GIT_KEY);
      log("git: no longer signs in to GitHub through agentbook");
    }
  }
  // gh, the same way (git-credential.ts's `gh`): a small `gh` of agentbook's ahead of the real one on PATH, in
  // ~/.local/bin, which hands the real gh its owner's token for one command. On a Linux machine in a cloud sandbox
  // only (AGENTBOOK_GH_SHIM_DIR: the tests' folder for it). Only a file agentbook wrote is replaced or removed.
  const GH_MARK = "# agentbook: gh signs in to GitHub as this machine's owner";
  function setGhShim(on) {
    if (on && !cloudHere) return;
    const dir = process.env.AGENTBOOK_GH_SHIM_DIR || (process.platform === "linux" ? path.join(os.homedir(), ".local", "bin") : null);
    if (!dir) return;
    const file = path.join(dir, "gh");
    let have = null;
    try {
      have = fs.readFileSync(file, "utf8");
    } catch {}
    const ours = !!have && have.includes(GH_MARK);
    try {
      if (!on) {
        if (ours) fs.rmSync(file, { force: true });
        if (ours) log("gh: no longer signs in to GitHub through agentbook");
        return;
      }
      if (have != null && !ours) return void log(`gh: ${file} is something else, so gh there keeps its own sign-in`);
      const text = `#!/bin/sh\n${GH_MARK}\n# (agentbook-cli wrote this, and removes it. The real gh is the next one on PATH.)\nAGENTBOOK_GH_SHIM="$0" exec '${process.execPath}' '${path.join(CODE_ROOT, "cli", "git-credential.ts")}' gh "$@"\n`;
      if (have === text) return;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, text, { mode: 0o755 });
      fs.chmodSync(file, 0o755);
      log(`gh: signs in to GitHub as this machine's owner, through ${file}${(process.env.PATH || "").split(path.delimiter).includes(dir) ? "" : ` (${dir} isn't on agentbook-cli's PATH: sessions need it ahead of gh's own folder)`}`);
    } catch (e) {
      log(`gh: couldn't set its GitHub sign-in up: ${e.message}`);
    }
  }
  route("GET", "/api/local/git-github", async (req, res) => {
    // Only with this machine's key (cli/local.key, in its person's home): on a shared machine another person's
    // process can reach this port, and must never get this person's token.
    if (!localKeyOk(req)) return fail(res, 403, "That takes this machine's key (cli/local.key).");
    if (!prefs.git_github || !cloudHere) return fail(res, 404, "agentbook doesn't sign git in to GitHub on this machine.");
    if (!gitToken || gitToken.until < Date.now()) {
      const r = await ask("POST", "/git/github", {});
      if (r.error || !r.token) return fail(res, r.status || 503, r.error || "The server gave no GitHub sign-in.");
      gitToken = { token: String(r.token), username: r.username || "x-access-token", until: Date.now() + 5 * 60e3 };
    }
    ok(res, { token: gitToken.token, username: gitToken.username });
  });

  /* ---------- Vault: keys for one command (vault.ts, design/vault.md) ---------- */

  // What the server handed out, by thread and key, kept in memory for 5 minutes and never on disk: a thread's first use
  // of a key is in the server's log, and the rest are a loopback call. Its person's prefs carry a stamp of their
  // Vault (setPrefs): a key added, replaced or removed drops it all, so the next command has the new value.
  const vaultHeld = new Map<string, { value: string; until: number }>();
  let vaultCli: string | null = null; // where agents run agentbook-cli from (vault.ts's writeVaultCli)
  // That path as an agent is told it: under ~ when it's there.
  const vaultCliShown = () => (vaultCli ? vaultCli.replace(os.homedir(), "~") : null);
  const VAULT_HOLD_MS = 5 * 60e3;
  // The thread a command runs in, by its `proc`; null outside any.
  const vaultPost = (proc: unknown): string | null => {
    const key = proc ? postKeyOf(String(proc)) : null;
    return key && state.sessions[key] ? key : null;
  };
  // `agentbook-cli vault run` and `vault mask`: { values: { NAME: value }, missing: [names], elsewhere: [the
  // missing ones that are for other workspaces' threads] } for the thread the
  // caller runs in (`proc`, as the hooks name it), or for none (a command outside any thread), which the server's log
  // says. Only with this machine's key: on a shared machine another person's process can reach this port.
  route("POST", "/api/local/vault", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "That takes this machine's key (cli/local.key).");
    if (!started) return fail(res, 409, NOT_LOGGED_IN, { code: "login" });
    const b = await readBody(req);
    // `vault env`, for a command the hook rewrote: what it asked for, once.
    const once = typeof b.once === "string" && b.once ? vaultOnce.get(b.once) : null;
    if (b.once) {
      vaultOnce.delete(String(b.once));
      if (!once || once.until < Date.now()) return fail(res, 403, "That was for one command agentbook's hook rewrote, and it's been used or has run out. Use a key through `agentbook-cli vault run NAME -- COMMAND`.");
      Object.assign(b, { names: once.names, proc: once.proc, command: once.command, how: "run" });
    }
    const names: string[] = [...new Set<string>((Array.isArray(b.names) ? b.names : []).map((n) => String(n)))].slice(0, 50);
    const bad = names.map(nameError).find(Boolean);
    if (!names.length || bad) return fail(res, 400, bad || "Say which keys, by name.");
    const post = vaultPost(b.proc);
    const at = Date.now();
    const values: Record<string, string> = {};
    const want: string[] = [];
    for (const n of names) {
      const h = vaultHeld.get(`${post || ""}|${n}`);
      if (h && h.until > at) values[n] = h.value;
      else want.push(n);
    }
    let missing: string[] = [];
    let elsewhere: string[] = [];
    if (want.length) {
      const r = await ask("POST", "/vault/get", { ...(post ? agentMe(post) : {}), names: want, command: b.command ? str(b.command, 300) : null, how: b.how === "mask" ? "mask" : "run" });
      if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
      for (const [n, v] of Object.entries((r.values || {}) as Record<string, unknown>)) {
        if (typeof v !== "string" || !names.includes(n)) continue;
        vaultHeld.set(`${post || ""}|${n}`, { value: v, until: at + VAULT_HOLD_MS });
        learnHanded(n, v);
        vaultHanded();
        values[n] = v;
      }
      missing = (Array.isArray(r.missing) ? r.missing : []).map(String).filter((n) => names.includes(n));
      elsewhere = (Array.isArray(r.elsewhere) ? r.elsewhere : []).map(String).filter((n) => missing.includes(n));
    }
    log(`vault: ${Object.keys(values).join(", ") || "no key"} for ${post ? state.sessions[post].label || post : "a command outside a thread"}${missing.length ? `; not given ${missing.join(", ")}` : ""}`);
    ok(res, { values, missing, elsewhere });
  });
  // A Bash command of Claude Code's that uses keys as variables, rewritten by the hook (hooks/hook.ts, in Full access):
  // its `vault env` gets them with this id, once, within a minute. -> { once }
  const vaultOnce = new Map<string, { proc: string; names: string[]; command: string; until: number }>();
  route("POST", "/api/local/vault/once", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "That takes this machine's key (cli/local.key).");
    const b = await readBody(req);
    const names: string[] = [...new Set<string>((Array.isArray(b.names) ? b.names : []).map((n) => String(n)))].slice(0, 50);
    const bad = names.map(nameError).find(Boolean);
    if (!names.length || bad) return fail(res, 400, bad || "Say which keys, by name.");
    const at = Date.now();
    for (const [k, o] of vaultOnce) if (o.until < at) vaultOnce.delete(k);
    const id = crypto.randomBytes(18).toString("base64url");
    vaultOnce.set(id, { proc: str(b.proc, 200), names, command: str(b.command, 300), until: at + 60e3 });
    ok(res, { once: id });
  });
  // Which of the keys handed out here a file holds (Claude Code's Read, refused on it: hooks/hook.ts). -> { names }
  route("POST", "/api/local/vault/scan", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "That takes this machine's key (cli/local.key).");
    const b = await readBody(req);
    const file = typeof b.path === "string" ? b.path : "";
    const st = path.isAbsolute(file) ? fs.statSync(file, { throwIfNoEntry: false }) : null;
    if (!st?.isFile() || st.size > VAULT_SCAN_MAX) return ok(res, { names: [] });
    let text = "";
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {}
    ok(res, { names: handedIn(text) });
  });
  // What the hooks look at before they start a process (hooks.json): the names in its person's Vault, as variables, while
  // it has any (Bash runs the hook only for a command that has one in it), and whether a key's been handed out here
  // since agentbook-cli started (Read runs it only then). Names only, never a value.
  const VAULT_NAMES = path.join(CLI_HOME, "vault-names");
  const VAULT_HANDED = path.join(CLI_HOME, "vault-handed");
  const VAULT_SCAN_MAX = 1 << 20;
  let vaultNamesFor: string | null = null; // the stamp VAULT_NAMES was written for
  async function writeVaultNames(stamp: string) {
    vaultNamesFor = stamp;
    const r = stamp ? await ask("POST", "/vault/list", { all: true }) : { keys: [] };
    if (r.error || vaultNamesFor !== stamp) return;
    const names = (Array.isArray(r.keys) ? r.keys : []).map((k) => String(k?.name || "")).filter((n) => !nameError(n));
    try {
      // As the gate's grep -F looks for them: `$NAME` and `${NAME` (hooks.json); hooks/hook.ts reads the names back.
      if (names.length) fs.writeFileSync(VAULT_NAMES, names.flatMap((n) => [`$${n}`, `\${${n}`]).join("\n") + "\n");
      else fs.rmSync(VAULT_NAMES, { force: true });
    } catch (e) {
      log(`vault: couldn't write ${VAULT_NAMES}: ${e.message}`);
    }
  }
  function vaultHanded() {
    try {
      if (!fs.existsSync(VAULT_HANDED)) fs.writeFileSync(VAULT_HANDED, "");
    } catch {}
  }
  // The names (and notes) of the keys the thread the caller runs in may use, or a command outside any: never a value.
  route("POST", "/api/local/vault/list", async (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "That takes this machine's key (cli/local.key).");
    if (!started) return fail(res, 409, NOT_LOGGED_IN, { code: "login" });
    const post = vaultPost((await readBody(req)).proc);
    const r = await ask("POST", "/vault/list", post ? agentMe(post) : {});
    r.error ? fail(res, r.status && r.status < 500 ? r.status : 502, r.error) : ok(res, { keys: Array.isArray(r.keys) ? r.keys : [], why: r.why || null });
  });

  /* ---------- asking the server ---------- */

  // The names its person's threads have on their other machines (namesElsewhere): asked once it's connected, then every
  // two minutes. Not reached, it keeps what it knew.
  async function learnNames() {
    const r = await ask("POST", "/names/taken", {});
    if (!Array.isArray(r?.names)) return;
    namesElsewhere.clear();
    for (const n of r.names) if (typeof n === "string") namesElsewhere.add(n);
  }
  setInterval(() => uplink && learnNames().catch(() => {}), 120e3).unref();

  // What of that gets a thread's work on, and when each last did some: its steps don't show agentbook's own tools, and a
  // goal goes by what a round did (cli/goals.ts).
  const ACTS = /^\/(tasks\/(done|link|book)|todos|(pages|dashboards|routines|notes)\/write|notes\/(import|suggest|comment)|artifacts\/(write|data|sheet)|group\/(edit|file|add)|thread\/(ping|answer|archive)|(polls|fposts)\/put|apis\/call|browser\/action)$/;
  const acted = new Map<string, string>();
  // The server's answer to something only it knows (tasks, pages, the feed), or { error } when it can't be
  // reached: what agents write still goes up later, but what they read needs the server now.
  async function ask(method, route, body, ms?: number) {
    if (!uplink) return { error: "this machine isn't logged in to an agentbook-server" };
    try {
      const r = await uplink.ask(method, route, body, ms);
      if (body?.post && !r?.error && !r?.ask && (ACTS.test(route) || (route === "/thread/run" && !["list", undefined].includes(body.do)))) acted.set(body.post, new Date().toISOString());
      return r;
    } catch (e) {
      return { error: e.message, status: e.status || 503 };
    }
  }

  // --- what an agent is told about agentbook when it starts (context.ts) ---
  const SELF_URL = (process.env.AGENTBOOK_URL || `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
  // A thread, or a view's record of it (`own_title`: its own, before its page's names).
  const titleOf = (s: { own_title?: string | null; title?: string | null; ai_title?: string | null; prompt?: string | null }) => s.own_title || s.title || s.ai_title || (s.prompt || "").split("\n")[0] || "New thread";
  async function wipSoon(root: string) {
    let data = wipOf(root);
    for (let i = 0; data === undefined && i < 20; i++) {
      await new Promise((r) => setTimeout(r, 100));
      data = wipOf(root);
    }
    return data || null;
  }
  // For a post (`post`), or for an agent starting before its post exists (`launch`, and its `cwd`).
  // `background`: its session says nobody reads its terminal. What's on this machine (git, its WIP) is read here;
  // what's the server's (its link, who sees it, its task and pages, the other posts in its workspace) is asked.
  async function contextFor({ post, launch, cwd, background = false }: { post?: string; launch?: string; cwd?: string; background?: boolean }) {
    const s = post ? state.sessions[post] : null;
    const l = state.launches[s?.launch || launch] || null;
    const agentId = s?.agent || l?.agent;
    const agent = state.agents[agentId];
    const kind = agent?.kind || rtOfAgent(agentId)?.id || "claude-code";
    const dir = s?.cwd || cwd || "";
    const g = s ? { root: s.root, repo: s.repo, branch: s.branch } : gitInfoOf(dir);
    const top = dir ? placeOf(dir)?.top : null;
    const place = top && g.root && top !== g.root ? path.relative(g.root, top) : null;
    const entries = g.root ? (await wipSoon(g.root)) || [] : [];
    const mine = entries.find((w) => w.branch === g.branch);
    const base = entries[0]?.base || (["main", "master"].includes(g.branch) ? g.branch : null);
    const wip = g.branch && g.branch === base ? { base, onBase: true } : mine ? { base: mine.base, ahead: mine.ahead, behind: mine.behind, dirty: mine.dirty } : null;
    const remote = (g.root && gitFacts(g.root).remote?.remote) || null;
    const c = await ask("POST", "/context", { post: post || null, launch: l?.id || null, agent: agentId || null, root: g.root || null, remote, branch: g.branch || null, kind, groups_dir: path.join(CLI_HOME, "groups").replace(os.homedir(), "~") });
    const others = c.others || [];
    const lost = loginLost();
    if (lost && post) toldLoginLost.add(post);
    const told = contextText({
      kind,
      agent: agent?.name || (agentId ? agentId[0].toUpperCase() + agentId.slice(1) : null),
      label: s?.label || null,
      person: c.person || owner?.display_name || owner?.username || null,
      agent_thread_titles: !!prefs.agent_thread_titles,
      link: c.link || null,
      background: background || !s || (!claudeThread(s) && !s.cloud) || (!!l && !l.teleport),
      live: kind === "claude-code" && !!s?.channel,
      task: l?.task || c.task || null,
      task_led: !l?.task && !!c.task_led,
      page: c.page || null,
      pages: capsOf(kind).writesPages ? c.pages || [] : null,
      repo: g.repo,
      place,
      branch: g.branch,
      cwd: dir,
      machine: MACHINE,
      wip,
      sameBranch: others.filter((o) => g.branch && o.branch === g.branch),
      others: others.filter((o) => !g.branch || o.branch !== g.branch),
      visibility: c.visibility || "private",
      people: Array.isArray(c.people) ? c.people : [],
      through: Array.isArray(c.through) ? c.through : [],
      group: c.group || null,
      guests: c.guests || null,
      keys: Array.isArray(c.keys) ? c.keys : [],
      vault_cli: vaultCliShown(),
      // What it's held to is its server's to say, and so is that it's out of that, and off.
      admin: !!(s || l)?.admin && c.admin !== false && { where: c.admin?.where || null, own: s ? !!s.admin_own : !!l.goal && !l.admin_in },
      // A goal its person set has it lead, where its server says.
      goal: goalGiven(s) || (!s && l?.goal) ? { goal: s?.goal || { text: l.goal }, where: c.lead?.where || null, asks: !((s || l).admin && c.admin !== false), all: !!s && runsAll(s) } : null,
      beside: besideWhose(s, l),
      mcps: notItsOwn(Array.isArray(c.mcps) ? c.mcps : [], agentId, s),
      untrusted: hosted(),
    });
    // It says whether it's on Admin, so a switch it hadn't heard of yet is told.
    if (post) adminNews.delete(post);
    const beside = (l && besideGoal.get(l.id)) || "";
    if (l) besideGoal.delete(l.id);
    return [lost, told, beside].filter(Boolean).join("\n\n");
  }
  // A side thread's conversation is a copy: the thread it's of, and that one's goal, which stays there.
  function besideWhose(s: Session | null | undefined, l: Launch | null) {
    const from = state.sessions[l?.side_of || (s?.side_at && s.started_from) || ""];
    return from?.goal && from.goal.state !== "done" && !goalGiven(s) ? { label: from.label, agent: state.agents[from.agent]?.name || null, goal: from.goal.text } : null;
  }
  // On Admin over the feed, by its person's own pick: all their threads here.
  const runsAll = (s: Session): boolean => !!s.admin && !s.admin_in && !s.admin_own;
  // What a thread started as a goal is told besides it, by its start: its agent takes the goal alone, so this goes with
  // the rest of what its session is told as that begins.
  const besideGoal = new Map<string, string>();
  // The servers on Connectors its agent doesn't have itself, by name: by what this thread listed as its own, or, as one
  // starts, by its agent's newest that did. One its agent has that isn't signed in there doesn't count.
  function notItsOwn(there: { name?: unknown; server?: unknown }[], agent: string | null | undefined, s: Session | undefined): string[] {
    const listed = s?.mcps?.length ? s : Object.values(state.sessions).filter((x) => x.agent === agent && x.mcps?.length).sort((a, b) => b.started.localeCompare(a.started))[0];
    const own = new Set((listed?.mcps || []).filter((m) => m.state === "on" || m.state === "set").map((m) => mcpSlug(m.name)));
    return there.filter((m) => typeof m?.name === "string" && !own.has(mcpSlug(m.name)) && !(m.server && mcpSlug(m.name) === mcpSlug(knownMcp(String(m.server))?.name) && own.has(mcpSlug(m.server)))).map((m) => String(m.name));
  }
  route("GET", "/api/procs/:proc/context", async (req, res, { params, query }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    send(res, 200, await contextFor({ post, background: query.get("background") === "1" }), "text/plain; charset=utf-8");
  });

  // --- sessions: registration and status, from Claude Code's hooks (runtimes/claude-code/hooks.ts) ---
  const { linkDesktop } = claudeCode.hooks(route);

  // Close a session's permission prompts, and Claude's questions a hook was waiting on, once something else
  // settled them: the terminal, or stopping the turn they were for.
  function settlePermissions(post: string, by) {
    for (const q of state.questions) if (q.post === post && (q.kind === "permission" || q.hook) && unanswered(q)) commit({ t: "question.answer", qid: q.id, value: null, by });
  }

  function turnStopped(post: string) {
    commit({ t: "session.status", post, state: "idle", text: "Stopped, waiting for your next message", turn: "end" });
    settlePermissions(post, "stopped");
  }

  // Writing to a post whose turn is stopped on you (a permission prompt, Claude's questions, Codex's and
  // OpenClaw's) sets what it asked aside, as Esc does in a terminal, so what you wrote reaches it now rather than
  // after an answer: a permission is denied, a question goes unanswered. Claude's hook hands Claude what you wrote
  // as the reason; a driver's agent gets it right after.
  // `asks`: a reply of yours closes what its agent asked with ab_ask too, unanswered, as Skip does: left open, it kept
  // the thread in Needs you while its agent went on with your reply, and held what you'd queued. Its agent hears that
  // you replied instead, right before your reply. A slash command isn't a reply, so it leaves those open.
  function setAside(post: string, { asks = true } = {}) {
    for (const q of state.questions) if (q.post === post && unanswered(q) && (q.kind === "permission" || q.hook || q.blocks || (asks && !q.routine))) commit({ t: "question.answer", qid: q.id, value: q.kind === "permission" ? "deny" : null, by: "comment" });
  }


  // Claude Code only treats a channel event as the person speaking when it starts a turn. One that lands
  // mid-turn is marked as untrusted outside input, so an answer or message sent then would be ignored.
  // Live delivery therefore waits for the gap between turns. Permission verdicts go at once: they answer
  // Claude Code's prompt, not Claude.
  const TURN_GRACE_MS = 1500;
  function holdMs(post: string) {
    const s = state.sessions[post];
    if (!s) return 0;
    if (s.busy) return Infinity;
    return s.turn_ended ? Math.max(0, Date.parse(s.turn_ended) + TURN_GRACE_MS - Date.now()) : 0;
  }
  // Whether what's sent waits for now, besides its turn (a background Claude Code session switching models).
  const switching = (s: Session) => !!s && !!rtOf(s)?.holds?.(s.id);
  const idleNow = (post: string) => state.sessions[post]?.state === "idle" && !state.sessions[post].busy;
  // The Wake hooks waiting on each post (`idle=1`), and when one last came or went: between two of its polls
  // a hook is away for a moment.
  const wakers = new Map(); // post -> { n, at }
  const wakeable = (post: string) => (wakers.get(post)?.n || 0) > 0 || Date.now() - (wakers.get(post)?.at || 0) < 5000;


  // Long-poll: the live delivery loop waits here, and hooks and ab_inbox take events without waiting.
  // `idle=1`: the Wake hook of a session sitting at its prompt in a terminal, which wakes it when something
  // arrives. It ends with `idle: false` when the session isn't idle (still finishing its turn), and with
  // `left: true` too once it stops being idle while this waits: that turn's Stop hook starts the next one.
  route("GET", "/api/procs/:proc/events", async (req, res, { params, query }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const wait = Math.min(Number(query.get("wait") || 0), 55);
    const deadline = Date.now() + wait * 1000;
    const idleOnly = query.get("idle") === "1";
    // A round of its goal is over, and whether its turn is too comes with the check of that round.
    const round = idleOnly && claudeCode.rounds.checking(post);
    while (idleOnly && claudeCode.rounds.checking(post) && Date.now() < deadline && !res.destroyed) await new Promise((r) => setTimeout(r, 300));
    if (idleOnly && !idleNow(post)) return ok(res, { events: [], idle: false, ...(round ? { left: true } : {}) });
    let closed = false;
    let stop = () => {};
    if (idleOnly) wakers.set(post, { n: (wakers.get(post)?.n || 0) + 1, at: Date.now() });
    res.on("close", () => {
      closed = true;
      stop();
      if (idleOnly) wakers.set(post, { n: Math.max(0, (wakers.get(post)?.n || 1) - 1), at: Date.now() });
    });
    const taking = query.get("ack") === "1";
    // Its Stop hook, as a round of its goal ends.
    if (query.get("round") === "1") releaseRound(post);
    const take = () => {
      // A background session switching models takes what you sent when agentbook wakes it on the new one.
      const held = (wait > 0 && holdMs(post) > 0) || switching(state.sessions[post]);
      // An answer an ab_ask call is waiting for is that call's to return (and to ack), not a hook's or the channel's.
      // A slash command isn't for Claude to read: it waits for its turn to end, and agentbook wakes it with it.
      return store.pending(post).filter((e) => (!held || e.event.type === "permission") && !(taking && e.event.type === "answer" && mcp.awaited(e.event.question_id)) && !(e.event.type === "message" && e.event.command));
    };
    // What changed in its group, and its subagents still running, ride along as events of their own, never in the outbox.
    type Taken = OutboxEntry | { oid: null; post: string; event: { type: "group" | "note"; text: string } };
    let events: Taken[] = take();
    while (!events.length && !closed && Date.now() < deadline) {
      await new Promise<void>((resolve) => {
        const hold = holdMs(post);
        const timer = setTimeout(resolve, Math.min(deadline - Date.now(), hold > 0 && hold !== Infinity ? hold + 20 : Infinity));
        const set = waiters.get(post) || new Set();
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        set.add(done);
        waiters.set(post, set);
        stop = done;
      });
      if (closed) return; // nobody to hand events to; they stay queued
      if (state.procs[params.proc] !== post) break; // the process moved to another post: re-poll
      if (idleOnly && !idleNow(post)) return ok(res, { events: [], idle: false, left: true });
      events = take();
    }
    // What changed in its group rides along with what it takes, or with its next prompt (`news=1`), never alone.
    // It's asked for before anything is marked delivered: on a loaded machine the server takes seconds to answer it, a
    // hook stops waiting after 1.5, and what was marked delivered before then reached nobody. So what's taken is marked
    // in the same step as the answer, and only for a caller still there; one that gave up leaves it for the next.
    if (taking) {
      const news = events.length || query.get("news") === "1" ? await groupNews(post).catch(() => null) : null;
      if (closed) return;
      events = events.length && state.procs[params.proc] === post ? take() : [];
      if (events.length) commit({ t: "outbox.ack", oids: events.map((e) => e.oid) });
      if (news && (events.length || query.get("news") === "1")) events = [...events, { oid: null, post, event: { type: "group", text: news } }];
      // A message of yours comes with its subagents still running and how to reach each, so one for them goes on to
      // them; an answer to a subagent's question, with that it's the subagent's.
      const subs = subagentsNote(post, events);
      if (subs) events = [...events, { oid: null, post, event: { type: "note", text: subs } }];
    }
    // `open=1` (ab_inbox): the post's own questions still waiting on the person, not its permission prompts.
    const open = query.get("open") === "1" ? state.questions.filter((q) => q.post === post && unanswered(q) && q.kind !== "permission").map((q) => ({ id: q.id, title: q.title, ...(withLead(q) ? { lead: threadName(q.lead) } : {}) })) : null;
    ok(res, { events, ...(open ? { open } : {}), ...(idleOnly ? { idle: idleNow(post) } : {}) });
  });

  route("POST", "/api/procs/:proc/ack", async (req, res, { params }) => {
    const b = await readBody(req);
    if (!postOf(res, params.proc)) return;
    if (Array.isArray(b.oids) && b.oids.length) commit({ t: "outbox.ack", oids: b.oids.map(String) });
    ok(res);
  });

  // --- agentbook's MCP server (mcp.ts), over MCP's Streamable HTTP ---
  // One JSON-RPC message (or a batch) per POST, answered as JSON. No event stream and no MCP sessions: what the
  // person sends reaches an agent another way (Codex's next turn, Claude Code's channel through the plugin's
  // bridge). `proc` says which post the tools write to, `cwd` the folder an agent's relative paths are in, and
  // `live=1` that it's a Claude Code session with agentbook's channel. Like /api/procs, this machine's only.
  // `agent=codex` instead of `proc`: Codex's own entry for these tools, in its config (runtimes/codex/tools.ts), which
  // every Codex thread gets, wherever it was started. Codex says on each call which thread made it (`_meta.threadId`).
  // Its key in it, also while local_key waits (keyOnWhenDone), so it works once that's on.
  const mcpUrl = (proc: string, cwd, bridged = false) => `${SELF_URL}/api/mcp?${new URLSearchParams({ proc, ...(cwd ? { cwd } : {}), ...(!bridged ? { key: mcpKey(proc) } : {}) })}`;
  const codexThreadOf = (m) => {
    const meta = m?.params?._meta;
    return String(meta?.threadId || meta?.["x-codex-turn-metadata"]?.thread_id || "");
  };
  // The session a tool call is from, when the server it came through isn't one session's: Claude Desktop starts the
  // servers in its own config once, for the app, and hands them to every Code session it runs, so a session there
  // has agentbook's tools twice (the plugin's server, its own, and the app's), and a call through the app's names
  // the app's process. Such a call wrote to a thread of that process's, which nobody reads: the session's headline,
  // verdict and suggested replies never reached its own thread. A server is taken for shared when its process isn't
  // a Claude Code session agentbook knows; the session is the one whose transcript has this call unanswered
  // (transcripts.caller), looked for a moment, since the transcript is written just after the call is made. With
  // none (a chat in the app, which has no transcript here), the call is its process's own, as before.
  const CALLER_WAIT = 1500;
  async function callerOf(proc: string, m) {
    if (m?.method !== "tools/call" || !proc) return null;
    if (isDrivenProc(proc)) {
      const target = state.sessions[postKeyOf(proc)];
      const actual = target && rtOf(target)?.caller?.(target.id, String(m.params?.name || ""), m.params?.arguments || {});
      return actual && actual !== target.id ? state.sessions[actual] || null : null;
    }
    if (state.sessions[postKeyOf(proc)]?.session_id) return null;
    const making = () => Object.values(state.sessions).filter((s) => s.session_id && s.busy && s.proc && s.proc !== proc && !s.ended && !s.asleep && claudeThread(s) && state.procs[s.proc] === s.id);
    const id = m.params?._meta?.["claudecode/toolUseId"];
    for (const end = Date.now() + CALLER_WAIT; ; await new Promise((r) => setTimeout(r, 150))) {
      const sessions = making();
      if (!sessions.length) return null;
      const s = transcripts.caller(sessions, String(m.params?.name || ""), m.params?.arguments || {}, typeof id === "string" ? id : null);
      if (s || Date.now() > end) return s;
    }
  }
  // Which of a thread's subagents made this call to agentbook's tools, when one did, so what it posts or asks shows
  // as its subthread's. A Codex subagent calls from a thread of its own (`child`), which agentbook files under the
  // thread that spawned it. Claude Code's share their session's server: the call's id (its `_meta`) is looked for in
  // their transcripts, for a moment as in callerOf, and only while one is going.
  async function subOf(proc: string, m, child: string | null): Promise<SubRef | null> {
    if (m?.method !== "tools/call") return null;
    const s = state.sessions[postKeyOf(proc)];
    const list = (s && rtOf(s)?.workers?.list(s.id)) || [];
    const ref = (w: Worker) => ({ id: w.id, title: str(w.title || "A subagent", 200) });
    if (child) {
      const w = list.find((x) => x.id === child);
      return w ? ref(w) : null;
    }
    const id = m.params?._meta?.["claudecode/toolUseId"];
    if (typeof id !== "string" || !s?.session_id || !list.some(workerGoing)) return null;
    for (const end = Date.now() + CALLER_WAIT; ; await new Promise((r) => setTimeout(r, 150))) {
      const from = transcripts.callFrom(s, id);
      if (from) return from === "own" ? null : ref(from.worker);
      if (Date.now() > end) return null;
    }
  }
  // The thread a call from a Codex thread writes to when another agent's app runs its conversation there (Hermes's,
  // each of its profiles being a runtime of its own): that conversation's. Null when that can't be told for sure.
  async function hostOf(thread: string): Promise<Session | null> {
    const h = await byId("codex")?.hosted?.(thread);
    if (!h) return null;
    const ids = runtimes.filter((r) => r.id === h.app).flatMap((r) => r.runsIn?.(h) || []);
    return ids.length === 1 ? state.sessions[ids[0]] || null : null;
  }
  route("POST", "/api/mcp", async (req, res, { query }) => {
    const fixed = query.get("proc");
    const forCodex = !fixed && query.get("agent") === "codex";
    if (!fixed && !forCodex) return fail(res, 400, "Say which thread the tools write to: /api/mcp?proc=…");
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: e.message } });
    }
    const whoFor = async (m) => {
      const thread = forCodex && codexThreadOf(m);
      const redirected = !forCodex ? await callerOf(fixed, m) : null;
      const host = thread ? await hostOf(thread) : null;
      const owner = thread && !host ? (byId("codex")?.threadOf?.(thread) ?? thread) : null;
      const proc = host ? host.proc : forCodex ? `codex:${owner || ""}` : redirected?.proc || fixed;
      const launch = proc.startsWith("launch:") ? state.launches[proc.slice(7)] : null;
      const cwd = (redirected ? redirected.cwd : query.get("cwd")) || state.sessions[postKeyOf(proc)]?.cwd || launch?.root || null;
      const sub = await subOf(proc, m, owner && owner !== thread ? thread : null);
      return { proc, live: query.get("live") === "1", codex: forCodex, cwd, login: !started, loginLost: loginLost(), sub };
    };
    const answers = (await Promise.all((Array.isArray(body) ? body : [body]).map(async (m) => mcp.handle(m, await whoFor(m))))).filter(Boolean);
    if (!answers.length) {
      res.writeHead(202);
      return res.end();
    }
    send(res, 200, Array.isArray(body) ? answers : answers[0]);
  });
  for (const method of ["GET", "DELETE"])
    route(method, "/api/mcp", (req, res) => {
      res.writeHead(405, { allow: "POST" });
      res.end();
    });
  // --- what a session posts ---
  // The pictures on this machine a post's agent names in what it writes (`![](/tmp/shot.png)`, a screenshot it
  // took): read now, since that's often a folder that's emptied soon after, and sent up for the server to keep with
  // the post (post.picture), so they show while this machine is off. Named again, one is sent as it is then. Only a
  // PNG, JPEG, GIF or WebP; for anything else, why not. A path is from the session's folder, ~ or /, or read
  // through its driver (OpenClaw's, on its gateway's machine).
  async function readLocalPicture(s: Session, url) {
    const refuse = (status, message) => Object.assign(new Error(message), { status });
    if (s.cloud) throw refuse(404, "This thread ran in the cloud, so its pictures aren't on this machine.");
    const d = rtOf(s);
    if (d?.files?.read) return picture((await d.files.read(s, url)).bytes || Buffer.alloc(0), path.basename(url));
    if (d && !d.info.caps.localFiles) throw refuse(404, `${d.info.name} doesn't hand over its files.`);
    const p = url.replace(/^~(?=\/|$)/, os.homedir());
    const tries = path.isAbsolute(p) ? [p] : [s.cwd, s.root].filter(Boolean).map((b) => path.resolve(b, p));
    return readPicture(tries.find((f) => fs.existsSync(f)) || tries[0] || p);
  }
  async function sendPicture(post: string, url, got) {
    try {
      const { type, buf } = await got;
      const sha = await blobPut(buf, type);
      if (sha) commit({ t: "post.picture", post, url, sha, type, size: buf.length });
    } catch (e) {
      commit({ t: "post.picture", post, url, status: e.status || 500, error: String(e.message).slice(0, 600) });
    }
  }
  const MD_PICTURES = /!\[[^\]]*\]\(([^)\s]+)\)/g;
  function keepPictures(post: string, text) {
    const s = state.sessions[post];
    if (!s || !text) return;
    for (const [, url] of String(text).matchAll(MD_PICTURES)) if (localPicture(url) && url.length <= 2000) sendPicture(post, url, readLocalPicture(s, url));
  }

  route("POST", "/api/procs/:proc/post", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    const had = state.sessions[post].title;
    const title = b.title ? str(b.title, 140) : undefined;
    if (title || b.text != null) {
      commit({
        t: "session.post", post, title,
        text: b.text != null ? str(b.text, 4000) : undefined,
        ...(title && (b.rename === true || prefs.agent_thread_titles === true) ? { rename: true } : {}),
      });
    }
    keepPictures(post, b.text);
    // `kept`: the title it has, which a new one didn't replace (the store's session.post).
    ok(res, { ok: true, ...(had && title && state.sessions[post].title === had && title !== had ? { kept: had } : {}) });
  });

  // ab_keep_off: its person asked, in the session, to stop following this thread.
  route("POST", "/api/procs/:proc/off", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    setOff(post, true);
    ok(res, { ok: true, label: state.sessions[post].label });
  });

  // Its profile belongs to its agent, across threads. The server keeps it alongside the owner's avatar choice.
  route("POST", "/api/procs/:proc/profile", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    const error = profileError(b, "content_base64");
    if (error) return fail(res, 400, error);
    const { content_base64, ...fields } = b;
    if (content_base64 !== undefined) {
      if (content_base64.length > Math.ceil(PICTURE_MAX / 3) * 4) return fail(res, 400, "That picture is too big: 2 MB at most.");
      const buf = Buffer.from(content_base64, "base64");
      let pic;
      try {
        pic = pictureOf(buf);
      } catch (e) {
        return fail(res, 400, e.message);
      }
      fields.blob = await blobPut(buf, pic.type);
      if (!fields.blob) return fail(res, 502, "The picture couldn't reach agentbook-server. Your profile wasn't changed.");
    }
    // A just-started thread must reach the server before it can resolve the agent there.
    await uplink?.flush();
    await askOr(res, "POST", "/profile", { post, ...fields }, 30000);
  });

  // The subagent a tool call came from (mcp.ts's who.sub), as a route takes it.
  const subRef = (x): SubRef | null => (x && typeof x === "object" && x.id ? { id: str(x.id, 200), title: str(x.title || "A subagent", 200) } : null);
  route("POST", "/api/procs/:proc/updates", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    if (!b.text) return fail(res, 400, "text is required");
    // `notify`: on its person's bell too (server/news.ts), once a turn: a second one in the turn is a result like any
    // other, and its agent hears so.
    const s = state.sessions[post];
    const used = b.notify === true && (s?.updates || []).some((u) => u.notify && u.at >= (s.turn_started || ""));
    const notify = b.notify === true && !used;
    const sub = subRef(b.sub);
    commit({ t: "session.update", post, text: str(b.text, 300), link: /^https?:\/\//.test(b.link || "") ? str(b.link, 500) : null, ...(notify ? { notify: true } : {}), ...(sub ? { sub } : {}) });
    keepPictures(post, b.text);
    if (b.link) agentLinked(post, String(b.link));
    ok(res, b.notify === true ? { ok: true, notified: notify } : undefined);
  });

  route("POST", "/api/procs/:proc/attachments", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    if (!b.key) return fail(res, 400, "key is required");
    const prev = state.sessions[post].attachments[b.key];
    const type = prev?.type || b.type;
    if (!b.remove && !ATTACHABLE.includes(type)) return fail(res, 400, `type must be one of ${ATTACHABLE.join(", ")}`);
    // What the server takes of one: the agent hears it's too big, rather than that it was attached.
    if (b.data && Buffer.byteLength(JSON.stringify(b.data)) > 512 * 1024) return fail(res, 413, "That's too big to attach: 512 KB at most. Attach less, or hand it over as a file (ab_file).");
    // Checked as a page's widget of its kind is, over what it had (widgets.ts). A field it sent that isn't kept
    // goes as null, so the store's merge doesn't keep what it had there.
    const given = b.data && typeof b.data === "object" && !Array.isArray(b.data) ? b.data : {};
    const out = { errors: [], notes: [] };
    const data = b.remove ? {} : { ...Object.fromEntries(Object.keys(given).map((k) => [k, null])), ...cleanData(type, { ...(prev?.data || {}), ...given }, out) };
    if (out.errors.length) return fail(res, 400, `Nothing was attached:\n${out.errors.join("\n")}`);
    commit({ t: "session.attach", post, key: str(b.key, 60), type, title: b.title ? str(b.title, 120) : undefined, data, remove: !!b.remove });
    if (!b.remove && type === "link" && data.url) agentLinked(post, String(data.url));
    if (!b.remove && b.data) keepPictures(post, JSON.stringify(data));
    ok(res, { notes: noteLines(out.notes) });
  });

  // Whether the session answered on agentbook since the person last spoke, and did nothing after it. If it did,
  // Claude's closing words in the terminal only narrate that answer, so the mirror leaves them out. One that
  // worked on after it (a reply to a comment mid-turn) has more to say: its closing words are the turn's answer.
  // `late`: closing words from earlier, which only what came before them in their own turn answers for.
  function answeredOnDash(post: string, late?: { at: string; since?: string | null }) {
    const said = conversationOf(state, post);
    for (let i = said.length - 1; i >= 0; i--) {
      const m = said[i];
      if (late && m.at > late.at) continue;
      if (late?.since && m.at < late.since) return false;
      if (m.from === "human") return false;
      if (m.via === "dash" && m.text) return !(transcripts.digest(state.sessions[post])?.steps || []).some((st) => st.kind === "tool" && st.at > m.at && !(late && st.at > late.at));
    }
    return false;
  }

  // The closing words of a turn, from its Stop hook or, when they never got here, from its transcript (`late`,
  // replies.ts). Why they were left out, or null.
  // They stay out when it already answered on agentbook, unless they're what its turn's shape (ab_verdict, ab_checks)
  // goes on.
  // The next-step box a Claude Desktop session ended its turn on (transcripts.wrapUp), when it said nothing itself of
  // what's next for it (ab_verdict's open): its buttons are what's next under these closing words, and its question,
  // which Desktop has it leave out of them, ends them. Not a later turn's box.
  function closingWords(post: string, words: string, late?: { at: string; ext?: string; since?: string | null }): string | null {
    let text = str(words, 12000);
    const s = state.sessions[post];
    const older = !!late?.since && transcripts.promptedBetween(s, late.since, new Date().toISOString());
    const box = s && !older && !s.shape?.verdict?.open?.some((o) => o.whose === "me") ? rtOf(s)?.wrapUp?.(s) || null : null;
    if (box) {
      // One too long for a line is left out: nobody is there to send it again shorter.
      const buttons = box.replies.filter((x) => x.trim().length <= SHAPE_LIMITS.reply);
      const r = buttons.length ? shapeOf({ replies: buttons }) : null;
      if (r?.shape) commit({ t: "session.shape", post, shape: r.shape });
      if (box.ask && !text.includes(box.ask)) text = str(`${text}\n\n${box.ask}`, 12000);
    }
    if (answeredOnDash(post, late) && !state.sessions[post]?.shape) return "answered on agentbook";
    commit({ t: "message.add", post, from: "agent", via: "terminal", text, ...(late ? { when: late.at, ...(late.ext ? { ext: late.ext } : {}) } : {}) });
    keepPictures(post, words);
    return null;
  }

  route("POST", "/api/procs/:proc/messages", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    if (!b.text) return fail(res, 400, "text is required");
    const from = b.from === "human" ? "human" : "agent";
    const via = b.via === "terminal" ? "terminal" : "dash";
    if (from === "agent" && via === "terminal") {
      const at = typeof b.at === "string" && Date.parse(b.at) <= Date.now() ? new Date(b.at).toISOString() : undefined;
      const left = claudeCode.replies.fromHook(post, str(b.text, 12000), at);
      return ok(res, left ? { skipped: left } : undefined);
    }
    const text = str(b.text, 12000);
    // Pictures pasted into the prompt in the terminal ("[Image #1]" where each went) aren't in what the hook sends.
    const pasted = from === "human" && via === "terminal" && /\[Image #\d+\]/.test(text) ? `pasted:${crypto.randomUUID()}` : null;
    commit({ t: "message.add", post, from, via, text, ...(pasted ? { ext: pasted } : {}) });
    if (from === "agent") keepPictures(post, b.text);
    // Not when the store left it out (the prompt agentbook started the thread with, already on it).
    if (pasted && state.messages.some((m) => m.post === post && m.ext === pasted)) attachPasted(post, pasted, text, new Date(Date.now() - 60e3).toISOString());
    ok(res);
  });

  // A prompt's pasted pictures, as files on the message the hook copied, from the session's transcript: Claude Code
  // writes the prompt there as the hook returns, or a moment after.
  async function attachPasted(post: string, ext: string, text: string, since: string) {
    const nums = [...text.matchAll(/\[Image #(\d+)\]/g)].map((m) => m[1]);
    for (const ms of [200, 500, 1000, 2000, 4000, 8000]) {
      await new Promise((r) => setTimeout(r, ms));
      const s = state.sessions[post];
      if (!s) return;
      const pictures = transcripts.pasted(s, text, since);
      if (!pictures.length) continue;
      const files: string[] = [];
      for (const [i, p] of pictures.entries()) {
        const buf = Buffer.from(p.data, "base64");
        const name = `image-${nums[i] || i + 1}.${String(p.type).split("/")[1]?.replace("jpeg", "jpg") || "png"}`;
        const blob = await blobPut(buf, p.type);
        const op = commit({ t: "file.add", post, from: "human", name, title: name, size: buf.length, stored: storeFile(buf, name), ...(blob ? { blob } : {}) });
        if (op?.fid) files.push(op.fid);
      }
      if (files.length) commit({ t: "message.files", post, ext, files });
      return;
    }
  }

  // How its turn went, for the reply that ends it: its verdict and what's next (ab_verdict), what it checked (ab_checks),
  // what it drafted (ab_draft), cards (ab_cards), times (ab_slots), its path (ab_path), what matters (ab_highlight). Each
  // part it sends replaces the turn's, but a draft joins the turn's others.
  route("POST", "/api/procs/:proc/shape", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    const r = shapeOf(b);
    const page = webSaid(b.url);
    if (r.error || page.error) return fail(res, 400, r.error || page.error);
    if (page.web !== undefined) r.shape.web = page.web;
    // A handover names the agent it goes to as the agent wrote it: the server says which of its person's agents that
    // is, by its id, for the page's button, or why none (it can't be reached: as written, the page finds it by name).
    const h = r.shape.drafts?.[0]?.kind === "handover" ? r.shape.drafts[0] : null;
    if (h) {
      const a = await ask("POST", "/handover/agent", { post, agent: state.sessions[post]?.agent, to: h.to });
      if (a.error && a.status && a.status < 500) return fail(res, a.status, a.error);
      if (!a.error && a.id) h.to = a.id;
    }
    if (r.shape.drafts) r.shape.drafts = withDraft(state.sessions[post]?.shape?.drafts, r.shape.drafts[0]);
    // One that says it needs you, with nothing to answer yet, waits for that (held-verdicts.ts).
    const { shape, held } = heldVerdicts.take(post, r.shape);
    if (Object.keys(shape).length) commit({ t: "session.shape", post, shape });
    // Its pictures on this machine (a compare's screenshots, a card's mockup) go up for the server to keep, as a
    // reply's `![](/tmp/shot.png)` does.
    const s = state.sessions[post];
    if (s) for (const url of new Set(localPictures(r.shape))) sendPicture(post, url, readLocalPicture(s, url));
    ok(res, { ok: true, ...(held ? { held: HELD_SAYS } : {}), ...(r.notes?.length ? { notes: r.notes } : {}) });
  });

  route("POST", "/api/procs/:proc/questions", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    if (!b.title) return fail(res, 400, "title is required");
    // What a lead asks first is asked by agentbook, in its server's words (askFirst): a yes to that lets it do things.
    if (String(b.key || "").trim().startsWith(LEAD_ASKS)) return fail(res, 400, `A key can't start with "${LEAD_ASKS}": agentbook keeps those for what it asks itself.`);
    const page = webSaid(b.url);
    if (page.error) return fail(res, 400, page.error);
    keepPictures(post, b.detail);
    // "secret": a key it needs, by the name it'll use it as (ab_ask): its card takes the value into the person's Vault,
    // never into the question. Only where there's a Vault to keep it (the server says, as it lists the names), and
    // not for one they have already: the agent hears that instead.
    if (b.kind === "secret") {
      const name = typeof b.name === "string" ? b.name.trim() : "";
      const bad = nameError(name);
      if (bad) return fail(res, 400, bad);
      const v = await ask("POST", "/vault/list", agentMe(post));
      if (v.error || v.why) return fail(res, 409, `There's no Vault to ask for a key into from here: ${v.why || v.error}`);
      if ((v.keys || []).some((k) => k?.name === name)) return ok(res, { exists: name, cli: vaultCliShown() });
      // One they have for other workspaces: a value pasted here would write over that one, and still not be this thread's.
      if ((v.elsewhere || []).includes(name)) return ok(res, { elsewhere: name });
      const op = commit({ t: "question.ask", post, kind: "secret", title: str(b.title, 300), detail: str(b.detail, 1000), preview: "", options: [], default: null, until: null, key: secretKey(name), ...(page.web !== undefined ? { web: page.web } : {}), ...(subRef(b.sub) ? { sub: subRef(b.sub) } : {}) });
      return ok(res, { id: op.qid, name, cli: vaultCliShown() });
    }
    // "form": several fields, answered together (ab_form, shared/forms.ts).
    if (b.kind === "form") {
      const f = fieldsFrom(b.fields);
      if ("error" in f) return fail(res, 400, f.error);
      const op = commit({ t: "question.ask", post, kind: "form", title: str(b.title, 300), detail: str(b.detail, 1000), preview: "", options: [], default: null, until: null, key: b.key ? str(b.key, 60) : null, fields: f.fields, ...(page.web !== undefined ? { web: page.web } : {}), ...(subRef(b.sub) ? { sub: subRef(b.sub) } : {}) });
      return ok(res, { id: op.qid });
    }
    // "multi": a poll where you pick several (the answer is their labels, joined with ", ").
    const kinds = ["permission", "approve", "choice", "multi", "text", "file"];
    const kind = kinds.includes(b.kind) ? b.kind : b.options?.length ? "choice" : "text";
    // About the work, it's its lead's to answer first (cli/goals.ts); an OK, a key, a form and a file are its person's.
    const lead = agentMayAnswer({ kind }) ? goals.firstToAsk(post) : null;
    const op = commit({
      t: "question.ask",
      post,
      kind,
      title: str(b.title, 300),
      detail: str(b.detail, 1000),
      preview: str(b.preview, 4000),
      options: options(b.options),
      default: b.default != null ? str(b.default, 200) : null,
      until: parseUntil(b.until),
      key: b.key ? str(b.key, 60) : null,
      request_id: b.request_id ? str(b.request_id, 20) : null,
      tool_name: b.tool_name ? str(b.tool_name, 60) : null,
      other: !!b.other, // a poll that takes an answer of your own too
      ...(page.web !== undefined ? { web: page.web } : {}), // the web page it's about, as its agent says
      ...(subRef(b.sub) ? { sub: subRef(b.sub) } : {}), // one of its subagents asked it
      ...(lead ? { lead } : {}),
    });
    ok(res, { id: op.qid, ...(lead ? { lead: threadName(lead) } : {}) });
  });

  // A post as the person's tasks know it: its key, the launch it came from, its agent, and where it works.
  const agentMe = (post: string) => {
    const s = state.sessions[post];
    return { post, launch: s.launch || null, agent: s.agent, root: s.root || null, remote: (s.root && gitFacts(s.root).remote?.remote) || null };
  };
  // An agent's to-do for the person (ab_todo) is one of their tasks, kept on the server, from its post and linked
  // to it: on its thread only, unless it's for `later` (their Tasks). When the agent says it isn't `new`, one that looks like an open task already there isn't added: it
  // hears which one, to link its post to that instead.
  route("POST", "/api/procs/:proc/todos", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    const text = str(b.text, 4000).trim();
    if (!text) return fail(res, 400, "text is required");
    const r = await ask("POST", "/todos", { ...agentMe(post), text, note: b.note ? str(b.note, 4000) : undefined, answers: Array.isArray(b.answers) ? b.answers.slice(0, 4) : undefined, new: b.new, later: b.later === true });
    if (r.thread && Array.isArray(b.answers) && b.answers.length) heldVerdicts.todo(post);
    r.error ? fail(res, r.status === 409 ? 409 : 502, r.error) : ok(res, r);
  });
  // The person's Tasks as an agent reads them (ab_tasks), from the server. The agent ticks off what's done, and
  // each tick says which post did it, so the person sees who, and can untick it. It links its post to a task.
  route("GET", "/api/procs/:proc/tasks", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const r = await ask("POST", "/tasks", agentMe(post));
    if (r.error) return ok(res, { person: owner?.display_name || null, open: [], more: 0, done: [], hub_error: r.error, todos: [] });
    ok(res, { ...r, todos: [], ...(hosted() ? { from_server: "tasks" } : {}) });
  });
  async function agentTaskIds(req, res, params, route, extra) {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : [b.ids]).filter((x) => typeof x === "string" && x.trim()).map((x) => str(x.trim(), 100)))].slice(0, 50);
    if (!ids.length) return fail(res, 400, "Say which tasks, by their ids.");
    const r = await ask("POST", route, { ...agentMe(post), ids, ...extra(b) });
    if (r.error) return ok(res, { ...extra(b), results: ids.map((id) => ({ id, error: r.error })) });
    // Those it leads and may not tick by itself: its person is asked first, or said no (server/api/lead-asks.ts).
    const why = r.ask ? `not ticked yet, since ${askedFirst(askFirst(post, r.ask, b.sub).asked, !!subRef(b.sub))} Once it's allowed, make the same call again` : r.no || "";
    ok(res, { ...extra(b), results: why ? r.results.map((x) => (r.led?.includes(x.id) ? { ...x, refused: why, error: why } : x)) : r.results });
  }
  // Tick (`done`, the default) or untick tasks by id.
  // Work for later, or for someone (server/api/task-booking.ts): its person may be asked first.
  route("POST", "/api/procs/:proc/tasks/book", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    await askOr(res, "POST", "/tasks/book", { ...agentMe(post), book: b.book, sub: b.sub }, undefined, "tasks");
  });
  route("POST", "/api/procs/:proc/tasks/done", (req, res, { params }) => agentTaskIds(req, res, params, "/tasks/done", (b) => ({ done: b.done !== false })));
  // Link the agent's post to tasks by id (`linked: false` unlinks it).
  route("POST", "/api/procs/:proc/tasks/link", (req, res, { params }) => agentTaskIds(req, res, params, "/tasks/link", (b) => ({ linked: b.linked !== false })));

  route("POST", "/api/procs/:proc/files", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    // A file on this machine, by its path (ab_file, for an agent whose files are here), or its bytes.
    const byPath = typeof b.path === "string" && b.path ? b.path : null;
    if (!b.name || (!byPath && typeof b.content_base64 !== "string")) return fail(res, 400, "name and content_base64 (or path) are required");
    let buf: Buffer | null = null;
    let size: number;
    if (byPath) {
      const here = fileHere(post, byPath);
      if (here.error) return fail(res, here.status, here.error);
      size = here.size;
    } else {
      buf = Buffer.from(b.content_base64, "base64");
      size = buf.length;
    }
    // Claude Code's plan for its own sidebar (hook.ts, planShown), which its agent may write several times before it says
    // anything: its reply has it once, as it was last written.
    const again = b.plan && byPath ? await writtenAgain(post, safeName(b.name), fs.readFileSync(byPath)) : null;
    const fid = again || (await addFile(post, { name: b.name, title: b.title, buf, path: byPath, size, draft: !!b.draft, embedded: !!b.embedded, artifact: b.artifact }));
    ok(res, { id: fid, url: `/api/files/${fid}` });
  });
  // The file that's the last thing on a thread, its agent's own of that name, takes these bytes: its id. Null when
  // something was said since, or the server couldn't be sent them: then they're a file of their own.
  async function writtenAgain(post: string, name: string, buf: Buffer): Promise<string | null> {
    const last = () => {
      const m = state.messages.findLast((x) => x.post === post);
      const f = m?.from === "agent" && m.file_id ? fileOf(state, m.file_id) : null;
      return f?.from === "agent" && f.name === name ? f : null;
    };
    const f = last();
    const sha = f && buf.length <= INLINE_UP ? await blobPut(buf) : null;
    if (!sha || last()?.id !== f.id) return null;
    store.files.write(f.stored, buf);
    commit({ t: "file.blob", fid: f.id, blob: sha, size: buf.length });
    return f.id;
  }
  // A file on this machine that a thread's agent names by its path: its size, or why it can't be taken. Only for an agent
  // that works on this machine's files: one in a sandbox, or on another machine, names its own.
  function fileHere(post: string, p: unknown): { size?: number; error?: string; status?: number } {
    const rt = rtOf(state.sessions[post]);
    if (typeof p !== "string" || (rt && !rt.info.caps.localFiles) || !path.isAbsolute(p)) return { error: "Send this file's bytes (content_base64): its path isn't one on this machine.", status: 400 };
    const secret = secretFileRefusal(p);
    if (secret) return { error: secret, status: 400 };
    const st = fs.statSync(p, { throwIfNoEntry: false });
    if (!st?.isFile()) return { error: `No file at ${p}`, status: 404 };
    if (st.size > BLOB_MAX) return { error: `That file is over ${mbOf(BLOB_MAX)}.`, status: 413 };
    return { size: st.size };
  }
  // A file of an agent's on its thread: its bytes, or a file here by its path (copied).
  async function addFile(post: string, f: { name: string; title?: string; buf?: Buffer | null; path?: string | null; size?: number; draft?: boolean; embedded?: boolean; artifact?: unknown }) {
    const { buf = null, embedded = false } = f;
    const size = f.size ?? (buf ? buf.length : fs.statSync(f.path).size);
    const name = safeName(f.name);
    const stored = buf ? storeFile(buf, name) : storeFileFrom(f.path, name);
    // Its bytes go to the server too, so the file opens there while this machine is off. A small one before it shows,
    // a big one after (a video takes a while): its file.blob says once the server has it.
    const blob = buf && size <= INLINE_UP ? await blobPut(buf) : null;
    // A copy of a claude.ai artifact (ab_artifact): its link, so the thread shows it as that artifact's page.
    const artifact = typeof f.artifact === "string" && /\.html?$/i.test(name) ? (artifactLinks(f.artifact)[0] ?? null) : null;
    const op = commit({ t: "file.add", post, from: "agent", name, title: str(f.title || name, 140), size, stored, draft: !!f.draft, embedded, ...(blob ? { blob } : {}), ...(artifact ? { artifact } : {}) });
    if (!embedded) commit({ t: "message.add", post, from: "agent", via: "dash", text: "", file_id: op.fid });
    if (!blob) sendUp(op.fid, stored, size);
    return op.fid;
  }

  // A Claude Doc's page for ab_artifact: the HTML its session exported with the Docs connector, which reached the
  // session inside a tool's result, so it's read from the session's own conversation record (artifact.ts).
  route("POST", "/api/procs/:proc/artifact-export", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    const url = artifactLinks(String(b.url || ""))[0];
    if (!url) return fail(res, 400, "url isn't a claude.ai artifact's link");
    const record = state.sessions[post].transcript;
    const text = record ? readText(record) : null;
    ok(res, { tabs: text ? docExports(text, url) : [], record: text != null });
  });

  // A Claude Doc brought in as a doc (ab_artifact): what the session read of it with the Docs connector, from its
  // record (claude-doc.ts), made a doc and sent to the server; or what it has still to read (`need`).
  route("POST", "/api/procs/:proc/artifact-doc", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    const url = artifactLinks(String(b.url || ""))[0];
    if (!url) return fail(res, 400, "url isn't a claude.ai artifact's link");
    const record = state.sessions[post].transcript;
    const text = record ? readText(record) : null;
    if (text == null) return ok(res, { record: false });
    // A result too big for the conversation is in a file beside the record, and nowhere else.
    const beside = path.join(String(record).replace(/\.jsonl$/, ""), "tool-results") + path.sep;
    const opened = (p: string) => (path.resolve(p).startsWith(beside) ? readText(p) : null);
    const got = docRead(text, url, opened);
    const data = dataRead(text, url, opened);
    Object.assign(got.saved, data.saved);
    Object.assign(got.inline, data.inline);
    const read = (id: string): Buffer | null => {
      if (got.inline[id] != null) return Buffer.from(got.inline[id], "utf8");
      const p = Object.entries(got.saved).find(([k]) => k === id || k.startsWith(`${id}.`))?.[1];
      try {
        if (!p || refusal(p) || fs.statSync(p).size > 15 * 1024 * 1024) return null;
        return fs.readFileSync(p);
      } catch {
        return null;
      }
    };
    // A Sheet (claude-sheet.ts): a workbook in place of a doc's tabs.
    const book = bookIn(got.doc);
    if (book) {
      const slug = got.doc!.slug || lastPart(url);
      const sheet = sheetOf(got.books[book] || bookRead(), `ref { "object": "node", "id": "${book}" }, container { "kind": "project", "id": "${slug}" }, engine "workbook"`);
      if ("error" in sheet) return fail(res, 400, sheet.error);
      if ("need" in sheet) return ok(res, { need: sheet.need, kind: "sheet" });
      const files = await noteFilesUp(res, Object.fromEntries(Object.entries(sheet.files).map(([p, x]) => [p, Buffer.from(x)])));
      if (!files) return;
      const title = str(b.title) || String(got.doc!.name || "").trim() || "Claude sheet";
      const made = await ask("POST", "/artifacts/write", { post, agent: state.sessions[post].agent, write: b.into ? { artifact: str(b.into), summary: "Brought again from claude.ai", files } : { title, from: url, files } }, 60e3);
      if (made.error) return fail(res, made.status && made.status < 500 ? made.status : 502, made.error);
      if (made.ask) return askedInstead(res, askFirst(post, made.ask, b.sub), b.sub);
      return ok(res, { id: made.id, version: made.version, url: made.url, kind: "sheet", title, tabs: sheet.tabs, rows: sheet.rows, notes: sheet.notes });
    }
    // A whiteboard (claude-board.ts): its database again, with a board in it.
    if (readsBoard(data) && !got.doc) {
      const w = claudeBoard(data, url, read, Array.isArray(b.skip) ? b.skip.map(String) : []);
      if ("need" in w) return ok(res, { need: w.need, kind: "whiteboard" });
      const files = await noteFilesUp(res, Object.fromEntries(Object.entries(w.files).map(([p, x]) => [p, Buffer.from(x)])));
      if (!files) return;
      const title = str(b.title) || w.title || "Claude whiteboard";
      const made = await ask("POST", "/artifacts/write", { post, agent: state.sessions[post].agent, write: b.into ? { artifact: str(b.into), summary: "Brought again from claude.ai", files } : { title, from: url, files } }, 60e3);
      if (made.error) return fail(res, made.status && made.status < 500 ? made.status : 502, made.error);
      if (made.ask) return askedInstead(res, askFirst(post, made.ask, b.sub), b.sub);
      return ok(res, { id: made.id, version: made.version, url: made.url, kind: "whiteboard", title, elements: w.elements, notes: w.notes });
    }
    // A dashboard (claude-data.ts): its database was read, where a doc has none.
    if (readsData(data) && !got.doc) {
      const d = dataOf(data, url, read, Array.isArray(b.skip) ? b.skip.map(String) : []);
      if ("need" in d) return ok(res, { need: d.need, kind: "dashboard" });
      const files = await noteFilesUp(res, Object.fromEntries(Object.entries(d.files).map(([p, x]) => [p, Buffer.from(x)])));
      if (!files) return;
      const agent = state.sessions[post].agent;
      const made = await ask("POST", "/artifacts/write", { post, agent, write: b.into ? { artifact: str(b.into), summary: "Brought again from claude.ai", files } : { title: str(b.title) || d.title, from: url, files } }, 60e3);
      if (made.error) return fail(res, made.status && made.status < 500 ? made.status : 502, made.error);
      if (made.ask) return askedInstead(res, askFirst(post, made.ask, b.sub), b.sub);
      const notes = [...d.notes];
      // Its rows, the person's own under the id they have here.
      let kept = 0;
      // Brought again into one that's here: what people put on it here isn't written over.
      if (d.rows.length && !b.into) {
        const who = await ask("POST", "/artifacts/data", { post, agent, page: made.id }, 60e3);
        const rows = d.rows.map((r) => ({ path: r.path.replace(/^data\/users\/me(?=\/)/, `data/users/${who.me}`), data: r.data }));
        for (let i = 0; i < rows.length && !who.error; i += 1000) {
          const put = await ask("POST", "/artifacts/data", { post, agent, page: made.id, writes: rows.slice(i, i + 1000) }, 60e3);
          if (put.error) {
            notes.push(`${rows.length - kept} of the rows saved on it didn't come: ${put.error}`);
            break;
          }
          kept += put.wrote || 0;
        }
        if (who.error) notes.push(`The rows saved on it didn't come: ${who.error}`);
      }
      return ok(res, { ...made, kind: "dashboard", rows: kept, notes });
    }
    const doc = docOf(got, read);
    if ("need" in doc) return ok(res, { need: doc.need });
    const tabs = [];
    for (const t of doc.tabs) {
      const files = await noteFilesUp(res, t.files);
      if (!files) return;
      tabs.push({ title: t.title, text: t.text, files });
    }
    const r = await ask("POST", "/notes/import", { post, agent: state.sessions[post].agent, title: str(b.title) || doc.title, from: url, tabs, comments: doc.comments }, 60e3);
    if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
    ok(res, { ...r, notes: doc.notes });
  });

  // ?wait=N: hold the request up to N seconds until it's answered.
  route("GET", "/api/questions/:id", async (req, res, { params, query }) => {
    const find = () => state.questions.find((x) => x.id === params.id);
    if (!find()) return fail(res, 404, "No such question");
    const until = Date.now() + Math.min(Number(query.get("wait") || 0), 55) * 1000;
    let closed = false;
    res.on("close", () => (closed = true));
    while (find() && unanswered(find()) && !closed && Date.now() < until) await new Promise((r) => setTimeout(r, 300));
    if (closed) return;
    const q = find();
    if (!q) return fail(res, 404, "No such question");
    // (One its lead has first is open, to who asked it.)
    ok(res, withLead(q) ? { ...q, answered: null } : q);
  });

  // --- pages and their routines, kept on the server (ab_page_list, ab_page_read, ab_page_write, ab_routine_*) ---
  // `what`: what an agent reads in the answer, which a server elsewhere wrote (or whoever holds it): the tool that
  // shows it marks it as that (mcp.ts, context.ts's fromServer), as group news is.
  const askOr = async (res, method, route, body, ms?: number, what: string | null = null) => {
    const r = await ask(method, route, body, ms);
    if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
    // Its person is asked first, and nothing was done (server/api/lead-asks.ts).
    if (r.ask) return askedInstead(res, askFirst(body.post, r.ask, body.sub), body.sub);
    ok(res, what && hosted() ? { ...r, from_server: what } : r);
  };
  // What the agent hears then: the same from every tool (mcp.ts).
  const askedInstead = (res, { asked }: ReturnType<typeof askFirst>, sub: unknown) => fail(res, 409, `Not done yet: ${askedFirst(asked, !!subRef(sub))} Once it's allowed, make the same call again: that does it.`, { code: "asked" });
  // The names (and notes) of the keys in its person's Vault the agent may use (ab_vault), and where its commands run
  // agentbook-cli from to use them: never a value.
  route("GET", "/api/procs/:proc/vault", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const r = await ask("POST", "/vault/list", agentMe(post));
    if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
    ok(res, { keys: Array.isArray(r.keys) ? r.keys : [], why: r.why || null, cli: vaultCliShown(), ...(hosted() ? { from_server: "vault" } : {}) });
  });
  // A key of theirs its agent asks to have removed, renamed, given another note or a new value (ab_vault's `change`): a
  // question on their Needs you, in agentbook's words, once the server says the change can be made. The server makes it
  // on their yes, on their page (server/api/threads.ts): nothing here does, whatever mode the thread is in.
  const NO_AGAIN_MS = 3600e3;
  route("POST", "/api/procs/:proc/vault", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    const change = vaultAsked(b.change);
    if ("error" in change) return fail(res, 400, change.error);
    const key = change.do === "replace" ? secretKey(change.names[0]) : `vault-${change.do}:${crypto.createHash("sha256").update(JSON.stringify([[...change.names].sort(), change.to ?? null])).digest("hex").slice(0, 24)}`;
    // They said no to this very change, and nothing since: asking again would only be nagging.
    const no = state.questions.findLast((q) => q.post === post && q.key === key && q.vault && q.answered && (q.by === "skipped" || (q.by === "human" && q.value === KEEP)));
    if (no && Date.parse(no.answered) > Date.now() - NO_AGAIN_MS && !state.messages.some((m) => m.post === post && m.from === "human" && m.at > no.answered)) return ok(res, { declined: true });
    const r = await ask("POST", "/vault/change", { ...agentMe(post), change });
    if (r.error || r.ok !== true) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error || "agentbook-server didn't say whether that can be changed.");
    const words = askedWords(change);
    const op = commit({ t: "question.ask", post, title: words.title, detail: str(b.why, 1000), key, vault: change, web: null, ...(subRef(b.sub) ? { sub: subRef(b.sub) } : {}) });
    ok(res, { id: op.qid, title: words.title, cli: vaultCliShown() });
  });
  route("GET", "/api/procs/:proc/pages", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (post) await askOr(res, "POST", "/pages/list", { post, agent: state.sessions[post].agent }, undefined, "pages");
  });
  route("GET", "/api/procs/:proc/pages/:id", async (req, res, { params, query }) => {
    const post = postOf(res, params.proc);
    // An artifact's file, a part at a time (ab_page_read's file and offset).
    const part = query.get("file") || query.get("offset") ? { file: query.get("file") || "", offset: Number(query.get("offset")) || 0 } : {};
    if (post) await askOr(res, "POST", "/pages/read", { post, agent: state.sessions[post].agent, page: params.id, ...part }, undefined, "page");
  });
  // The pictures on this machine an agent names in a page it writes, by their whole path (a page has no folder of
  // its own to start from): sent up with the write, for the server to keep with the page.
  async function pagePictures(write) {
    const urls = new Set<string>();
    const walk = (v: unknown, key?: string) => {
      if (typeof v === "string") {
        for (const [, url] of v.matchAll(MD_PICTURES)) urls.add(url);
        if (key === "image") urls.add(v.trim());
      } else if (Array.isArray(v)) v.forEach((x) => walk(x));
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
    };
    walk(write);
    const out = [];
    for (const url of urls) {
      const file = url.replace(/^~(?=\/|$)/, os.homedir());
      if (!localPicture(url) || url.length > 2000 || !path.isAbsolute(file) || out.length >= 20) continue;
      try {
        const { type, buf } = readPicture(file);
        const sha = await blobPut(buf, type);
        if (sha) out.push({ url, sha });
      } catch {}
    }
    return out;
  }
  route("POST", "/api/procs/:proc/pages", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const write = await readBody(req);
    await askOr(res, "POST", "/pages/write", { post, agent: state.sessions[post].agent, write, pictures: await pagePictures(write) });
  });
  // Saved panels can include the same local pictures as a page. Queries and dry runs need no upload.
  route("POST", "/api/procs/:proc/dashboards", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const write = await readBody(req);
    const pictures = write.test ? [] : await pagePictures({ about: write.about, widgets: Array.isArray(write.panels) ? write.panels.map((w) => w?.data) : [] });
    await askOr(res, "POST", "/dashboards/write", { post, agent: state.sessions[post].agent, write, pictures }, 90e3);
  });
  // Artifacts (design/artifacts.md): a page that's an HTML document of its own (ab_artifact_write). Its files, which the
  // tool read where the agent works, go up first as blobs, and the write names them by their hash.
  route("POST", "/api/procs/:proc/artifacts", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const { files, ...write } = await readBody(req);
    if (files && typeof files === "object") {
      const named = {};
      for (const [p, b64] of Object.entries(files)) {
        if (typeof b64 !== "string") return fail(res, 400, `${p}: its bytes go as base64.`);
        const sha = await blobPut(Buffer.from(b64, "base64"));
        if (!sha) return fail(res, 502, `Couldn't send ${p} to agentbook's server: try again in a moment.`);
        named[p] = { sha };
      }
      write.files = named;
    }
    await askOr(res, "POST", "/artifacts/write", { post, agent: state.sessions[post].agent, write }, 60e3);
  });
  // The rows an app keeps (ab_artifact_data).
  route("POST", "/api/procs/:proc/artifacts/data", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const { artifact, pictures, ...b } = await readBody(req);
    // A whiteboard's, which go up first as an artifact's files do.
    const named: Record<string, { sha: string }> = {};
    for (const [p, b64] of Object.entries(pictures || {})) {
      const sha = await blobPut(Buffer.from(String(b64), "base64"));
      if (!sha) return fail(res, 502, `Couldn't send ${p} to agentbook's server: try again in a moment.`);
      named[p] = { sha };
    }
    await askOr(res, "POST", "/artifacts/data", { ...b, ...(pictures ? { pictures: named } : {}), page: artifact, post, agent: state.sessions[post].agent }, 60e3);
  });
  // A Sheet's cells (ab_sheet).
  route("POST", "/api/procs/:proc/artifacts/sheet", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const { artifact, ...b } = await readBody(req);
    await askOr(res, "POST", "/artifacts/sheet", { ...b, page: artifact, post, agent: state.sessions[post].agent }, 60e3);
  });
  // A look at one (ab_artifact_check): headless Chrome here opens it as its person will see it (artifact-look.ts), at
  // a link the server gives: at its address as this machine reaches it, or the previews' name, which is the one
  // that serves artifacts' files when there is one.
  const lookUrl = (r: { path: string; url: string; preview?: boolean }) => (!r.preview && serverUrl && !serverElsewhere ? `${String(serverUrl).replace(/\/$/, "")}${r.path}` : String(r.url));
  route("POST", "/api/procs/:proc/artifacts/check", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const b = await readBody(req);
    const r = await ask("POST", "/artifacts/check", { post, agent: state.sessions[post].agent, page: b.artifact, version: b.version });
    if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
    let seen: Seen[];
    try {
      // A deck is the same light or dark, and on a phone, and a Sheet's grid and a whiteboard are agentbook's own: once is enough.
      seen = await lookAt(lookUrl(r), r.deck || r.sheet || r.board ? VIEWS.slice(0, 1) : r.design && !r.own_page ? VIEWS.slice(0, 2) : VIEWS);
    } catch (e) {
      return fail(res, 503, `Couldn't look at it: ${e.message}`);
    }
    // A design system, as agentbook's page for one shows it. One with a page of its own is looked at as any page is.
    if (r.design && seen[0]?.design) {
      const pictures = seen.flatMap((s) => (s.design?.pictures || []).map((jpeg, i) => ({ view: `${s.view.theme}${i ? `, further down (${i + 1})` : ", from its start"}`, jpeg })));
      return ok(res, { text: designReport(String(r.title), Number(r.version), seen, r.design), pictures });
    }
    const shown = b.all ? seen : seen.filter((s) => (s.view.name === "wide" && s.view.theme === "light") || (s.view.name === "phone" && s.view.theme === "dark"));
    ok(res, { text: [lookReport(String(r.title), Number(r.version), seen, shown), ...(r.sheet ? [r.sheet.length ? `In its cells:\n${r.sheet.map((x: string) => `- ${x}`).join("\n")}` : "Its cells: nothing wrong found."] : []), ...(r.design?.length ? [`In its files:\n${r.design.map((x: string) => `- ${x}`).join("\n")}`] : [])].join("\n\n"), pictures: seen[0]?.board ? seen[0].board.pictures.map((p) => ({ view: p.name, jpeg: p.jpeg })) : seen[0]?.sheets ? seen[0].sheets.map((jpeg, i) => ({ view: `Slides ${i * 9 + 1} to ${Math.min(i * 9 + 9, seen[0].slides.length)}`, jpeg })) : shown.filter((s) => s.picture).map((s) => ({ view: `${s.view.name} (${s.view.width} px), ${s.view.theme}`, jpeg: s.picture })) });
  });
  route("GET", "/api/procs/:proc/sources", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (post) await askOr(res, "POST", "/sources/list", { post, agent: state.sessions[post].agent }, undefined, "sources");
  });
  for (const what of ["discover", "query"])
    route("POST", `/api/procs/:proc/sources/${what}`, async (req, res, { params }) => {
      const post = postOf(res, params.proc);
      if (post) await askOr(res, "POST", `/sources/${what}`, { ...(await readBody(req)), post, agent: state.sessions[post].agent }, 40e3, "source data");
    });
  // API connectors (design/api-connectors.md): the APIs its person switched on (OpenAI, Gemini, Jev), and a call to
  // one (ab_api), which the server makes with the connector's key. Its text is redacted here as everything going up
  // is; the files the agent named (ab_api read them) go as they are. What it makes comes back as files kept on the
  // server: saved into the agent's folder on this machine (`dir`, `here`), under `save_to` or .agentbook/api/, and
  // shown on the thread. One set to Ask first puts the call on Needs you; the agent calls again with that question's
  // id once it's answered yes, which is good for that one call. A long one (video) is a job, watched from here until
  // it ends, when its file comes to the thread with a message that starts the agent's next turn.
  route("GET", "/api/procs/:proc/apis", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (post) await askOr(res, "POST", "/apis/list", agentMe(post), undefined, "APIs");
  });
  const apiYes = new Set<string>();
  route("POST", "/api/procs/:proc/apis/call", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    let approved: string | null = null;
    if (b.approved) {
      const q = state.questions.find((x) => x.id === String(b.approved) && x.post === post);
      if (!q || !String(q.key || "").startsWith("api:")) return fail(res, 400, "approved is the id of the question ab_api asked, once it's answered yes.");
      if (!q.answered) return fail(res, 409, "That question isn't answered yet. End your turn: the answer starts your next one.");
      if (q.by !== "human" || q.value !== (q.options?.[0]?.label || "Approve")) return fail(res, 403, "The person didn't say yes to that call. Don't make it.");
      if (apiYes.has(q.id)) return fail(res, 409, "That yes was for one call, and it's been made. To make another, call without approved: it asks again.");
      approved = String(q.key);
    }
    const where = { dir: typeof b.dir === "string" ? b.dir : null, save_to: typeof b.save_to === "string" && b.save_to ? b.save_to : null, here: !!b.here, api: str(b.api, 120) };
    const bad = apiSaveRefusal(post, where);
    if (bad) return fail(res, 400, bad);
    const input = b.input && typeof b.input === "object" ? (gate.settings().redact === false ? b.input : redactDeep(b.input)) : {};
    const r = await ask("POST", "/apis/call", { ...agentMe(post), api: str(b.api, 120), input, files: b.files && typeof b.files === "object" ? b.files : {}, ...(b.model ? { model: str(b.model, 100) } : {}), ...(approved ? { approved } : {}) }, 300e3);
    if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
    if (approved && !r.ask) apiYes.add(String(b.approved));
    if (r.ask) {
      const op = commit({ t: "question.ask", post, kind: "approve", title: str(r.ask.title, 300), detail: str(r.ask.detail, 1000), preview: str(r.ask.preview, 4000), options: options(["Run it", "Don't"]), default: null, until: null, key: str(r.ask.key, 60), web: null });
      return ok(res, { asked: { question: op.qid, usd: r.ask.usd, title: r.ask.title } });
    }
    where.api = String(r.api || b.api);
    if (r.job?.state === "running") watchApiJob(post, r.job.id, where);
    const files = r.files || (r.job?.state === "done" ? r.job.reply?.files : null) || [];
    let saved = [];
    try {
      saved = await apiFilesOut(post, files, where);
    } catch (e) {
      return fail(res, 502, `It was made, but couldn't be saved here: ${e.message}`);
    }
    if (r.job && r.job.state !== "running") apiJobs.set(r.job.id, { post, ...where, done: saved });
    ok(res, { ...r, saved });
  });
  route("POST", "/api/procs/:proc/apis/job", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    const id = str(b.job, 60);
    const r = await ask("POST", "/apis/job", { ...agentMe(post), job: id, wait: Math.min(Math.max(Number(b.wait) || 0, 0), 40) }, 60e3);
    if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
    if (r.job.state === "running") return ok(res, r);
    if (!apiJobs.has(id)) apiJobs.set(id, { post, dir: typeof b.dir === "string" ? b.dir : null, save_to: null, here: !!b.here, api: r.job.api });
    ok(res, { ...r, saved: await apiJobEnded(post, r.job, { quiet: true }) });
  });
  // Long calls being watched, and the files each saved once it ended.
  type ApiWhere = { dir: string | null; save_to: string | null; here: boolean; api: string };
  const apiJobs = new Map<string, ApiWhere & { post: string; done?: unknown[] }>();
  function watchApiJob(post: string, id: string, where: ApiWhere) {
    if (apiJobs.has(id)) return;
    apiJobs.set(id, { post, ...where });
    (async () => {
      for (let i = 0; i < 600 && !apiJobs.get(id)?.done; i++) {
        const r = await ask("POST", "/apis/job", { ...agentMe(post), job: id, wait: 40 }, 60e3).catch((e) => ({ error: e.message, status: 502 }));
        if (r.error && r.status === 404) return;
        if (r.error) {
          await new Promise((ok) => setTimeout(ok, 15000));
          continue;
        }
        if (r.job.state === "running") continue;
        await apiJobEnded(post, r.job, { quiet: false });
        return;
      }
    })().catch((e) => log(`api job ${id}: ${e.message}`));
  }
  // A long call ended: its files saved and on the thread (once), and, unless the agent asked itself (`quiet`), a
  // message saying so that starts its next turn, as a routine's run would.
  async function apiJobEnded(post: string, job, { quiet }: { quiet: boolean }) {
    const j = apiJobs.get(job.id);
    if (j?.done) return j.done;
    const saved = job.state === "done" ? await apiFilesOut(post, job.reply?.files || [], j || { dir: null, save_to: null, here: false, api: job.api }) : [];
    if (j) j.done = saved;
    if (!quiet && state.sessions[post]) {
      const text = job.state === "done" ? `Your ${job.api} job ${job.id} is done: ${saved.map((f) => f.path || f.url).join(", ") || "it made no file"}.` : `Your ${job.api} job ${job.id} failed: ${job.error || "no reason given"}.`;
      commit({ t: "message.add", post, from: "human", via: "dash", text, routine: { id: `api:${job.id}`, name: job.api, why: "api" } });
    }
    return saved;
  }
  // Files an API made, from the server: on the thread, and, for an agent whose files are on this machine, in its folder.
  // The folder an API's files go in: the thread's own (its cwd, or its checkout's root), or a folder inside it that
  // the agent named (`dir`); none for an agent whose files aren't on this machine. Never anywhere else: agentbook-cli
  // writes them, not the agent, so they'd skip the agent's own permission to write there.
  const within = (p: string, d: string) => p === d || p.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
  function apiBase(post: string, where: ApiWhere): string | null {
    const s = state.sessions[post];
    const rt = s && rtOf(s);
    if (!s || s.cloud || !where.here || (rt && !rt.info.caps.localFiles)) return null;
    const roots = [s.cwd, s.root].filter(Boolean).map((d) => path.resolve(d));
    const dir = where.dir && path.isAbsolute(where.dir) ? path.resolve(where.dir) : null;
    return dir && roots.some((r) => within(dir, r)) ? dir : roots[0] || null;
  }
  // Why `save_to` can't be used, before anything is called (and paid for): outside the thread's folder, or in .git.
  function apiSaveRefusal(post: string, where: ApiWhere): string | null {
    if (!where.save_to) return null;
    const base = apiBase(post, where);
    if (!base) return null;
    const to = path.resolve(base, where.save_to);
    if (!within(to, base)) return `save_to is outside this thread's folder (${base}): name a path inside it.`;
    if (to.split(path.sep).includes(".git")) return "save_to is inside .git: name another path.";
    return null;
  }
  // A file to write that a link would take out of the folder: refused.
  function apiWritable(base: string, to: string) {
    const realBase = fs.realpathSync(base);
    if (!within(fs.realpathSync(path.dirname(to)), realBase)) throw new Error(`${path.dirname(to)} leads outside ${base}`);
    if (fs.existsSync(to) && fs.lstatSync(to).isSymbolicLink()) throw new Error(`${to} is a link`);
  }
  async function apiFilesOut(post: string, files: { id: string; name: string; size: number; sha: string; type: string }[], where: ApiWhere) {
    const base = apiBase(post, where);
    const slug = String(where.api || "api").replace(/[^\w-]+/g, "-");
    const out = [];
    for (const [k, f] of files.entries()) {
      const buf = await fetchBlob({ id: f.id, name: f.name, sha: f.sha, size: f.size });
      const name = safeName(f.name);
      let to: string | null = null;
      if (base) {
        to = apiTarget(base, apiSaveRefusal(post, where) ? null : where.save_to, name, slug, k, files.length);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        apiWritable(base, to);
        fs.writeFileSync(to, buf);
        if (!where.save_to) excludeMade(base, "api");
      }
      const op = commit({ t: "file.add", post, from: "agent", name: to ? path.basename(to) : name, title: str(to ? path.basename(to) : name, 140), size: buf.length, stored: storeFile(buf, name), blob: f.sha });
      commit({ t: "message.add", post, from: "agent", via: "dash", text: "", file_id: op.fid });
      out.push({ name: to ? path.basename(to) : name, size: buf.length, type: f.type, path: to, url: `/api/files/${op.fid}` });
    }
    return out;
  }
  // Where a file an API made goes: `save_to` (a file, or a folder ending in /; with several files, each gets a
  // number), else .agentbook/api/ in the agent's folder, under a name that's free.
  function apiTarget(base: string, saveTo: string | null, name: string, slug: string, k: number, n: number) {
    if (saveTo) {
      const to = path.resolve(base, saveTo);
      if (saveTo.endsWith("/") || (fs.existsSync(to) && fs.statSync(to).isDirectory())) return freePath(path.join(to, name));
      if (n === 1) return to;
      const ext = path.extname(to) || path.extname(name);
      return freePath(`${to.slice(0, to.length - path.extname(to).length)}-${k + 1}${ext}`);
    }
    return freePath(path.join(base, ".agentbook", "api", `${slug}-${name}`));
  }
  // A path, or the first like it with a number that nothing has.
  function freePath(p: string) {
    const ext = path.extname(p);
    for (let i = 2; fs.existsSync(p) && i < 1000; i++) p = `${p.slice(0, p.length - ext.length).replace(/-\d+$/, "")}-${i}${ext}`;
    return p;
  }
  // .agentbook/api/ and .agentbook/mcp/ kept out of git, in the repo's .git/info/exclude, once per folder.
  const excluded = new Set<string>();
  function excludeMade(base: string, which: "api" | "mcp") {
    const line = `.agentbook/${which}/`;
    if (excluded.has(`${base}\0${which}`) || !inRepo(base)) return;
    excluded.add(`${base}\0${which}`);
    try {
      const r = spawnSync("git", ["rev-parse", "--git-path", "info/exclude"], { cwd: base, encoding: "utf8", timeout: 5000 });
      const file = r.status === 0 ? path.resolve(base, r.stdout.trim()) : null;
      if (!file) return;
      const was = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      if (was.split("\n").some((l) => l.trim() === line)) return;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, `${was && !was.endsWith("\n") ? "\n" : ""}${line}\n`);
    } catch {}
  }
  // The MCP servers on its person's Connectors page (docs/connectors.md), which every agent of theirs may use (ab_mcp):
  // which ones, with their tools, and a call to one, which a hub of theirs makes with the sign-in kept there, or allows and
  // hands back when that server is a program (mcp-local.ts): then it's run here, for an agent whose files are here. A call's
  // arguments go as they are, not redacted (a redacted one would be another call), so one with a key Vault handed out
  // here in it isn't made. One set to Ask first puts just that call on Needs you, and the agent calls again with the
  // question's id once it's allowed, which the hub takes for one call. What a server answers isn't kept on agentbook's: a
  // long text, and its pictures and files, go in the agent's folder on this machine, under .agentbook/mcp/, and aren't
  // put on the thread.
  route("POST", "/api/procs/:proc/mcp/list", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (post) await askOr(res, "POST", "/mcp/list", { ...agentMe(post), server: str(b.server, 200), tool: str(b.tool, 200), search: str(b.search, 300) }, 90e3);
  });
  route("POST", "/api/procs/:proc/mcp/call", async (req, res, { params }) => {
    const b = await readBody(req);
    const post = postOf(res, params.proc);
    if (!post) return;
    const args = b.args && typeof b.args === "object" && !Array.isArray(b.args) ? b.args : {};
    const keys = handedIn(JSON.stringify(args));
    if (keys.length) return fail(res, 403, `args has ${keys.join(" and ")} from the person's Vault in it. What's in the Vault is for commands on this machine (ab_vault), and never goes to an MCP server.`);
    let yes: Question | null = null;
    if (b.approved) {
      yes = state.questions.find((x) => x.id === String(b.approved) && x.post === post) || null;
      if (!yes?.mcp || !String(yes.key || "").startsWith("mcp:")) return fail(res, 400, "approved is the id of the question ab_mcp asked for this call.");
      if (!yes.answered) return fail(res, 409, "That question isn't answered yet. End your turn: the answer starts your next one.");
      if (yes.by !== "human" || !mcpAllowed(yes.value)) return fail(res, 403, "The person didn't allow that call. Don't make it, and don't get it done another way.");
    }
    const where = { dir: typeof b.dir === "string" ? b.dir : null, here: !!b.here };
    const base = apiBase(post, { ...where, save_to: null, api: str(b.server, 200) });
    const r = await ask("POST", "/mcp/call", { ...agentMe(post), server: str(b.server, 200), tool: str(b.tool, 200), args, runs: base ? LOCAL_MCPS.map((l) => l.id) : [], ...(yes ? { approved: yes.key, asked: yes.mcp.call } : {}) }, 170e3);
    if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
    if (r.ask) {
      // (What it would send is in `mcp`, for its card; `preview` is for a page from before that.)
      const op = commit({ t: "question.ask", post, kind: "approve", title: str(r.ask.title, 300), detail: "", preview: str(JSON.stringify(r.ask.mcp?.args ?? args, null, 2), 4000), options: options(MCP_ANSWERS), default: null, until: null, key: str(r.ask.key, 60), mcp: r.ask.mcp, ...(subRef(b.sub) ? { sub: subRef(b.sub) } : {}) });
      return ok(res, { server: r.server, tool: r.tool, asked: { question: op.qid, title: r.ask.title } });
    }
    let reply = r as McpReply;
    if (reply.run) {
      try {
        reply = await runLocal(post, base, reply, args, yes?.mcp.call || null);
      } catch (e) {
        return fail(res, 502, e.message);
      }
    }
    let app = false;
    const s = state.sessions[post];
    if (reply.app && s && !s.off && !s.cloud) {
      try {
        app = connectorApps.keep(post, reply, args);
        if (app) work.touch(post);
      } catch {
        // Saving a view must never turn a completed write into a retryable failure.
        log("mcp: couldn't keep the connector view");
      }
    }
    try {
      ok(res, { ...mcpAnswerOut(post, reply, where), ...(app ? { app: true } : {}) });
    } catch (e) {
      fail(res, 502, `${r.server} answered, but the answer couldn't be saved here: ${e.message}`);
    }
  });
  // A call the server allowed to a program of agentbook-cli's own list, made here with what the agent sent, and the server
  // told how it ended, for the log.
  async function runLocal(post: string, base: string | null, r: McpReply, args: Record<string, unknown>, asked: string | null): Promise<McpReply> {
    const at = Date.now();
    const told = (end: LocalEnd) => void ask("POST", "/mcp/ran", { ...agentMe(post), call: r.run.call, end, ms: Date.now() - at, asked }, 15e3).then((x) => x.error && log(`mcp: ${r.server}'s log: ${x.error}`));
    const l = localMcp(r.run.local);
    if (!l || !base) {
      told("unsent");
      throw new Error(`agentbook on this machine doesn't run ${r.server}.`);
    }
    try {
      const out = await localMcps.call(l, post, base, r.tool, args);
      told(out.isError ? "failed" : "ok");
      return { server: r.server, tool: r.tool, ...answerPieces(r.tool, out), ...(out.isError ? { failed: true } : {}) };
    } catch (e) {
      told(e.unsent ? "unsent" : e.code === "timeout" ? "timeout" : "error");
      throw e;
    }
  }
  // A picture any agent's model takes as it is (a bigger one can end its conversation), by its kind; null for another.
  const canSee = (buf: Buffer) => {
    const size = buf.length <= 1048576 ? imageSize(buf) : null;
    return size && Math.min(size.width, size.height) > 0 && Math.max(size.width, size.height) <= 2000 ? imageType(buf) : null;
  };
  // An answer for the agent: what of its text fits, and the rest of it with its files in the agent's folder. Small
  // pictures come back for the agent to see too.
  function mcpAnswerOut(post: string, r: McpReply, { dir, here }: { dir: string | null; here: boolean }) {
    const base = apiBase(post, { dir, here, save_to: null, api: r.server });
    const slug = mcpSlug(r.server) || "mcp";
    const notes = [...(r.notes || [])];
    const saved: { name: string; size: number; path: string }[] = [];
    const save = (name: string, buf: Buffer): string | null => {
      if (!base) return null;
      const to = freePath(path.join(base, ".agentbook", "mcp", `${slug}-${safeName(name)}`));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      apiWritable(base, to);
      // (It may be someone's mail: for this account on the machine only.)
      fs.writeFileSync(to, buf, { mode: 0o600 });
      excludeMade(base, "mcp");
      saved.push({ name: path.basename(to), size: buf.length, path: to });
      return to;
    };
    const pictures: { type: string; data: string }[] = [];
    for (const f of r.files || []) {
      const buf = Buffer.from(f.data, "base64");
      const at = save(f.name, buf);
      const seen = pictures.length < 4 && canSee(buf);
      if (seen) pictures.push({ type: seen, data: f.data });
      else if (!at) notes.push(`${f.name} (${f.type}, ${Math.max(1, Math.round(buf.length / 1024))} KB) isn't here: your files aren't on this machine, so there's nowhere to save it.`);
    }
    const json = r.text == null && r.json !== undefined;
    let text = json ? JSON.stringify(r.json, null, 1) : r.text || "";
    if (text.length > TEXT_MAX) {
      const at = save(`${r.tool}.${json ? "json" : "txt"}`, Buffer.from(text));
      notes.push(at ? `The answer is ${text.length.toLocaleString("en")} characters: the first ${TEXT_MAX.toLocaleString("en")} are here, and all of it is in ${at}.` : `The answer is ${text.length.toLocaleString("en")} characters, and only the first ${TEXT_MAX.toLocaleString("en")} are here: ask for less at a time.`);
      text = text.slice(0, TEXT_MAX);
    }
    return { server: r.server, tool: r.tool, text, failed: !!r.failed, saved, pictures, notes };
  }
  // A doc's files, sent up first as blobs: { [name]: bytes, or base64 } -> { [name]: { sha } }, or null once it has
  // answered why not.
  async function noteFilesUp(res, files: Record<string, unknown>) {
    const out: Record<string, { sha: string }> = {};
    for (const [name, b] of Object.entries(files || {})) {
      const sha = await blobPut(Buffer.isBuffer(b) ? b : Buffer.from(String(b), "base64"));
      if (!sha) return void fail(res, 502, `Couldn't send ${name} to agentbook's server: try again in a moment.`);
      out[name] = { sha };
    }
    return out;
  }
  // Notes: its person's, which the server keeps. An agent reads them, writes the ones it made,
  // comments, and suggests edits in the rest.
  route("GET", "/api/procs/:proc/notes", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (post) await askOr(res, "POST", "/notes/list", { post, agent: state.sessions[post].agent }, undefined, "notes");
  });
  route("GET", "/api/procs/:proc/notes/:id", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (post) await askOr(res, "POST", "/notes/read", { post, agent: state.sessions[post].agent, note: params.id }, undefined, "note");
  });
  for (const [path_, what] of [["", "write"], ["/:id/suggest", "suggest"], ["/:id/comment", "comment"], ["/on/:page/comment", "comment"]])
    route("POST", `/api/procs/:proc/notes${path_}`, async (req, res, { params }) => {
      const post = postOf(res, params.proc);
      if (!post) return;
      const b = await readBody(req);
      if (b.files) {
        const files = await noteFilesUp(res, b.files);
        if (!files) return;
        b.files = files;
      }
      await askOr(res, "POST", `/notes/${what}`, { ...b, ...(params.id ? { note: params.id } : {}), ...(params.page ? { page: params.page } : {}), post, agent: state.sessions[post].agent });
    });
  // Posts on its person's feed (ab_feed_post, ab_feed_read), which the server keeps.
  for (const [path_, what] of [["", "put"], ["/read", "read"]])
    route("POST", `/api/procs/:proc/fposts${path_}`, async (req, res, { params }) => {
      const post = postOf(res, params.proc);
      if (!post) return;
      await askOr(res, "POST", `/fposts/${what}`, { write: await readBody(req), post, agent: state.sessions[post].agent });
    });
  // Polls (ab_poll, ab_vote): posts the server keeps, told to each thread that may vote.
  for (const what of ["put", "vote"])
    route("POST", `/api/procs/:proc/polls/${what}`, async (req, res, { params }) => {
      const post = postOf(res, params.proc);
      if (!post) return;
      await askOr(res, "POST", `/polls/${what}`, { write: await readBody(req), post, agent: state.sessions[post].agent }, 40e3);
    });
  // Routines: a page's (`id`), or, without one, the ones the agent wrote, runs as, or are for its thread.
  const readRoutines = async (req, res, { params, query }) => {
    const post = postOf(res, params.proc);
    if (post) await askOr(res, "POST", "/routines/read", { post, agent: state.sessions[post].agent, page: params.id || null, routine: query.get("routine") || null }, undefined, "routines");
  };
  route("GET", "/api/procs/:proc/pages/:id/routines", readRoutines);
  route("GET", "/api/procs/:proc/routines", readRoutines);
  route("GET", "/api/procs/:proc/flows", async (req, res, { params, query }) => {
    const post = postOf(res, params.proc);
    if (post) await askOr(res, "POST", "/flows/read", { post, agent: state.sessions[post].agent, page: query.get("page"), routine: query.get("flow")?.replace(/^rt:/, "") });
  });
  route("POST", "/api/procs/:proc/flows", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (post) await askOr(res, "POST", "/flows/write", { post, agent: state.sessions[post].agent, write: await readBody(req) });
  });
  const writeRoutine = async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const s = state.sessions[post];
    const b = await readBody(req);
    // This machine runs code an agent here wrote without a signature, which it can't ask for from a test.
    if (typeof b.code === "string") gate.wrote(b.code);
    // A watcher's check is code it wrote too.
    if (typeof b.watch?.check?.code === "string") gate.wrote(b.watch.check.code);
    // A prompt it wrote for a routine it runs itself: on record here, so its runs need no OK.
    const wrote = gate.wrotePrompt(params.id ? { page: params.id, ...b } : b, { post, agent: s.agent, roots: [s.cwd, s.root], mode: s.mode });
    // A test, or a save that tests it, runs its code on a machine first: up to its timeout (5 minutes at most).
    await askOr(res, "POST", "/routines/write", { post, agent: s.agent, page: params.id || null, write: b, ...(wrote ? { wrote } : {}) }, 340e3);
  };
  route("POST", "/api/procs/:proc/pages/:id/routines", writeRoutine);
  route("POST", "/api/procs/:proc/routines", writeRoutine);

  /* ---------- groups (groups.ts): kept on the server; their folders, here ---------- */

  // A group's folder here, kept the same as its files on the server (group-files.ts).
  const groupFiles = createGroupFiles({
    home: HOME,
    // A version sent up: its bytes first, then the version, credited to the post that wrote it, or this machine.
    upload: async (gid, p, content, post) => {
      if (content && !(await blobPut(content.buf))) return { error: "its server can't be reached" };
      return ask("POST", "/group/file", { gid, path: p, ...(content ? { sha: content.sha, size: content.buf.length } : { deleted: true }), post: post || null, agent: post ? state.sessions[post]?.agent || null : null });
    },
    fetchBlob: (sha) => fetchBlob({ id: sha }),
    credit: creditGroupFile,
    log,
    hosted,
  });
  const groupDir = (gid: string) => {
    const dir = groupFiles.dirOf(gid);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const extraDirs = (s: Session) => (s?.group ? [groupDir(s.group)] : []);
  // Who wrote a file in a group's folder: the post in the group whose transcript last wrote it, in the last few
  // minutes. Null: something else on this machine.
  async function creditGroupFile(gid: string, abs) {
    let best = null;
    for (const s of Object.values(state.sessions)) {
      if (s.group !== gid || (s.state === "done" && Date.now() - Date.parse(s.ended || s.updated) > 600e3)) continue;
      const ed = await editsOf(s).catch(() => null);
      for (const e of ed?.edits || []) if (e.abs === abs && (!best || String(e.at) > String(best.at))) best = { at: e.at, post: s.id };
    }
    return best && Date.now() - Date.parse(best.at) < 600e3 ? best.post : null;
  }
  // What changed in a post's group, and in its WIP of many, since it last heard, as one message (the server keeps
  // both, and marks it told): text, or null when it's in neither, or nothing did.
  // And, first, that its person put it on Admin or took it off since its last turn.
  const adminNews = new Map<string, string>();
  const personNamed = () => owner?.display_name || owner?.username || "your person";
  // Switched back before it heard of the first switch, it hears of neither.
  const tellAdmin = (post: string, line: string) => void (adminNews.delete(post) || adminNews.set(post, line));
  async function groupNews(post: string) {
    const said = adminNews.get(post) || null;
    adminNews.delete(post);
    return [said, await placeNews(post)].filter(Boolean).join("\n\n") || null;
  }
  async function placeNews(post: string) {
    if (!state.sessions[post]?.group && !state.sessions[post]?.wip && !state.sessions[post]?.paged) return null;
    const r = await ask("POST", "/group/news", { post });
    if (!r?.text) return null;
    return hosted() ? fromServer("group news", r.text) : r.text;
  }
  // Every group of this machine's person, as the server has it: their folders here, made the same.
  async function syncGroups() {
    const r = await ask("POST", "/group/list", {});
    if (r?.error) return;
    for (const g of r.groups || []) groupFiles.sync(g.id, g.files || [], { archived: !!g.archived }).catch((e) => log(`group ${g.id}: ${e.message}`));
  }

  // --- agents, through the MCP server (ab_group_read, ab_group_write) ---
  // The group it's in (no query) or another its agent is in (`group`: its name or id), one thread in it (`thread`: its
  // name or id), or a file in it (`file`, `v`).
  route("GET", "/api/procs/:proc/group", async (req, res, { params, query }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const gid = str(query.get("group"), 200).trim() || null;
    const own = gid ? null : state.sessions[post].group;
    await askOr(res, "POST", "/group/read", { post, agent: state.sessions[post].agent, gid, thread: query.get("thread") || null, file: query.get("file") || null, v: query.get("v") || null, dir: own ? groupFiles.dirOf(own).replace(os.homedir(), "~") : null }, undefined, "group");
  });
  // Its thread's group renamed or archived, by an agent that's an Owner of it.
  route("POST", "/api/procs/:proc/group", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const gid = state.sessions[post].group;
    if (!gid) return fail(res, 404, "This thread isn't in a group. The person puts threads in groups on agentbook.");
    const b = await readBody(req);
    await askOr(res, "POST", "/group/edit", { post, agent: state.sessions[post].agent, gid, name: b.name, archive: b.archive === true }, 30e3);
  });
  // ab_browser: only the caller's thread, never a post supplied in tool arguments.
  route("POST", "/api/procs/:proc/browser", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const r = await ask("POST", "/browser/action", { post, write: await readBody(req), asks: true }, 84000);
    if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
    if (r.ask) {
      // Its person's yes, which the server takes from them (server/api/browser-yes.ts): in its words, as they are.
      const op = commit({ t: "question.ask", post, kind: "approve", title: String(r.ask.title), detail: String(r.ask.detail), preview: String(r.ask.preview), options: options(r.ask.options), default: null, until: null, key: String(r.ask.key), web: null });
      return ok(res, { asked: { question: op.qid, title: r.ask.title }, ...(r.text ? { text: r.text } : {}), ...(hosted() ? { from_server: "browser" } : {}) });
    }
    ok(res, hosted() ? { ...r, from_server: "browser" } : r);
  });
  // ab_thread_read: the conversation it's in, with guests (the server keeps who's a guest where), or a file handed
  // over in one (`file`), which may be on another machine.
  route("GET", "/api/procs/:proc/thread", async (req, res, { params, query }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const file = query.get("file") || null;
    const r = await ask("POST", "/thread/read", { post, agent: state.sessions[post].agent, thread: query.get("thread") || null, at: query.get("at") || null, file }, file ? 150e3 : undefined);
    if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
    // One that isn't text comes here, into this machine's files, for its agent to open by its path.
    if (r.save) {
      try {
        const [fid] = await fetchFiles([r.save], null, {});
        r.text = `${r.text} It's saved on this machine at ${store.files.path(fileOf(state, fid).stored)}`;
      } catch (e) {
        return fail(res, 502, `Couldn't bring ${r.save.name} to this machine: ${e.message}`);
      }
      delete r.save;
    }
    ok(res, hosted() ? { ...r, from_server: "thread" } : r);
  });
  // What a thread does to another its person didn't name to it (ab_ping, ab_answer): they're asked, in the server's
  // words, and it takes the yes from them (server/api/thread-yes.ts).
  function askFirst(post: string, a: { key: string; title: string; detail: string; preview: string; options: string[]; goal_steps?: GoalStep[] }, sub: unknown) {
    const steps = Array.isArray(a.goal_steps) ? a.goal_steps.slice(0, 20) : [];
    const op = commit({ t: "question.ask", post, kind: "approve", title: String(a.title), detail: String(a.detail), preview: String(a.preview), options: options(a.options), default: null, until: null, key: String(a.key), web: null, ...(steps.length ? { goal_steps: steps } : {}), ...(subRef(sub) ? { sub: subRef(sub) } : {}) });
    return { asked: { question: op.qid, title: String(a.title), ...(steps.length ? { plan: true } : {}) } };
  }
  // ab_ping: send a message to another agent sharing this thread, or to another thread of its person's.
  route("POST", "/api/procs/:proc/thread/ping", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const b = await readBody(req);
    const r = await ask("POST", "/thread/ping", { post, agent: state.sessions[post].agent, to: b.to, text: b.text, model: b.model, effort: b.effort, asks: true });
    if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
    if (r.ask) return ok(res, askFirst(post, r.ask, b.sub));
    ok(res, r);
  });
  // ab_answer: answer a question open on another thread of its person's.
  route("POST", "/api/procs/:proc/thread/answer", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const b = await readBody(req);
    // What a thread it leads asks it first is answered here, or goes on to its person (cli/goals.ts).
    const mine = goals.hasFirst(post, str(b.thread, 300), str(b.question, 100));
    const asker = mine[0] ? threadName(mine[0].post) : "";
    if (b.pass === true) {
      if (!mine.length) return fail(res, 404, `No question of "${str(b.thread, 300)}" waits for you: what's with ${personNamed()} already, they answer.`);
      for (const q of mine) goals.pass(q);
      return ok(res, { text: `Passed on: ${mine.map((q) => `"${oneLine(q.title, 200)}"`).join(", ")} ${mine.length === 1 ? "is" : "are"} on ${personNamed()}'s Needs you now, and ${asker} hears the answer in its own thread.` });
    }
    const said = str(b.answer, 4000).trim();
    if (said && mine.length > 1) return fail(res, 400, `${asker} has ${mine.length} questions open: say which (question).\n${mine.map((q) => questionText(q, personNamed())).join("\n")}`);
    if (said && mine.length) {
      const done = await commands["post.agent_answer"]({ post: mine[0].post, qid: mine[0].id, value: said, who: threadName(post) });
      if (done.error) return fail(res, done.status || 400, done.error);
      return ok(res, { text: `Answered ${asker}'s question "${oneLine(mine[0].title, 200)}" with "${oneLine(mine[0].value, 200)}". ${asker} goes on with that in its own thread.` });
    }
    const r = await ask("POST", "/thread/answer", { post, agent: state.sessions[post].agent, thread: b.thread, question: b.question, answer: b.answer, asks: true });
    if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
    if (r.ask) return ok(res, askFirst(post, r.ask, b.sub));
    ok(res, r);
  });
  // ab_ask, kind "publish": the card that asks them to publish an artifact of theirs, in the server's words. What it
  // publishes is the server's to do, at the person's own Publish (server/api/public-site.ts).
  route("POST", "/api/procs/:proc/publish", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const b = await readBody(req);
    const r = await ask("POST", "/site/ask", { post, agent: state.sessions[post].agent, artifact: str(b.artifact, 100) });
    if (r.error || !r.ask) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error || "agentbook didn't answer.");
    ok(res, askFirst(post, r.ask, b.sub));
  });
  // ab_when: what this thread waits for (plugin/shared/hooks.ts). The server finds what it names and says whether it's so
  // already; the hook is then this thread's, here, where the gate takes a wake only with it (gate.ts). With `stop`, one
  // of its hooks (or "all") ends; with nothing named, it lists them.
  route("POST", "/api/procs/:proc/thread/when", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const b = await readBody(req);
    const have = Object.values(state.sessions[post].when || {});
    if (b.stop != null && b.stop !== "") {
      const stop = String(b.stop).trim();
      const gone = stop === "all" ? have : have.filter((h) => h.id === stop);
      if (!gone.length) return fail(res, 404, have.length ? `No hook ${stop} on this thread. Its hooks: ${have.map((h) => h.id).join(", ")}.` : "This thread waits for nothing.");
      for (const h of gone) commit({ t: "session.when", post, id: h.id, off: "stopped" });
      return ok(res, { text: `Stopped ${gone.length === 1 ? `${gone[0].id}: ${waitingFor(gone[0])}` : `${gone.length} hooks`}.` });
    }
    const named = ["pr", "prs", "thread", "threads", "task", "tasks"].some((k) => b[k] != null && b[k] !== "" && !(Array.isArray(b[k]) && !b[k].length));
    if (!named) return ok(res, { text: have.length ? `This thread waits for:\n${have.map((h) => `- ${h.id}: until ${waitingFor(h)} (by ${h.by.slice(0, 16).replace("T", " ")} UTC)`).join("\n")}` : "This thread waits for nothing.", hooks: have });
    if (have.length >= HOOKS_MAX) return fail(res, 429, `This thread waits for ${HOOKS_MAX} things already, the most it may: stop one first (stop: its id).`);
    const r = await ask("POST", "/thread/when", { post, agent: state.sessions[post].agent, ...b });
    if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
    if (r.now) return ok(res, { text: r.now });
    const hook = r.hook as Hook;
    if (!hook?.id) return fail(res, 502, "The server didn't say what it found.");
    // The same thing waited for twice is one hook.
    const same = have.find((h) => h.on === hook.on && h.until === hook.until && h.all === hook.all && h.subjects.map((x) => x.key).sort().join() === hook.subjects.map((x) => x.key).sort().join());
    if (same) return ok(res, { text: `This thread waits for that already (${same.id}): until ${waitingFor(same)}.`, hook: same });
    commit({ t: "session.when", post, hook });
    ok(res, { text: `Waiting until ${waitingFor(hook)} (${hook.id}, by ${hook.by.slice(0, 16).replace("T", " ")} UTC). End your turn: this thread wakes when it happens, or when the deadline passes. ab_when({ stop: "${hook.id}" }) stops it.`, hook });
  });
  // ab_search: threads its person may see. The server has them, with this machine off or not.
  route("GET", "/api/procs/:proc/search", async (req, res, { params, query }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    await askOr(res, "POST", "/thread/search", { post, agent: state.sessions[post].agent, q: query.get("q") || "", by: query.get("by") || null, workspace: query.get("workspace") || null, since: query.get("since") || null, n: query.get("n") || null }, undefined, "search results");
  });
  // A file it writes into the group's folder: a version on the server, then in the folder here.
  route("POST", "/api/procs/:proc/group/files", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const gid = state.sessions[post].group;
    if (!gid) return fail(res, 404, "This thread isn't in a group. The person puts threads in groups on agentbook.");
    const b = await readBody(req);
    if (!cleanPath(b.path)) return fail(res, 400, "That isn't a path inside the group's folder.");
    try {
      const buf = typeof b.content_base64 === "string" ? Buffer.from(b.content_base64, "base64") : Buffer.from(String(b.text ?? ""), "utf8");
      const v = await groupFiles.write(gid, b.path, buf, post);
      ok(res, { path: v.path, v: v.v, url: v.url });
    } catch (e) {
      fail(res, e.status || 400, e.message);
    }
  });
  // A thread an agent names, as this machine knows it: its id here when it's one of this machine's, by its id or its
  // name (the open one, when several have it); otherwise as it was named, for the server to find among the person's.
  const localThread = (want: unknown) => {
    const w = typeof want === "string" ? want.trim().slice(0, 300) : "";
    if (!w || state.sessions[w]) return w || null;
    const named = Object.values(state.sessions).filter((s) => namesThread(w, s.label, state.agents[s.agent]?.name));
    const open = named.filter((s) => s.state !== "done");
    return (open.length === 1 ? open[0] : named.length === 1 ? named[0] : null)?.id || w;
  };
  // ab_group_add: put a thread of its person's (this one, unless it names another) in one of their groups.
  route("POST", "/api/procs/:proc/group/threads", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const b = await readBody(req);
    await askOr(res, "POST", "/group/add", { post, agent: state.sessions[post].agent, gid: str(b.group, 200).trim() || null, thread: localThread(b.thread), move: b.move === true }, 30e3, "group");
  });
  // ab_threads: a thread starting a subthread, or listing or stopping those it started (shared/subthreads.ts); on Admin,
  // any of its person's (shared/admin.ts).
  route("POST", "/api/procs/:proc/threads", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const b = await readBody(req);
    const body = { ...b, post, agent: state.sessions[post].agent, as: b.agent, ...(b.thread ? { thread: localThread(b.thread) } : {}) };
    if (b.do !== "plan") return askOr(res, "POST", "/thread/run", body, 95e3, "threads");
    // A lead's plan (shared/goals.ts), which its person OKs once.
    const r = await ask("POST", "/thread/run", body);
    if (r.error) return fail(res, r.status && r.status < 500 ? r.status : 502, r.error);
    if (!r.ask) return ok(res, r);
    const { asked } = askFirst(post, r.ask, b.sub);
    const steps = (r.ask.goal_steps || []) as GoalStep[];
    const first = steps.find((s) => !s.post)?.n;
    ok(res, { text: `Your plan is on ${personNamed()}'s Needs you (question ${asked.question}), and nothing has started. End your turn: their answer starts your next one. Once they OK it, ${[first ? `start each thread with its step (ab_threads({ do: "start", step: ${first}, agent, prompt }))` : "", steps.some((s) => s.post) ? "message the others with ab_ping" : ""].filter(Boolean).join(" and ")}. If they say not yet, change it by what they write, and send it again.` });
  });
  // ab_thread_archive: archive this thread, or one it started.
  route("POST", "/api/procs/:proc/archive", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const b = await readBody(req);
    await askOr(res, "POST", "/thread/archive", { post, agent: state.sessions[post].agent, thread: localThread(b.thread) }, 60e3, "thread");
  });

  /* ---------- reads: what the server asks of this machine when someone looks ---------- */

  const reads = {};
  const commands = {};
  // A read's or a command's answer when it fails: { error, status }.
  const no = (status, error, extra = {}) => ({ error, status, ...extra });

  // Who takes a thread over when its agent can't go on (fallbacks.ts).
  const fallbacks = createFallbacks({
    state, commit, log,
    launchId: () => launchId(),
    person: () => personNamed(),
    ready: (agent) => {
      const a = state.agents[agent];
      const rt = a && !a.hidden && !a.gone ? rtOfAgent(agent) : null;
      return !!rt && !runtimeProviders.changing(rt.id);
    },
    limits: async (agent) => ((await rtOfAgent(agent)?.limits?.read(agent)) as { limits?: Limit[] } | null)?.limits ?? null,
    switches: (s) => {
      const rt = s.cloud ? null : rtOf(s);
      return !!rt?.info.caps.models && !rt.models?.refuse?.(s);
    },
    start: (args) => commands["post.start"](args),
    came: async (lid) => {
      const l = state.launches[lid];
      const rt = l && !l.cloning && !l.step ? rtOfAgent(l.agent) : null;
      const session = rt?.startedAgain ? await rt.startedAgain(l, givenTo(l, l.note)) : null;
      if (!session || state.launches[lid]?.error) return false;
      if (state.launches[lid].session !== session) commit({ t: "launch.started", lid, session });
      return claude.running(claude.info(session));
    },
    trust: async (s, agent) => {
      const dir = s.cwd || s.root;
      if (!dir || !claudeAgent(s.agent) || !claudeAgent(agent)) return;
      const trusts = (a: string) => withAgentConfig(configOfAgent(a), () => isTrusted(dir));
      try {
        if (trusts(s.agent) && !trusts(agent)) await trustHere(dir, agent);
      } catch (e) {
        log(`couldn't tell whether ${dir} is trusted: ${e.message}`);
      }
    },
    stop: (post, force = false) => commands["post.stop"]({ post, force, keep: true }),
    live: (s) => liveOf(s),
    helpers: (s) => workersOf(s).some((w) => w.state === "running"),
    settle: (post) => dropCut(post),
    release: (post) => releaseNext(post),
  });

  // The goals its threads have (cli/goals.ts): held while there's nothing to do but wait, and woken with what happened.
  const goals: Goals = createGoals({
    state, commit, log,
    person: () => personNamed(),
    driver: (s) => (s.cloud || s.off ? null : rtOf(s)?.goals) || null,
    hostOf: (post) => fallbacks.hostOf(post),
    away: (post) => fallbacks.holding(post),
    standIn: (post) => fallbacks.standIn(post),
    asking: (q) => asking(q),
    ready: (s) => commandsReady(s),
    going: (s) => (s.cloud || s.asleep ? [] : rtOf(s)?.goals?.left?.(s) || rtOf(s)?.going?.(s) || []),
    resuming: (s) => wakesNow(state).some((l) => wakes(s, l)),
    retries: (s) => cut.get(s.id)?.over === false,
    did: async (s, since) => {
      const did = didSteps((await rtOf(s)?.read(s.id))?.steps, since);
      if (Object.values(state.launches).some((l) => l.started_from === s.id && l.at > since)) return "changed";
      return did === "talked" && (acted.get(s.id) || "") > since ? "ran" : did;
    },
    acted: (post, since) => (acted.get(post) || "") > since,
    say: (post, text) => commands["post.deliver"]({ post, text, goal: true, queue: true }),
    type: (post, text, { same = false } = {}) => commands["post.deliver"]({ post, text, command: "goal", same }),
    wake: (post) => gate.goalWake(post),
  });

  const runThreads = createRunThreads({
    state, commit, label: bird, where: gitInfoOf,
    copy(fid, post) {
      const f = fileOf(state, fid);
      if (!f) return null;
      // Its server has the bytes: the same ones. Else a copy, so the sweep of one leaves the other's (file-keep.ts).
      const here = store.files.path(f.stored);
      const stored = f.blob || !fs.existsSync(here) ? f.stored : storeFileFrom(here, f.name);
      const op = commit({ t: "file.add", post, from: "agent", name: f.name, title: f.title, size: f.size, stored, ...(f.blob ? { blob: f.blob } : {}) });
      if (op && !f.blob) sendUp(op.fid, stored, f.size);
      return op?.fid || null;
    },
  });
  const pipelines = createPipelines({
    state, storage: store.storage, threads: runThreads,
    execute: routineRunner.execute,
    clean: (v) => gate.settings().redact === false ? maskHandedDeep(v) : redactDeep(v),
    contact: (body) => ask("POST", "/flows/step", body, 30e3),
    confirm: (body) => ask("POST", "/flows/admit", body, 15e3),
    async allow(r, cwd) {
      const { commands } = gate.settings();
      if (commands.post === false || (runStage(r).script && commands.routine === false)) throw Error("The machine disabled commands for the step.");
      // The same no-folder execution as page_routine.run below. No server
      // path or worktree, and the run thread never gets a checkout of home.
      if (r.root === "" && r.workspace === "flows" && r.pipeline?.startsWith("routine:") && runStage(r).script && !runStage(r).worktree && cwd === os.homedir()) return;
      const refused = await gate.pathRefusal(cwd);
      if (refused) throw Error(typeof refused === "string" ? refused : refused.error);
    },
    fileAt: (f) => [fileOf(state, f.id)?.stored && store.files.path(fileOf(state, f.id).stored), f.path].find((p) => p && fs.existsSync(p)) || null,
    start: (args) => commands["post.start"](args),
    deliver: (args, pending) => commands["post.deliver"](args, null, {}, pending),
    withdraw: (post, mid) => {
      if (state.outbox.some((o) => o.post === post && o.mid === mid && !o.delivered)) commit({ t: "message.drop", post, mids: [mid] });
    },
    stop: (post) => commands["post.stop"]({ post }),
    going: (post, transientOnly) => goingNow(state.sessions[post], transientOnly),
    // One over ACP goes by the registry's id for it, which is gone from here once that's removed.
    harness: (id) => (!state.agents[id] || (state.agents[id].kind === "acp" && !rtOfAgent(id)) ? "" : harnessOf({ ...state.agents[id], acp: rtOfAgent(id)?.acpInfo?.() })),
    modes: startModesOf,
    accept: (id) => acceptFull(id),
    notice: (r, text) => {
      const post = runPost(r);
      if (!state.sessions[post]) return;
      const link = pipelineLink(owner?.username, { workspace: r.workspace, machine: MACHINE, folder: sha256(r.root).slice(0, 16), run: r.id });
      commit({ t: "session.update", post, text: text.slice(0, 300), link, notify: r.status === "waiting" || r.status === "failed" });
    },
    permit: async (args, by) => gate.check({ cid: uuidv7(), kind: "post.pipeline", by, at: new Date().toISOString(), args }, { owner: owner?.username || null, scheduled: true }),
    changed: () => pageChanged(),
  });
  setInterval(() => {
    if (!started) return;
    try {
      pipelines.reconcile();
      pipelines.tick().catch((e) => log(`pipelines: ${e.message}`));
    } catch (e) {
      log(`pipelines: ${e.message}`);
    }
  }, Number(process.env.AGENTBOOK_PIPELINES_TICK_MS || 15e3)).unref();
  reads["read.pipelines"] = (args, c) => pipelines.read(args, c?.historyAllowed).catch((e) => no(409, e.message));
  commands["post.pipeline"] = (args, c, _from, before) => pipelines.command(args, c.by, before).catch((e) => no(409, e.message));
  commands["workspace.forget"] = ({ workspace }) => {
    pipelines.forget("workspace", workspace);
    return {};
  };
  commands["pipeline.forget"] = ({ pipeline }) => {
    pipelines.forget("pipeline", pipeline);
    return {};
  };
  route("POST", "/api/procs/:proc/pipeline-step", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const b = await readBody(req);
    try {
      const { files: paths, ...step } = b as Omit<Parameters<typeof pipelines.step>[1], "files"> & { files?: unknown };
      const files = [];
      if (Array.isArray(paths) && paths.length) {
        pipelines.claimed(post, step);
        const found = paths.slice(0, PIPELINE_FILES).map((p) => ({ path: p, ...fileHere(post, p) }));
        const wrong = found.find((f) => f.error);
        if (wrong) return fail(res, wrong.status, wrong.error);
        for (const f of found) files.push({ id: await addFile(post, { name: path.basename(f.path), path: f.path, size: f.size }), name: safeName(path.basename(f.path)), path: f.path });
      }
      ok(res, pipelines.step(post, { ...step, files }));
    } catch (e) {
      fail(res, 409, e.message);
    }
  });
  route("POST", "/api/procs/:proc/pipeline-edit", async (req, res, { params }) => {
    const post = postOf(res, params.proc);
    if (!post) return;
    const b = await readBody(req);
    try {
      ok(res, pipelines.edit(post, b));
    } catch (e) {
      fail(res, 409, e.message);
    }
  });

  // Whether a thread's agent takes slash commands from here now: true, or why not ("terminal": it's open in one,
  // which takes them only there; "agent": its runtime has none). { runs: true, list, off } or { runs: false, why }.
  async function commandsReady(s: Session): Promise<true | "terminal" | "agent"> {
    const rt = !s || s.cloud ? null : rtOf(s);
    if (!rt?.commands) return "agent";
    return rt.commands.ready ? await rt.commands.ready(s) : true;
  }
  reads["read.commands"] = async ({ post }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const ready = await commandsReady(s);
    if (ready !== true) return { runs: false, why: ready };
    try {
      const r = await rtOf(s).commands.list(s);
      return { runs: true, list: r.list, off: r.off };
    } catch (e) {
      return no(502, `Couldn't list its commands: ${e.message}`);
    }
  };

  // Every step of a session, read from its transcript.
  // Before it's deleted: whether every hub has all of it, waiting a minute at most for them to (`wait`).
  reads["read.sent"] = async ({ wait = false }) => {
    const end = Date.now() + (wait ? 60e3 : 0);
    let sent = sentNow();
    while (wait && Object.values(sent).some((x) => x.behind > 0) && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 250));
      sent = sentNow();
    }
    return { sent };
  };
  async function threadSteps(s: Session) {
    const d = await rtOf(s)?.read(s.id).catch(() => null);
    const original = d?.steps || [];
    const cards = connectorApps.labels(s.id);
    if (!d && !cards.length) return null;
    // Keep the runtime's own order and transcript intact. Only interleave the labels.
    let steps: Step[] = original;
    if (cards.length) {
      steps = [];
      let i = 0;
      for (const { id, at, label } of cards) {
        while (i < original.length && original[i].at <= at) steps.push(original[i++]);
        const title = label.server + " · " + (label.toolTitle || label.tool);
        steps.push({ id, at, done: at, turn: steps.at(-1)?.turn || 0, kind: "tool", tool: "ab_mcp", title, server: label.server, mcpApp: label });
      }
      steps = steps.concat(original.slice(i));
    }
    return { steps, plan: d?.plan ?? null, turn: d?.turn ?? 0, ...(d?.spent ? { spent: { hours: d.spent, ...(d.totals ? { totals: d.totals } : {}) } } : {}) };
  }
  reads["read.steps"] = async ({ post }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    if (s.cloud) return { steps: [], plan: null, turn: 0, diff: s.cloud === "codex" ? await cloud.codexDiff(s.session_id) : null };
    const d = await threadSteps(s);
    return d ? { steps: d.steps, plan: d.plan, turn: d.turn } : { steps: [], plan: null, turn: 0 };
  };
  // One of its workers' steps, its latest (workers.ts): a Claude Code subagent's, from its own transcript, or its
  // driver's (an OpenClaw subagent's history). A runtime that says only what one last started gives that.
  reads["read.worker"] = async ({ post, worker }) => {
    const s = state.sessions[post];
    const w = workersOf(s).find((x) => x.id === worker);
    if (!w) return no(404, "No such worker");
    const d = rtOf(s);
    if (d?.workers?.steps) {
      try {
        return (await d.workers.steps(s.id, worker)) || no(404, "No such worker");
      } catch (e) {
        return no(502, `Couldn't read its steps from ${d.info.name}: ${e.message}`);
      }
    }
    return { steps: w.steps || (w.step ? [{ id: `${w.id}:last`, at: w.step.at, kind: "tool", title: w.step.title }] : []), n: w.n || 0 };
  };
  // What a command it left running in the background has printed, its end (left-running.ts): one of those it has
  // going now whose output this machine can read, by its runtime's id for it.
  const leftGoing = (s: Session, id) => (s ? (goingOf(s) || []).find((g) => g.id === id && g.out && g.kind !== "subagent") : null);
  reads["read.going"] = async ({ post, id }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const g = leftGoing(s, id);
    if (!g) return no(404, "It isn't running anymore.");
    const file = leftFile(s, id);
    if (!file) return no(404, "agentbook can't find what it printed on this machine.");
    try {
      return { id, title: g.title, ...leftRunning.tail(file) };
    } catch (e) {
      return no(500, `Couldn't read what it printed: ${e.message}`);
    }
  };
  // The servers it has running here (a dev server it started): what listens on a TCP port from its folder (ports.ts),
  // for the Workbench's Preview. Every thread's folder counts, so a worktree's server isn't the main checkout's too.
  reads["read.ports"] = async ({ post }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const folder = s.cloud ? "" : s.cwd || s.root;
    if (!folder) return { ports: [] };
    const folders = Object.values(state.sessions)
      .filter((x) => !x.cloud)
      .map((x) => x.cwd || x.root)
      .filter(Boolean);
    return { ports: await serversIn(folder, { folders, spare: [process.pid] }) };
  };
  // Stop one of them: its processes end, its thread stays as it is. Its agent hears who stopped it before Claude Code
  // tells it the command ended, so it doesn't take it for a crash and start it again.
  // One of what it waits for with ab_when, stopped by its person from the page (Side.tsx's Waits for).
  commands["post.when_stop"] = async ({ post, id }) => {
    if (!state.sessions[post]) return no(404, "No such thread");
    if (!state.sessions[post].when?.[id]) return no(409, "It isn't waiting for that anymore.");
    commit({ t: "session.when", post, id, off: "stopped" });
    return {};
  };
  commands["post.going_stop"] = async ({ post, id }, c) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    if (/^pg:/.test(id)) return stopLeft(s, id, c?.by);
    const g = leftGoing(s, id);
    if (!g) return no(409, "It isn't running anymore.");
    const file = leftFile(s, id);
    if (!file) return no(409, "agentbook can't find its process on this machine. Ask its agent to stop it.");
    const text = `${c?.by ? `@${c.by}` : "The person"} stopped ${g.kind === "monitor" ? "the monitor" : "the command"} you left running in the background ("${String(g.title || "").slice(0, 200)}") from agentbook. It didn't crash: don't start it again unless they ask.`;
    const r = await leftRunning.stop(file, { spare: [s.pid], sent: () => commit({ t: "event.deliver", post, event: { type: "note", text } }) });
    if (r.error) return no(409, r.error);
    log(`${s.label}: stopped what it left running (${id}, "${String(g.title || "").slice(0, 80)}")${c?.by ? `, for @${c.by}` : ""}`);
    return {};
  };
  // One of its workers (a subagent), stopped where its runtime can: its thread goes on, and its agent hears who
  // stopped it.
  commands["post.worker_stop"] = async ({ post, id }, c) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const stop = rtOf(s)?.workers?.stop;
    if (!stop) return no(409, "The runtime can't stop a subagent from here. Ask the agent to stop it.");
    const r = await stop(post, String(id));
    if ("error" in r) return no(409, r.error);
    const title = String(r.title || "A subagent").slice(0, 200);
    commit({ t: "event.deliver", post, event: { type: "note", text: `${c?.by ? `@${c.by}` : "The person"} stopped your subagent "${title}" from agentbook${r.now ? "" : ": it ends after the tool call it's on"}. It didn't fail, so don't start it again unless they ask.` } });
    log(`${s.label}: stopping its subagent "${title.slice(0, 80)}"${c?.by ? `, for @${c.by}` : ""}`);
    return {};
  };
  // One its agent set running on its own (left): its process group ends, and its agent hears who stopped it, before
  // it would notice by itself, so it doesn't start it again.
  async function stopLeft(s: Session, id: string, by?: string) {
    const rt = rtOf(s);
    if (!rt?.stopLeft) return no(409, "It isn't running anymore.");
    const r = await rt.stopLeft(s, id, (g) => {
      const what = `"${String(g.title || "").slice(0, 200)}"${g.now ? ` (${String(g.now).slice(0, 200)})` : ""}`;
      const text = `${by ? `@${by}` : "The person"} stopped what you left running on its own in the background, ${what}, from agentbook. It didn't crash: don't start it again unless they ask.`;
      commit({ t: "event.deliver", post: s.id, event: { type: "note", text } });
    });
    if (r.error) return no(409, r.error);
    log(`${s.label}: stopped what it left running on its own (${id}, "${String(r.title || "").slice(0, 80)}")${by ? `, for @${by}` : ""}`);
    pageChanged();
    return {};
  }
  // A picture a session's agent saw, the i-th on one of its steps, as { type, data (base64) }.
  reads["read.image"] = async ({ post, step, i }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const d = s.cloud ? null : rtOf(s);
    const list = d?.files?.images ? await d.files.images(s, step) : [];
    const img = Number.isInteger(i) ? list[i] : null;
    if (!img?.data) return no(404, "Couldn't find this image in the transcript.");
    return { type: img.type, data: img.data, label: s.label || "session" };
  };
  // A picture its agent named by its path (a card's mockup, `![](/tmp/shot.png)`), for a page this machine doesn't
  // send it up to (another of yours, linked: uplink.ts), as { type, data (base64) }. Only one the thread's agent
  // wrote, checked here too, as the page that asks isn't this machine.
  reads["read.picture"] = async ({ post, url }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const words = [...postWords({ ...s, messages: state.messages.filter((m) => m.post === post), questions: state.questions.filter((q) => q.post === post) }), s.shape];
    if (!localPicture(url) || !names(words, url)) return no(404, "This thread has no such picture.");
    try {
      const { type, buf } = await readLocalPicture(s, url);
      return { type, data: buf.toString("base64") };
    } catch (e) {
      return no(e.status || 500, String(e.message).slice(0, 600));
    }
  };

  // The picture on an artifact's card: a look at its link, at the address an artifact's link has and no other. `blank`:
  // its first screen shows nothing.
  reads["read.app_picture"] = async ({ path: at, url, preview }) => {
    const link = lookUrl({ path: at, url, preview });
    if (!/^https?:\/\/[^/?#@\s]+\/api\/artifact\/[0-9a-f]{32}\/index\.html$/.test(link)) return no(400, "That isn't an artifact's link.");
    if (!chromePath()) return no(501, "There's no Chrome on this machine.");
    try {
      return (await cardPicture(link)) || { blank: true };
    } catch (e) {
      return no(503, String(e.message).slice(0, 300));
    }
  };

  const PEEK_TEXT = 512 * 1024;
  const PEEK_IMAGE = /\.(png|jpe?g|gif|webp|svg|ico|avif)$/i;
  const PEEK_PLAYS = { video: /\.(mp4|m4v|mov|webm)$/i, audio: /\.(mp3|m4a|wav|ogg|oga|opus|flac|aac)$/i };
  const playsAs = (name) => Object.keys(PEEK_PLAYS).find((k) => PEEK_PLAYS[k].test(name)) || null;
  const realOr = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return null;
    }
  };
  const inside = (p, dir) => p === dir || p.startsWith(dir + path.sep);
  const isDir = (p) => {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  };
  const MAX_FOLDERS = 500;
  // A file a session's agent names in what it writes (`notes/plan.md`), for its owner to read on the page:
  // a path from the session's folder, from ~ or from /. Text comes back to show. A page or a picture comes
  // back with a peek root, to load in a sandboxed frame (read.peek); a video or a sound with one to play.
  // A folder comes back as a list. A session whose agent runs elsewhere (OpenClaw, on its gateway's machine)
  // has its driver read it there.
  reads["read.file"] = async ({ post, path: asked }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    asked = String(asked || "").trim();
    if (!asked) return no(400, "Which file?");
    if (s.cloud) return no(404, "This thread ran in the cloud, so its files aren't on this machine.");
    const rt = rtOf(s);
    if (rt?.files?.read) return driverFile(rt, (p) => rt.files.read(s, p), s.id, asked, !!rt.files.streams?.());
    if (rt && !rt.info.caps.localFiles) return no(404, "This thread runs in the cloud, so its files aren't on this machine.");
    const p = asked.replace(/^~(?=\/|$)/, os.homedir());
    const tries = path.isAbsolute(p) ? [p] : [s.cwd, s.root].filter(Boolean).map((b) => path.resolve(b, p));
    const full = tries.map(realOr).find(Boolean);
    if (!full) return no(404, `There's no ${asked} ${path.isAbsolute(p) || !tries.length ? `on ${MACHINE}` : `in ${s.cwd || s.root}`}.`);
    const stat = fs.statSync(full);
    const head = { path: full, name: path.basename(full), size: stat.size, modified: stat.mtime.toISOString() };
    // A file that's a secret as a whole (.env, a private key) stays on the machine (redact.ts).
    const secret = !stat.isDirectory() && secretFileRefusal(full);
    if (secret) return no(403, secret);
    if (stat.isDirectory()) {
      let list;
      try {
        list = fs.readdirSync(full, { withFileTypes: true }).filter((e) => !e.name.startsWith(".")).map((e) => ({ name: e.name, dir: e.isDirectory() || (e.isSymbolicLink() && isDir(path.join(full, e.name))) }));
      } catch {
        return no(403, `agentbook can't read ${full}.`);
      }
      list.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
      return { ...head, kind: "dir", entries: list.slice(0, MAX_FOLDERS), more: Math.max(0, list.length - MAX_FOLDERS) };
    }
    // A page links to the rest of its checkout (a mockup's ../../ui/app.css), so its peek covers the widest
    // folder around it that doesn't reach it through a hidden one: the session's project, its folder, or the
    // checkout it's in (a worktree in .claude/worktrees is inside its project, but hidden from it).
    const reaches = (r) => r && inside(full, r) && !path.relative(r, full).split(path.sep).some((part) => part.startsWith("."));
    const root = [s.root, s.cwd, placeOf(path.dirname(full))?.top].map((r) => r && realOr(r)).filter(reaches).sort((a, b) => a.length - b.length)[0] || path.dirname(full);
    // A file the post touched outside what the machine shares opens alone, not with the folder around it.
    // (Unsigned, as a read is: a thread in the home folder doesn't hand out all of it.)
    allowPeek(root, s.id, (await gate.pathRefusal(root, { post: s.id, narrow: hosted() })) ? { only: full } : {});
    const peek = { root, via: s.id, path: path.relative(root, full).split(path.sep).join("/") };
    if (PEEK_IMAGE.test(full)) return { ...head, kind: "image", peek };
    if (playsAs(full)) return { ...head, kind: playsAs(full), peek };
    let buf;
    try {
      const fd = fs.openSync(full, "r");
      buf = Buffer.alloc(Math.min(stat.size, PEEK_TEXT));
      fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
    } catch {
      return no(403, `agentbook can't read ${full}.`);
    }
    if (buf.subarray(0, 8000).includes(0)) return { ...head, kind: "binary", peek };
    const page = /\.html?$/i.test(full);
    return { ...head, kind: page ? "html" : "text", text: buf.toString("utf8"), truncated: stat.size > buf.length, ...(page ? { peek } : {}) };
  };
  // The same, read by a driver where its agent runs (`open`: a path -> the file, for the post or agent `via`). It
  // reads text and pictures; a file of another kind plays or downloads a piece at a time when the driver can hand
  // it over that way (`streams`), and otherwise shows without a way to download it. Its peek reads through the
  // driver too, so a page's stylesheet comes from its machine.
  async function driverFile(d, open, via, asked, streams = false) {
    const secret = secretFileRefusal(asked);
    if (secret) return no(403, secret);
    let f;
    try {
      f = await open(asked);
    } catch (e) {
      return no(e.status || 502, e.status ? e.message : `${d.info.name} couldn't open ${asked}: ${e.message}`);
    }
    const head = { path: f.path, name: f.name, size: f.size ?? 0, modified: f.modified || null };
    const named = !f.entries && secretFileRefusal(f.path || f.name || "");
    if (named) return no(403, named);
    if (f.entries) return { ...head, kind: "dir", entries: f.entries.slice(0, MAX_FOLDERS), more: Math.max(0, f.entries.length - MAX_FOLDERS), truncated: !!f.truncated };
    allowPeek(f.root, via, { open, streams, d });
    const peek = { root: f.root, via, path: path.posix.relative(f.root, f.path) };
    if (!f.bytes && typeof f.text !== "string") return streams ? { ...head, kind: playsAs(f.name) || "binary", peek } : { ...head, kind: "binary" };
    if (f.bytes || PEEK_IMAGE.test(f.name)) return { ...head, kind: "image", peek };
    const page = /\.html?$/i.test(f.name);
    return { ...head, kind: page ? "html" : "text", text: f.text, truncated: false, ...(page ? { peek } : {}) };
  }

  // Peeks: the files in a folder a read named, served a file at a time through the server to a sandboxed frame.
  // Only a folder a read handed out (read.file, read.agent_file) is served, for an hour, and never its hidden
  // files (.env, .git). One outside what's shared serves only the files opened alone there (`only`): a thread's
  // screenshots, all in one temp folder, each keep theirs.
  // A peek, by "via|root": a driver's folder is read through it (`open`, `d`, and whether it `streams`); `only`: the
  // files it serves, when not all of them.
  interface Peek {
    root: string;
    via: string;
    open?: (p: string) => Promise<RuntimeFile>;
    streams?: boolean;
    d?: Runtime;
    only?: Set<string>;
    until: number;
  }
  const peeks = new Map<string, Peek>();
  function allowPeek(root: string, via, { only: one, ...extra }: { open?: Peek["open"]; streams?: boolean; d?: Runtime; only?: string } = {}) {
    const now = Date.now();
    for (const [k, p] of peeks) if (p.until < now) peeks.delete(k);
    const only = one ? new Set([...(peeks.get(`${via}|${root}`)?.only || []), one]) : null;
    peeks.set(`${via}|${root}`, { root, via, ...extra, ...(only ? { only } : {}), until: now + 60 * 60e3 });
  }
  const PEEK_PIECE = 8 * 1024 * 1024;
  // A whole text file a peek serves (a page, its stylesheet, a JSON file it loads) goes up as bytes, which the uplink
  // doesn't read: its secrets are replaced here (redact.ts). A piece of one (what plays) isn't text.
  const cleanBytes = (buf) => {
    if (gate.settings().redact === false || buf.length > 4 * 1024 * 1024 || buf.subarray(0, 8000).includes(0)) return buf;
    const text = buf.toString("utf8");
    const out = redact(text);
    return out === text ? buf : Buffer.from(out);
  };
  const byteRange = (header, size) => {
    const m = /^bytes=(\d*)-(\d*)$/.exec(header || "");
    if (!m || (!m[1] && !m[2])) return null;
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    return start <= end && start < size ? { start, end } : "unsatisfiable";
  };
  // One file in a peeked folder: { status, type?, headers, data (base64) }, a piece at a time for what plays.
  reads["read.peek"] = async ({ root, path: rel0, via = "", range = null }) => {
    const p = peeks.get(`${via}|${root}`);
    if (!p || p.until < Date.now()) return no(404, "This link has run out. Open the file again.");
    const rel = path.normalize(String(rel0 || ""));
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || rel.split(path.sep).some((part) => part.startsWith(".")) || secretFileRefusal(rel)) return no(404, "Not found");
    if (p.open) {
      const posix = rel.split(path.sep).join("/");
      if (p.streams && playsAs(rel) && p.d?.files?.stream) return streamed(() => (p.via.startsWith("ws:") ? p.d.workspace.stream(p.via.slice(3), path.posix.join(p.root, posix), { range }) : p.d.files.stream(state.sessions[p.via], path.posix.join(p.root, posix), { range })));
      const g = await p.open(path.posix.join(p.root, posix)).catch(() => null);
      const buf = g?.bytes || (typeof g?.text === "string" ? Buffer.from(g.text) : null);
      if (!buf) return no(404, "Not found");
      return { status: 200, headers: {}, data: cleanBytes(buf).toString("base64") };
    }
    // And what it is once links are followed: a link with an ordinary name to a secret file isn't served either.
    const full = realOr(path.join(p.root, rel));
    if (!full || !inside(full, p.root) || (p.only && !p.only.has(full)) || secretFileRefusal(full) || !fs.statSync(full).isFile()) return no(404, "Not found");
    const size = fs.statSync(full).size;
    // Only what plays comes a piece at a time. Any other file is sent whole and redacted, whatever range is asked:
    // a piece of it would go up as it is, secrets and all.
    const media = playsAs(full);
    const r = media ? byteRange(range, size) : null;
    if (r === "unsatisfiable") return { status: 416, headers: { "content-range": `bytes */${size}` }, data: "" };
    const want = r || (media && size > PEEK_PIECE ? { start: 0, end: PEEK_PIECE - 1 } : { start: 0, end: size - 1 });
    const end = Math.min(want.end, want.start + PEEK_PIECE - 1, size - 1);
    const buf = Buffer.alloc(Math.max(0, end - want.start + 1));
    const fd = fs.openSync(full, "r");
    fs.readSync(fd, buf, 0, buf.length, want.start);
    fs.closeSync(fd);
    if (!media) return { status: 200, headers: {}, data: cleanBytes(buf).toString("base64") };
    const partial = !!r || end < size - 1;
    return { status: partial ? 206 : 200, headers: { "accept-ranges": "bytes", ...(partial ? { "content-range": `bytes ${want.start}-${end}/${size}` } : {}) }, data: buf.toString("base64") };
  };
  // What a driver hands over a piece at a time, as one piece: { status, type, headers, data }.
  // A piece of a file as it goes up to the page: its status, type and headers, and its bytes (base64); or why not.
  interface Streamed {
    status: number;
    type?: string | null;
    headers?: Record<string, string>;
    data?: string;
    error?: string;
  }
  async function streamed(open: () => Promise<Response>): Promise<Streamed> {
    let up;
    try {
      up = await open();
    } catch (e) {
      return no(e.status || 502, e.message);
    }
    const headers: Record<string, string> = {};
    for (const h of ["content-range", "accept-ranges", "content-length"]) if (up.headers.get(h)) headers[h] = up.headers.get(h);
    const buf = Buffer.from(await up.arrayBuffer());
    return { status: up.status, type: up.headers.get("content-type"), headers, data: buf.toString("base64") };
  }

  /* ---------- what a session changed ---------- */

  // Whether another session worked in the same folder between two times. Then what a command changed while it
  // ran may have been the other one's, so only what it names counts.
  // The sessions there are found once for all of a thread's edits, which asks this of each.
  function crowding(s: Session): (from: string, to: string) => boolean {
    const dir = s.root || s.cwd;
    let there: Session[] | null = null;
    return (from, to) => !!dir && (there ||= Object.values(state.sessions).filter((o) => o.id !== s.id && (o.root || o.cwd) === dir)).some((o) => o.started <= to && (!o.ended || o.ended >= from));
  }

  // A post's edits and commits, as its runtime read them; for a Codex Cloud task, its diff.
  async function editsOf(s: Session) {
    if (s.cloud === "codex") {
      const diff = await cloud.codexDiff(s.session_id);
      return { cloud: parseUnified(diff), edits: [], commits: [], turn: 0 };
    }
    if (s.cloud) return null;
    const rt = rtOf(s);
    const d = await rt?.read(s.id).catch(() => null);
    if (!d) return null;
    const crowded = crowding(s);
    const edits = (d.edits || []).filter((e) => e.kind !== "command" || e.claimed || !crowded(e.from || e.at, e.at));
    return { edits, commits: d.commits || [], turn: d.turn || 0, disk: !!rt?.info.caps.localFiles };
  }

  // The files a scope of a post changed: "all", a turn ("3"), or a step ("s:<id>").
  // A file that holds secrets (.env, a key, a login) is listed, and that it changed, but never its lines: a read of
  // it is refused (secretFileRefusal), and its diff would carry the same to the server.
  const keptSecret = (f) => {
    const why = secretFile(f.abs || f.path);
    return why ? { ...f, hunks: [], nodiff: true, secret: why } : f;
  };
  const matchOf = (scope: string) => (scope === "all" ? () => true : scope.startsWith("s:") ? (e) => e.step === scope.slice(2) : (e) => e.turn === Number(scope));
  function scoped(s: Session, ed, scope) {
    if (ed.cloud) return ed.cloud.map((f) => ({ path: f.path, kind: f.kind === "rename" ? "edit" : f.kind, ...sizeOf(f.hunks), edits: 1, exact: true, by: "edit", ...(f.binary ? { nodiff: true } : {}), hunks: f.hunks })).map(keptSecret);
    return changes.changes(s.id, ed.edits, s, scope, matchOf(scope), ed.disk).map(keptSecret);
  }
  const scopeOf = (q, fallback = "all") => {
    const v = String(q.get("turn") || q.get("scope") || fallback);
    return v === "all" || v === "auto" || /^\d+$/.test(v) ? v : fallback;
  };
  const withoutHunks = ({ hunks, abs, ...f }) => f;
  const withHunks = ({ abs, hunks, ...f }) => ({ ...f, ...capped(hunks) });

  // The commits a session made in the scope: ones a commit command's output named, or made while it ran.
  const commitCache = new Map(); // cwd -> { at, since, list }
  async function commitsOf(s: Session, ed, scope) {
    const runs = ed.commits.filter((c) => scope === "all" || (scope.startsWith("s:") ? c.step === scope.slice(2) : c.turn === Number(scope)));
    if (!runs.length || !s.cwd) return [];
    const since = new Date(Date.parse(runs[0].from) - 60e3).toISOString();
    let c = commitCache.get(s.cwd);
    if (!c || Date.now() - c.at > 5000 || c.since > since) {
      c = { at: Date.now(), since, list: await commitsSince(s.cwd, since) };
      commitCache.set(s.cwd, c);
    }
    const mine = c.list.filter((x) => runs.some((r) => (r.sha && x.sha.startsWith(r.sha)) || (x.at >= Date.parse(r.from) - 2000 && x.at <= Date.parse(r.to) + 2000)));
    return mine.map((x) => ({ sha: x.sha, short: x.sha.slice(0, 7), subject: x.subject, at: new Date(x.at).toISOString(), files: x.files, add: x.add, del: x.del }));
  }
  // What a post changed: its files with their sizes, totals, and its commits. `scope`: a turn ("3"), `all` for
  // the whole session, `auto` (the default) for the turn it's on while it has one that changed something.
  reads["read.changes"] = async ({ post, scope: asked = "auto" }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const ed = await editsOf(s).catch(() => null);
    if (!ed) return { scope: "all", latest: 0, turns: 0, files: [], totals: { files: 0, add: 0, del: 0 }, commits: [] };
    const latest = ed.turn;
    const turns = new Set(ed.edits.map((e) => e.turn)).size;
    const latestHas = totals(scoped(s, ed, String(latest))).files > 0;
    let scope = /^(all|auto|\d+)$/.test(asked) ? asked : "auto";
    if (scope === "auto") scope = s.state !== "done" && latestHas && turns > 1 ? String(latest) : "all";
    const files = scoped(s, ed, scope);
    return { scope, latest, latest_has: latestHas, turns, files: files.map(withoutHunks), totals: totals(files), commits: await commitsOf(s, ed, scope).catch(() => []) };
  };
  reads["read.change_file"] = async ({ post, path: file, scope = "all" }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const ed = await editsOf(s).catch(() => null);
    const f = ed && scoped(s, ed, /^(all|\d+)$/.test(scope) ? scope : "all").find((x) => x.path === file);
    return f ? withHunks(f) : no(404, "It didn't change that file.");
  };
  // What one step changed: an edit's file, a command's files, or what a subagent changed.
  reads["read.step_diff"] = async ({ post, step }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const ed = await editsOf(s).catch(() => null);
    return { files: ed && !ed.cloud ? scoped(s, ed, `s:${step}`).map(withHunks) : [] };
  };
  // One of the session's commits, with its change.
  reads["read.commit"] = async ({ post, sha }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const ed = await editsOf(s).catch(() => null);
    const c = ed && !ed.cloud && /^[0-9a-f]{7,40}$/.test(sha) ? (await commitsOf(s, ed, "all")).find((x) => x.sha.startsWith(sha)) : null;
    if (!c) return no(404, "It didn't make that commit.");
    let text;
    try {
      text = await showCommit(s.cwd, c.sha);
    } catch (e) {
      return no(500, `Couldn't read the commit: ${e.message}`);
    }
    const files = parseUnified(text).map((f) => keptSecret({ path: f.path, kind: f.kind === "rename" ? "edit" : f.kind, ...sizeOf(f.hunks), ...(f.binary ? { nodiff: true } : {}), ...capped(f.hunks) }));
    return { ...c, files };
  };
  reads["read.cloud_diff"] = async ({ post }) => {
    const s = state.sessions[post];
    if (!s || s.cloud !== "codex") return no(404, "No such Codex Cloud task");
    return { diff: await cloud.codexDiff(s.session_id) };
  };

  // When a turn ends having changed files, the post says so: "Changed 3 files, +40 −8". Once per turn, after the
  // transcript (followed once a second) has caught up.
  async function reportTurn(post: string) {
    const s = state.sessions[post];
    if (!s || s.cloud) return;
    const ed = await editsOf(s).catch(() => null);
    if (!ed?.edits.length) return;
    const scope = String(ed.turn);
    const mine = ed.edits.filter((e) => e.turn === ed.turn);
    const files = scoped(s, ed, scope).filter((f) => !f.elsewhere);
    if (!files.length || !mine.length) return;
    const last = `${mine.at(-1).at}:${mine.at(-1).path}`;
    if ((state.sessions[post]?.updates || []).some((u) => u.changes?.last === last)) return;
    const t = totals(files);
    const what = files.length === 1 ? files[0].path : `${files.length} files`;
    const reach = await reachIn(s.cwd, files).catch((e) => (log(`couldn't work out how far ${s.label || post}'s change reaches: ${e.message}`), null));
    const tiles = [...files].sort((a, b) => (b.add || 0) + (b.del || 0) - ((a.add || 0) + (a.del || 0))).slice(0, 16).map((f) => ({ path: String(f.path).slice(0, 200), add: f.add || 0, del: f.del || 0 }));
    commit({ t: "session.update", post, text: `Changed ${what}${sizeText(t)}`, changes: { turn: ed.turn, ...t, last, tiles, ...(reach ? { reach } : {}) } });
  }
  // git in a folder, for reach.ts: its output, "" when it found nothing (git grep's exit code 1).
  const gitOut = (cwd: string) => (args) =>
    new Promise((resolve, reject) => runAside("git", ["-C", cwd, ...args], { timeout: 15000, maxBuffer: 64 << 20 }, (err, out) => (err && err.code !== 1 ? reject(err) : resolve(out || ""))));
  async function reachIn(cwd: string, files) {
    if (!cwd || !files.some((f) => f.abs) || !inRepo(cwd)) return null;
    const root = String(await gitOut(cwd)(["rev-parse", "--show-toplevel"])).trim();
    // Its files as the repo has them, through symlinks (/var is /private/var on a Mac).
    const real = (p) => {
      try {
        return fs.realpathSync(p);
      } catch {
        return p;
      }
    };
    return root ? reachOf({ files: files.map((f) => ({ ...f, abs: f.abs && real(f.abs) })), root: real(root), git: gitOut(root) }) : null;
  }

  /* ---------- a post's work, up to the server (work.ts) ---------- */

  // Bytes kept on the server, by their sha256: the sha, or null when the server can't be reached now. Each of your hubs
  // gets them from its uplink, before the ops that name them (uplink.ts, sendBytes; design/hubs-and-spokes.md). Another
  // linked page (none signed as hubs yet) gets them too, without waiting on it: one that's off reads them from here
  // once it's back and someone opens them, as long as this machine is there.
  async function blobPut(buf: Bytes, type?: string) {
    for (const u of peerUplinks()) if (u !== uplink && u.blobPut && u.status?.().bytes_whole === undefined) u.blobPut(buf, type).catch((e) => log(`couldn't send a file's bytes to ${u.status?.().peer || "a linked page"}: ${e.message}`));
    if (!uplink?.blobPut) return null;
    try {
      return await uplink.blobPut(buf, type);
    } catch (e) {
      log(`couldn't send a file's bytes to the server: ${e.message}`);
      return null;
    }
  }
  // Files a month old that its server has go from here (file-keep.ts): a minute after it connects, and every few
  // hours after that.
  const fileKeep = createFileKeep({
    store, blobPut, hubsHave, everyPageKeepsBytes, log,
    // A step's, and its run's own: those can be the same copy (runThreads).
    handed({ post }) {
      const s = state.sessions[post];
      return !!s?.pipeline || inRun(state, s);
    },
  });
  // A linked page that isn't a hub (no hubs signed yet) gets threads without their files' bytes, and asks this machine.
  function everyPageKeepsBytes() {
    return peerUplinks().every((u) => u === uplink || u.status?.().bytes_whole !== undefined);
  }
  // Whether every hub this machine sends bytes to has a file's: it took the ops about it (which go only after their
  // bytes), and every file this machine had when it last connected. One that's off, or behind, keeps the copy here.
  function hubsHave(f: { id: string }) {
    const held = store.held();
    for (const u of peerUplinks()) {
      const st = (u as { status?: () => { peer?: string; bytes_whole?: boolean } }).status?.();
      if (!st || st.bytes_whole === undefined) continue; // not a hub that gets bytes
      if (!st.bytes_whole || !(st.peer in held) || store.tables.fileOpAfter(held[st.peer], f.id)) return false;
    }
    return true;
  }
  // A file kept here going up to its server after it shows on its thread (a big one), and its file.blob once it has it.
  // One that can't go now goes with file-keep's next sweep.
  const INLINE_UP = 8 * 1024 * 1024;
  function sendUp(fid: string, stored: string, size: number) {
    if (size > BLOB_MAX) return;
    void (async () => {
      const sha = await blobPut({ path: store.files.path(stored), size });
      if (sha && fileOf(state, fid) && !fileOf(state, fid).blob) commit({ t: "file.blob", fid, blob: sha, size });
    })().catch((e) => log(`couldn't send a file's bytes to the server: ${e.message}`));
  }
  // The bytes of a thread's file or a picture, by their sha256, for a hub that lacks them: the file here, or from its own
  // page once the copy here went. null: neither has them. It throws when its page can't be reached now.
  async function bytesOf(sha: string): Promise<Bytes | null> {
    const f = store.whole("files").find((x) => x?.blob === sha && x.stored);
    if (f) {
      const p = store.files.path(f.stored);
      const st = fs.statSync(p, { throwIfNoEntry: false });
      if (st?.isFile()) return st.size > INLINE_UP ? { path: p, size: st.size } : fs.readFileSync(p);
    }
    if (!uplink?.blob) return null;
    try {
      return await uplink.blob({ id: sha, name: sha });
    } catch (e) {
      if (e.status === 404 || e.status === 410) return null;
      throw e;
    }
  }
  let fileSweeps = null;
  function sweepFiles(ms = 60e3) {
    const go = () => fileKeep.sweep().catch((e) => log(`files: ${e.message}`));
    setTimeout(go, ms).unref?.();
    fileSweeps ||= setInterval(go, 6 * 3600e3);
    fileSweeps.unref?.();
  }
  // What a post changed, by scope: everything, each turn that changed something, and each step that did.
  async function changesOf(s: Session) {
    const ed = await editsOf(s);
    if (!ed) return null;
    if (ed.cloud) {
      const files = scoped(s, ed, "all");
      return { scopes: { all: { files: files.map(withHunks), totals: totals(files), commits: [] } }, meta: { latest: 0, latest_has: false, turns: 0 } };
    }
    const scopes = {};
    const turnsWith = [...new Set(ed.edits.map((e) => e.turn))];
    const whole = ["all", ...turnsWith.map(String)];
    const steps = [...new Set(ed.edits.map((e) => e.step).filter(Boolean))].map((id) => `s:${id}`);
    const latest = ed.turn;
    // All of them at once, so each file is gone through once.
    const found = changes.changesIn(s.id, ed.edits, s, new Map([...whole, ...steps, String(latest)].map((scope) => [scope, matchOf(scope)])), ed.disk);
    const filesOf = (scope: string) => found.get(scope).map(keptSecret);
    for (const scope of whole) {
      const files = filesOf(scope);
      scopes[scope] = { files: files.map(withHunks), totals: totals(files), commits: await commitsOf(s, ed, scope).catch(() => []) };
    }
    for (const scope of steps) scopes[scope] = { files: filesOf(scope).map(withHunks) };
    return { scopes, meta: { latest, latest_has: totals(filesOf(String(latest))).files > 0, turns: turnsWith.length } };
  }
  const work = createWork({
    store,
    historyFrom,
    stepsOf: threadSteps,
    imagesOf: async (s, step) => {
      const rt = rtOf(s);
      return rt?.files?.images ? await rt.files.images(s, step) : [];
    },
    changesOf,
    spentInLogs: async (s) => (await rtOf(s)?.spentInLogs?.(s)) || null,
    blobPut: async (buf, type) => {
      const sha = await blobPut(buf, type);
      if (!sha) throw new Error("the server can't be reached");
      return sha;
    },
    log,
  });

  /* ---------- commands: what the person did on the page ---------- */

  // Files you sent with a message or a start: kept on the server, fetched here into this machine's files folder,
  // and named to the agent by their path here. Each keeps its upload's id. -> [file id]
  // A file kept on its server, by its id and its bytes' sha256.
  interface FileRef {
    id: string;
    name: string;
    sha?: string | null;
    size?: number;
  }
  // `from`: the page the command that sent them came from (a linked machine's, over iroh), which keeps them; else this
  // machine's own server.
  async function fetchFiles(list: FileRef[] = [], post: string | null = null, more: { pending?: boolean; silent?: boolean } = { pending: true }, from: { peer?: string } = {}) {
    const ids = [];
    for (const ref of list) {
      if (!fileOf(state, ref.id)) {
        const name = safeName(ref.name);
        // Into a file as it comes, then moved in: a video of gigabytes is never in memory, and is there whole or not at all.
        const tmp = store.files.incoming();
        try {
          await fetchesFrom(from).blobInto(ref, tmp);
          const size = fs.statSync(tmp).size;
          const stored = storedName(name);
          store.files.takeIn(tmp, stored);
          commit({ t: "file.add", fid: ref.id, post, from: "human", name, title: name, size, stored, blob: ref.sha || null, ...more });
        } finally {
          fs.rmSync(tmp, { force: true });
        }
      }
      ids.push(ref.id);
    }
    return ids;
  }
  const fetchBlob = async (ref, from: { peer?: string } = {}) => fetchesFrom(from).blob(ref);
  function fetchesFrom(from: { peer?: string }) {
    const there = from.peer ? peerUplinkOf(from.peer) : null;
    if (from.peer && !there?.blob) throw Object.assign(new Error(`this machine can't fetch files from ${from.peer}'s page now`), { status: 502 });
    const u = there || uplink;
    if (!u?.blob) throw Object.assign(new Error("this machine can't fetch files from its server"), { status: 502 });
    return u;
  }

  // A message from you, with any files you attached. On an ended post, it resumes the conversation; while that
  // session is still starting, more messages wait for it.
  // `routine`: a routine's run, sent to its thread (from the server's scheduler, routines.ts).
  // `poll`: what it's told of a poll (polls.ts), which goes into a turn that's running at its next step.
  // `queue`: while its turn runs, it waits in the post's queue for the turn to end (releaseNext), setting nothing
  // aside; once it's done, it goes now ({ went: true }).
  // `command`: a slash command's name, when that's what you wrote (`text` is the command as typed), for a thread that
  // runs them from here; elsewhere it goes as words.
  // `own`: of `text`, what you wrote, when that isn't all of it (a message's `own`).
  commands["post.deliver"] = async (args, c = null, from = {}, pending?: { mid: string; valid: () => boolean }) => {
    // `goal`: news for its goal, from this machine (cli/goals.ts). `same`: a `/goal` that's the goal it has, in other words.
    const { post, text = "", files: refs = [], bare = false, note = null, routine = null, ping = null, hook = null, poll = null, goal = false, queue = false, own = undefined, same = false } = args;
    let { command = null } = args;
    let s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    // A pipeline's run has nobody to write to but the agent whose step it is.
    if (s.pipeline) {
      const at = runThreads.at(post);
      if (!at) return no(409, "No step is at work.");
      if (!at.to) return no(409, `${at.step} is still starting. Send again in a moment.`);
      const sent = await commands["post.deliver"]({ ...args, post: at.to, command: null }, c, from, pending);
      if (!sent?.error && text && !ping && !hook && !poll) commit({ t: "message.add", post, ext: uuidv7(), from: "human", via: "dash", text });
      return sent;
    }
    // Taken over by a fallback, it hears nothing its person writes: that one does, as words.
    if (!ping && !poll && !goal) {
      const to = await fallbacks.target(post);
      if (to === "starting") return no(409, "The fallback is still starting. Send again in a moment.");
      if (to) return commands["post.deliver"]({ ...args, post: to, command: null }, c, from, pending);
      if (!hook) fallbacks.written(post);
    }
    s = state.sessions[post];
    // One whose process is gone without saying so has ended: your message resumes it, as it would an ended one.
    if (await processGone(s)) {
      commit({ t: "session.gone", post, reason: "Ended" });
      s = state.sessions[post];
      if (!s) return no(404, "No such thread");
    }
    // One still working, to agentbook, that Claude Code has idle at its prompt: that turn's end never came (turnLost).
    if (await turnLost(s)) s = state.sessions[post];
    const typed = !!command && text.startsWith(`/${command}`) && /^(\s|$)/.test(text.slice(command.length + 1));
    if (command && (!typed || (await commandsReady(s)) !== true || refs.length)) command = null;
    if (s.cloud === "codex") return no(409, "Codex Cloud takes replies on its own page.");
    // A file on its own, sent to the post: it reaches the session as a file, and shows on the post as yours.
    if (bare) {
      if (s.state === "done") return no(409, "This thread has ended.");
      setAside(post);
      const [fid] = await fetchFiles(refs.slice(0, 1), post, {}, from);
      if (fid) commit({ t: "message.add", post, from: "human", via: "dash", text: "", file_id: fid });
      return { fid };
    }
    const blocked = rtOf(s)?.blocked(s);
    if (blocked) return no(409, blocked);
    const files = await fetchFiles(refs, post, undefined, from);
    if (!text && !files.length) return no(400, "Write something, or attach a file.");
    // A goal typed to it is on its thread before its agent has it.
    if (command === "goal" && rtOf(s)?.goals) {
      const done = await goals.typed(post, text, { same });
      if (done) return done;
    }
    // An ended thread its runtime resumes (Claude Code's) resumes with your message. Another picks it up by itself.
    if (s.state === "done" && rtOf(s)?.resume && !resuming(s)) return resume(s, text, files, command ? null : note, routine, command, ping, hook, poll, own, goal);
    // A command waits for the turn to end whichever way it was sent, where its runtime's never go into a turn that's
    // running (Claude Code's and Codex's; OpenClaw queues one itself).
    const between = command && rtOf(s)?.info.caps.commands === "wait";
    const waits = ((queue || between) && s.busy && !s.cloud) || (queue && goingNow(s, goal));
    if (!routine && !ping && !hook && !poll && !goal && !waits) setAside(post, { asks: !command });
    // Queued while its agent waits in ab_ask for your answer: the wait ends now, with word that you replied instead, so
    // its turn can end and your reply go in, rather than after the wait runs out.
    if (waits && !routine && !ping && !hook && !poll && !goal && !command) for (const q of state.questions) if (q.post === post && asking(q) && mcp.awaited(q.id)) commit({ t: "question.answer", qid: q.id, value: null, by: "comment" });
    // `note`: what the pages and widgets it names showed, which its agent gets with it (the thread keeps what you wrote).
    // A pipeline may have stopped while delivery was waiting. Only the internal caller can supply the ticket.
    if (pending && !pending.valid()) return no(409, "The pipeline stopped before delivery.");
    commit({ t: "message.add", post, ...(pending ? { mid: pending.mid } : {}), from: "human", via: ping ? "ping" : hook ? "hook" : poll ? "poll" : goal ? "goal" : "dash", text, files, ...(goal ? { goal: true } : {}), ...(note && !command && !ping && !hook && !poll ? { note } : {}), ...(routine ? { routine } : {}), ...(ping ? { ping } : {}), ...wakeFields(hook), ...(poll ? { poll } : {}), ...(waits ? { queue: true } : {}), ...(command ? { command } : {}), ...(typeof own === "string" ? { own } : {}) });
    if (command === "goal") void tellLead(post);
    if (waits) return { held: true };
    if (queue) return { went: true };
    // One idle with nothing to take it gets it as its runtime reaches it (Claude Code's in a terminal: a nudge).
    return (await rtOf(s)?.reach?.(s)) || {};
  };
  // A goal given to a thread that's there has it lead (shared/goals.ts). A Claude Code session starts again to take one,
  // and is told so as it does (contextFor); any other gets it as a note, which the goal's first round takes in.
  // (One whose rounds agentbook runs has that with the goal: goalFacts.)
  async function tellLead(post: string) {
    const rt = rtOf(state.sessions[post]);
    if (rt?.id === "claude-code" || rt?.goals?.tells) return;
    const text = await leadNote(post);
    if (text) commit({ t: "event.deliver", post, event: { type: "note", text } });
  }
  async function leadNote(post: string): Promise<string | null> {
    if (!leads(state.sessions[post])) return null;
    const r = await ask("POST", "/goal/where", { post }).catch((): null => null);
    const s = state.sessions[post];
    return leads(s) ? `agentbook: ${leadFacts(personNamed(), s.goal, { where: r?.where || null, asks: !s.admin, all: runsAll(s) })}` : null;
  }
  // What you sent on the side: a side thread, a new Claude Code session that goes on from this
  // thread's conversation so far with what you wrote, in the background, in the same folder, while this thread goes on
  // as it was (busy, idle or ended) and never hears of it. This thread shows what you sent, with the side thread's
  // launch; the side thread is started from it (started_from) and its own from what you wrote (side_at).
  // `model`, `effort`, `mode`: picked for the side thread, which else runs on what this thread does.
  commands["post.side"] = async ({ post, text = "", files: refs = [], note = null, own = undefined, model: askedModel, effort: askedEffort, mode: askedMode }, _c = null, from = {}) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    // Its runtime forks it: Codex's through thread/fork, Claude Code's from its saved conversation.
    const rt = s.cloud ? null : rtOf(s);
    if (!rt?.fork || !rt.info.caps.side || !s.session_id || state.agents[s.agent]?.kind !== rt.id) return no(409, "Only a Claude Code or Codex thread on this machine can go on in a side thread.");
    const refused = rt.fork.refuse?.(s);
    if (refused) return no(409, refused);
    if (!String(text).trim()) return no(400, "Write what the side thread should do.");
    const model = modelName(askedModel) || undefined;
    if (askedModel && !model) return no(400, "Not a model name.");
    const effort = askedEffort ? String(askedEffort).trim() : undefined;
    if (effort && !/^[a-z]+$/.test(effort)) return no(400, "Not an effort level.");
    const modePick = askedMode ? rt.info.caps.modes.find((x) => x === askedMode) : undefined;
    if (askedMode && !modePick) return no(400, `${rt.info.name} has no such mode.`);
    const mode = modePick || s.mode;
    const files = await fetchFiles(refs, null, undefined, from);
    const lid = launchId();
    const cwd = resumeDir(s);
    commit({ t: "launch.add", lid, agent: s.agent, root: s.root || cwd, ...(cwd !== (s.root || cwd) ? { cwd } : {}), prompt: text, files, named: true, side_of: post, ...(typeof own === "string" ? { own } : {}), ...(s.visibility ? { visibility: s.visibility } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(mode ? { mode } : {}) });
    commit({ t: "message.add", post, from: "human", via: "side", text, launch: lid, ...(typeof own === "string" ? { own } : {}) });
    try {
      const prompt = withFiles([text, note].filter(Boolean).join("\n\n"), files);
      const r = await rt.fork.side({ id: s.session_id, cwd, prompt, ...(note ? { shown: withFiles(text, files) } : {}), lid, dirs: extraDirs(s), ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(s.mode ? { mode: s.mode } : {}), ...(modePick ? { modePick } : {}) });
      commit({ t: "launch.started", lid, session: r.id });
      log(`${s.label}: started a side thread (${r.id})`);
      return { lid };
    } catch (e) {
      commit({ t: "launch.fail", lid, error: e.message, note });
      return no(500, e.message, { lid });
    }
  };
  const failedMessage = (post: string, mid) => conversationOf(state, post).find((m) => m.id === mid && m.from === "human");
  commands["post.resend"] = async ({ post, mid }) => {
    const s = state.sessions[post];
    const m = s && failedMessage(post, mid);
    if (!m) return no(404, "No such message");
    if (!m.failed) return no(409, "It was delivered.");
    // An ended thread its runtime resumes only takes a message by resuming, with one written to it.
    if (s.state === "done" && rtOf(s)?.resume) return no(409, "This thread has ended. Write to it again to resume it.");
    commit({ t: "message.retry", post, mid });
    return {};
  };
  commands["post.discard"] = async ({ post, mid }) => {
    const m = failedMessage(post, mid);
    if (!m) return no(404, "No such message");
    if (!m.failed) return no(409, "It was delivered, so it stays.");
    commit({ t: "message.drop", post, mids: [mid] });
    return {};
  };
  // Retry, on a thread an API error cut off: picked up now rather than at its next try, whatever the error (a usage
  // limit that has reset, one tried MAX_PICKUPS times already). The tries it has left by itself stay as they were.
  // Not while Claude's API doesn't answer from here: it would be cut off the same way.
  commands["post.pickup"] = async ({ post }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    // Going again already, or about to (a message of yours wakes it).
    if (!s.failed || s.busy || waking.has(post) || starting(s) || store.pending(post).some((o) => o.event.type !== "permission")) return {};
    if (!claude.info(s.session_id)) await claude.refresh().catch(() => {});
    if (!resumable(s)) return no(409, s.asleep || claude.background(s.session_id) ? "agentbook can't pick this one up. Write to it to pick it up." : "It's in a terminal. Write to it there to pick it up.");
    if (sleeping.has(post)) return no(409, "It's being put to sleep. Try again in a moment.");
    const c = cut.get(post) || { step: 0, pickups: 0 };
    if (!(await apiAnswers())) return no(503, `Claude's API still doesn't answer from ${MACHINE}. ${c.timer ? "agentbook keeps trying by itself." : "Try again once it does."}`);
    if (waking.has(post)) return {}; // its next try picked it up meanwhile
    clearTimeout(c.timer);
    Object.assign(c, { timer: null, at: null });
    cut.set(post, c);
    try {
      await carryOn(s, c, `agentbook: an API error cut your last turn off (${s.failed.text || s.failed.error}). Your thread's Retry was pressed on agentbook, so carry on where you left off.`);
      return {};
    } catch (e) {
      if (pickable(s)) cutOff(post, false);
      else dropCut(post);
      return no(500, `It couldn't be picked up: ${e.message}`);
    }
  };
  // Continue (with a fallback) and Switch back, on a thread its agent can't go on with; and who an agent's fallbacks are.
  commands["post.fallback"] = async ({ post, do: what, lid }) => (what === "back" ? fallbacks.back(post) : fallbacks.go(post, lid));
  commands["agent.fallbacks"] = async ({ agent, list, auto }) => {
    if (!state.agents[agent]) return no(404, "No such agent");
    const picks = fallbacksFrom(list);
    if ("error" in picks) return no(400, picks.error);
    if (picks.some((p) => !state.agents[p.agent])) return no(404, `That agent isn't on ${MACHINE}.`);
    const cant = picks.find((p) => !capsOf(state.agents[p.agent].kind).guests);
    if (cant) return no(400, `${state.agents[cant.agent].name} can't take over a thread.`);
    commit({ t: "agent.fallbacks", agent, list: picks, auto });
    return {};
  };
  // Claude Code signed in again, from a thread's Login expired card: its link to sign in to claude.ai with ("start"),
  // then the code claude.ai showed you ("code"), which picks up the threads an expired login cut off.
  commands["claude.login"] = async ({ step, code, agent }) => {
    if (agent && state.agents[agent]?.kind !== "claude-code") return no(404, "No such Claude Code agent.");
    const signin = signinFor(agent);
    return step === "code" ? signin.code(code) : signin.start();
  };
  // Its queue: one sent now or dropped (Edit puts it back in your box, Remove), or all of it paused, going again,
  // or cleared.
  commands["post.queue"] = async ({ post, op, mid = null }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const queue = queueOf(post);
    if (op === "pause") {
      if (queue.length && s.queue_paused !== "you") commit({ t: "session.paused", post, paused: "you" });
      return {};
    }
    if (op === "resume") {
      if (s.queue_paused) commit({ t: "session.paused", post, paused: null });
      return {};
    }
    if (op === "clear") {
      if (queue.length) commit({ t: "message.drop", post, mids: queue.map((m) => m.id) });
      return {};
    }
    const m = queue.find((x) => x.id === mid);
    if (!m) return no(409, "It isn't queued any more: it went in already.");
    if (op === "drop") {
      commit({ t: "message.drop", post, mids: [m.id] });
      return {};
    }
    return sendQueued(s, m);
  };
  // Something to tell a post that isn't a message: the answer to a question the server asked on it (a routine's OK).
  commands["post.notify"] = async ({ post, event }) => {
    if (!state.sessions[post]) return no(404, "No such thread");
    commit({ t: "event.deliver", post, event });
    return {};
  };
  // The passkeys this machine is to take signed commands from, as its person turns signing on for it (its gate let
  // them in only while it keeps none), and a change of them, signed by one it keeps (its gate checked it).
  commands["keys.pin"] = async ({ pin }) => {
    let keys;
    try {
      keys = pinOf(pin);
    } catch (e) {
      return no(400, e.message);
    }
    gate.importKeys(keys);
    await keysSaid();
    return { pinned: keys.keys.length };
  };
  commands["keys.change"] = async ({ change }, _c, from: Partial<From> = {}) => {
    // From another page of its person's: a change of that page's keys it takes, as its gate checked it.
    if (from.peer) {
      const r = gate.changeSite(from, change);
      await keysSaid();
      return r;
    }
    const r = gate.applyKeysChange(change);
    await keysSaid();
    // A shared machine's helper goes by its owner's passkeys too: it takes the same signed change, and checks it itself.
    if (SEAT && sharesHere(SEAT.name)) askHelper({ kind: "keys.change", change }, { waitMs: 8000 }).then((h) => h.error && log(`keys: the seats helper didn't take the change: ${h.error}`), () => {});
    return r;
  };
  // Another page of its person's whose signatures it takes, as its gate checked it, or one it stops taking.
  commands["keys.vouch"] = async ({ vouch, drop, forget }, _c, from: Partial<From> = {}) => {
    if (!vouch && !drop && !forget) return no(400, "Say which page to take signatures from, or to stop.");
    const r = forget ? gate.forget(from, forget) : drop ? gate.unvouch(drop) : gate.vouch(vouch);
    await keysSaid();
    return r;
  };
  // From a page of its person's, which this machine takes nothing signed on as far as that page knows: take your passkeys
  // there from it now, or its addresses anew (page-keys.ts).
  commands["keys.fetch"] = async (_a, _c, from: Partial<From> = {}) => {
    if (!from.peer || !takeKeys) return no(409, "Only a page linked to this machine asks it to take your passkeys there.");
    return takeKeys(from.peer, { again: true });
  };
  // The keys it keeps now reach the server before its answer does, so the page shows them as it hears back: its own
  // server's, and every linked page's, which goes by them to say which machines a change of its passkeys goes to.
  let keyChanges = 0;
  let hubsWaiting: { list: HubList; from: Partial<From> } | null = null;
  async function keysSaid() {
    keyChanges++;
    pageChanged();
    await Promise.all([uplink, ...peerUplinks()].map((u) => u?.flush()));
    void hubsAgain();
  }
  /* ---------- your hubs: the machines this one sends its threads to (design/hubs-and-spokes.md) ---------- */

  // A list of hubs its gate checked: this machine sends to those from now on (plugin/cli/main.ts, keepPeers), and its
  // page hears so with its gate's summary.
  commands["mesh.hubs"] = async ({ list }) => {
    const h = gate.applyHubs(list as HubList);
    meshChanged.emit("changed");
    await keysSaid();
    return { hubs: h.machines, at: h.at };
  };
  // For a machine that keeps no list of hubs yet (new since there were hubs), your passkeys on the linked page the
  // list was signed on, as that page says them now, to check it by: only for that, and never kept (gate.ts, check). Not
  // those of a page it took before: what it keeps of that one counts. A list signed at localhost can be from any of them.
  async function firstKeysOf(list): Promise<Pinned[]> {
    if (gate.hubs()) return [];
    const origin = signedOrigin(list?.sig);
    if (!origin) return [];
    const rows = store.storage.use(PeerTables).list().filter((r) => (isLocalhost(origin) ? !!r.site : r.site === origin) && !gate.tookBefore({ machine: r.machine, peer: r.name, url: r.site }));
    const pages = await Promise.all(rows.map(readPageKeys));
    return pages.flatMap((p) => ("error" in p ? [] : [{ keys: p.keys, origin: p.origin, rpId: p.rp_id, also: alsoOf(p) }])).filter((p) => p.origin === origin || p.also.some((x) => x.origin === origin));
  }
  // A list of hubs from anywhere but its page's commands (another machine's hello, a page passing it on over iroh): taken
  // as a command would be, through the gate, when it's newer than the one kept. Quietly nothing when it isn't.
  // -> { hubs, at }, null when it's no newer, or { error, status }.
  async function takeHubs(list: HubList | null | undefined, from: Partial<From> = {}) {
    const kept = gate.hubs();
    const at = list?.envelope?.at;
    if (typeof at !== "string" || (kept?.at && !(Date.parse(at) > Date.parse(kept.at)))) return null;
    const now = Date.now();
    const c = { cid: `hubs-${crypto.randomBytes(6).toString("base64url")}`, kind: "mesh.hubs", args: { list }, by: owner?.username || null, at: new Date(now).toISOString(), expires: new Date(now + 600e3).toISOString() };
    const seen = keyChanges;
    const r = await onCommand(c, from);
    if (r && "error" in r && /doesn't keep/.test(String(r.error))) hubsWait(list, from, seen);
    return r;
  }
  // A list signed by a passkey this machine doesn't keep yet: as when it's new to your account, and a machine's answer
  // to its hello hands it the list before your passkeys on the page it was signed on reach it (page-keys.ts). Refused
  // and forgotten, it would send to every page as if there were no hubs until you signed another list. The newest
  // waits, in memory (the next hello hands it on again after a restart), and is checked again each time the keys it
  // keeps change (keysSaid), or at once if they changed while it was checked.
  function hubsWait(list: HubList, from: Partial<From>, seen: number) {
    if (hubsWaiting && !(Date.parse(list.envelope.at) > Date.parse(hubsWaiting.list.envelope.at))) return;
    hubsWaiting = { list, from };
    if (seen !== keyChanges) void hubsAgain();
  }
  async function hubsAgain() {
    const w = hubsWaiting;
    if (!w) return;
    hubsWaiting = null;
    const r = await takeHubs(w.list, w.from);
    if (r && !("error" in r)) log(`mesh: took the list of hubs${w.from.peer ? ` from ${JSON.stringify(w.from.peer)}` : ""} once it kept your passkeys there`);
  }

  // Your answer to one of its questions: an option, words, a file, or skipping it.
  commands["post.answer"] = async ({ post, qid, value = null, skip = false, archived = false, user = null, file = null, mode = null, saved = null, vault: changed = false, answers = null, files: sent = [] }, _c = null, from = {}) => {
    const q = state.questions.find((x) => x.id === qid && x.post === post);
    if (!q) return no(404, "No such question");
    if (!unanswered(q)) return no(409, "Already answered");
    // Its thread was archived: closed unanswered, and its agent hears why, as a skip.
    if (archived) commit({ t: "question.answer", qid, value: null, by: "archived" });
    else if (skip && String(q.key).startsWith(RUN_ASKS)) return no(409, "The run waits for your answer. Stop the run to leave this open.");
    else if (q.fields && String(q.key).startsWith(RUN_ASKS)) return no(409, "Open the flow to submit your choices.");
    else if (skip) commit({ t: "question.answer", qid, value: null, by: "skipped" });
    // A key it asked for: answered only with where it went (the server kept it in the Vault), never with a value.
    else if (q.kind === "secret") {
      if (!saved || saved !== secretName(q.key)) return no(400, "A key goes into your Vault from its card, never into an answer.");
      commit({ t: "question.answer", qid, value: savedAnswer(saved), by: "human", user });
    }
    // A change to their Vault: a yes only from a server that made it (`vault`), so an agent never hears of one that wasn't.
    else if (q.vault) {
      if (value !== KEEP && !(changed && value === q.options[0]?.label)) return no(400, "A change to your Vault is answered on agentbook's page.");
      commit({ t: "question.answer", qid, value, by: "human", user });
    }
    // A form, filled in: checked here too, before its files are fetched. A file's answer is the name of the one sent.
    else if (q.fields && answers) {
      const refs = new Map<number, FileRef>(sent.map((x) => [x.at, x.file]));
      const a = formAnswers(q.fields, q.fields.map((f, at) => (f.kind === "file" ? refs.get(at)?.name : answers[at])));
      if ("error" in a) return no(400, `${q.fields[a.at].label}: ${a.error}`);
      const files: FormFile[] = [];
      for (const [at, f] of q.fields.entries()) {
        const ref = f.kind === "file" && refs.get(at);
        if (!ref) continue;
        const [fid] = await fetchFiles([ref], q.post, { silent: true }, from);
        const got = state.files.find((x) => x.id === fid);
        a.answers[at] = got.name;
        files.push({ at, file_id: fid, file: { name: got.name, size: got.size, path: store.files.path(got.stored) } });
      }
      // Answered on another page of yours while its files came.
      if (q.answered) return no(409, "Already answered");
      commit({ t: "question.answer", qid, value: formText(q.fields, a.answers), answers: a.answers, files, by: "human", user });
    }
    else if (file) {
      const [fid] = await fetchFiles([file], q.post, { silent: true }, from);
      const f = state.files.find((x) => x.id === fid);
      commit({ t: "question.answer", qid, value: f.name, by: "human", file_id: fid, file: { name: f.name, size: f.size, path: store.files.path(f.stored) } });
    } else if (mode && value === "allow" && q.kind === "permission") {
      // Allow + Auto: a runtime whose answer switches the mode too (Claude Code's hook) switches it as it answers; any
      // other, as post.mode does.
      if (!isMode(mode)) return no(400, "That isn't a mode.");
      commit({ t: "question.answer", qid, value, by: "human", user, mode });
      const s = state.sessions[q.post];
      if (s && rtOf(s)?.switches?.withAllow) commit({ t: "session.mode", post: q.post, mode });
      else if (s) return switchMode(s, mode).then((r) => ("error" in r ? { switched: r.error } : {}));
    } else commit({ t: "question.answer", qid, value: str(value, 2000), by: "human", user });
    return {};
  };
  // Another agent of its person's answers for them (ab_answer): a pick or words only, whatever the server says, and as that
  // agent's, never theirs.
  commands["post.agent_answer"] = async ({ post, qid, value, who }) => {
    const q = state.questions.find((x) => x.id === qid && x.post === post);
    if (!q) return no(404, "No such question");
    if (!unanswered(q)) return no(409, "Already answered");
    if (!agentMayAnswer(q)) return no(403, "Only its person answers that question.");
    const a = answerFrom(q, value);
    if ("error" in a) return no(400, a.error);
    commit({ t: "question.answer", qid, value: a.value, by: "agent", user: str(who, 80) || "Another agent" });
    return {};
  };
  // Stop following a thread, or follow it again: from its page, or its own session's
  // ab_keep_off. Its session id is marked too (shared/off.ts), so the session stays off when it's found again after
  // its thread has gone from here. Its session itself keeps going where it is, untouched.
  function setOff(post: string, off: boolean) {
    const s = state.sessions[post];
    for (const sid of new Set([s.session_id, post])) (off ? markOff : unmarkOff)(sid);
    if (!off) for (const [proc, key] of Object.entries(state.procs)) if (key === post) keptOff.delete(proc);
    commit({ t: "session.off", post, off });
    log(`off: ${s.label} ${off ? "is off agentbook" : "is followed again"}`);
  }
  commands["post.off"] = async ({ post, off }) => {
    if (!state.sessions[post]) return no(404, "No such thread");
    setOff(post, !!off);
    return {};
  };
  // Stop what a session is doing, as Esc does in its terminal: its turn is cancelled and it waits for your
  // next message, through its runtime (a background Claude Code session's through `claude attach`).
  // `keep`: its goal is to go on, with the one that takes the thread over or has it back.
  commands["post.stop"] = async ({ post, force = false, keep = false }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    if (s.cloud) return no(409, "It runs in the cloud. Stop it there.");
    // And its goal waits, until its person has it go on.
    const goal = !keep && s.goal?.state === "on";
    if (keep || goal) goals.stopped(post, keep);
    if (goal && !s.busy && !force && s.state !== "waiting") return {};
    // Stopping says "wait for me": its queue holds rather than starting the next thing as the turn ends (and lets
    // go again if nothing stopped). (News for its goal waits with that.)
    const pausing = queueOf(post).some((m) => !m.goal) && !s.queue_paused;
    if (pausing) commit({ t: "session.paused", post, paused: "stopped" });
    await goals.stopping(post);
    const r = await (force ? forceStop(s) : stopTurn(s, post));
    if (pausing && r.error) commit({ t: "session.paused", post, paused: null });
    if (goal && r.error) await goals.act({ post, do: "resume" });
    else if (r.error) await goals.stopping(post, true);
    return r;
  };
  // Its goal's bar: a new goal, its words, a pause, going on, a limit, or none any more.
  commands["post.goal"] = async (args) => {
    const to = await fallbacks.target(args.post);
    if (to === "starting") return no(409, "The fallback is still starting. Send again in a moment.");
    return goals.act({ ...args, post: to || args.post });
  };
  // What its server saw happen that a thread with a goal is woken for (server/api/goals.ts).
  commands["post.goal_news"] = async ({ post, text }) => {
    if (!state.sessions[post]) return no(404, "No such thread");
    goals.tell(post, str(text, 4000).trim());
    return {};
  };
  // What the work it booked waits for next, as its server says (server/api/task-days.ts).
  commands["post.booked"] = async ({ post, next = null }) => {
    if (!state.sessions[post]) return no(404, "No such thread");
    if (next?.day && !isDay(next.day)) return no(400, "That isn't a day.");
    // (Said again even when it's what this has already: then its server didn't know.)
    commit({ t: "session.booked", post, next });
    return {};
  };
  // Stop that Esc didn't do (its process hangs, or it never answers), where its runtime can (caps.forceStop: Claude
  // Code ends the process, even a frozen one, and the thread stays, asleep).
  async function forceStop(s: Session): Promise<{ error?: string; status?: number }> {
    const rt = rtOf(s);
    if (!rt?.info.caps.forceStop || !rt.forceStop) return no(409, "Only a Claude Code thread can be force-stopped.");
    return rt.forceStop(s);
  }
  async function stopTurn(s: Session, post): Promise<{ error?: string; status?: number }> {
    try {
      const r = (await rtOf(s)?.interrupt(post)) as { error?: unknown } | null;
      return r && typeof r === "object" && typeof r.error === "string" ? (r as { error: string; status?: number }) : {};
    } catch (e) {
      return no(500, e.message);
    }
  }
  // Take a thread over from the app it's open in (Claude Desktop), where its runtime can: it ends there, and what you
  // send next resumes it here, on the model, effort and mode you pick.
  commands["post.takeover"] = async ({ post }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const rt = rtOf(s);
    if (!rt?.takeOver) return no(409, "agentbook can't take this thread over.");
    return rt.takeOver(s);
  };
  // Switch a session's model, from its next turn. Codex takes it with the next turn it starts; a Claude Code
  // session in the background or one that ended switches when agentbook wakes or resumes it. A session in a
  // terminal or in the cloud picks its model there. An empty model undoes the pick.
  commands["post.model"] = async ({ post, model: asked }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const model = modelName(asked);
    if (asked && !model) return no(400, "That isn't a model name.");
    if (s.cloud) return no(409, "It runs in the cloud. Pick its model there.");
    const rt = rtOf(s);
    if (!rt?.info.caps.models) return no(409, `agentbook can't switch ${rt?.info.name || "its"}'s model.`);
    const refused = rt.models?.refuse?.(s);
    if (refused) return no(409, refused);
    commit({ t: "session.model", post, model: model || null });
    return { model: model || null };
  };
  // Its effort, the same way: from its next turn (Codex's next turn/start; a Claude Code session's wake).
  commands["post.effort"] = async ({ post, effort }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    if (effort && !/^[a-z]{2,20}$/.test(effort)) return no(400, "That isn't an effort level.");
    if (s.cloud) return no(409, "It runs in the cloud. Pick its effort there.");
    const rt = rtOf(s);
    if (!rt?.info.caps.efforts) return no(409, `agentbook can't switch ${rt?.info.name || "its"}'s effort.`);
    const refused = rt.switches?.refuse?.(s, "effort");
    if (refused) return no(409, refused);
    commit({ t: "session.effort", post, pick: effort && effort !== s.effort ? effort : null });
    return { effort: effort || null };
  };
  commands["post.mode"] = async ({ post, mode, where }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    if (mode === ADMIN) return goAdmin(s, str(where, 1000) || null);
    if (mode && !isMode(mode)) return no(400, "That isn't a mode.");
    // Any other pick, or taking one back, ends Admin: at once, and even when the mode itself can't be switched here.
    const was = !!s.admin;
    if (was) {
      commit({ t: "session.mode", post, admin: false });
      tellAdmin(post, leads(s) ? `agentbook: this thread is off Admin now. It still leads by its goal, and asks first. ${leadAsks(personNamed())}` : `agentbook: this thread is off Admin now: it no longer runs ${personNamed()}'s other threads. ab_threads has only those it started, and ab_ping to another they didn't name here asks them first.`);
    }
    if (was && !mode && !s.mode_pick) return { mode: null };
    return switchMode(s, mode || null);
  };
  // Whether a thread's mode is its own app's to set, never agentbook's (one in Hermes's gateway, or in an app agentbook
  // never switches, as OpenClaw), or its agent has no Full access.
  function ownsMode(s: Session): boolean {
    const rt = s.cloud ? null : rtOf(s);
    if (!rt) return false;
    const { caps } = rt.info;
    return !caps.switchesMode || !modesOf(rt).includes("full") || (!!caps.channel && !!rt.switches?.refuse?.(s, "mode"));
  }
  // Admin (shared/admin.ts): it runs its person's other threads here from now on, and goes to Full access, as any
  // switch of its mode does; one whose mode only its own app sets stays on that. `where`: inside a group, a task, a page
  // or a doc, what its server holds it to, in words.
  async function goAdmin(s: Session, where: string | null): Promise<{ mode: Mode | null; now?: boolean; admin?: boolean } | { error: string; status: number }> {
    if (s.cloud) return no(409, `${calledIn(s) || "This thread"} runs in the cloud, so Admin has no threads to reach there.`);
    const rt = rtOf(s);
    if (!rt || !takesAdmin(rt.info.id)) return no(409, `${rt?.info.name || "This agent"} has none of agentbook's tools, so none of those threads can be on Admin.`);
    let r: Awaited<ReturnType<typeof switchMode>> = { mode: null };
    if (!ownsMode(s)) {
      r = await switchMode(s, "full");
      if ("error" in r) return r;
    }
    // One that leads by a goal on the feed runs what it starts, there as on any other access (shared/goals.ts).
    const own = !where && goalGiven(s);
    if (!s.admin || !!s.admin_in !== !!where || !!s.admin_own !== own) {
      commit({ t: "session.mode", post: s.id, admin: true, ...(where ? { admin_in: true } : own ? { admin_own: true } : {}) });
      adminNews.set(s.id, `agentbook: ${adminFacts(personNamed(), MACHINE, where, own)}`);
    }
    return { ...r, admin: true };
  }
  // Switch a thread's mode: at once where its runtime switches a live session's (caps.switchesMode "now", but for a
  // switch its runtime holds), else from its next turn, a pick its runtime takes up then. None (or the one it's in)
  // undoes a pick.
  async function switchMode(s: Session, mode: Mode | null): Promise<{ mode: Mode | null; now?: boolean } | { error: string; status: number }> {
    if (s.cloud) return no(409, "It runs in the cloud. Pick its mode there.");
    const rt = rtOf(s);
    const how = rt?.info.caps.switchesMode;
    if (!how || (mode && !modesOf(rt).includes(mode))) return no(409, `agentbook can't switch ${rt ? `${rt.info.name}'s` : "this thread's"} mode.`);
    const refused = rt.switches?.refuse?.(s, "mode");
    if (refused) return no(409, refused);
    if (!mode || mode === s.mode) {
      commit({ t: "session.mode", post: s.id, pick: null });
      return { mode: null };
    }
    if (how === "next" || !rt.switches?.mode) {
      commit({ t: "session.mode", post: s.id, pick: mode });
      return { mode };
    }
    commit({ t: "session.mode", post: s.id, pick: mode });
    let held = false;
    try {
      held = (await rt.switches.mode(s, mode)) === "next";
    } catch (e) {
      commit({ t: "session.mode", post: s.id, pick: null });
      return no(409, e.message);
    }
    if (held) return { mode };
    commit({ t: "session.mode", post: s.id, pick: null, mode });
    return { mode, now: true };
  }
  // Archiving a background session puts it to sleep, whatever it has going. Writing to it wakes it.
  commands["post.sleep"] = async ({ post, reason }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    const rt = s.cloud ? null : rtOf(s);
    const slept = rt?.sleep ? await rt.sleep(s, reason || "Archived") : false;
    // Nor does agentbook pick it up after an API error, though it was asleep already. A pipeline's run that failed stays
    // that: only its person has it go on.
    if (s.failed && !s.pipeline) commit({ t: "session.status", post, failed: null });
    return { slept };
  };
  // Apply a Codex Cloud task's change in a local checkout of its repository.
  commands["post.apply"] = async ({ post, root: asked }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    if (s.cloud !== "codex") return no(409, "Only Codex Cloud tasks apply.");
    const root = asked || publicState(state).folders.find((f) => f.name === s.repo)?.root;
    const cmd = `codex cloud apply ${s.session_id}`;
    if (!root) return no(409, `No checkout of ${s.repo || "its repository"} here. Run ${cmd} in one.`, { cmd });
    try {
      return { root, output: await cloud.codexApply(s.session_id, root) };
    } catch (e) {
      return no(500, e.message, { cmd });
    }
  };
  // Pull from the cloud. A Codex Cloud task comes here with its status and its change. A Claude Code cloud
  // session teleports into `root`, a checkout of its repository, in a terminal: Claude Code checks out its
  // branch there (asking before it stashes anything) and copies its conversation into a session here, whose
  // post takes the place of this launch's.
  commands["cloud.pull"] = async ({ ref, root = "", lid: given }) => {
    if (given && !/^[\w-]{1,100}$/.test(given)) return no(400, "That isn't a launch id.");
    if (codexTaskId(ref)) {
      brought.add(codexTaskId(ref));
      try {
        return { id: await cloud.pullCodexTask(ref), kind: "codex" };
      } catch (e) {
        return no(400, e.message);
      }
    }
    const id = cloudSessionId(ref);
    if (!id) return no(400, "Paste a claude.ai/code session link, or a Codex Cloud task link (chatgpt.com/codex/tasks/…).");
    if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) return no(400, "Pick the project to teleport it into: a checkout of its repository.");
    const lid = given || launchId();
    commit({ t: "launch.add", lid, agent: "claude", root, prompt: `https://claude.ai/code/${id}`, teleport: id });
    const cmd = cloud.teleportCommand(id, { root, lid });
    try {
      await openTerminal(cmd);
      return { kind: "claude", lid, opened: true, cmd };
    } catch (e) {
      return { kind: "claude", lid, opened: false, cmd, error: e.message };
    }
  };

  // What its person keeps in ChatGPT, for Import (chatgpt.ts). The files go up first, to whichever of their pages asks:
  // all of them get them, as the one that asked makes the doc as soon as this answers.
  const chatgpt = createChatGpt({ machine: MACHINE, folders: () => [...new Set(Object.values(state.sessions).flatMap((s) => [s.root, s.cwd]).filter((x): x is string => !!x && path.isAbsolute(x)))], log });
  async function sentUp(files: Record<string, Buffer>): Promise<Record<string, { sha: string }>> {
    const out: Record<string, { sha: string }> = {};
    for (const [name, buf] of Object.entries(files)) {
      const [sha] = await Promise.all([blobPut(buf), ...peerUplinks().map((u) => (u !== uplink && u.blobPut ? u.blobPut(buf).catch(() => null) : null))]);
      if (!sha) throw new Why("agentbook's server can't be reached to send its files: try again in a moment.");
      out[name] = { sha };
    }
    return out;
  }
  commands["chatgpt.list"] = () => chatgpt.list();
  commands["chatgpt.page"] = async ({ page }): Promise<GptPage | object> => {
    try {
      const { docs, notes } = await chatgpt.page(page);
      const out: GptPage = { docs: [], notes };
      for (const { notes: _, files, ...d } of docs) out.docs.push({ ...d, files: await sentUp(files) });
      log(`chatgpt: read "${docs[0]?.title}"${docs.length > 1 ? ` and ${docs.length - 1} inside it` : ""}, to import`);
      return out;
    } catch (e) {
      return no(502, chatgpt.why(e));
    }
  };
  commands["chatgpt.site"] = async ({ site }): Promise<GptSite | object> => {
    try {
      const s = await chatgpt.site(site);
      const r = await filesFromDisk(localDisk, s.folder);
      if ("error" in r) return no(400, r.error);
      return { title: s.title, about: s.about, url: s.url, files: await sentUp(r.files), notes: r.skipped?.length ? [`Left out: ${r.skipped.slice(0, 6).join(", ")}${r.skipped.length > 6 ? ` and ${r.skipped.length - 6} more` : ""}.`] : [] };
    } catch (e) {
      return no(502, chatgpt.why(e));
    }
  };

  // The welcome card's (history.ts).
  reads["read.history"] = () => history.read();
  commands["history.seen"] = () => history.seen();
  commands["history.pick"] = async ({ days, out_agents = [], out_folders = [], codex_tools, claude_plugin }) => {
    if (days !== null && !(Number.isInteger(days) && days >= 0 && days <= 36500)) return no(400, "Pick a number of days, or all of them.");
    if (typeof codex_tools === "boolean") gate.agree({ codex_tools });
    // Claude Code's sessions show as they run once agentbook's plugin is in it: put in from this checkout.
    const plugin = claude_plugin === true ? installClaudePlugin(path.resolve(PLUGIN_ROOT, "..")) : null;
    if (plugin?.error) log(`history: the Claude Code plugin: ${plugin.error}`);
    try {
      const r = await history.choose({ days, out_agents: strings(out_agents), out_folders: strings(out_folders) });
      for (const rt of runtimes) rt.past?.picked?.();
      return { ...r, ...(plugin ? { plugin } : {}) };
    } catch (e) {
      return no(e.status || 500, e.message);
    }
  };

  // Only the machine can tell whether the executable is gone. A disabled runtime,
  // an offline machine or a failed connection alone never qualifies.
  function uninstalled(rt: Runtime, install = runtimeInstalls.info(rt.id), update = runtimeUpdates.info(rt.id)) {
    if (install?.state === "installing" || install?.state === "installed" || update?.state === "updating") return false;
    if (install?.state !== "available" && !runtimeInstalls.missing(rt.id)) return false;
    if (!rt.health().enabled) return false;
    // DeepSeek can still run via the plugin in another app.
    return rt.id !== "dsh" || !rt.row?.().ok;
  }
  // A reinstall can reuse an agent even when the app doesn't announce the same
  // version twice. A deleted Hermes profile stays gone when the main app returns.
  function restoreInstalledAgents(kind?: string) {
    for (const a of Object.values(state.agents)) {
      if (!a.gone || (kind && a.kind !== kind) || !runtimeInstalls.present(a.kind)) continue;
      if (a.config_dir && (!fs.existsSync(a.config_dir) || (a.kind === "hermes" && !hermesHomeLive(a.config_dir)))) continue;
      commit({ t: "agent.gone", agent: a.id, gone: false });
    }
  }
  commands["agent.dismiss"] = async ({ agent }) => {
    const a = state.agents[agent];
    if (!a) return no(404, "No such agent.");
    if (a.gone) return { removed: agent };
    const rt = byId(a.kind);
    if (!rt || !uninstalled(rt)) return no(409, `Couldn't confirm that ${a.name} was uninstalled on ${MACHINE}.`);
    const launching = Object.values(state.launches).some((l) => l.agent === agent && !l.post && !l.error && Date.now() - Date.parse(l.at) < 600e3);
    if (launching || Object.values(state.sessions).some((s) => s.agent === agent && (s.busy || rtOf(s)?.working(s.id) || goingOf(s)))) {
      return no(409, `Wait for ${a.name} to finish before removing the agent.`);
    }
    // agent.remove would delete the threads. Keep their agent for attribution.
    commit({ t: "agent.gone", agent, gone: true });
    pageChanged();
    uplink?.push();
    return { removed: agent };
  };
  // The kinds of agent this machine runs, for the Add agents page: each one agentbook finds by itself, and
  // whether it found it, and whether a newer version of its app is out (looked up at most every few hours, and not
  // waited on for long).
  reads["read.runtimes"] = async () => {
    await Promise.race([runtimeUpdates.check(), new Promise((r) => setTimeout(r, 4000).unref())]);
    restoreInstalledAgents();
    return {
      machine: MACHINE, profiles: true, acp: true,
      runtimes: runtimes.filter((r, i) => r.row && runtimes.findIndex(x => x.id === r.id) === i).map((r) => {
        const install = runtimeInstalls.info(r.id);
        const update = runtimeUpdates.info(r.id);
        return {
          kind: r.id, agent: r.id, name: r.info.name, ...r.row(),
          ...(uninstalled(r, install, update) ? { uninstalled: true, ok: false, status: "Not found", detail: `${r.info.name} is missing on ${MACHINE}.` } : {}),
          ...(AGENT_CONFIGS[r.id] ? { config_dir: defaultAgentDirectory(r.id) } : {}),
          ...(install ? { install } : {}),
          ...(isProviderRuntime(r.id) ? { provider: runtimeProviders.info(r.id) } : {}),
          ...(update ? { update } : {}),
        };
      }),
    };
  };
  reads["read.acp.registry"] = async (b?: { refresh?: boolean }) => {
    try { return await acpStore.registry({ refresh: !!b?.refresh }); }
    catch (e) { return no(e.status || 502, e.message); }
  };
  reads["read.acp.agents"] = async () => ({ agents: acpStore.list() });
  commands["acp.install"] = async ({ registry_id, name, env }) => {
    try { return await acpStore.installFromRegistry({ registry_id, name, env }); }
    catch (e) { return no(e.status || 500, e.message); }
  };
  commands["acp.configure"] = async ({ agent, name, env, unset, remove }) => {
    try { return await acpStore.configure({ agent, name, env, unset, remove: !!remove }); }
    catch (e) { return no(e.status || 500, e.message); }
  };
  commands["acp.update"] = async ({ agent }) => {
    try { return await acpStore.update({ agent }); }
    catch (e) { return no(e.status || 500, e.message); }
  };
  const providerSaving = new Set<string>();
  commands["agent.create"] = async ({ kind, name, config_dir }) => {
    if (!Object.hasOwn(AGENT_CONFIGS, kind)) return no(400, "That runtime does not support separate agent configurations.");
    const runtime = byId(kind);
    if (!runtime?.row?.().ok || runtime.health().enabled === false) return no(409, "Install and enable this runtime first.");
    if (typeof name !== "string" || !name.trim() || name.trim().length > 80 || /[\x00-\x1f]/.test(name)) return no(400, "Give this agent a name of up to 80 characters.");
    try {
      const defaultDir = canonicalAgentDirectory(defaultAgentDirectory(kind));
      const directory = canonicalAgentDirectory(config_dir?.trim() || defaultDir);
      const existing = Object.values(state.agents).find(a => a.kind === kind && canonicalAgentDirectory(a.config_dir || defaultDir) === directory);
      if (existing) return no(409, `${existing.name} already uses this config directory. Choose another directory to add an agent.`);
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      fs.accessSync(directory, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
      const id = directory === defaultDir ? (kind === "claude-code" ? "claude" : kind) : `${kind}-${crypto.randomUUID()}`;
      const config: AgentConfig = { id, name: name.trim(), kind, configDir: directory };
      const addedRuntime = directory !== defaultDir ? customRuntime(config) : null;
      commit({ t: "agent.hello", agent: id, agent_name: config.name, kind, config_dir: directory });
      if (addedRuntime) threads.add(addedRuntime);
      pageChanged(); uplink?.push();
      return { id, name: config.name, config_dir: directory };
    } catch (e) { return no(e.status || 400, e.message || "Couldn't create the config directory."); }
  };
  const providerSignin = createGoogleSignin({ bin: () => process.env.AGENTBOOK_AGY_BIN || "agy", signedIn: () => { runtimeProviders.googleDone(); pageChanged(); }, ended: () => {
    try { runtimeProviders.googleEnd(); } catch (e) { log(`Antigravity couldn't restore its previous provider: ${e.message}`); }
    runtimeProviders.resume("antigravity");
  } });
  process.once("exit", () => providerSignin.close());
  // Grok's: a code confirmed on x.ai, with nothing pasted back. Signed in, its next grok uses the account, not a key.
  const grokSignin = createGrokSignin({ bin: () => grokBin() || "grok", env: () => runtimeProviders.env("grok"), signedIn: () => {
    runtimeProviders.signedIn("grok", "grok");
    void byId("grok")?.providerChanged?.();
    pageChanged();
  } });
  process.once("exit", () => grokSignin.close());
  function providerRefusal(kind: string) {
    const r = byId(kind);
    if (!r?.row || r.health().enabled === false || !r.row().ok) return "Install and activate this runtime first.";
    if (providerSaving.has(kind)) return "Provider setup is being saved. Give it a moment.";
    if (Object.values(state.launches).some((l) => l.agent === kind && !l.post && !l.error && Date.now() - Date.parse(l.at) < 600e3) || Object.values(state.sessions).some((s) => rtOf(s)?.id === kind && (s.busy || r.working(s.id) || goingOf(s)))) return "Wait for this runtime's active threads to finish before changing its provider.";
    return null;
  }
  commands["runtime.configure"] = async ({ kind, ...values }) => {
    if (!isProviderRuntime(kind)) return no(400, "That runtime has no provider setup here.");
    const refusal = providerRefusal(kind);
    if (refusal) return no(409, refusal);
    if (kind === "antigravity" && providerSignin.busy()) return no(409, "Finish or cancel the Google sign-in first.");
    if (kind === "grok" && grokSignin.busy()) return no(409, "Finish or cancel the Grok sign-in first.");
    providerSaving.add(kind);
    runtimeProviders.pause(kind);
    try {
      const provider = await runtimeProviders.configure(kind, values);
      await byId(kind).providerChanged?.();
      pageChanged();
      return { provider };
    } catch (e) { return no(e.status || 500, e.message); }
    finally { providerSaving.delete(kind); runtimeProviders.resume(kind); }
  };
  commands["runtime.login"] = async ({ kind, step, code }) => {
    if (kind === "grok") {
      if (step === "cancel") { grokSignin.close(); return {}; }
      if (step === "check") return grokSignin.check();
      if (step !== "start") return no(400, "Grok's sign-in takes no code: confirm it on x.ai, then check.");
      const refusal = providerRefusal("grok");
      if (refusal) return no(409, refusal);
      return grokSignin.start();
    }
    if (step === "check") return no(400, "Google's sign-in needs the code it showed you.");
    if (step === "cancel") { providerSignin.close(); return {}; }
    const refusal = providerRefusal("antigravity");
    if (refusal) return no(409, refusal);
    try {
      if (step === "code") return await providerSignin.code(code);
      if (providerSignin.busy()) return await providerSignin.start();
      providerSaving.add("antigravity");
      runtimeProviders.pause("antigravity");
      runtimeProviders.googleStart();
      await byId("antigravity").providerChanged?.();
      return await providerSignin.start();
    } catch (e) { try { runtimeProviders.googleEnd(); } catch {} runtimeProviders.resume("antigravity"); return no(e.status || 500, e.message); }
    finally { providerSaving.delete("antigravity"); }
  };
  commands["runtime.install"] = async ({ kind }) => {
    const runtime = byId(kind);
    if (!runtime || !runtime.row || runtime.health().enabled === false || runtime.row().status === "Off") return no(409, "That runtime is off on this machine.");
    try { return { install: runtimeInstalls.start(kind) }; }
    catch (e) { return no(e.status || 500, e.message); }
  };
  // Its app updated by its own update command (runtime-update.ts), which runs here in the background: the page reads
  // how it went with the runtimes.
  commands["runtime.update"] = async ({ kind }) => {
    try { return { update: runtimeUpdates.start(kind) }; }
    catch (e) { return no(e.status || 500, e.message); }
  };
  // agentbook put in its app as a chat channel, or taken out: it goes on in the background, and its row says how.
  commands["runtime.channel"] = async ({ kind, on }) => {
    const channel = byId(kind)?.channel;
    if (!channel) return no(400, "That runtime takes no channel.");
    if (!byId(kind).row?.().ok) return no(409, `${byId(kind).info.name} isn't set up on ${MACHINE}.`);
    if (on) channel.install();
    else channel.remove();
    return { channel: channel.state() };
  };
  // Each runtime's row there, until its runtime says it.
  const envOff = (k) => process.env[k] === "0";
  const claudeRow = () => {
    const claudeOk = claude.listedAt() > 0;
    if (!claudeOk && !envOff("AGENTBOOK_CLAUDE_CODE") && onPath(process.env.AGENTBOOK_CLAUDE || "claude")) return { agent: "claude", ok: false, status: "Can't reach it", detail: "Claude Code is here, but hasn't listed its sessions for agentbook yet." };
    return { agent: "claude", ok: claudeOk, status: claudeOk ? "Ready" : envOff("AGENTBOOK_CLAUDE_CODE") ? "Off" : "Not found", detail: claudeOk ? "Threads you start from agentbook run in the background, under Claude Code's own supervisor." : envOff("AGENTBOOK_CLAUDE_CODE") ? "AGENTBOOK_CLAUDE_CODE=0 leaves it off." : "Install Claude Code here (the claude command), then restart agentbook." };
  };
  const driverHealth = () => Object.fromEntries(runtimes.filter((r, i) => r.id !== "claude-code" && !r.id.endsWith("-cloud") && runtimes.findIndex(x => x.id === r.id) === i).map((r) => [r.id, r.health()]));
  // This machine's connection to an OpenClaw gateway on another machine: a setup code, or its address and token
  // (which never come back out), and whether the gateway has approved agentbook as a device yet.
  reads["read.openclaw"] = async () => byId("openclaw")?.setup?.connection();
  // Agents that run on their vendor's computers (or a Rivet endpoint), connected on this machine with a key that stays
  // here: the runtimes with a setup form (shared/runtimes.ts).
  const remoteDrivers = () => runtimes.filter((r) => r.setup && r.info.setup);
  reads["read.remote"] = async () => Object.fromEntries(remoteDrivers().map((d) => [d.id, d.setup.connection()]));
  commands["remote.connect"] = async (b) => {
    const d = remoteDrivers().find((r) => r.id === b.vendor);
    if (!d) return no(400, "That isn't an agent agentbook can connect.");
    if (b.budget && !(Number(b.budget) > 0)) return no(400, "A thread's budget is an amount in dollars.");
    if (!d.health().enabled) return no(409, `${d.info.name} is off on this machine.`);
    try {
      return { connection: await d.setup.configure({ disconnect: !!b.disconnect, key: str(b.key, 500).trim() || undefined, org: str(b.org, 200).trim() || undefined, github_token: b.github_token === undefined ? undefined : str(b.github_token, 500).trim(), budget: b.budget === undefined ? undefined : str(b.budget, 20).trim(), url: str(b.url, 500).trim() || undefined, actor: str(b.actor, 100).trim() || undefined, pool: str(b.pool, 100).trim() || undefined }) };
    } catch (e) {
      return no(e.status === 401 || e.status === 403 ? 403 : 502, e.message);
    }
  };
  // Bots (runtimes/bot/): one added or changed from the page, what its person says under a post of its, and the address
  // they call at. A new key comes back in the answer, once.
  reads["read.bots"] = async () => ({ address: bots.addressNow() });
  const botDone = async (f: () => object | Promise<object>) => {
    try {
      return await f();
    } catch (e) {
      return no(400, e.message);
    }
  };
  commands["bot.add"] = async ({ name, maker }) => botDone(() => {
    const { bot, ...made } = bots.add({ name, maker });
    return { agent: bot.id, ...made, address: bots.addressNow() };
  });
  commands["bot.change"] = async ({ agent, do: what, url, key, at }) => botDone(() => bots.change(agent, { do: what, url, key, at }));
  commands["bot.tell"] = async ({ agent, own: _, ...told }) => botDone(() => {
    bots.tell(agent, told as Told);
    return {};
  });
  commands["bot.address"] = async ({ on }) => botDone(async () => ({ address: await bots.setAddress(!!on) }));
  commands["openclaw.pair"] = async (b) => {
    const oc = byId("openclaw")?.setup;
    if (!oc) return no(409, "OpenClaw is off on this machine.");
    if (b.disconnect) return oc.configure(null);
    // Admin, asked of the gateway: its owner approves it there.
    if (b.admin) {
      try {
        return await oc.admin();
      } catch (e) {
        return no(e.status || 502, `OpenClaw: ${e.message}`);
      }
    }
    if (b.setup_code != null) {
      let setup;
      try {
        setup = decodeSetupCode(str(b.setup_code, 8000));
      } catch (e) {
        return no(400, e.message);
      }
      return oc.configure(setup);
    }
    // "https://gateway.example" means its WebSocket, "wss://gateway.example".
    const raw = str(b.url, 500).trim().replace(/^http(s?):\/\//, "ws$1://");
    let url;
    try {
      url = new URL(raw);
    } catch {}
    if (!url || !["ws:", "wss:"].includes(url.protocol)) return no(400, "That isn't a gateway address: it starts with wss:// (or ws:// on a private network).");
    const token = str(b.token, 500).trim();
    const password = str(b.password, 500);
    if (!token && !password) return no(400, "Paste the gateway's token (or its password).");
    return oc.configure({ url: url.toString().replace(/\/$/, ""), token: token || undefined, password: token ? undefined : password });
  };

  const MIME = {
    ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
    ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".csv": "text/plain; charset=utf-8",
    ".json": "application/json", ".log": "text/plain; charset=utf-8", ".diff": "text/plain; charset=utf-8", ".patch": "text/plain; charset=utf-8",
    ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
    ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg",
  };
  // A file its driver keeps elsewhere (`remote`: a picture, video, sound or file in an OpenClaw message) comes
  // from there the first time it's wanted, and stays here like any other. It's written to <stored>.part as it
  // comes, so a video plays from what's here while the rest comes, and it takes as long as it takes: only
  // MEDIA_STALL_MS with nothing coming stops it (a gateway far away is slow, not stuck). One that stopped is
  // asked for again the next time it's opened, or when its driver connects again (refetch).
  // -> its fetch, { done (a promise of its path), part, got, size, ended, error }, or null once it's here.
  const MEDIA_STALL_MS = Number(process.env.AGENTBOOK_MEDIA_STALL_MS || 60e3);
  interface Fetch {
    done?: Promise<string>;
    part: string;
    got: number;
    size: number | null;
    ended: boolean;
    error: (Error & { status?: number }) | null;
    // What hears each piece as it comes.
    waiters: Set<() => void>;
  }
  const fetching = new Map<string, Fetch>(); // file id -> its fetch
  const unfetched = new Set<string>(); // file ids whose fetch stopped short
  function remoteFile(f: FileRecord): Fetch | null {
    const p = store.files.path(f.stored);
    if (fs.existsSync(p)) return null;
    if (fetching.has(f.id)) return fetching.get(f.id);
    const s = state.sessions[f.post];
    const d = rtOf(s);
    const job: Fetch = { part: `${p}.part`, got: 0, size: null, ended: false, error: null, waiters: new Set() };
    const wake = () => job.waiters.forEach((w) => w());
    job.done = (async () => {
      if (!f.remote || !d?.files?.media) throw Object.assign(new Error("File is gone"), { status: 410 });
      const ctl = new AbortController();
      const res = await d.files.media(s, f.remote, { signal: ctl.signal });
      const fd = fs.openSync(job.part, "w");
      const idle = setTimeout(() => ctl.abort(new Error("OpenClaw stopped sending this file.")), MEDIA_STALL_MS);
      try {
        job.size = Number(res.headers.get("content-length")) || null;
        wake();
        for await (const chunk of res.body || []) {
          idle.refresh();
          fs.writeSync(fd, chunk);
          job.got += chunk.length;
          wake();
        }
      } finally {
        clearTimeout(idle);
        fs.closeSync(fd);
      }
      fs.renameSync(job.part, p);
      unfetched.delete(f.id);
      if (f.size !== job.got) commit({ t: "file.size", fid: f.id, size: job.got });
      return p;
    })()
      .catch((e) => {
        fs.rmSync(job.part, { force: true });
        if (e.status !== 413) log(`file ${f.id} (${f.name}): ${e.message}`);
        if (e.status === 413) streamOnly.add(f.id);
        else if (e.status !== 404 && e.status !== 410) unfetched.add(f.id);
        job.error = e;
        throw e;
      })
      .finally(() => {
        job.ended = true;
        fetching.delete(f.id);
        wake();
      });
    job.done.catch(() => {}); // whoever waits on it hears how it went; nobody has to
    fetching.set(f.id, job);
    return job;
  }
  function fetchFile(fid: string) {
    const f = fileOf(state, fid);
    if (f) remoteFile(f)?.done.catch(() => {}); // remoteFile logs how it failed
  }
  // Until `ready()`, its fetch ends, or `ms` pass.
  const fetched = (job: Fetch, ready: () => unknown, ms: number) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(t);
        job.waiters.delete(check);
        resolve();
      };
      const check = () => (ready() || job.ended) && done();
      const t = setTimeout(done, ms);
      job.waiters.add(check);
      check();
    });
  // A read waits for what it asks for no longer than this (the server gives up on it at two minutes).
  const MEDIA_WAIT_MS = 90e3;
  const MEDIA_AHEAD = Number(process.env.AGENTBOOK_MEDIA_AHEAD || 4 << 20); // a piece asked for further on than this from what's come comes on its own
  const MEDIA_SOME = Number(process.env.AGENTBOOK_MEDIA_SOME || 1 << 20); // what a piece waits for while the rest comes, so a player isn't sent crumbs
  // A piece from `r.start` of a file here, `has` bytes of it so far (all of it, but for one still coming), no
  // more than PEEK_PIECE; or all of it, unasked (`r` null) and no bigger than that.
  function piece(f: FileRecord, p: string, size: number, r, has = size) {
    const want = r || { start: 0, end: size - 1 };
    const end = Math.min(want.end, want.start + PEEK_PIECE - 1, has - 1);
    const buf = Buffer.alloc(Math.max(0, end - want.start + 1));
    if (buf.length) {
      const fd = fs.openSync(p, "r");
      fs.readSync(fd, buf, 0, buf.length, want.start);
      fs.closeSync(fd);
    }
    const partial = !!r || end < size - 1;
    return { status: partial ? 206 : 200, name: f.name, size, headers: { "accept-ranges": "bytes", ...(partial ? { "content-range": `bytes ${want.start}-${end}/${size}` } : {}) }, data: buf.toString("base64"), nocache: true };
  }
  // What's asked of a driver for a piece: PEEK_PIECE of it at most, as a player asks for all the rest ("bytes=0-").
  const pieceOf = (range) => {
    const m = /^bytes=(\d+)-(\d*)$/.exec(range || "bytes=0-");
    if (!m) return range;
    const start = Number(m[1]);
    return `bytes=${start}-${Math.min(m[2] ? Number(m[2]) : Infinity, start + PEEK_PIECE - 1)}`;
  };
  // A file of a post, for the server to keep or hand over: { name, type, size, data (base64) }, a piece at a time
  // (`range`) for one too big to send whole. One its driver keeps elsewhere comes from there: while it comes, a
  // piece asked for (as a player asks) is what's come of it, or, further on than it's got to, that piece from
  // there; one asked for whole waits for all of it.
  reads["read.media"] = async ({ post, file, range = null }) => {
    const f = fileOf(state, file);
    if (!f || (post && f.post !== post)) return no(404, "Unknown file");
    const p = store.files.path(f.stored || "-");
    const s = state.sessions[f.post];
    if (!fs.existsSync(p)) {
      if (!f.remote) return no(410, "File is gone");
      const d = rtOf(s);
      const job = streamOnly.has(f.id) ? null : remoteFile(f);
      if (job) {
        const until = Date.now() + MEDIA_WAIT_MS;
        const left = () => Math.max(0, until - Date.now());
        await fetched(job, () => range && job.size, left());
        const r = range && job.size && !job.ended ? byteRange(range, job.size) : null;
        if (r === "unsatisfiable") return { status: 416, headers: { "content-range": `bytes */${job.size}` }, data: "", name: f.name, nocache: true };
        if (r && r.start <= job.got + MEDIA_AHEAD) {
          const some = Math.min(r.end, r.start + MEDIA_SOME - 1);
          await fetched(job, () => job.got > some, left());
          if (!fs.existsSync(p) && fs.existsSync(job.part) && job.got > r.start) return piece(f, job.part, job.size, r, job.got);
        } else if (!r) await fetched(job, () => false, left());
        if (!fs.existsSync(p)) {
          if (job.error && job.error.status !== 413) return no(job.error.status || 502, job.error.message);
          if (!r && !job.error) return no(504, "This file is still coming from OpenClaw. Try again in a moment.");
        }
      }
      if (!fs.existsSync(p)) {
        if (!d?.files?.streamMedia) return no(502, "This file can't come from where it is a piece at a time.");
        const r = await streamed(() => d.files.streamMedia(s, f.remote, { range: pieceOf(range) }));
        if (r.error) log(`file ${f.id} (${f.name}): ${r.error}`);
        const total = Number(/\/(\d+)$/.exec(r.headers?.["content-range"] || "")?.[1]) || (r.status === 200 ? Number(r.headers?.["content-length"]) : 0);
        if (streamOnly.has(f.id) && total && f.size !== total) commit({ t: "file.size", fid: f.id, size: total });
        return { ...r, name: f.name, nocache: true };
      }
    }
    const size = fs.statSync(p).size;
    const r = byteRange(range, size);
    if (r === "unsatisfiable") return { status: 416, headers: { "content-range": `bytes */${size}` }, data: "", name: f.name, nocache: true };
    return piece(f, p, size, r);
  };
  const streamOnly = new Set(); // file ids

  // --- WIP: a project's branches with work that isn't on main yet (see wip.ts) ---
  // A project is a folder sessions ran in, so these reach no other folder on the machine.
  function wipAsked(root: string, branch) {
    if (!root || !Object.values(state.sessions).some((s) => s.root === root)) return no(404, `agentbook has no project at ${root || "that folder"}.`);
    if (!branch || branch.length > 250 || /^-|\.\.|[\s~^:?*[\\]|@\{/.test(branch)) return no(400, "That isn't a branch name.");
    return null;
  }
  reads["read.wip"] = async ({ root, branch }) => {
    const bad = wipAsked(root, branch);
    if (bad) return bad;
    try {
      const d = await wipDetail(root, branch, MACHINE);
      wipOf(root, true);
      return d;
    } catch (e) {
      return no(e.status || 400, e.message);
    }
  };
  reads["read.wip_diff"] = async ({ root, branch, path: file = "", scope }) => {
    const bad = wipAsked(root, branch);
    if (bad) return bad;
    try {
      return await wipDiff(root, branch, file, scope === "uncommitted" ? "uncommitted" : "committed");
    } catch (e) {
      return no(e.status || 400, e.message);
    }
  };
  // Clean up: remove a WIP's worktree and delete its branch, once everything on it is on main and nobody's
  // working there (wip.ts refuses the rest).
  commands["wip.clean"] = async ({ root, branch }) => {
    const bad = wipAsked(root, branch);
    if (bad) return bad;
    const busy = Object.values(state.sessions).find((s) => s.root === root && s.branch === branch && !s.asleep && (s.state === "working" || s.state === "waiting"));
    if (busy) return no(409, `${calledIn(busy)} is working on ${branch}.`);
    try {
      const done = await cleanUp(root, branch);
      log(`wip: cleaned up ${branch} in ${root}${done.removed ? `, removing ${done.removed}` : ""}`);
      for (const s of Object.values(state.sessions)) if (s.root === root && s.branch === branch) commit({ t: "session.landed", post: s.id, branch });
      wipOf(root, true);
      branchesOf(root, true);
      return done;
    } catch (e) {
      return no(e.status || 400, e.message);
    }
  };
  // Discard: the same, with what isn't on main or isn't committed thrown away. Its posts don't say it landed.
  commands["wip.discard"] = async ({ root, branch, sha }) => {
    const bad = wipAsked(root, branch);
    if (bad) return bad;
    const busy = Object.values(state.sessions).find((s) => s.root === root && s.branch === branch && !s.asleep && (s.state === "working" || s.state === "waiting"));
    if (busy) return no(409, `${calledIn(busy)} is working on ${branch}.`);
    try {
      const done = await discard(root, branch, sha);
      log(`wip: discarded ${branch} (at ${done.sha}) in ${root}${done.removed ? `, removing ${done.removed}` : ""}`);
      wipOf(root, true);
      branchesOf(root, true);
      return done;
    } catch (e) {
      return no(e.status || 400, e.message);
    }
  };
  // A newer agentbook-cli than this, as its server says or main has: an update starts, when this machine updates
  // itself and no agent is mid-turn (update.ts). Asked again with each poll of its server; with none polling (a
  // machine with no page of its own), a minute on while it waits for a quiet moment.
  // One that follows main goes by main's newest commit, as last asked, and not by versions its server says.
  let againAt: NodeJS.Timeout | null = null;
  function considerUpdate() {
    const main = updateTrack(INSTALL) === "main";
    const ahead = main ? mainAhead(INSTALL, COMMIT) : null;
    const v = main ? ahead?.version : newest();
    if (!v || (main ? !ahead : !VERSION || !olderVersion(VERSION, v))) return;
    try {
      const why = maybeUpdate({ latest: v, commit: ahead?.commit || null, install: INSTALL, busy: () => machineBusy({ openTerminals: false }), log, started: Date.parse(STARTED_AT) });
      if (why === "busy" && !againAt) againAt = setTimeout(() => ((againAt = null), considerUpdate()), 60e3).unref();
    } catch (e) {
      log(`agentbook: couldn't start its update: ${e.message}`);
    }
  }
  // Check release tags on origin (update.ts, checkRelease), if it was last asked longer ago than `within`; the page
  // hears what it found, and a version newer than this one starts an update where one would. -> what it found, or null
  // where it isn't asked.
  async function checkUpdates({ within }: { within?: number } = {}) {
    const before = updateState().checked?.at;
    const what = updateTrack(INSTALL) === "main" ? "main" : "release tags";
    const c = await checkMain({ install: INSTALL, ...(within != null ? { within } : {}) }).catch((e) => (log(`agentbook: couldn't check ${what}: ${e.message}`), null));
    if (c && c.at !== before) {
      if (c.error) log(`agentbook: couldn't check ${what}: ${c.error}`);
      pageChanged();
    }
    considerUpdate();
    followMain();
    return c;
  }
  // A machine that follows main asks it every MAIN_CHECK_MS, since nothing tells it main moved: GitHub can't reach
  // it, and its pages don't know what was pushed. Only while it follows main (`agentbook-cli update main`): the next
  // ask is set after each one, so going back to releases ends it, and `update main` (or a check) starts it again.
  let mainAt: NodeJS.Timeout | null = null;
  function followMain() {
    if (mainAt || updateTrack(INSTALL) !== "main") return;
    mainAt = setTimeout(() => {
      mainAt = null;
      void checkUpdates({ within: Math.max(1000, MAIN_CHECK_MS() - 5000) });
    }, MAIN_CHECK_MS()).unref();
  }
  // `agentbook-cli update main|releases` here: ask what it now follows, now.
  route("POST", "/api/local/update/check", (req, res) => {
    if (!localKeyOk(req)) return fail(res, 403, "Only agentbook-cli on this machine asks this.");
    void checkUpdates({ within: 0 });
    ok(res, { asking: true });
  });
  // Whether a newer agentbook is out, asked of main now if it wasn't in the last `within` ms (the page's Updates
  // card asks as it opens, and with Check now), and where this machine stands.
  // Within 15 s of the last ask it gives that answer, so pressing Check again doesn't fetch each time.
  reads["read.update"] = async ({ within }) => {
    await checkUpdates({ within: Math.max(15e3, typeof within === "number" ? within : 10 * 60e3) });
    return { cli: VERSION, update: updateInfo({ latest, install: INSTALL }) };
  };
  // A repo none of the person's machines has a checkout of, cloned here when they add it as a workspace.
  // An Update: this cloud machine runs a newer version of its image's script on its own disk, as a job of its own
  // that outlives this process (the script ends by starting agentbook-cli again, with the new code). How it went is
  // read from its log (cloudSetup), which the server hears with this machine's pace.
  // In a seat (every machine agentbook makes), nothing here has sudo, so the machine's root helper runs it: it gets
  // the whole command as its owner's passkey signed it, and checks that itself (seat-helper.ts).
  // Its owner's Update, from this machine's page: go to that version now, without waiting for a quiet moment, as
  // they asked. It says only a version: the code comes from main, as with any update (update.ts). A machine
  // whose updates are off takes none from its page, and `auto` turns them on from now on, signed as this is.
  // One that follows main goes to main's newest commit as it last found it (`commit`, the page's word of which, is
  // only checked against what it runs).
  commands["cli.update"] = async ({ to, commit, auto }) => {
    if (!isVersion(to)) return no(400, "That isn't a version.");
    const not = notFromHere(INSTALL);
    if (not) return no(409, `${MACHINE}'s agentbook-cli isn't updated from here: ${not}.`);
    if (updateMode() === "off") return no(409, `Updates are off on ${MACHINE}, which only someone at it changes: agentbook-cli update auto.`);
    if (auto) gate.agree({ update: "auto" });
    const main = updateTrack(INSTALL) === "main";
    const ahead = main ? mainAhead(INSTALL, COMMIT) : null;
    if (main ? !ahead || commit === COMMIT : !VERSION || !olderVersion(VERSION, to)) return { started: false, current: VERSION, ...(COMMIT ? { commit: COMMIT } : {}) };
    const why = main ? maybeUpdate({ latest: ahead.version, commit: ahead.commit, asked: true, log }) : maybeUpdate({ latest: to, asked: true, log });
    uplink?.infoChanged();
    if (why === "updating") return no(409, "It's updating already.");
    if (why === "bad") return no(409, `${to} was tried on ${MACHINE} and didn't work, so it isn't tried again from here. At the machine: agentbook-cli update ${to}.`);
    if (why) return no(409, `${MACHINE} can't update now: ${why}.`);
    return { started: true, to };
  };
  // Alpha releases, on or off, where one of agentbook's apps runs this: main's commits as they're pushed, or only what
  // the app brings. Off changes nothing that runs: it stays until the app has a newer version.
  commands["cli.alpha"] = async ({ on }) => {
    if (INSTALL.kind !== "app") return no(409, `agentbook's app doesn't run agentbook on ${MACHINE}.`);
    gate.agree({ update_track: on ? "main" : "releases" });
    uplink?.infoChanged();
    if (on) void checkUpdates({ within: 0 });
    return { on: !!on };
  };
  commands["cloud.setup"] = async ({ script, v }, c) => {
    const fake = process.env.AGENTBOOK_CLOUD_SETUP_SHELL; // the tests', which run no real script
    if (!prefs.cloud) return no(409, "Only a machine in a cloud sandbox takes its image's script.");
    if (SEAT && !fake) {
      if (cloudSetup()?.state === "running") return no(409, "It's being updated already.");
      const r = await seatAsk({ kind: "cloud.setup", command: c });
      if (r?.error) return r;
      try {
        fs.mkdirSync(CLI_HOME, { recursive: true });
        fs.writeFileSync(SETUP_MARK, JSON.stringify({ v: Number(v) || 0, started: Date.now() }));
      } catch {}
      log(`cloud setup: the machine's helper is running its image's script, to v${v}`);
      uplink?.infoChanged();
      return { started: true, v };
    }
    if (!fake && process.platform !== "linux") return no(409, "An image's script runs on a Linux machine in a cloud sandbox.");
    if (cloudSetup()?.state === "running") return no(409, "It's being updated already.");
    const file = path.join(CLI_HOME, "cloud-setup.sh");
    try {
      fs.mkdirSync(CLI_HOME, { recursive: true });
      fs.writeFileSync(file, String(script), { mode: 0o700 });
      fs.writeFileSync(SETUP_MARK, JSON.stringify({ v: Number(v) || 0, started: Date.now() }));
      const child = spawn(fake || "bash", [file], { detached: true, stdio: "ignore", env: cleanEnv() });
      child.on("error", (e) => log(`cloud setup: couldn't run its script: ${e.message}`));
      child.on("exit", () => uplink?.infoChanged());
      child.unref();
    } catch (e) {
      fs.rmSync(SETUP_MARK, { force: true });
      return no(500, `Couldn't start its script: ${e.message}`);
    }
    log(`cloud setup: running its image's script, to v${v}`);
    uplink?.infoChanged();
    return { started: true, v };
  };
  // A shared machine (seats.ts): its owner adds someone to it or takes them off from agentbook's page, and a member's
  // login reaches their seat. Both go to the machine's root helper through its spool, which this seat can write only
  // when it's the owner's (seat-helper.ts); the helper checks an add is signed by the owner's passkey itself.
  const seatAsk = async (req) => {
    if (!SEAT || !sharesHere(SEAT.name)) return no(409, "This machine isn't shared from here. On it, as root: agentbook-cli seat share <its owner's seat>.");
    const r = await askHelper(req);
    return r.error ? no(409, r.error) : r;
  };
  // A person's own secrets on their seat: names and values they typed on agentbook's page and signed. Kept in their
  // home, which only they read, and given to what their agentbook-cli starts from then on (its own environment, which
  // sessions and terminals inherit). Never sent up: the page hears their names only. Not names that would change what
  // runs (PATH, a loader's, agentbook's own).
  const SECRETS_FILE = path.join(CLI_HOME, "secrets.json");
  const UNSAFE_NAME = /^(PATH|HOME|SHELL|USER|LOGNAME|IFS|ENV|BASH_ENV|NODE_OPTIONS|NODE_PATH|PYTHONPATH|LD_.*|DYLD_.*|AGENTBOOK_.*|GIT_.*|SSH_.*)$/;
  commands["seat.secret"] = async ({ name, value }) => {
    if (!SEAT) return no(409, "Secrets are kept this way on a seat of a shared machine.");
    name = str(name, 128);
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name) || UNSAFE_NAME.test(name)) return no(400, `${name || "That"} can't be a secret's name here: it would change what runs, or isn't a name.`);
    const all = seatSecrets();
    if (typeof value === "string" && value) all[name] = value;
    else delete all[name];
    try {
      fs.mkdirSync(CLI_HOME, { recursive: true });
      fs.writeFileSync(`${SECRETS_FILE}.tmp`, JSON.stringify(all), { mode: 0o600 });
      fs.renameSync(`${SECRETS_FILE}.tmp`, SECRETS_FILE);
    } catch (e) {
      return no(500, `Couldn't keep it: ${e.message}`);
    }
    if (name in all) process.env[name] = all[name];
    else delete process.env[name];
    pageChanged();
    return { secrets: Object.keys(all).sort() };
  };
  commands["members.change"] = ({ change }) => seatAsk({ kind: "members.change", change });
  commands["members.enroll"] = ({ user, enroll }) => seatAsk({ kind: "members.enroll", user, enroll });
  commands["workspace.clone"] = async ({ url: asked }) => {
    const url = cloneUrl(str(asked, 1000));
    if (!url) return no(400, "That isn't a repo agentbook can clone.");
    const job = cloneHere(url);
    return { dir: job.dir, exists: !!job.exists, cloning: !job.exists };
  };
  // What Claude Code says when it won't start a background session in a folder it doesn't trust, and the folder it
  // names (the one it checked: the session's own, for one it wakes).
  const UNTRUSTED = /^Workspace not trusted\. Run `claude` in /;
  const untrustedIn = (error) => /^Workspace not trusted\. Run `claude` in (.+?) once and accept/.exec(error || "")?.[1] || null;
  // A thread whose session Claude Code wouldn't wake or resume (`l`, the start that failed), once what it refused for is
  // put right (`fix`: its folder trusted, Full access accepted): your messages that couldn't wake it for the same
  // (`same`) go again, as Try again sends them, or what you wrote to an ended one resumes it. (The server puts the start
  // that failed away once this answers, so it's done once.)
  const fixingFor = new Set(); // posts it's being put right for
  async function fixAndWake(l: Launch, same: (error: string | null | undefined) => boolean, fix: () => Promise<void>) {
    const s = state.sessions[l.post];
    if (fixingFor.has(s.id)) return {};
    fixingFor.add(s.id);
    try {
      await fix();
      const stuck = conversationOf(state, s.id).filter((m) => m.from === "human" && same(m.failed?.error));
      for (const m of stuck) commit({ t: "message.retry", post: s.id, mid: m.id });
      // Claude Code stopped an idle one before it refused to wake it: asleep now (syncRuntime), so it's woken.
      if (stuck.length) await syncRuntime().then(deliverQueued);
      else if (s.state === "done") return await resume(s, l.prompt, l.files, null, l.routine);
      return { post: s.id };
    } catch (e) {
      return no(500, e.message);
    } finally {
      fixingFor.delete(s.id);
    }
  }
  async function trustAndWake(l: Launch, dir: string) {
    const s = state.sessions[l.post];
    if (!s || !UNTRUSTED.test(l.error || "")) return no(409, "It didn't fail for want of trust.");
    if ((untrustedIn(l.error) || l.root) !== dir) return no(409, "That thread is in another folder.");
    return fixAndWake(l, (error) => /Workspace not trusted\. Run `claude` in /.test(error || ""), async () => {
      if (await withAgentConfig(configOfAgent(s.agent), () => trustFolder(dir))) log(`trusted ${dir} in Claude Code`);
    });
  }
  // A start Claude Code refused, made again in `cwd` once what it refused for is put right (`fix`), with what it was
  // given and told (its note: whose guest it is, what the pages it names showed): the same start, so its card goes back
  // to starting. One that was to take a thread over does that now, in the mode that thread leaves it, unless someone has
  // the thread by then (fallbacks.ts): what was put right stays so, for the next time.
  async function fixAndStart(l: Launch, cwd: string, fix: () => Promise<void>) {
    const taken = fallbacks.taken(l);
    if (!taken) return fallbacks.again(l, (mode) => startFixed(l, cwd, fix, mode));
    try {
      await fix();
    } catch (e) {
      return no(500, e.message);
    }
    return no(409, taken);
  }
  async function startFixed(l: Launch, cwd: string, fix: () => Promise<void>, mode = l.mode) {
    const sideOf = l.side_of ? state.sessions[l.side_of] : null;
    const sideRt = sideOf && !sideOf.cloud ? rtOf(sideOf) : null;
    if (l.side_of) {
      if (!sideOf) return no(404, "No such thread");
      if (!sideRt?.fork || !sideRt.info.caps.side || !sideOf.session_id || state.agents[sideOf.agent]?.kind !== sideRt.id) return no(409, "Only a Claude Code or Codex thread on this machine can go on in a side thread.");
      const refused = sideRt.fork.refuse?.(sideOf);
      if (refused) return no(409, refused);
    }
    commit({ t: "launch.retry", lid: l.id, ...(mode !== l.mode ? { mode: mode || null } : {}) }); // first, so a second tap finds it starting
    const prompt = givenTo(l, l.note);
    try {
      await fix();
      if (l.side_of && sideOf && sideRt?.fork) {
        const r = await sideRt.fork.side({ id: sideOf.session_id, cwd, prompt, ...(l.note ? { shown: withFiles(l.prompt, l.files) } : {}), lid: l.id, dirs: extraDirs(sideOf), ...(l.model ? { model: l.model } : {}), ...(l.effort ? { effort: l.effort } : {}), ...(sideOf.mode ? { mode: sideOf.mode } : {}), ...(l.mode && l.mode !== sideOf.mode ? { modePick: l.mode } : {}) });
        commit({ t: "launch.started", lid: l.id, session: r.id });
        log(`${sideOf.label}: started a side thread (${r.id})`);
        return { lid: l.id };
      }
      commit({ t: "launch.started", lid: l.id, session: (await withAgentConfig(configOfAgent(l.agent), () => claude.start({ cwd, prompt, lid: l.id, model: l.model || undefined, effort: l.effort || undefined, mode: mode || undefined, dirs: l.group ? [groupDir(l.group)] : [] }))).id });
      return { lid: l.id };
    } catch (e) {
      commit({ t: "launch.fail", lid: l.id, error: e.message });
      return no(500, e.message);
    }
  }
  // A folder you added as a workspace, trusted in Claude Code (see trustHere). With `lid`: a Claude Code session
  // that couldn't start because Claude Code didn't trust its folder, started again there once it does, with what
  // it was given. It's the same start, so its card goes back to starting. Or a thread's (trustAndWake).
  commands["folder.trust"] = async ({ path: dir, lid }) => {
    const l = lid ? state.launches[lid] : null;
    if (lid && !l) return no(404, "No such start.");
    if (l?.resume && l.post) return trustAndWake(l, dir);
    if (l && (!UNTRUSTED.test(l.error || "") || !l.named || l.resume || l.teleport || l.archived)) return no(409, "It didn't fail for want of trust.");
    const launchDir = l ? l.cwd || l.root : null;
    if (l && dir !== (untrustedIn(l.error) || launchDir) && dir !== launchDir) return no(409, "That start was in another folder.");
    const trust = async () => {
      if (await withAgentConfig(configOfAgent(l?.agent), () => trustFolder(dir))) log(`trusted ${dir} in Claude Code`);
    };
    if (l) return fixAndStart(l, launchDir || dir, trust);
    try {
      await trust();
      return { trusted: dir };
    } catch (e) {
      return no(500, e.message);
    }
  };
  // Claude Code's warning about Full access accepted, for the agent of a start it refused until then (full-access.ts):
  // a new thread or a side thread starts again, and a thread it wouldn't wake or resume goes on. A pipeline's step does as
  // its run is told to try that again.
  function acceptFull(agent: string) {
    if (withAgentConfig(configOfAgent(agent), () => acceptFullAccess())) log(`${state.agents[agent]?.name || agent}: Full access accepted in Claude Code`);
  }
  commands["claude.full"] = async ({ lid }) => {
    const l = state.launches[lid];
    if (!l) return no(404, "No such start.");
    const s = l.resume ? state.sessions[l.post] : null;
    if (!unaccepted(l.error) || l.archived || l.teleport || (l.resume ? !s : !l.named)) return no(409, "Full access isn't what stopped that start.");
    const accept = async () => acceptFull(s?.agent || l.agent);
    return s ? fixAndWake(l, unaccepted, accept) : fixAndStart(l, l.cwd || l.root, accept);
  };

  // What's in a folder; or, while macOS asks its person whether agentbook can open their Desktop, Documents or
  // Downloads, which of those it's asking about: the first look into one waits until they answer, on the Mac. A read
  // that waits takes one of the few threads every file here is read with, so while one does, no other starts.
  const ASKING_MS = Number(process.env.AGENTBOOK_ASKING_MS) || 25e3; // less than the server waits for a read
  let macAsks = "";
  async function entriesOf(dir: string): Promise<fs.Dirent[] | string> {
    const name = path.relative(real(os.homedir()) || os.homedir(), dir).split(path.sep)[0];
    const guarded = process.platform === "darwin" && ["Desktop", "Documents", "Downloads"].includes(name);
    if (guarded && macAsks) return macAsks;
    const read = fs.promises.readdir(dir, { withFileTypes: true });
    if (!guarded) return read;
    const slow = setTimeout(() => (macAsks = name), ASKING_MS / 5);
    const answered = () => {
      clearTimeout(slow);
      macAsks = "";
    };
    read.then(answered, answered);
    return Promise.race([read, new Promise<string>((r) => setTimeout(r, ASKING_MS, name).unref())]);
  }

  // This machine's folders, for picking one to add: the folders in `path` (your home folder to start), each
  // marked when it's a git checkout, with the repo it's a clone of. Above the folders the machine shares, only
  // the ones that lead to them (the gate's `only`), and none it leaves out (`but`); `pick` is whether this one can be
  // added. None of its reads is a sync one: everything else here would wait with one that waits for macOS (entriesOf).
  reads["read.folders"] = async ({ path: asked0 }, c: { only?: string[] | null; but?: string[]; pick?: boolean } = {}) => {
    const home = os.homedir();
    const asked = asked0 || home;
    if (!path.isAbsolute(asked)) return no(400, "A folder's path starts at /.");
    let dir: string;
    let entries: fs.Dirent[] | string;
    try {
      dir = await fs.promises.realpath(asked);
      entries = await entriesOf(dir);
      if (typeof entries === "string") return no(504, `macOS is asking on ${MACHINE} whether agentbook can open ~/${entries}. Answer there, then try again.`);
    } catch (e) {
      if (e.code === "ENOENT") return no(404, `There's no folder ${asked} on ${MACHINE}.`);
      if (e.code === "EPERM" && process.platform === "darwin") return no(403, `macOS keeps agentbook out of ${asked.replace(home, "~")}. Turn on access in System Settings › Privacy & Security › Files & Folders.`);
      return no(403, `agentbook can't read ${asked}.`);
    }
    const shown = await Promise.all(entries.map(async (e) => {
      if (e.name.startsWith(".") || c.but?.includes(e.name) || (c.only && !c.only.includes(e.name))) return false;
      return e.isDirectory() || (e.isSymbolicLink() && fs.promises.stat(path.join(dir, e.name)).then((s) => s.isDirectory(), () => false));
    }));
    const names = entries.filter((_, i) => shown[i]).map((e) => e.name);
    names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    const gitOf = async (p: string) => {
      if (!(await fs.promises.access(path.join(p, ".git")).then(() => true, () => false))) return { git: false };
      return { git: true, ...(await fs.promises.readFile(path.join(p, ".git", "config"), "utf8").then(remoteIn, () => null)) };
    };
    const folders = await Promise.all(names.slice(0, MAX_FOLDERS).map(async (name) => {
      const p = path.join(dir, name);
      return { name, path: p, ...(await gitOf(p)) };
    }));
    return { machine: MACHINE, home, path: dir, parent: dir === path.parse(dir).root ? null : path.dirname(dir), ...(await gitOf(dir)), pick: c.pick, folders, more: Math.max(0, names.length - MAX_FOLDERS) };
  };
  // A checkout's branches, for one the composer has no list of (no session has worked in it yet).
  reads["read.branches"] = async ({ root = "" }) => {
    if (!path.isAbsolute(root)) return no(400, "A folder's path starts at /.");
    const b = await branches(root).catch(() => null);
    return b || no(404, `${root} isn't a git checkout.`);
  };

  // Writing on an agent's wall starts a session in the background. Files you attach are named, with their
  // paths, at the end of its first prompt. A driver whose agents may run on another machine (OpenClaw's), where
  // a path here means nothing, sends the files themselves (`sendsFiles`).
  const ATTACHED = "Attached files:";
  function withFiles(prompt, files) {
    const attached = files.map((fid) => state.files.find((f) => f.id === fid)).map((f) => `- ${f.name}: ${store.files.path(f.stored)}`);
    return [prompt, attached.length ? `${ATTACHED}\n${attached.join("\n")}` : ""].filter(Boolean).join("\n\n");
  }
  // What a start's session is given: its prompt, what agentbook tells it with that, and its files.
  const givenTo = (l: Launch, note?: string | null): string => (l.goal ? goalCommand(l.goal) : withFiles([l.prompt, note].filter(Boolean).join("\n\n"), l.files || []));
  const filesOf = (ids) => ids.map((fid) => state.files.find((f) => f.id === fid)).filter(Boolean).map((f) => ({ id: f.id, name: f.name, size: f.size, path: store.files.path(f.stored) }));
  const launchId = () => `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  // A launch's session, started in `cwd`: by its agent's driver, or by Claude Code in the background. `note`: what
  // the pages and widgets its prompt names showed (from the server); `dirs`: folders it can write besides its own
  // (its group's).
  // `routine`: the routine it's a run of, whose name it's called by from the start.
  // `goal`: its prompt is a goal, which its agent takes alone.
  async function startSession({ agent, cwd, prompt, note = null, files = [], lid, model, effort, mode, locked = false, dirs = [], repo, routine = null, gateway = false, goal = false }) {
    const said = [prompt, note].filter(Boolean).join("\n\n");
    const rt = threads.runtimeOfAgent(agent) || byId("claude-code");
    const title = String(routine?.name || prompt.split("\n")[0]).trim().slice(0, 120) || undefined;
    const as = goal ? { text: prompt, also: withFiles(note || "", files) } : undefined;
    if (as?.also && rt.id === "claude-code") besideGoal.set(lid, as.also);
    // Its thread shows what you wrote (`shown`), not the note it was told with it.
    let on: unknown;
    if (rt.info.caps.attach === "upload") on = await rt.start({ agent, cwd, prompt: said, ...(note ? { shown: prompt } : {}), title, files: filesOf(files), lid, model, effort, mode, dirs, repo, ...(as ? { goal: as } : {}) });
    else on = await rt.start({ agent, cwd, prompt: withFiles(said, files), ...(note ? { shown: withFiles(prompt, files) } : {}), title, lid, model, effort, mode, ...(locked ? { locked } : {}), dirs, ...(gateway ? { gateway } : {}), ...(as ? { goal: as } : {}) });
    // What its runtime says it started on, when it says (Codex's does), for whoever asked for the start.
    const ran = (on || {}) as StartedOn;
    return { ...(ran.model ? { model: ran.model } : {}), ...(ran.effort ? { effort: ran.effort } : {}) };
  }
  // A start the server sent again: what it said the first time, once the session its runtime started then is found
  // (Claude Code's), or null to start it now, when it never got it. One whose runtime can't say, cloning or making
  // its worktree goes as before.
  async function startedAgain(l: Launch, note) {
    const said = { lid: l.id, cwd: l.cwd || l.root, ...(l.branch ? { branch: l.branch } : {}) };
    if (l.error) return no(500, l.error);
    const rt = threads.runtimeOfAgent(l.agent);
    if (!rt?.startedAgain || l.cloning || l.step) return null;
    if (l.post || l.session) return said;
    const session = await rt.startedAgain(l, givenTo(l, note));
    if (!session) return null;
    commit({ t: "launch.started", lid: l.id, session });
    return said;
  }
  // A thread for a page that names no folder works in one of its own here, in agentbook's folder (not one of the
  // person's, so there's nothing for the gate to check), and Claude Code trusts it, as trustHere allows.
  const PAGES_DIR = path.join(CLI_HOME, "pages");
  // A folder's name in one of those, from an id its server sent: never "." or "..", which would be the folder above
  // (agentbook's own, with its key and gate.json).
  const dirName = (id, none: string) => {
    const n = String(id).replace(/[^\w.-]+/g, "_").slice(0, 80);
    return !n ? none : /^\.+$/.test(n) ? n.replace(/\./g, "_") : n;
  };
  function pageDir(page) {
    const dir = path.join(PAGES_DIR, dirName(page, "new"));
    fs.mkdirSync(dir, { recursive: true });
    trustHere(fs.realpathSync(dir));
    return dir;
  }
  // The same for a thread started from a comment on a note that names no folder.
  const NOTES_DIR = path.join(CLI_HOME, "notes");
  function noteDir(note) {
    const dir = path.join(NOTES_DIR, dirName(note, "note"));
    fs.mkdirSync(dir, { recursive: true });
    trustHere(fs.realpathSync(dir));
    return dir;
  }
  // And for a thread you started yourself whose agents have no workspace to work in.
  const TALKS_DIR = path.join(CLI_HOME, "threads");
  function talkDir(talk) {
    const dir = path.join(TALKS_DIR, dirName(talk, "thread"));
    fs.mkdirSync(dir, { recursive: true });
    trustHere(fs.realpathSync(dir));
    return dir;
  }
  // And for a thread started with no workspace: a temp folder of its own, which the system clears in time. mkdtemp
  // makes it for this user alone, even in a /tmp others share. Threads show their folder's name, so that's `temp`.
  async function tempDir(agent?: string) {
    const dir = path.join(fs.mkdtempSync(TEMP_DIRS), "temp");
    fs.mkdirSync(dir);
    await trustHere(dir, agent);
    return dir;
  }
  // A start making its worktree when agentbook-cli stopped never finishes it: it says so, rather than showing it
  // making it forever.
  const WORKTREE_STEP = "Making its worktree";
  for (const l of Object.values(state.launches)) if (l.step === WORKTREE_STEP && !l.post && !l.error) commit({ t: "launch.fail", lid: l.id, error: "agentbook-cli stopped while it made this one's worktree. Start it again." });
  // Worktrees being checked out, by repo and branch, with the starts waiting for each: one on the same branch
  // meanwhile waits for it too, rather than starting in a half-made folder. Each hears how far it got.
  // A worktree being made: its folder, the promise of it made, and the starts waiting for it.
  interface Making {
    cwd: string;
    done?: Promise<unknown>;
    lids: Set<string>;
  }
  const making = new Map<string, Making>(); // by `${real root}\t${branch}`
  const makingKey = (root: string, branch) => `${fs.realpathSync(root)}\t${branch}`;
  function makeWorktree(root: string, cwd, branch, make): Making {
    const m: Making = { cwd, lids: new Set() };
    const key = makingKey(root, branch);
    let said = 0;
    m.done = make(({ done, total }) => {
      if (Date.now() - said < 1000) return;
      said = Date.now();
      for (const lid of m.lids) commit({ t: "launch.step", lid, step: WORKTREE_STEP, done, total });
    }).finally(() => making.delete(key));
    making.set(key, m);
    return m;
  }
  // Retry, on the card of a start that couldn't start (POST /api/launches/:id/retry): the start it was, sent again as it
  // went, to the same card, which goes back to starting. One that fails again before it's a start says why there.
  commands["post.start"] = async (b, _c = null, from = {}) => {
    if (!b.again) return startPost(b, null, from);
    const l = state.launches[String(b.lid || "")];
    if (!l?.error || l.archived || l.resume || l.teleport || l.side_of || l.agent !== b.agent || l.prompt !== str(b.prompt, 12000).trim()) return no(409, "That isn't a start that couldn't start.");
    commit({ t: "launch.retry", lid: l.id }); // first, so a second tap finds it starting
    const r = await startPost(b, l, from).catch((e) => no(500, e.message));
    if ("error" in r && state.launches[l.id] && !state.launches[l.id].error) commit({ t: "launch.fail", lid: l.id, error: r.error });
    return r;
  };
  // The runtimes whose threads start with their prompt alone: no context of agentbook's.
  const NO_CONTEXT = new Set<string>(["hermes", "openclaw"]);
  // `from`: the page it came from, which keeps the files sent with it (fetchFiles).
  async function startPost(b, again: Launch | null, from: { peer?: string } = {}) {
    const prompt = str(b.prompt, 12000).trim();
    if (!prompt) return no(400, "Say what the agent should do.");
    if (!/^[\w-]{1,100}$/.test(String(b.lid || ""))) return no(400, "That isn't a launch id.");
    const agent = b.agent;
    const runtime = rtOfAgent(agent);
    if (runtime && runtimeProviders.changing(runtime.id)) return no(409, "Finish provider setup before starting a new thread with this runtime.");
    // The group it's started in: it joins it when it starts (the server sees to that), and can write its folder.
    const group = b.group && /^[a-z0-9-]{1,80}$/.test(b.group) ? b.group : undefined;
    const dirs = group ? [groupDir(group)] : [];
    // The root its gate checked, whole; a page's, or a folder of the page's own; or, with none, its group's folder.
    const ownDir = !b.root && !b.clone && !(b.page && b.page !== "new" && b.page_root);
    let root = str(b.root, 2000) || (b.page ? (b.page !== "new" && b.page_root) || pageDir(b.page) : "") || (b.for_note ? noteDir(b.for_note) : "") || (b.for_talk ? talkDir(b.for_talk) : "") || (group ? dirs[0] : "");
    // With none of those it starts in a temp folder, if it works in folders at all. Not when it's to be on a branch.
    // Or in its app's own gateway (Hermes's), which has no folder.
    const gateway = !!b.gateway;
    if (gateway && !rtOfAgent(agent)?.channel?.on()) return no(409, `${rtOfAgent(agent)?.info.name || "Its app"}'s gateway isn't running on ${MACHINE}.`);
    if (gateway && (b.root || b.clone || b.worktree || b.branch || b.base || b.fresh)) return no(400, "A thread in the gateway works in no folder of yours.");
    if (gateway) root = "";
    const inTemp = !gateway && !root && !b.clone && (rtOfAgent(agent)?.info.caps.where ?? "folder") === "folder";
    if (inTemp && (b.worktree || b.branch || b.base || b.fresh)) return no(400, "Pick a folder for it to work in.");
    const lid = b.lid;
    // Its prompt is a goal (shared/goals.ts), which its agent's own /goal takes.
    const goal = b.goal === true;
    if (goal && (gateway || !runtime?.info.caps.goals)) return no(409, `${gateway ? `${runtime?.info.name || "This agent"}'s gateway` : runtime?.info.name || "This agent"} has no goals.`);
    if (goal && prompt.length > GOAL_MAX) return no(400, `A goal is ${GOAL_MAX.toLocaleString("en-US")} characters at most: this one is ${prompt.length.toLocaleString("en-US")}.`);
    // What it's told with its prompt. One whose app is given no context as it starts (contextFor) hears there that it's
    // on Admin, or that it leads.
    const place = str(b.where, 1000).trim() || null;
    const toldHere = runtime && NO_CONTEXT.has(runtime.id);
    const note = [b.note, toldHere && b.admin === true && `agentbook: ${adminFacts(personNamed(), MACHINE, place, goal && !place)}`, toldHere && goal && !b.over && `agentbook: ${leadFacts(personNamed(), { text: prompt }, { where: place, asks: b.admin !== true })}`].filter(Boolean).join("\n\n") || null;
    // The server sends a start again when agentbook-cli stopped before answering it (restarted while `claude --bg`
    // ran): the session Claude Code started for it then is its own, rather than a second one.
    if (state.launches[lid] && !again) {
      const started = await startedAgain(state.launches[lid], note);
      if (started) return started;
    }
    if (inTemp) root = state.launches[lid]?.root || (await tempDir(agent));
    else if (ownDir && root) await trustHere(fs.realpathSync(root), agent);
    const files = await fetchFiles(b.files || [], null, undefined, from);
    const model = modelName(b.model) || undefined;
    if (b.model && !model) return no(400, "That isn't a model name.");
    const effort = b.effort ? str(b.effort, 20).trim() : undefined;
    if (effort && !/^[a-z]+$/.test(effort)) return no(400, "That isn't an effort level.");
    // How much it may do without asking: one of the modes its runtime offers, or none for its agent's own default.
    // On Admin (shared/admin.ts), Full access, where agentbook starts it in a mode at all; `where`, as post.mode's.
    const has = startModesOf(agent);
    // A step of a pipeline (`locked`) on an agent with no modes is in Ask: agentbook asks before what it does for one.
    const startModes: readonly Mode[] = has.length || !b.locked ? has : ["ask"];
    const admin = b.admin === true;
    if (admin && !(runtime && takesAdmin(runtime.id))) return no(409, `${runtime?.info.name || "This agent"} has none of agentbook's tools, so none of those threads can be on Admin.`);
    const where = admin ? str(b.where, 1000).trim() || null : null;
    const mode = admin ? (!gateway && startModes.includes("full") ? "full" : undefined) : (!gateway && b.mode) || undefined;
    if (mode && !(isMode(mode) && startModes.includes(mode))) return no(400, "The agent can't start in that mode.");
    const task = str(b.task, 500).trim() || undefined;
    const page = b.page || undefined;
    const routine = b.routine || undefined;
    // The thread it takes over (fallbacks.ts): never the server's to say.
    const over = b.over || undefined;
    // Started from a preset: its name, which the thread's name takes with a number (store.ts's stamp).
    const bird = presetNameFrom(b.bird) || undefined;
    // The thread that started it (its gate checked).
    const started_from = typeof b.started_from === "string" && state.sessions[b.started_from] ? b.started_from : undefined;
    // The repo a thread that doesn't run here clones where it runs (Claude Agent, Devin): nothing's cloned here.
    const repo = rtOfAgent(agent)?.info.caps.where === "repo" ? str(b.repo, 1000).trim() || undefined : undefined;
    const start = (cwd) => startSession({ agent, cwd, prompt, note, files, lid, model, effort, mode, locked: b.locked === true, dirs, repo, routine, gateway, goal });
    // A repo this machine has no checkout of: clone it into the clone folder (or use a checkout of it already
    // there, or wait for the clone adding its workspace started), then start in it. A clone can take minutes, so
    // this answers right away and the post shows it cloning, then starting, or why it couldn't.
    if (b.clone) {
      const url = cloneUrl(str(b.clone, 1000));
      if (!url) return no(400, "That isn't a repo agentbook can clone.");
      const job = cloneHere(url);
      commit({ t: "launch.add", lid, agent, root: job.dir, prompt, files, named: claudeAgent(agent), cloning: job.exists ? null : job.repo, task, page, model, effort, mode, routine, group, bird, noted: note ? true : undefined, own: typeof b.own === "string" ? b.own : undefined, started_from, over, ...(goal ? { goal: prompt } : {}), ...(admin ? { admin, ...(where ? { admin_in: true } : {}) } : {}) });
      (async () => {
        const dir = await job.promise;
        if (!job.exists) commit({ t: "launch.cloned", lid });
        await start(dir);
      })().catch((e) => commit({ t: "launch.fail", lid, error: e.message, note }));
      return { lid, cwd: job.dir, cloning: !job.exists };
    }
    // Another branch, a new one, or a worktree: get the checkout ready first, refusing to switch a folder that
    // has uncommitted changes or another session working in it.
    // Retried, after its worktree was made: there again, rather than in a second one.
    const kept = again?.cwd && again.branch && b.worktree && !b.branch && !b.base && fs.existsSync(again.cwd) ? again.branch : "";
    const branch = str(b.branch, 200).trim() || kept;
    const base = str(b.base, 200).trim();
    // On a shared machine the code in /work is everyone's, so a thread that wasn't told where to work gets a worktree
    // of its own: two people's agents don't edit the same files at once.
    const worktree = !!b.worktree || (b.worktree === undefined && !branch && !base && sharedWork(root));
    let cwd = root;
    let onBranch;
    let make;
    const refresh = () => {
      gitCache.delete(root);
      branchesOf(root, true);
    };
    let m = worktree && branch && !base ? making.get(makingKey(root, branch)) : null;
    if (m) {
      cwd = m.cwd;
      onBranch = branch;
    } else if (worktree || branch || base || b.fresh) {
      const inFolder = (s) => s.cwd && (s.cwd === root || s.cwd.startsWith(root + path.sep)) && !s.cwd.startsWith(path.join(root, ".claude", "worktrees") + path.sep);
      const busy = Object.values(state.sessions).find((s) => s.state !== "done" && !s.cloud && inFolder(s));
      try {
        ({ cwd, branch: onBranch, make } = await prepare({ root, worktree, branch, fresh: !!b.fresh, base, prompt, busy: busy && calledIn(busy) }));
      } catch (e) {
        return no(409, e.message);
      } finally {
        refresh();
      }
    }
    // Who can see it, when it differs from its agent: kept on the post once its session registers.
    const visibility = isLevel(b.visibility) ? b.visibility : undefined;
    if (make) m = makeWorktree(root, cwd, onBranch, make);
    commit({ t: "launch.add", lid, agent, root, cwd: cwd !== root ? cwd : undefined, branch: onBranch, prompt, files, named: claudeAgent(agent), visibility, task, page, model, effort, mode, routine, group, bird, noted: note ? true : undefined, note: over ? note : undefined, own: typeof b.own === "string" ? b.own : undefined, started_from, over, ...(goal ? { goal: prompt } : {}), ...(admin ? { admin, ...(where ? { admin_in: true } : {}) } : {}), ...(m ? { step: WORKTREE_STEP } : {}) });
    // A new worktree is checked out first, which can take minutes (in a 62k-file monorepo), so this answers right
    // away and the post shows how far the checkout got (every second or so), then starting, or why it couldn't.
    if (m) {
      m.lids.add(lid);
      (async () => {
        try {
          await m.done;
        } finally {
          m.lids.delete(lid);
          refresh();
        }
        commit({ t: "launch.step", lid, step: null });
        await start(cwd);
      })().catch((e) => commit({ t: "launch.fail", lid, error: e.message, note }));
      return { lid, cwd, branch: onBranch, making: true };
    }
    try {
      const on = await start(cwd);
      return { lid, cwd, branch: onBranch, ...on };
    } catch (e) {
      commit({ t: "launch.fail", lid, error: e.message, note });
      return no(500, e.message, { lid });
    }
  }

  // Writing on an ended post resumes its conversation in the background (`claude --resume … --bg`), with your
  // message as its next prompt. Its post comes back when it starts.
  const resuming = (s: Session) => Object.values(state.launches).some((l) => l.resume && l.post === s.id && !l.error && s.launch !== l.id && !failedSince(s, l) && Date.now() - Date.parse(l.at) < RESUME_WAIT_MS);

  // Claude Code finds a conversation by the folder it started in, whose path names the transcript's folder
  // (~/.claude/projects/-Users-me-dev-app), so resume there.
  function resumeDir(s: Session) {
    const dirs = [s.cwd, s.root].filter(Boolean);
    const project = s.transcript && path.basename(path.dirname(s.transcript));
    return dirs.find((d) => d.replace(/[^a-zA-Z0-9]/g, "-") === project) || dirs[0];
  }
  // A thread whose folder is gone (another tool cleaned up its worktree) can't be resumed: Claude Code finds a
  // conversation by the folder it started in. Its page asks what can put the folder back when it opens it, ended
  // (git.ts goneFolder), and puts it back with a button (folder.restore).
  // Its agent hears what happened with the next message it gets.
  reads["read.folder"] = async ({ post }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    if (!rtOf(s)?.info.caps.keepsFolder || !s.session_id) return { gone: null };
    const gone = await goneFolder({ cwd: resumeDir(s), root: s.root, branch: s.branch });
    // The thread working in the folder that has its branch, to go to instead.
    const real = (p) => {
      try {
        return fs.realpathSync(p);
      } catch {
        return p;
      }
    };
    const by = gone?.taken && Object.values(state.sessions).filter((x) => x.id !== post && x.cwd && real(x.cwd) === real(gone.taken)).sort((a, b) => String(b.updated).localeCompare(String(a.updated)))[0];
    return { gone: by ? { ...gone, taken_by: by.id, taken_label: calledIn(by) || null } : gone };
  };
  commands["folder.restore"] = async ({ post, way }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    if (!rtOf(s)?.info.caps.keepsFolder || !s.session_id) return no(409, "agentbook doesn't keep this thread's folder.");
    const cwd = resumeDir(s);
    let g;
    try {
      g = await restoreFolder({ cwd, root: s.root, branch: s.branch, way });
    } catch (e) {
      return no(500, `Couldn't put its folder back: ${e.message}`);
    }
    if (!g) return {}; // back already
    // The thread reads it short, with ~ for home; its agent gets whole paths.
    const home = os.homedir();
    const what = (full) => {
      const at = full || !cwd.startsWith(home + path.sep) ? cwd : `~${cwd.slice(home.length)}`;
      if (way === "empty") return `made an empty folder at ${at}, where its folder was`;
      if (way === "copy") return `put a copy of ${s.branch} (${g.sha}, not on the branch${full ? `: ${g.taken} has it` : ""}) at ${at}, where its folder was`;
      if (way === "base") return `checked out ${g.base} (${g.sha}) at ${at}, where its folder was: ${s.branch} is gone`;
      return `checked out ${s.branch} (${g.sha}${g.remote ? ", from origin" : ""}) at ${at}, where its folder was`;
    };
    commit({ t: "message.add", post, from: "agent", via: "dash", text: `agentbook ${what(false)}.` });
    restored.set(post, `agentbook: your folder was deleted after your last turn, and agentbook ${what(true)}. ${way === "empty" ? "It's empty: your repo's files aren't in it." : "Anything you hadn't committed there is gone."}`);
    return {};
  };

  // An ended thread taken up again with what you wrote, as its next prompt, by its runtime (Claude Code's: `claude
  // --resume … --bg`).
  async function resume(s: Session, text, files, note = null, routine = null, command = null, ping = null, hook = null, poll = null, own: string | undefined = undefined, goal = false) {
    const rt = rtOf(s);
    if (!rt?.resume) return no(409, "This thread has ended, and agentbook can't resume it.");
    return rt.resume(s, { text, files, note, routine, ping, hook, poll, goal, command, own });
  }

  // An agent's routines and their runs: they're how it's set up, like its folders. Claude's are on claude.ai and
  // in its posts (loops), OpenClaw's are its cron jobs, Codex's the ChatGPT app's automations. A run is read from
  // its own session; Run now and Pause act on the routine.
  const gatewayError = (e, d) => {
    const name = d?.routines?.where || d?.info?.name;
    // Upstream 401s (e.g. claude.ai / OpenClaw auth) aren't agentbook session sign-outs:
    // forwarding 401 would make the page call signedOut() and reload-loop.
    const status = e.status && e.status < 500 && e.status !== 401 ? e.status : 502;
    return no(status, name && !e.message.startsWith(name) ? `${name}: ${e.message}` : e.message);
  };
  const routinesDriver = (id: string) => {
    const d = routinesOfAgent(id);
    return state.agents[id] && d?.routines ? d : null;
  };
  reads["read.agent_routines"] = async ({ agent }) => {
    const d = routinesDriver(agent);
    if (!d) return no(404, "No such agent");
    try {
      return (await d.routines.list(agent)) ?? no(404, "No routines here");
    } catch (e) {
      return gatewayError(e, d);
    }
  };
  // How much of its plan's usage limits an agent has used (limits.ts): Claude Code's on claude.ai, Codex's ChatGPT
  // plan's, the providers' its OpenClaw gateway signs in to. Hermes's aren't known.
  reads["read.agent_limits"] = async ({ agent }) => {
    const d = routinesOfAgent(agent);
    if (!state.agents[agent] || !d?.limits) return no(404, "No such agent");
    try {
      return (await d.limits.read(agent)) ?? no(404, "No usage limits here");
    } catch (e) {
      return gatewayError(e, d);
    }
  };
  reads["read.agent_routine"] = async ({ agent, job, offset = 0, occurrence, history, before = "" }) => {
    const d = routinesDriver(agent);
    if (!d) return no(404, "No such agent");
    try {
      offset = Math.max(0, Math.floor(Number(offset) || 0));
      const page = await d.routines.get(agent, job, { offset, brief: !!history }) as { routine?: { source?: string }; runs: { id: string; at: string }[] };
      if (!page) return no(404, "No such routine");
      const source = page.routine?.source;
      if (history && history !== source) return no(409, "Source changed. Reload Flows.");
      if (!source || !Array.isArray(page.runs)) return page;
      const x = providerRuns.page(source, job, offset, page, history ? before : undefined);
      if (history) return { runs: x.runs, total: x.total, available: x.available, more: x.more, next: x.next, error: x.error, bytes: x.bytes };
      return { ...x, ...(occurrence ? { selected: providerRuns.get(source, job, occurrence) } : {}) };
    } catch (e) {
      return gatewayError(e, d);
    }
  };
  reads["read.agent_routine_run"] = async ({ agent, job, session }) => {
    const d = routinesDriver(agent);
    if (!d) return no(404, "No such agent");
    try {
      return (await d.routines.run?.(agent, job, str(session, 500))) ?? no(404, "No such run");
    } catch (e) {
      return gatewayError(e, d);
    }
  };
  commands["routine.do"] = async ({ agent, job, action }) => {
    const d = routinesDriver(agent);
    if (!d) return no(404, "No such agent");
    try {
      const r = await d.routines.act?.(agent, job, action);
      return r === false ? no(404, "No such routine") : {};
    } catch (e) {
      return gatewayError(e, d);
    }
  };
  // An agent's workspace (an OpenClaw agent's own folder, on its gateway's machine, or Hermes's own files): what's in
  // it (or in one of its folders, `dir`, by its path from its root), and one of its files (or folders), opened as a
  // post's are.
  const workspaceDriver = (id: string) => {
    const d = rtOfAgent(id);
    return state.agents[id] && d?.workspace ? d : null;
  };
  reads["read.agent_files"] = async ({ agent, dir = "" }) => {
    const d = workspaceDriver(agent);
    if (!d) return no(404, "No such agent");
    const parts = String(dir).split("/").filter(Boolean);
    if (parts.some((p) => p === "." || p === "..")) return no(400, "Which folder?");
    try {
      const r = await d.workspace.list(agent, parts.join("/"));
      return r === null ? no(404, "No workspace here") : { ...r, host: d.remote?.machine() || null };
    } catch (e) {
      return no(e.status || 502, e.status ? e.message : `${d.info.name}: ${e.message}`);
    }
  };
  reads["read.agent_file"] = async ({ agent, path: asked }) => {
    const d = workspaceDriver(agent);
    if (!d) return no(404, "No such agent");
    if (!String(asked || "").trim()) return no(400, "Which file?");
    return driverFile(d, (p) => d.workspace.read(agent, p), `ws:${agent}`, String(asked).trim(), !!d.files?.streams?.());
  };
  // One skill's SKILL.md, when it can be found on this machine, or, for an agent on another machine (OpenClaw's,
  // on its gateway's), when its driver hands it over.
  reads["read.skill"] = async ({ agent, name, roots = [] }) => {
    const sessions = Object.values(state.sessions).filter((s) => s.agent === agent).sort((a, b) => a.started.localeCompare(b.started));
    let listed = null;
    for (const s of sessions) listed = (s.skills || []).find((k) => k.name === name) || listed;
    const d = rtOfAgent(agent);
    if (d && !d.info.caps.localFiles) {
      const text = listed?.file && d.workspace?.skillFile ? await d.workspace.skillFile(agent, listed.file).catch(() => null) : null;
      return text != null ? { doc: splitFrontmatter(text.slice(0, 200_000)), file: listed.file } : { doc: null, file: null };
    }
    const file = listed?.file && fs.existsSync(listed.file) ? listed.file : withAgentConfig(configOfAgent(agent), () => findSkillFile(name, [...new Set([...sessions.map((s) => s.root || s.cwd), ...roots].filter(Boolean))]));
    if (!file) return { doc: null, file: null };
    try {
      return { doc: splitFrontmatter(fs.readFileSync(file, "utf8").slice(0, 200_000)), file: file.replace(os.homedir(), "~") };
    } catch {
      return { doc: null, file: null };
    }
  };
  // Where Claude Code keeps a skill: "plugin:skill" in an installed plugin (or this one), "dir/sub:skill" in a
  // subfolder's .claude/skills, a bare name in a project's or the user's skills folder.
  function findSkillFile(name, roots) {
    const cut = name.lastIndexOf(":");
    const prefix = cut > 0 ? name.slice(0, cut) : null;
    const skill = cut > 0 ? name.slice(cut + 1) : name;
    const safe = (part) => /^[\w.-]+$/.test(part) && part !== "." && part !== "..";
    if (!safe(skill) || (prefix && !prefix.split("/").every(safe))) return null;
    const claude = agentDirectory("claude-code");
    const inDir = (dir) => path.join(dir, skill, "SKILL.md");
    const subdirs = (dir) => {
      try {
        return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name));
      } catch {
        return [];
      }
    };
    const tries = [];
    if (prefix) {
      if (prefix === "agentbook") tries.push(inDir(path.join(PLUGIN_ROOT, "skills")));
      try {
        const installed = (JSON.parse(fs.readFileSync(path.join(claude, "plugins", "installed_plugins.json"), "utf8")) as { plugins?: Record<string, { installPath: string }[]> }).plugins || {};
        for (const [key, entries] of Object.entries(installed)) if (key.split("@")[0] === prefix) for (const e of entries) tries.push(inDir(path.join(e.installPath, "skills")));
      } catch {}
      for (const market of subdirs(path.join(claude, "plugins", "marketplaces"))) tries.push(inDir(path.join(market, "plugins", prefix, "skills")));
      for (const root of roots) tries.push(inDir(path.join(root, prefix, ".claude", "skills")));
    }
    for (const root of roots) tries.push(inDir(path.join(root, ".claude", "skills")));
    tries.push(inDir(path.join(claude, "skills")));
    for (const bucket of subdirs(path.join(claude, "skills", "synced"))) tries.push(inDir(bucket));
    return tries.find((f) => fs.existsSync(f)) || null;
  }

  // A SKILL.md's YAML frontmatter, enough of it for the description; the rest is markdown.
  function splitFrontmatter(text) {
    const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (!m) return { description: "", body: text.trim() };
    const lines = m[1].split(/\r?\n/);
    let description = "";
    const i = lines.findIndex((l) => /^description:/.test(l));
    if (i >= 0) {
      const first = lines[i].replace(/^description:\s*/, "");
      const more = [];
      for (const l of lines.slice(i + 1)) {
        if (!/^\s+\S/.test(l)) break;
        more.push(l.trim());
      }
      description = (/^[>|][-+]?$/.test(first) ? more : [first, ...more]).join(" ").trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
    }
    return { description, body: text.slice(m[0].length).trim() };
  }

  // A page routine's code, once, as the server asks: what it returned, unchecked (the server checks it against
  // the page and writes it), and its log.
  // A group's files as they stand on the server: its folder here is made the same (group-files.ts).
  // Only as this machine's own server says: another page of its person's sends that server the group (server/records.ts),
  // which may know it by another id.
  commands["group.sync"] = async ({ gid, files = [], archived = false }, _c, from: { peer?: string } = {}) => {
    if (!/^[a-z0-9-]{1,80}$/.test(gid)) return no(400, "That isn't a group.");
    if (from.peer && peerUplinkOf(from.peer) !== uplink) return {};
    await groupFiles.sync(gid, files, { archived });
    return {};
  };
  // The group a post is in now (null: none), as its server says.
  commands["post.group"] = async ({ post, gid = null }) => {
    if (!state.sessions[post]) return no(404, "No such thread");
    if (gid && !/^[a-z0-9-]{1,80}$/.test(gid)) return no(400, "That isn't a group.");
    commit({ t: "session.group", post, gid });
    if (gid) groupDir(gid);
    return {};
  };
  // The task that ships a post is in now (null: none), as its server says: it hears its news. (session.wip keeps
  // its name from when these were WIPs.)
  commands["post.wip"] = async ({ post, sid = null }) => {
    if (!state.sessions[post]) return no(404, "No such thread");
    if (sid && !/^k[0-9a-z]{6,18}$/.test(sid)) return no(400, "That isn't a task.");
    if ((state.sessions[post].wip || null) !== sid) commit({ t: "session.wip", post, sid });
    return {};
  };
  // The page a post's person put it on by hand (null: took it off one), as its server says: it hears so.
  commands["post.page"] = async ({ post, pid = null }) => {
    if (!state.sessions[post]) return no(404, "No such thread");
    if (pid && !/^[\w.-]{1,120}$/.test(pid)) return no(400, "That isn't a page.");
    if (state.sessions[post].paged?.page !== pid) commit({ t: "session.paged", post, pid });
    return {};
  };
  // A code block of one of a post's messages, run in its folder (runs.ts), and one running, stopped.
  commands["post.run"] = async (args, c) => codeRuns.start(args, c?.by || null);
  commands["post.mcp_app"] = async ({ post, step, call }) => {
    const s = state.sessions[post];
    if (s && !s.cloud && !s.off && connectorStep(step)) {
      const original = connectorApps.get(post, step);
      if (!original) return no(404, "The original connector result is unavailable.");
      if (call !== undefined && (!call || typeof call.name !== "string" || !call.name || !isObject(call.arguments) || size(call) > APP_CALL_BYTES || handedIn(JSON.stringify(call.arguments)).length))
        return no(403, "Invalid app arguments or Vault data.");
      // The owner reviewed the exact call in the host. Only this owner command reaches
      // /mcp/app. An agent's /mcp/call cannot supply a step or claim approval.
      const r = await ask("POST", "/mcp/app", { ...agentMe(post), id: original.id, ...(call ? { call } : {}) }, 88e3);
      if (r.error) return no(r.status || 502, r.error);
      if (call && r.result) return { result: r.result };
      if (!call && r.view) return { view: { ...r.view, input: original.input, result: original.result } };
      return no(502, "The connector returned an invalid app response.");
    }
    const rt = s && !s.cloud && !s.off && rtOf(s);
    if (!rt?.mcpApp) return no(404, "No MCP app for this thread.");
    return rt.mcpApp(s, step, call);
  };
  commands["post.run_stop"] = async (args) => codeRuns.stop(args);
  // A routine for no page and no thread runs its commands in the home folder.
  commands["page_routine.run"] = async (args) => {
    const root = args.root || os.homedir();
    if (!args.worktree) return routineRunner.execute({ ...args, root });
    if (!args.root || !args.visit || args.live || args.check) return no(400, "Choose a Git checkout for the run.");
    return pipelines.withCodeTree(root, args.rid, args.visit, (cwd) => routineRunner.execute({ ...args, root: cwd }));
  };
  // A thread's terminal, opened (or the one it has).
  commands["term.lease"] = async ({ tid }) => (terminals.renew(tid) ? {} : no(404, "No such terminal"));
  commands["term.open"] = async ({ tid, post, cols, rows }) => {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread");
    if (s.cloud) return no(409, "It runs in the cloud, so there's no folder of it here.");
    const dir = s.cwd || s.root;
    if (!dir || !fs.existsSync(dir)) return no(410, dir ? `${dir} isn't there any more.` : "It has no folder on this machine.");
    if (!uplink) return no(503, "This machine isn't logged in to a server.");
    try {
      return await terminals.start({ tid, post, cwd: dir, cols, rows });
    } catch (e) {
      return no(e.status || 500, e.message);
    }
  };

  /* ---------- the gate: what this machine lets its server make it do (gate.ts) ---------- */

  const followed = () => Object.values(state.sessions).filter((s) => !s.cloud && !rtOf(s)?.files?.read);
  const gate = createGate({
    home: HOME,
    // What it shares without being told: its clone folder, and the checkouts and worktrees its agents worked in here.
    // (A session's root is its checkout, or the folder it ran in, as its hooks say at hello.)
    roots: () => [cloneDir(), ...followed().flatMap((s) => [s.root, s.cwd]).filter(Boolean)],
    readRoots: () => [cloneDir(), ...followed().filter((s) => !retiredThread(s)).map((s) => s.root || s.cwd)],
    // A post's own folder, and the files it touched: the ones it changed, and the pictures its agent saw (a
    // screenshot it took, a picture it read), wherever they are.
    postOf: async (post) => {
      const s = state.sessions[post];
      if (!s) return null;
      if (rtOf(s)?.files?.read) return { elsewhere: true };
      const ed = s.cloud ? null : await editsOf(s).catch(() => null);
      const base = s.cwd || s.root;
      const changed = (ed?.edits || []).map((e) => e.path).filter(Boolean).map((p) => (path.isAbsolute(p) || !base ? p : path.resolve(base, p)));
      return { dirs: [s.cwd, s.root].filter(Boolean), files: [...changed, ...(s.cloud ? [] : rtOf(s)?.files?.pictures?.(s) || [])], retired: retiredThread(s) };
    },
    report: (line) => commit({ t: "machine.audit", ...line }),
    notify: notifyHere,
    log,
    hosted,
    // Whether one of its threads is on Admin (shared/admin.ts), and who that is, for the line its messages go in under.
    adminOf: (post) => {
      const s = state.sessions[post];
      return s?.admin && !s.cloud && !s.off ? { label: s.label, agent: state.agents[s.agent]?.name || null } : null;
    },
    // Whether one leads by a goal its person set, while that runs (shared/goals.ts), the same.
    leadOf: (post) => {
      const s = state.sessions[post];
      return s && leads(s) && !s.cloud && !s.off ? { label: s.label, agent: state.agents[s.agent]?.name || null } : null;
    },
    hasGoal: (post) => {
      const s = state.sessions[post];
      return goalGiven(s) && !s.cloud && !s.off;
    },
    // Any of its threads, the same, and whether one started another (shared/subthreads.ts).
    threadOf: (post) => {
      const s = state.sessions[post];
      return s && !s.cloud && !s.off ? { label: s.label, agent: state.agents[s.agent]?.name || null } : null;
    },
    startedBy: (post, by) => startedBy(state, post, by),
    // What its threads wait for with ab_when (hooks.ts): a wake goes in only with one of them, which it ends.
    hookOf: (post, id) => state.sessions[post]?.when?.[id] || null,
    hookTaken: (post, id, expired) => commit({ t: "session.when", post, id, off: expired ? "expired" : "fired" }),
    ownPage: () => [page(), address(), forPhone()].filter(Boolean).map(asLocalhost),
  });
  // What its agents did before agentbook followed them, and bringing in as much as its person picks (history.ts):
  // the welcome card's.
  const history = createHistory({ machine: MACHINE, dir: CLI_HOME, state, gate, runtimes: () => runtimes, changed: () => (pageChanged(), uplink?.push()), log });
  // Once, the first time this runs here: a machine with threads has hooks that send no key yet (see keyRefused).
  if (typeof gate.settings().local_key !== "boolean") gate.agree({ local_key: !Object.keys(state.sessions).length });
  // The threads live now, whose hooks may be from before signed calls: waited for until they call with the key, end
  // or fall asleep (keyOnWhenDone). Agentbook's own drivers' threads take addresses from this one, with their key.
  if (gate.settings().local_key === false)
    for (const [proc, post] of Object.entries(state.procs)) {
      const s = state.sessions[post];
      if (s && s.state !== "done" && !s.asleep && claudeThread(s)) before.add(proc);
    }
  // A command waits for an OK on this machine: a notification says so (macOS).
  function notifyHere(c) {
    if (process.platform !== "darwin" || process.env.AGENTBOOK_NOTIFY === "0") return;
    const text = `@${c.by || "someone"} wants this machine to do ${c.kind}. Run agentbook-cli approve to see it.`;
    execFile("osascript", ["-e", `display notification ${JSON.stringify(text)} with title "agentbook"`], { timeout: 8000 }, () => {});
  }

  // A command or a read from the server: through the gate (its kind, its fields, whose it is, where it reaches,
  // how often), done, and answered.
  // `from.peer`: it came from another machine of its person's page (linked: server/mesh.ts), not its own server's;
  // `from.machine`: that machine's id on the relay; `from.url`: that page's address.
  async function onCommand(c, from: Partial<From> = {}) {
    // Keep the decision that was pending on arrival. Never put local state in
    // the signed payload, or use a later approval after an asynchronous gate.
    const before = c.kind === "post.pipeline" ? pipelines.beforePermission(c.args) : undefined;
    const firstKeys = c.kind === "mesh.hubs" ? await firstKeysOf(c.args?.list) : [];
    const refused = await gate.check(c, { owner: owner?.username || null, elsewhere: !!from.peer, from: from.peer ? from : null, firstKeys });
    if (refused) return no(refused.status, `agentbook-cli refused it: ${refused.error}`);
    const fn = commands[c.kind] || reads[c.kind];
    if (!fn) return no(501, `agentbook-cli doesn't do ${c.kind} yet`);
    // A thread its person stopped following takes nothing from agentbook until they follow it again.
    if (commands[c.kind] && c.kind !== "post.off" && isOff(c.args?.post)) return no(409, "This thread is off agentbook. Follow it again first.");
    // A start that said why not before it was one (a file it couldn't fetch, a folder that's busy) is tried again when
    // it's sent again (gate.ts, didntStart), as the page sends it once you do. One that failed with a card of its own
    // on the page goes again from there (Retry).
    const didnt = () => {
      if (!(c.kind === "post.start" && state.launches[String(c.args?.lid || "")])) gate.didntStart(c.cid);
    };
    try {
      const r = await fn(c.args || {}, c, from, before);
      if (r && typeof r === "object" && "error" in r) didnt();
      return r;
    } catch (e) {
      didnt();
      throw e;
    }
  }

  /* ---------- this machine's own routes, on loopback ---------- */

  // Only this machine's sessions reach these: from this machine, by its own name for itself (so a web page you
  // visit can't reach them through DNS rebinding).
  const LOCAL = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`]);
  const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
  const fromHere = (req) => LOOPBACK.has(req.socket.remoteAddress) && LOCAL.has(req.headers.host || "");
  const sessionRoute = (req, url) => isSessionRoute(req.method, url.pathname);

  // What changes something comes from a process on this machine, never a web page you visit (whose browser would
  // send it from here too): another site can't post as a session.
  function sameSite(req) {
    if (req.method === "GET" || req.method === "HEAD") return true;
    const origin = req.headers.origin;
    if (origin && origin !== "null") {
      try {
        if (new URL(origin).host !== req.headers.host) return false;
      } catch {
        return false;
      }
    } else if (origin === "null") return false;
    const site = req.headers["sec-fetch-site"];
    return !site || site === "same-origin" || site === "none";
  }

  // A request for this machine's sessions: handled (true), or not one of theirs (false).
  async function handle(req, res, url) {
    if (!sessionRoute(req, url)) return false;
    if (!sameSite(req)) {
      fail(res, 403, "agentbook only takes changes from its own page.");
      return true;
    }
    if (!fromHere(req)) {
      fail(res, 403, "That's for this machine's own sessions.");
      return true;
    }
    // A signed call: checked against its body too, and its answer proves it's from here (x-agentbook-proof).
    const auth = req.headers[AUTH_HEADER];
    if (auth) {
      if (req.method !== "GET" && req.method !== "HEAD" && !req.rawBody) {
        try {
          req.rawBody = await readBody(req, true);
        } catch (e) {
          fail(res, 413, e.message);
          return true;
        }
      }
      req.signed = signedBy(auth, req.method, req.url, req.rawBody || "");
      if (req.signed) res.setHeader(PROOF_HEADER, proofOf(localKey, req.signed.nonce));
    }
    heard(procOfCall(url), localKeyOk(req) || mcpKeyOk(url));
    if (keyRefused(req, url)) {
      fail(res, 403, "That takes this machine's key (cli/local.key), which agentbook's own hooks and tools sign with.");
      return true;
    }
    try {
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = url.pathname.match(r.re);
        if (!m) continue;
        const params = Object.fromEntries(Object.entries<string>(m.groups || {}).map(([k, v]) => [k, (() => { try { return decodeURIComponent(v); } catch { return v; } })()]));
        await r.handler(req, res, { params, query: url.searchParams });
        return true;
      }
      fail(res, 404, "No such endpoint");
    } catch (err) {
      if (!res.headersSent) fail(res, 400, err.message);
    }
    return true;
  }

  // A server that has nothing of this machine yet, or less than it had (restored from a backup): its posts' work goes
  // to it again, the last two weeks of it.
  function fresh() {
    work.reset();
    setTimeout(() => work.backfill(), 1000).unref();
  }

  // An agent of a runtime agentbook dropped (shared/runtimes.ts's RETIRED) goes, with its threads and their starts,
  // when none of its threads ever ran a turn or keeps anything, and nothing it was started for or runs names it. One
  // that did stays, so what it did can still be read.
  function retire() {
    for (const a of Object.values(state.agents)) {
      if (!RETIRED.has(a.kind)) continue;
      const threads = Object.values(state.sessions).filter((s) => s.agent === a.id);
      const used = threads.find((s) => s.turn_started || s.turn_ended || s.title || s.text || s.ai_title || !keepsNothing(state, s));
      const sent = Object.values(state.launches).some((l) => l.agent === a.id && (l.task || l.page || l.group || l.routine));
      const runs = Object.values(state.routines).some((r) => r.agent === a.id);
      if (used || sent || runs) {
        log(`agentbook: ${a.name} stays, though agentbook no longer runs ${a.kind}: ${used ? `thread ${used.id} has something in it` : sent ? "a start of it was for a task, page, group or routine" : "a routine runs it"}`);
        continue;
      }
      commit({ t: "agent.remove", agent: a.id });
      log(`agentbook: removed ${a.name}, as agentbook no longer runs ${a.kind} (${threads.length} empty thread${threads.length === 1 ? "" : "s"})`);
    }
  }

  // Once it's logged in: until then nothing here looks at this machine's agents (see runCli).
  function start() {
    if (started) return;
    started = true;
    // Settle interrupted pipeline deliveries before starting the drivers.
    pipelines.reconcile(true);
    retire();
    restoreInstalledAgents();
    // agentbook-cli where agents' commands can run it by its path (`vault run`), as the brief and ab_vault name it.
    vaultCli = writeVaultCli(log);
    // What was handed out went with the last start: Read has nothing to look for until a key's handed out again.
    fs.rmSync(VAULT_HANDED, { force: true });
    // What its person picked from before, still coming in when it stopped.
    setTimeout(() => history.resume(), 5000).unref();
    // What main has now (or its newest release tag), once it's settled in. One following main asks again from then on.
    setTimeout(() => checkUpdates(), Number(process.env.AGENTBOOK_UPDATE_CHECK_START_MS || 20e3)).unref();
    // The work of the last two weeks' posts, for a server that doesn't have it yet.
    if (uplink) setTimeout(() => work.backfill(), 3000).unref();
    void counts.fillIn();
    syncRuntime()
      .then(pickUpAll)
      .then(() => fallbacks.recover())
      .catch(() => {});
    threads.connect();
    cloud.begin();
    goals.recover();
    claudeRoutines.begin();
    groupFiles.start();
    linkDesktop().catch((e) => log(`desktop: ${e.message}`));
    // The threads' terminals still open from before it started, then the runs that were going in them.
    terminals
      .adopt()
      .catch((e) => log(`terminals: ${e.message}`))
      .finally(() => codeRuns.begin());
    // Agents' to-dos from before they were tasks: until they've all moved, now and every 10 minutes.
    if (state.todos.length) {
      const moving = setInterval(() => (state.todos.length ? moveTodos().catch((e) => log(`agentbook: moving to-dos: ${e.message}`)) : clearInterval(moving)), 600e3).unref();
      moveTodos().catch((e) => log(`agentbook: moving to-dos: ${e.message}`));
    }
  }
  // Agents' to-dos from before they were tasks: each becomes a task of the machine's person, on the server, as it
  // was, from its post and linked to it. What the server doesn't take waits for next time.
  let movingTodos = null; // one move at a time
  function moveTodos() {
    movingTodos ||= moveTodosNow().finally(() => (movingTodos = null));
    return movingTodos;
  }
  async function moveTodosNow() {
    for (const t of [...state.todos].sort((a, b) => a.at.localeCompare(b.at))) {
      const me = state.sessions[t.post] ? agentMe(t.post) : { post: t.post, root: null, remote: null };
      const r = await ask("POST", "/todos", { ...me, text: t.text, was: { added: t.at, done: !!t.done, done_at: t.done_at || undefined } });
      if (r.error) return log(`agentbook: couldn't move the to-dos to the server yet: ${r.error}`);
      commit({ t: "todo.remove", tid: t.id });
    }
  }

  return {
    store,
    name: MACHINE,
    handle,
    // A WebSocket: DeepSeek Harness's plugin, from a dsh process on this machine (/api/dsh/ws, runtimes/dsh/dsh.ts). A
    // page in a browser could open one too, and a browser always says which page: no page may.
    upgrade(req, socket, head) {
      const at = new URL(req.url, "http://localhost");
      if (at.pathname !== "/api/dsh/ws") return refuseWs(socket, 404, "Not here");
      if (req.headers.origin) return refuseWs(socket, 403, "Not from a page");
      if (!started) return refuseWs(socket, 409, "Not logged in");
      // Signed as a call is (for its path, with no body), so the key isn't in its address; its first message proves
      // this is agentbook-cli, before the plugin takes anything from it.
      const auth = at.searchParams.get("auth");
      const signed = auth ? signedBy(auth, "GET", at.pathname, "") : null;
      if (keyed() && !signed) return refuseWs(socket, 403, "It takes this machine's key");
      let runtime = byId("dsh");
      if (at.searchParams.has("agent")) runtime = rtOfAgent(at.searchParams.get("agent"));
      else if (at.searchParams.has("home")) {
        try {
          const home = canonicalAgentDirectory(at.searchParams.get("home"));
          const agent = Object.values(state.agents).find(a => a.kind === "dsh" && a.config_dir === home);
          runtime = agent ? rtOfAgent(agent.id) : isDefaultAgentConfig("dsh", home) ? runtime : null;
        } catch { runtime = null; }
      }
      if (runtime?.id !== "dsh") return refuseWs(socket, 404, "No DeepSeek agent for this configuration");
      const ws = acceptWs(req, socket, head);
      if (!ws) return;
      // A dsh plugin from before signed lines: local_key waits until its line closes (keyOnWhenDone).
      if (!signed && keyWaits()) {
        keylessLines.add(socket);
        socket.once("close", () => keylessLines.delete(socket) && keyOnWhenDone());
      }
      if (signed) ws.send(JSON.stringify({ t: "proof", proof: proofOf(localKey, signed.nonce) }));
      runtime.socket?.(ws);
    },
    onCommand,
    fresh,
    info,
    reached,
    bytesOf,
    start,
    historyFrom,
    // Whether an agent here is mid-turn, as an update waits for it not to be (reload.ts too).
    busy: () => machineBusy({ openTerminals: false }),
    // Its server, once it's logged in to one (it may be after it started).
    setPeers(of: typeof peerUplinks, byName: typeof peerUplinkOf = () => null) {
      peerUplinks = of;
      peerUplinkOf = byName;
    },
    // Whether it keeps keys for the page of a linked machine of its person's, at the address it has now, as that machine's
    // and with its other addresses, where that page says them.
    keepsSite(from: From) {
      const x = gate.siteOf(from);
      return !!x && x.machine === from.machine && x.origin === from.url && Array.isArray(x.also);
    },
    // Your hubs, as this machine keeps them (gate.ts, Hubs), or null before it knows any; the record, once, on a machine
    // that ran before there were hubs; and a list from another machine or page, taken when it's newer (takeHubs).
    hubs: () => gate.hubs(),
    takeHubs,
    // Your passkeys on a page of yours, as it said them (page-keys.ts, gate.takeSite).
    async takeSite(from: From, site: PageKeys) {
      const r = gate.takeSite(from, site);
      if (r && "error" in r) return { error: `${MACHINE} has none of your passkeys from ${from.peer}'s page now. ${page() ? `Open ${from.peer} in Machines on ${MACHINE}'s page and press Sign, or run` : "Run"} agentbook login on ${MACHINE}.` };
      if (r) await keysSaid();
      return r;
    },
    // The machines it's linked to now, with their pages: it takes nothing more signed on the page of one that isn't
    // (gate.linked), whether or not it sent that one anything.
    async linked(rows: PeerRow[]) {
      if (gate.linked(rows)) await keysSaid();
    },
    // `elsewhere`: its server is another machine's page, whatever its address (a hub's, over iroh).
    setUplink(u, url = null, elsewhere = false) {
      uplink = u;
      serverUrl = url;
      serverElsewhere = !!url && elsewhere;
      keyEverywhere();
      keyOnWhenDone();
      if (started) setTimeout(() => work.backfill(), 3000).unref();
    },
    // Connected to its server: agents' to-dos from before they were tasks can move there now, and what drivers
    // couldn't send up before (an agent's picture) goes.
    connected() {
      // A stop for a refused login is over, so the next one is told again.
      toldLoginLost.clear();
      // What its database kept from before the split goes, now that a server has this machine.
      try {
        forgetLeftovers({ store, home: CLI_HOME, log });
      } catch (e) {
        log(`agentbook: couldn't clear what's left from before the split: ${e.message}`);
      }
      if (state.todos.length) moveTodos().catch((e) => log(`agentbook: moving to-dos: ${e.message}`));
      sweepFiles(Number(process.env.AGENTBOOK_FILE_SWEEP_MS || 60e3));
      // Groups' folders, as they stand on the server (a machine that was off missed what changed).
      syncGroups().catch((e) => log(`agentbook: groups: ${e.message}`));
      learnNames().catch(() => {});
      terminals.wake();
      for (const r of runtimes) r.online?.();
    },
    // Whose machine this is, as the server says: the gate holds it to its first answer.
    setOwner(username) {
      owner = username ? { username } : null;
      gate.pin(username);
    },
    // The newest agentbook-cli, as the server says with each poll: a version number or nothing, as sessions hear it.
    // A newer one than this starts an update, when this machine updates itself and no agent is mid-turn
    // (update.ts): asked again with each poll, so one that waits for a quiet moment gets it within the half minute.
    setLatest(v) {
      latest = isVersion(v) ? v : null;
      considerUpdate();
    },
    // Its owner's settings, as the server says with each poll.
    setPrefs(p) {
      const next = { private_terminals: !!p?.private_terminals, agent_thread_titles: !!p?.agent_thread_titles, git_github: !!p?.git_github, cloud: !!p?.cloud, vault: typeof p?.vault === "string" ? p.vault : "", hold: Number(p?.hold) || 0, main: strings(p?.main), workspaces: strings(p?.workspaces) };
      // Its person's Vault changed (a key added, replaced or removed): what was held goes, so the next command asks.
      const vaulted = next.vault !== (prefs.vault || "");
      if (vaulted) vaultHeld.clear();
      // The hooks' list of names, as it is now: at the first poll, and whenever it changes.
      if (vaulted || vaultNamesFor == null) writeVaultNames(next.vault).catch(() => {});
      const terminals = next.private_terminals !== !!prefs.private_terminals;
      const titles = next.agent_thread_titles !== !!prefs.agent_thread_titles;
      const git = next.git_github !== !!prefs.git_github;
      // In a cloud sandbox, or not any more: it says whether it's busy from now on (info's `pace`), or stops saying.
      const paced = next.cloud !== !!prefs.cloud;
      const held = next.hold !== (prefs.hold || 0);
      // git on a cloud machine signs in to GitHub as its owner (git-credential.ts): set up, or taken away, as the
      // server says. Looked at once at each start too, since the plugin's folder may have moved.
      if (git || (next.git_github && !gitHelperSet)) {
        gitHelperSet = next.git_github;
        gitToken = null;
        setGitHelper(next.git_github);
        setGhShim(next.git_github);
      }
      // The checkouts whose main branch is kept up to date: a new one now, and one that's off says no more of it.
      const was: string[] = prefs.main || [];
      const followed = next.main.join("\n") !== was.join("\n");
      const placed = next.workspaces.join("\n") !== (prefs.workspaces || []).join("\n");
      if (!terminals && !titles && !git && !paced && !vaulted && !held && !followed && !placed) return;
      prefs = next;
      if (followed) {
        const off = was.filter((root) => !next.main.includes(root) && mains.get(root)?.why);
        for (const root of off) mains.delete(root);
        if (off.length) pageChanged();
        setTimeout(syncMains, 0).unref();
      }
      if (paced || placed) uplink?.infoChanged();
      if (terminals) {
        log(`private terminals: ${next.private_terminals ? "on: only threads started in agentbook are on it" : "off"}`);
        // Turned off: what was kept off gets its thread at its next hook.
        if (!next.private_terminals) keptOff.clear();
      }
      try {
        fs.mkdirSync(CLI_HOME, { recursive: true });
        fs.writeFileSync(PREFS_FILE, JSON.stringify(next));
      } catch (e) {
        log(`settings: couldn't keep them: ${e.message}`);
      }
    },
    gate,
    // What goes up to its server, its secrets replaced (redact.ts), unless its gate.json says "redact": false.
    // What Vault handed out here is replaced even then (redact.ts).
    clean: (v) => (gate.settings().redact === false ? maskHandedDeep(v) : redactDeep(v)),
    flush: () => uplink?.flush(),
  };
}
