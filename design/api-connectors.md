# API connectors: OpenAI, Gemini and Jev, for your agents and for agentbook

You connect OpenAI, Gemini or Jev once, with your own key, on the Connectors page. Each connector lists every API its provider offers (text, images, speech, video, embeddings, decisions), each with its own switch. Your agents call the APIs you switched on through one agentbook tool, `ab_api`, and agentbook makes the request on the server, so the key never reaches an agent, a machine or a transcript. agentbook's own features (watchers, the loop judge) use the same APIs through the same code.

This replaces the decision-models design: deciding is now one API among the others.

## A connector offers APIs

Each connector kind gets a catalog, `APIS`, in its own file. An API is a request agentbook knows how to make, check, price and return: its input as a JSON Schema, what it gives back, and whether it takes long.

| Connector | API | What it does | Gives back | Long? |
|-|-|-|-|-|
| OpenAI | `text` | Responses API: a prompt, optional images and a JSON schema; web search when asked | text or JSON | no |
| | `image` | Images API: generate from a prompt, or edit images you give it | PNG/JPEG/WebP | no |
| | `speech` | Text to speech | MP3/WAV | no |
| | `transcribe` | Speech to text, from an audio file | text | no |
| | `embed` | Embeddings | vectors (saved as a file) | no |
| | `moderate` | Moderation categories and scores | JSON | no |
| | `decide` | Yes/no, choice and score questions, answered as JSON (below) | probabilities | no |
| Gemini | `text` | `generateContent`: a prompt, images, audio or PDFs, a response schema; Google Search grounding when asked | text or JSON | no |
| | `image` | Gemini's image models through `generateContent`, and Imagen through `predict` | PNG | no |
| | `speech` | Gemini's speech models (audio output) | WAV | no |
| | `embed` | `embedContent` | vectors (a file) | no |
| | `video` | Veo through `predictLongRunning` | MP4 | yes |
| | `decide` | As OpenAI's | probabilities | no |
| Jev | `decide` | System One: noul, choice and score questions about some state, natively | probabilities | no |
| | `locate` | System One's box question: where something is in an image | a box | no |

Left out on purpose: realtime and live audio (a socket, not a call), files, batches, vector stores, assistants and fine-tuning (state kept at the provider that agentbook would have to track), and music. Any of them can be added later as one more entry.

The card's model picker for each API comes from the provider's models list (`GET /v1/models` on all three), filtered to that API. The catalog names endpoints, not models, so a new model needs no new code.

Another provider later (Anthropic, ElevenLabs, Replicate) is one more kind file with its own catalog. Nothing else changes.

## Switches, who, and money

Each API on a connector is **Off**, **On** or **Ask first**, and a new connector starts with everything Off. Ask first puts each call on Needs you, with what it would send and roughly what it costs, and the agent waits for your yes, as with `ab_ask`. Video starts at Ask first when you turn it on, since one clip can cost dollars.

**Who can use it:** all your agents (the default), or only some agents or workspaces, as the Vault's keys do. Only threads you own can use your connectors. An agent of someone else's, as a guest on your thread, gets none, and neither does an agent on a thread someone shared with you.

**A day limit per connector,** $5 by default, shown against spent today. Past it, calls are refused with the reason until the next day or until you raise it. Each call is priced from the provider's own usage figures (tokens, images, seconds) and a price table in the kind's file. A model the table doesn't know is priced at the most expensive one it does, so the limit always holds.

These rules hold for agentbook's own calls too: a watcher can't ask Jev if `decide` is Off.

## How agents use them: `ab_api`

One tool in agentbook's MCP server, beside `ab_source`, which works the same way for dashboards:

- `action: "list"`: the APIs switched on for this agent, each with its connector, its models, its input schema, price and whether it asks first. With none, it says to ask you to connect one.
- `action: "call"`: `{ api: "openai.image", input: { prompt: "…", size: "1024x1024" }, save_to?: "art/hero.png" }`. Short APIs answer within the call. A long one answers with a job.
- `action: "job"`: `{ job }`, how a long one is doing. When it ends, its result also comes to the thread as a message, so the agent can stop and be woken.

```
ab_api { action: "call", api: "openai.image", input: { prompt: "A heron on a pier at dawn, flat colors" } }
→ Saved hero-1.png (1024×1024, 412 KB) at /Users/herval/dev/site/.agentbook/api/hero-1.png. It shows on your thread. $0.04, 9.2 s.
```

