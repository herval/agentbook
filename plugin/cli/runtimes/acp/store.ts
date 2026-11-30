// Machine-local store and lifecycle manager for generic ACP harnesses (`${CLI_HOME}/acp.json`).
// Keeps commands and secret environment variables strictly on this machine, creates one Runtime instance per
// configured harness, and handles Registry installs, updates, env updates, and removals.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CLI_HOME } from "../../../shared/store.ts";
import type { OpOf } from "../../../shared/ops.ts";
import type { State } from "../../../shared/types.ts";
import { fetchRegistry, fetchRegistryIcon, installRegistryAgent, NATIVE_KINDS, pickDistribution } from "../../acp-registry.ts";
import type { RegistryCatalog } from "../../acp-registry.ts";
import type { Runtime } from "../runtime.ts";
import { createAcpRuntime, probeAcpSpec } from "./driver.ts";
import type { AcpAgentSpec, AcpStatusInfo } from "./driver.ts";

export interface AcpJobState {
  state: "installing" | "updating" | "failed" | "done";
  started: string;
  finished?: string;
  output?: string;
  error?: string | null;
}

export interface AcpStoreHost {
  cliHome?: string;
  state: State;
  commit(op: OpOf<"agent.hello" | "agent.rename" | "agent.hidden" | "agent.remove" | "agent.avatar">): unknown;
  addRuntime(rt: Runtime): void;
  removeRuntime(rt: Runtime): void;
  blobPut?(buf: Buffer, type?: string): Promise<string | null>;
  changed(): void;
  log(line: string): void;
}

const refusal = (status: number, message: string) => Object.assign(new Error(message), { status });

export function sanitizeEnv(raw: unknown): Record<string, string> {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw refusal(400, "Environment variables must be a key/value object.");
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = String(k || "").trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,119}$/.test(key)) throw refusal(400, `Invalid environment variable name: ${key}`);
    if (typeof v !== "string" || v.length > 8000 || /\x00/.test(v)) throw refusal(400, `Invalid value for ${key}.`);
    out[key] = v;
  }
  return out;
}

function slugOf(text: string): string {
  const s = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
  return s || "agent";
}

