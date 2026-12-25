// The models a Hermes thread can run on, as Hermes's own picker lists them: what each provider it's signed in to has.
// Its gateway says them over agentbook's channel (adapter.py), and `hermes acp` as a session opens; the last list is
// kept, for before either has.
//
// Hermes keeps a session's model by its name alone, so that's a model's id here, and a thread's model is the one
// listed. A name two providers have is the default provider's; the others' ids say theirs too ("nous:kimi-k3").

import fs from "node:fs";
import path from "node:path";
import { CLI_HOME } from "../../../shared/store.ts";
import { agentDataHome } from "../../agent-context.ts";
import type { Models } from "../runtime.ts";

// What the page takes for a model's name (daemon.ts's modelName).
const NAME = /^[a-zA-Z0-9][\w.:@[\]/-]{0,79}$/;
const MOST = 500;

// One as Hermes says it: who serves it, by Hermes's name for them (`provider`) and by the one it shows (`by`).
export interface HermesModel {
  model: string;
  provider: string;
  by: string;
}
interface Kept extends HermesModel {
  id: string;
}
interface Saved {
  list: Kept[];
  default: string | null;
}
// What a session/new or session/load answers of its models: "openai-codex:gpt-6.3-astra", from "Provider: ChatGPT".
export interface AcpModels {
  availableModels?: { modelId?: string; name?: string; description?: string | null }[];
  currentModelId?: string;
}

// "openai-codex:gpt-6.3-astra", or "custom:relay:llama3:8b" for an endpoint of your own.
function parted(id: string): { provider: string; model: string } {
  const m = /^(custom:[^:]+|[^:/]+):(.+)$/.exec(id);
  return m ? { provider: m[1], model: m[2] } : { provider: "", model: id };
}

export function createModels({ log, changed }: { log(line: string): void; changed(): void }) {
  const file = path.join(agentDataHome(CLI_HOME), "hermes-models.json");
  let kept: Saved | null = null;
  function known(): Saved | null {
    if (kept) return kept;
    try {
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Array.isArray(saved?.list)) kept = saved;
    } catch {}
    return kept;
  }

  // The list as Hermes has it now, the default's provider first. `starts`: what a new thread starts on, when it said.
  function note(rows: HermesModel[], starts?: { model: string; provider: string } | null) {
    const was = known();
    const from = starts ?? was?.list.find((m) => m.id === was.default) ?? null;
    const good = rows.filter((m) => NAME.test(m.model) && NAME.test(m.provider)).slice(0, MOST);
    if (!good.length) return;
    const first = good.filter((m) => m.provider === from?.provider);
    const ids = new Set<string>();
    const list: Kept[] = [];
    for (const { model, provider, by } of [...first, ...good.filter((m) => m.provider !== from?.provider)]) {
      const id = ids.has(model) ? `${provider}:${model}` : model;
      if (ids.has(id) || !NAME.test(id)) continue;
      ids.add(id);
      list.push({ id, model, provider, by: by || provider });
    }
    const next: Saved = { list, default: list.find((m) => m.model === from?.model && m.provider === from.provider)?.id || from?.model || null };
    if (JSON.stringify(next) === JSON.stringify(was)) return;
    kept = next;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(next));
      fs.renameSync(`${file}.tmp`, file);
    } catch (e) {
      log(`hermes: couldn't keep its models: ${e.message}`);
    }
    changed();
  }

  return {
    list(): Models | null {
      const k = known();
      return k?.list.length ? { list: k.list.map(({ id, model, by }) => ({ id, name: model, by })), default: k.default } : null;
    },
    note,
    // Over ACP. `fresh`: of a session just made, whose model is the default.
    noteAcp(m: AcpModels | null | undefined, fresh: boolean) {
      const rows = (m?.availableModels || []).map((x) => ({ ...parted(String(x.modelId || "")), by: /^Provider: ([^•]+)/.exec(x.description || "")?.[1].trim() || "" }));
      note(rows, fresh && m?.currentModelId ? parted(m.currentModelId) : null);
    },
    // The one a new thread starts on, by its name.
    starts(): string | null {
      const k = known();
      return k?.list.find((m) => m.id === k.default)?.model || k?.default || null;
    },
    // A picked one's name and who serves it. One that isn't listed is Hermes's to find.
    partsOf(id: string): { model: string; provider: string } {
      const m = known()?.list.find((x) => x.id === id);
      return m ? { model: m.model, provider: m.provider } : { model: id, provider: "" };
    },
  };
}