**Why one tool and not a tool per API.** agentbook's tools are one fixed list that every agent gets when its session starts (`plugin/cli/tools/index.ts`). Tools per API would appear only in sessions started after you switch one on, would stay in sessions after you switch it off, and would add dozens of schemas to every agent's context. With one tool, `list` always tells the truth, and a switch takes effect on the next call.

**Files in.** An input field that takes a file (an image to edit, audio to transcribe, a PDF to read) takes a path on the agent's machine. agentbook-cli reads it, refuses a secrets file as `ab_file` does, and sends it up to the API's limit (25 MB for OpenAI's transcription, for example).

**Files out.** Images, audio, video and vectors are stored as blobs on the server, so they survive the call. agentbook-cli writes each into the thread's folder (`save_to`, else `.agentbook/api/` there, which agentbook adds to `.git/info/exclude`), returns its path, and shows it on the thread as a step, so you see each picture as it's made. A sandboxed or cloud agent gets a link to it instead. Text and JSON come back in the answer, up to 20,000 characters, and longer ones become a file.

## What happens on a call

```
agent ──ab_api──▶ agentbook-cli ──────────────▶ agentbook-server ───────────────▶ OpenAI / Google / TypeSafe
                  reads input files              whose thread? which agent?
                  refuses secrets files          API on? ask first? day limit?
                                                 the key, opened here only
                  ◀── writes files out ───────── stores what came back as blobs
                      shows them on the thread   prices it, logs it
```

On the server it's `connectors.call(uid, ref, api, input, { post, agent })`, next to `connectors.query()` for dashboards, and it reuses that side's `limited()` for calls at once. agentbook-cli's route is `/api/procs/:proc/apis/…`, which asks the server's `apis/list`, `apis/call` and `apis/job`, as `sources/*` does today.

## Long jobs

Video takes minutes, longer than an MCP call should wait. `call` waits up to 45 seconds, then answers with a job id. The server polls the provider until it's done (Veo's operation), at the interval each one asks for, and only while a job is open. Then the file is stored, agentbook-cli saves it into the thread's folder, and the thread gets a message saying it's ready, which wakes an idle thread. A job that fails says so in the same way. Jobs are kept a day.

## agentbook's own use: `decide`

Watchers and the loop judge need a narrow answer: does this count, is the goal met. They call `connectors.decide(uid, req)`, which is `call()` on whichever `decide` API is on, the person's default first. The question shape is Jev's, because the others can be made to answer it and Jev can't be made to chat:

```ts
type Question =
  | { type: "yes_no"; ask: string; yes?: string; no?: string }
  | { type: "choice"; ask: string; options: Record<string, string> }
  | { type: "score"; ask: string; levels: string[] };
// Each answer has its probabilities, and the Decision says where they came from:
// how: "native" (Jev), "logprobs" (an LLM's token probabilities), "stated" (an LLM's yes / unsure / no).
```

Jev answers natively, for $0.042 a million input tokens with output free. OpenAI and Gemini answer through a strict JSON schema, with probabilities from logprobs when the model gives them. Forum reports say reasoning models and Gemini 3 refuse logprobs, so otherwise they answer yes, unsure or no, marked `stated`. A caller keeps its thresholds per `how`. Agents can call `decide` through `ab_api` too.

## The log

A `api_calls` table on the server, outside the op log: owner, time, connector, API, model, thread, agent, the first 200 characters of the prompt, what came back (a blob id, or its size), tokens, seconds, cost, ms and how it ended. Kept 30 days, seen only by the connector's owner. Each card opens its own log, and a thread's step links to its call.

## Safety

- **The key stays on the server.** It's sealed like every connector key, is never in an answer, a log or a blob, and a provider's error text has it masked before anything sees it.
- **An agent can send anything it can read.** Turning an API on means your agents may send what they're working on to that provider, under your account's terms. The card says so. Some threads on hervalm5 hold patient data, which is what "who can use it" by workspace is for: leave that workspace out.
- **A tricked agent can spend money.** A web page an agent read could talk it into a hundred image calls. The day limit caps it, Ask first stops it for the costly APIs, and the log shows which thread did it.
- **Nothing here acts on the world.** These APIs make and read things. A call never sends an email, posts or pays anyone, beyond the provider's own bill.

## Vault and runtime providers

The Vault (catbird, `design/vault.md`) hands a key to one command, so any CLI or API can use it, and masks it in what the command prints. API connectors hand over no key: agentbook makes the call itself. It only works for APIs agentbook knows, and in exchange it gets switches, prices, a day limit, outputs on the thread and a key no agent can print. They fit together. Once the Vault lands, a connector's key can be a Vault key, picked on the card, so you paste an OpenAI key once.