export function createAcpStore(host: AcpStoreHost) {
  const cliHome = host.cliHome || CLI_HOME;
  const configFile = path.join(cliHome, "acp.json");
  const installRoot = path.join(cliHome, "runtimes", "acp");
  const cacheFile = path.join(cliHome, "acp-registry.json");

  let specs = new Map<string, AcpAgentSpec>();
  const runtimes = new Map<string, Runtime>();
  const jobs = new Map<string, AcpJobState>(); // keyed by registryId (install) or agentId (update)
  let lastCatalog: RegistryCatalog | null = null;

  function readDisk(): Map<string, AcpAgentSpec> {
    const out = new Map<string, AcpAgentSpec>();
    try {
      const raw = JSON.parse(fs.readFileSync(configFile, "utf8"));
      const list: unknown[] = Array.isArray(raw?.agents) ? raw.agents : Array.isArray(raw) ? raw : [];
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const a = item as Partial<AcpAgentSpec>;
        if (typeof a.id !== "string" || !a.id || typeof a.name !== "string" || !a.name || typeof a.command !== "string" || !a.command) continue;
        out.set(a.id, {
          id: a.id,
          name: a.name,
          source: a.source === "registry" ? "registry" : "custom",
          ...(a.registryId ? { registryId: a.registryId } : {}),
          ...(a.version ? { version: a.version } : {}),
          ...(a.dist ? { dist: a.dist } : {}),
          command: a.command,
          args: Array.isArray(a.args) ? a.args.map(String) : [],
          ...(a.env && typeof a.env === "object" ? { env: { ...a.env } } : {}),
          ...(a.clientCaps ? { clientCaps: { ...a.clientCaps } } : {}),
          enabled: a.enabled !== false,
        });
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") host.log(`acp: couldn't read ${configFile}: ${(e as Error).message}`);
    }
    return out;
  }

  function saveDisk() {
    fs.mkdirSync(path.dirname(configFile), { recursive: true, mode: 0o700 });
    const tmp = `${configFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, agents: [...specs.values()] }, null, 2) + "\n", { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, configFile);
  }

  function statusFor(id: string): AcpStatusInfo | null {
    const s = specs.get(id);
    if (!s) return null;
    const job = jobs.get(id);
    const reg = s.registryId ? lastCatalog?.agents.find((x) => x.id === s.registryId) : null;
    const latest = reg?.version || null;
    const outdated = !!(latest && s.version && latest !== s.version);
    return {
      ...(latest ? { latest, outdated } : {}),
      ...(job ? { state: job.state, error: job.error ?? null } : {}),
    };
  }

  function makeRuntime(spec: AcpAgentSpec): Runtime {
    const rt = createAcpRuntime(() => specs.get(spec.id) || null, { home: cliHome, status: () => statusFor(spec.id) });
    runtimes.set(spec.id, rt);
    return rt;
  }

  function load(): Runtime[] {
    specs = readDisk();
    const out: Runtime[] = [];
    for (const s of specs.values()) {
      if (s.enabled !== false) out.push(makeRuntime(s));
    }
    return out;
  }

  function nextId(base: string): string {
    const prefix = `acp-${slugOf(base)}`;
    if (!specs.has(prefix) && !host.state.agents[prefix]) return prefix;
    for (let i = 2; i < 100; i++) {
      const cand = `${prefix}-${i}`;
      if (!specs.has(cand) && !host.state.agents[cand]) return cand;
    }
    return `${prefix}-${crypto.randomBytes(3).toString("hex")}`;
  }

  function busyThreads(agentId: string): boolean {
    const rt = runtimes.get(agentId);
    for (const s of Object.values(host.state.sessions)) {
      if (s.agent === agentId && (s.busy || rt?.working(s.id))) return true;
    }
    return false;
  }

  function publicOf(s: AcpAgentSpec) {
    const rt = runtimes.get(s.id);
    const st = statusFor(s.id);
    return {
      id: s.id,
      name: s.name,
      source: s.source,
      registryId: s.registryId || null,
      version: s.version || null,
      dist: s.dist || null,
      command: s.source === "custom" ? path.basename(s.command) : s.dist || "binary",
      envKeys: Object.keys(s.env || {}).sort(),
      enabled: s.enabled,
      health: rt?.health() || null,
      ...(st || {}),
    };
  }

  async function applyIcon(agentId: string, iconUrl: string | undefined) {
    if (!iconUrl || !host.blobPut) return;
    const icon = await fetchRegistryIcon(iconUrl);
    if (!icon) return;
    const blob = await host.blobPut(icon.buf, icon.type);
    if (!blob) return;
    const image = crypto.createHash("sha256").update(icon.buf).digest("hex").slice(0, 16);
    host.commit({ t: "agent.avatar", agent: agentId, default: true, avatar: { image, type: icon.type, blob, src: iconUrl } });
  }

  async function addCustom({
    name,
    command,
    args = [],
    env,
    clientCaps,
    probe = true,
  }: {
    name: string;
    command: string;
    args?: string[];
    env?: Record<string, string>;
    clientCaps?: { fs?: boolean; terminal?: boolean };
    probe?: boolean;
  }) {
    const cleanName = String(name || "").trim();
    if (!cleanName || cleanName.length > 80 || /[\x00-\x1f]/.test(cleanName)) throw refusal(400, "Give this ACP agent a name of up to 80 characters.");
    const cleanCmd = String(command || "").trim();
    if (!cleanCmd || /[\x00-\x1f]/.test(cleanCmd)) throw refusal(400, "Give a command to run the ACP server.");
    const cleanArgs = Array.isArray(args) ? args.map(String) : [];
    const cleanEnv = sanitizeEnv(env);
    const id = nextId(cleanName);
    const spec: AcpAgentSpec = {
      id,
      name: cleanName,
      source: "custom",
      command: cleanCmd,
      args: cleanArgs,
      ...(Object.keys(cleanEnv).length ? { env: cleanEnv } : {}),
      ...(clientCaps ? { clientCaps } : {}),
      enabled: true,
    };
    let probeResult: Awaited<ReturnType<typeof probeAcpSpec>> | null = null;
    if (probe) {
      probeResult = await probeAcpSpec(spec);
      if (probeResult.ok && probeResult.version) spec.version = probeResult.version;
    }
    specs.set(id, spec);
    saveDisk();
    host.commit({ t: "agent.hello", agent: id, agent_name: spec.name, kind: "acp", ...(spec.version ? { version: spec.version } : {}) });
    const rt = makeRuntime(spec);
    host.addRuntime(rt);
    host.changed();
    return { agent: publicOf(spec), probe: probeResult ? { ok: probeResult.ok, version: probeResult.version || null, error: probeResult.error || null } : null };
  }

  async function installFromRegistry({ registry_id, name, env }: { registry_id: string; name?: string; env?: Record<string, string> }) {
    const regId = String(registry_id || "").trim();
    if (!regId) throw refusal(400, "Pick an agent from the ACP Registry.");
    const existingJob = jobs.get(regId);
    if (existingJob?.state === "installing") return { installing: true, job: existingJob };
    const { catalog } = await fetchRegistry({ cacheFile });
    lastCatalog = catalog;
    const entry = catalog.agents.find((a) => a.id === regId);
    if (!entry) throw refusal(404, `No ACP Registry agent with id "${regId}".`);
    const cleanName = String(name || entry.name).trim();
    if (!cleanName || cleanName.length > 80 || /[\x00-\x1f]/.test(cleanName)) throw refusal(400, "Give this agent a name of up to 80 characters.");
    const userEnv = sanitizeEnv(env);

    const job: AcpJobState = { state: "installing", started: new Date().toISOString(), output: "" };
    jobs.set(regId, job);
    host.changed();
    try {
      const installed = await installRegistryAgent(entry, {
        root: installRoot,
        output: (t) => {
          job.output = ((job.output || "") + t).slice(-16000);
        },
      });
      const mergedEnv = { ...installed.env, ...userEnv };
      const existingSpec = [...specs.values()].find((s) => s.registryId === regId && (!name || s.name === cleanName));
      const id = existingSpec ? existingSpec.id : nextId(entry.id);
      const spec: AcpAgentSpec = {
        id,
        name: cleanName,
        source: "registry",
        registryId: entry.id,
        version: entry.version,
        dist: installed.dist,
        command: installed.command,
        args: installed.args,
        ...(Object.keys(mergedEnv).length ? { env: mergedEnv } : {}),
        enabled: true,
      };
      const probe = await probeAcpSpec(spec);
      specs.set(id, spec);
      saveDisk();
      host.commit({ t: "agent.hello", agent: id, agent_name: spec.name, kind: "acp", ...(spec.version ? { version: spec.version } : {}) });
      if (existingSpec && runtimes.has(id)) {
        await runtimes.get(id)!.providerChanged?.();
      } else {
        const rt = makeRuntime(spec);
        host.addRuntime(rt);
      }
      void applyIcon(id, entry.icon).catch(() => {});
      job.state = "done";
      job.finished = new Date().toISOString();
      host.changed();
      return { agent: publicOf(spec), probe: { ok: probe.ok, version: probe.version || null, error: probe.error || null } };
    } catch (e) {
      job.state = "failed";
      job.error = (e as Error).message;
      job.finished = new Date().toISOString();
      host.changed();
      throw refusal(500, (e as Error).message);
    }
  }

  async function configure({ agent, name, env, unset, remove }: { agent: string; name?: string; env?: Record<string, string>; unset?: string[]; remove?: boolean }) {
    const id = String(agent || "").trim();
    const s = specs.get(id);
    if (!s) throw refusal(404, "No such ACP agent on this machine.");
    if (remove) {
      if (busyThreads(id)) throw refusal(409, "Wait for this agent's active threads to finish before removing it.");
      const rt = runtimes.get(id);
      if (rt) {
        await rt.dispose?.();
        host.removeRuntime(rt);
        runtimes.delete(id);
      }
      specs.delete(id);
      saveDisk();
      const hasThreads = Object.values(host.state.sessions).some((t) => t.agent === id);
      if (hasThreads) host.commit({ t: "agent.hidden", agent: id, hidden: true });
      else host.commit({ t: "agent.remove", agent: id });
      host.changed();
      return { removed: id, hidden: hasThreads };
    }
    const envChanging = (env && Object.keys(env).length > 0) || (Array.isArray(unset) && unset.length > 0);
    if (envChanging && busyThreads(id)) throw refusal(409, "Wait for this agent's active threads to finish before changing its environment.");
    if (name !== undefined) {
      const cleanName = String(name || "").trim();
      if (!cleanName || cleanName.length > 80 || /[\x00-\x1f]/.test(cleanName)) throw refusal(400, "Give this agent a name of up to 80 characters.");
      s.name = cleanName;
      host.commit({ t: "agent.rename", agent: id, name: cleanName });
    }
    if (envChanging) {
      const nextEnv = { ...(s.env || {}), ...sanitizeEnv(env) };
      for (const k of Array.isArray(unset) ? unset : []) delete nextEnv[String(k)];
      if (Object.keys(nextEnv).length) s.env = nextEnv;
      else delete s.env;
      saveDisk();
      await runtimes.get(id)?.providerChanged?.();
    } else {
      saveDisk();
    }
    host.changed();
    return { agent: publicOf(s) };
  }

  async function update({ agent }: { agent: string }) {
    const id = String(agent || "").trim();
    const s = specs.get(id);
    if (!s) throw refusal(404, "No such ACP agent on this machine.");
    if (!s.registryId) throw refusal(400, "Only ACP Registry agents can be updated automatically.");
    if (busyThreads(id)) throw refusal(409, "Wait for this agent's active threads to finish before updating it.");
    const { catalog } = await fetchRegistry({ cacheFile, refresh: true });
    lastCatalog = catalog;
    const entry = catalog.agents.find((a) => a.id === s.registryId);
    if (!entry) throw refusal(404, `${s.name} is no longer listed in the ACP Registry.`);
    if (entry.version === s.version) return { agent: publicOf(s), updated: false };
    const job: AcpJobState = { state: "updating", started: new Date().toISOString(), output: "" };
    jobs.set(id, job);
    host.changed();
    try {
      const installed = await installRegistryAgent(entry, {
        root: installRoot,
        output: (t) => {
          job.output = ((job.output || "") + t).slice(-16000);
        },
      });
      s.version = entry.version;
      s.dist = installed.dist;
      s.command = installed.command;
      s.args = installed.args;
      s.env = { ...installed.env, ...(s.env || {}) };
      saveDisk();
      await runtimes.get(id)?.providerChanged?.();
      host.commit({ t: "agent.hello", agent: id, agent_name: s.name, kind: "acp", version: entry.version });
      job.state = "done";
      job.finished = new Date().toISOString();
      host.changed();
      return { agent: publicOf(s), updated: true, version: entry.version };
    } catch (e) {
      job.state = "failed";
      job.error = (e as Error).message;
      job.finished = new Date().toISOString();
      host.changed();
      throw refusal(500, (e as Error).message);
    }
  }

  async function testAgent(id: string) {
    const s = specs.get(id);
    if (!s) throw refusal(404, `No ACP agent "${id}" configured on this machine.`);
    return await probeAcpSpec(s);
  }

  async function registry({ refresh = false }: { refresh?: boolean } = {}) {
    const { catalog, fetchedAt, cached } = await fetchRegistry({ cacheFile, refresh });
    lastCatalog = catalog;
    const byReg = new Map<string, AcpAgentSpec>();
    for (const s of specs.values()) if (s.registryId) byReg.set(s.registryId, s);
    return {
      version: catalog.version,
      fetchedAt,
      cached,
      agents: catalog.agents.map((a) => {
        const picked = pickDistribution(a);
        const inst = byReg.get(a.id);
        return {
          id: a.id,
          name: a.name,
          version: a.version,
          description: a.description || "",
          website: a.website || a.repository || "",
          icon: a.icon || null,
          dist: picked?.dist || null,
          supported: !!picked,
          native: NATIVE_KINDS[a.id] || null,
          installed: inst ? { id: inst.id, name: inst.name, version: inst.version || null, outdated: !!(inst.version && inst.version !== a.version) } : null,
          job: jobs.get(a.id) || (inst ? jobs.get(inst.id) : null) || null,
        };
      }),
    };
  }

  return {
    load,
    list: () => [...specs.values()].map(publicOf),
    addCustom,
    installFromRegistry,
    configure,
    update,
    testAgent,
    registry,
    has: (id: string) => specs.has(id),
  };
}
export type AcpStore = ReturnType<typeof createAcpStore>;