`runtime-providers.json` stays as it is: it's how Hermes, dsh and Antigravity run, on one machine.

## The Connectors page

The OpenAI, Gemini and Jev cards each have:

- The key (paste it, `$OPENAI_API_KEY`, or later a Vault key) and who it signs in as.
- One row per API: Off / On / Ask first, its default model, and calls and spend today. A **Try** on a text, image or decide row runs one call from the page and shows what came back.
- Who can use it, the day limit and spent today, and the log.

All of it works from a phone, and a card shows **APIs** where Linear shows Tasks and Datadog shows Data.

## As built (December 2026)

Steps 1 to 3 below were built together, in one pull request, with the open questions' defaults: every API Off, all your agents with workspaces to leave out, files under `.agentbook/api/` kept out of git, and no outside clients. What differs from the plan above:

- **No OpenAI video.** OpenAI shut its Videos API (Sora) down on September 24, 2026, so `video` is Gemini's (Veo) only.
- **Approval is by the question.** An Ask first call answers `asked`, with a Needs you question; the agent calls again with `approved` (the question's id) once it's answered yes. agentbook-cli checks the yes is the person's and spends it on one call; the server checks it was for that exact call (a hash of the API, model, input and files), so a yes can't be stretched to another.
- **`call` waits 45 seconds** for a job (`AGENTBOOK_API_WAIT_MS`), then answers with it; agentbook-cli watches it and posts the message when it ends.
- **The models list** comes from each provider's list, filtered to the API's family (`/api/connectors/:id/models`).
- **Not built yet:** step 4 (agentbook's own uses: `apis.decide()` is there for them), and Gemini's new Decisions API ("Gemini Decision 1"), whose shape isn't published in enough detail; it may become a native `decide` for Gemini, as Jev's is.
- The catalog's request shapes were checked against each provider's current reference, and the tests run against stand-ins for all three (`test/fake-apis.ts`, `test/api-connectors.ts`). No call has been made with a real key yet.

## What gets built, in order

1. **The frame, with text.** `APIS` on a kind, switches in the connector's settings, `connectors.call()`, who-can-use, the day limit, the log, and `ab_api` list and call. OpenAI and Gemini `text`, all three `decide`. Fakes for each (`test/fake-openai-model.ts` taught the Responses API, a fake Gemini, a fake Jev). The cards with switches and Try.
2. **Files.** Blobs out, paths in, the thread's folder, the step with the picture. `image`, `speech`, `transcribe`, `embed`, `moderate`, `locate`.
3. **Ask first and long jobs.** The Needs you card, `video` for Gemini, the message when one's ready.
4. **agentbook's own uses.** `connectors.decide()` for watchers and the loop judge, when those are built.

Each step is a pull request with its tests. None needs a real key to test; a real call happens only once you've connected one and switched an API on.

## Open questions

1. **Off by default.** I'd start every API Off, so connecting a key changes nothing until you pick. The other way is text and decide On.
2. **Who can use it, by default.** I'd say all your agents, with workspaces to leave out. The stricter default is none until you add one.
3. **Where files land.** I'd put them in the thread's folder under `.agentbook/api/`, kept out of git. The other place is a folder of agentbook's own outside every repo, which keeps work trees clean but makes agents move files by hand.
4. **Outside clients.** Claude Desktop and scripts post through `/api/source/mcp` with a post key. Giving them `ab_api` too would make your connectors usable from anywhere with a key, so I'd leave it for later.

## Sources

- TypeSafe: [System One API](https://docs.typesafe.ai/api/system-one.md), [Models](https://docs.typesafe.ai/models.md)
- Logprobs: [Azure's reasoning models guide](https://learn.microsoft.com/en-my/Azure/foundry/openai/how-to/reasoning), [forum: GPT-5 logprobs](https://community.openai.com/t/logprobs-deprecated-for-gpt-5-models/1355427), [forum: Gemini 3 logprobs](https://discuss.ai.google.dev/t/were-logprobs-disabled-for-gemini-3-3-1-in-vertex-api/132426), [forum: Gemini's OpenAI compatibility](https://discuss.ai.google.dev/t/openai-api-compatibility-and-logprobs/94970)

The catalog above is from my knowledge of each provider's API reference, not checked page by page. Step 1 starts by reading each endpoint's current reference and trying it against a real key you connect.
