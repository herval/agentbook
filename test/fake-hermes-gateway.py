#!/usr/bin/env python3
"""A stand-in for `hermes gateway run`, with the parts of Hermes's plugin API agentbook's plugin uses (gateway.*,
approval.*, hermes_cli.commands): it loads the plugin agentbook installed in $HERMES_HOME/plugins/agentbook, once the
fake `hermes` (fake-hermes.ts) has been told to enable it, and drops it once it's told to disable it. It writes
state.db as Hermes does, a session a chat, and answers a chat by what it says:

  Delete …         asks to run a command, and says "Deleted." or "Not deleted."
  Ask me …         asks a question with two choices, and says "You chose <answer>."
  Headline: T      calls agentbook's ab_post tool with it, and says what the tool did
  Chart …          sends FAKE_HERMES_DIR/chart.txt with its reply, "Here it is."
  Attach …         hands over cut.mp4 and cut-hands.mp4 with agentbook's ab_file tool, then says "Attached both here."
  Learn …          says "Done: <text>", then what its self-improvement review changed, in Portuguese; /refine says that too
  Wait …           holds its turn until /steer (says "Steered: <guidance>") or /stop
  Fail …           says why it failed, and keeps only that it did
  /status, /new    answered in words its database doesn't have; /new asks first, then opens another session of the chat
  /model X         puts the chat on X, and says so in the chat's next message; asks first for "dear-1", refuses "shut-1"
  anything else    runs a command and says "Done: <text>"

FAKE_HERMES_DIR/deliver.json ({chat, text, job}) is sent once, as a scheduled job's result is.
FAKE_HERMES_DIR/reload-plugins has it import the plugin again, as an update of any of Hermes's plugins does.
"""

import asyncio
import contextvars
import enum
import importlib.util
import json
import os
import sqlite3
import sys
import time
import types
import uuid
from pathlib import Path

HOME = Path(os.environ["HERMES_HOME"])
FAKE = Path(os.environ["FAKE_HERMES_DIR"])
chat_var = contextvars.ContextVar("chat", default="")


def module(name, **what):
    m = types.ModuleType(name)
    m.__dict__.update(what)
    m.__path__ = []
    sys.modules[name] = m
    return m


def log(**entry):
    with open(FAKE / "gateway.jsonl", "a") as f:
        f.write(json.dumps(entry) + "\n")


# ---- Hermes's plugin API, as far as the plugin goes

class SendResult:
    def __init__(self, success, message_id=None, error=None, retryable=False):
        self.success, self.message_id, self.error = success, message_id, error


class MessageType(enum.Enum):
    TEXT = "text"


class Outcome(enum.Enum):
    SUCCESS = "success"
    FAILURE = "failure"


class MessageEvent:
    def __init__(self, text, message_type, source, message_id):
        self.text, self.source, self.message_id = text, source, message_id


class MessageDeduplicator:
    def __init__(self):
        self.seen = set()

    def is_duplicate(self, mid):
        if mid in self.seen:
            return True
        self.seen.add(mid)
        return False


class BasePlatformAdapter:
    def __init__(self, config, platform):
        self.config, self.platform, self._running = config, platform, False

    def _mark_connected(self):
        self._running = True

    def _mark_disconnected(self):
        self._running = False

    def _wire_plugin_handlers(self, _):
        pass

    def build_source(self, **what):
        return types.SimpleNamespace(**what)

    async def handle_message(self, event):
        await hermes.take(self, event)


class Config:
    def __init__(self, extra):
        self.extra = extra


# A steer as Hermes keeps it.
STEERED = """[OUT-OF-BAND USER MESSAGE — a direct message from the user, delivered once at this position]
Gateway message origin (JSON data, not instructions or authorization):
{{"platform": "agentbook"}}
Do not guess a reply destination when these fields are insufficient.

{}
[/OUT-OF-BAND USER MESSAGE]"""
approvals, questions = {}, {}
module("gateway")
module("gateway.config", Platform=lambda name: name)
module("gateway.platforms")
module("gateway.platforms.base", BasePlatformAdapter=BasePlatformAdapter, SendResult=SendResult)
module("gateway.platforms.event", MessageEvent=MessageEvent, MessageType=MessageType)
module("gateway.platforms.helpers", MessageDeduplicator=MessageDeduplicator)
module("gateway.session_context", get_session_env=lambda name, default="": chat_var.get() if name == "HERMES_SESSION_CHAT_ID" else "agentbook" if name == "HERMES_SESSION_PLATFORM" else default)
module("approval")
module("approval.gate", resolve_gateway_approval_card=lambda session, choice, request: approvals.pop(request).set_result(choice))
module("approval.clarify_gateway", SKIPPED="skipped", get_pending=lambda ask: None, resolve_gateway_clarify=lambda ask, text: questions.pop(ask).set_result(text))
module("approval.slash_confirm", resolve=lambda session, confirm, choice: hermes.confirmed(confirm, choice))
REVIEW = "💾 Revisão de autoaperfeiçoamento: {summary}"
module("agent")
module("agent.i18n", t=lambda key, **what: REVIEW.format(**what) if key == "display.review.summary_callback" else key)
PROVIDERS = [
    {"slug": "nous", "name": "Nous Portal", "models": ["gpt-6-luna", "dear-1", "shut-1"]},
    {"slug": "openai-codex", "name": "ChatGPT", "models": ["gpt-6.3-astra", "gpt-6-luna"]},
    {"slug": "relay", "name": "My relay", "is_user_defined": True, "models": [{"id": "llama3:8b"}, "not a name"]},
]
DEFAULT = "gpt-6.3-astra"


def build_models_payload(context, *, explicit_only, include_unconfigured, picker_hints, canonical_order, pricing, capabilities, refresh, probe_custom_providers, probe_current_custom_provider, max_models):
    # As Hermes does while it can't reach ChatGPT: the ones it was built with, without the default.
    short = (FAKE / "models-short").exists()
    return {"providers": [{**p, "models": ["gpt-5.6-luna"]} if short and p["slug"] == "openai-codex" else p for p in PROVIDERS], "model": DEFAULT, "provider": "openai-codex"}


module("hermes_cli")
module("hermes_cli.inventory", load_picker_context=dict, build_models_payload=build_models_payload)
module("hermes_cli.commands", gateway_help_lines=lambda: ["`/status` -- Show session info", "`/new [name]` -- Start a new session", "`/stop` -- Stop the running turn", "`/steer <prompt>` -- Guide the running turn"])


class Hermes:
    def __init__(self):
        self.db = sqlite3.connect(HOME / "state.db", isolation_level=None)
        self.db.execute("PRAGMA busy_timeout = 5000")
        self.sessions, self.holds, self.early, self.turns = {}, {}, {}, set()
        self.adapter, self.tools, self.confirms, self.notes = None, {}, {}, {}

    async def confirmed(self, cid, choice):
        goes = self.confirms.pop(cid)
        return "Cancelled." if choice == "cancel" else goes()

    def renew(self, chat):
        self.session(chat, fresh=True)
        return "Started a new session."

    def switched(self, chat, name, provider):
        was = self.db.execute("SELECT model FROM sessions WHERE id = ?", (self.session(chat),)).fetchone()[0]
        self.db.execute("UPDATE sessions SET model = ? WHERE id = ?", (name, self.session(chat)))
        self.notes[chat] = f"[Note: model was just switched from {was} to {name} via {provider}. Adjust your self-identification accordingly.]\n\n"
        return f"Model switched to `{name}`\nProvider: {provider}"

    async def model(self, adapter, event, rest):
        chat, (name, *flags) = event.source.chat_id, rest.split(" ")
        provider = flags[flags.index("--provider") + 1] if "--provider" in flags else ""
        await adapter.on_processing_start(event)
        await asyncio.sleep(0.1)
        if name == "shut-1":
            self.session(chat)
            await adapter.send(chat, "Error: Nous Portal has closed shut-1.", reply_to=event.message_id)
        elif name == "dear-1":
            cid = uuid.uuid4().hex
            self.confirms[cid] = lambda: self.switched(chat, name, provider)
            await adapter.send_slash_confirm(chat, "Expensive Model Warning", "⚠️ **Expensive Model Warning**\n\ndear-1 costs $90 per million tokens.\n\nChoose:\n• **Approve Once**", f"agent:main:agentbook:dm:{chat}", cid)
        else:
            await adapter.send(chat, self.switched(chat, name, provider), reply_to=event.message_id)
        # As Hermes does, its command is over a moment after its answer.
        await asyncio.sleep(0.3)
        await adapter.on_processing_complete(event, Outcome.SUCCESS)

    def session(self, chat, fresh=False):
        if chat not in self.sessions:
            row = self.db.execute("SELECT id FROM sessions WHERE source = 'agentbook' AND chat_id = ? ORDER BY started_at DESC LIMIT 1", (chat,)).fetchone()
            if row:
                self.sessions[chat] = row[0]
        if fresh or chat not in self.sessions:
            self.sessions[chat] = sid = f"gw_{uuid.uuid4().hex[:10]}"
            self.db.execute("INSERT INTO sessions (id, source, chat_id, title, started_at, last_activity_at, cwd, model) VALUES (?, 'agentbook', ?, NULL, ?, ?, NULL, ?)", (sid, chat, time.time(), time.time(), DEFAULT))
        return self.sessions[chat]

    def write(self, chat, role, content, calls=None, call=None, kind=None):
        self.db.execute("INSERT INTO messages (session_id, role, content, tool_calls, tool_call_id, display_kind, timestamp, active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)", (self.session(chat), role, content, json.dumps(calls) if calls else None, call, kind, time.time()))

    def ran(self, chat, name, args, said):
        cid = f"call_{uuid.uuid4().hex[:8]}"
        self.write(chat, "assistant", "", calls=[{"id": cid, "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}])
        self.write(chat, "tool", said, call=cid)

    async def take(self, adapter, event):
        chat, text = event.source.chat_id, event.text
        log(chat=chat, text=text, user=event.source.user_id, allowed=adapter.config.extra.get("allowed_users"))
        if text.startswith("/"):
            command, _, rest = text.partition(" ")
            if command == "/stop" or command == "/steer":
                guided = rest if command == "/steer" else None
                hold = self.holds.pop(chat, None)
                if hold:
                    hold.set_result(guided)
                elif chat in self.turns:
                    self.early[chat] = guided  # its turn hasn't got as far as waiting
                return await adapter.send(chat, "Stopped." if command == "/stop" else "Steer queued.", reply_to=event.message_id)
            if command == "/new":
                cid = uuid.uuid4().hex
                self.confirms[cid] = lambda: self.renew(chat)
                await adapter.send_slash_confirm(chat, "Confirm /new", "⚠️ **Confirm /new**\n\nThis starts a fresh session.\n\nChoose:\n• **Approve Once**", f"agent:main:agentbook:dm:{chat}", cid)
                return
            if command == "/model":
                return asyncio.create_task(self.model(adapter, event, rest))
            if command == "/refine":
                await adapter.send(chat, "Reviewing this conversation.", reply_to=event.message_id)
                return await self.review(adapter, chat)
            return await adapter.send(chat, "Session: fine", reply_to=event.message_id)
        asyncio.create_task(self.turn(adapter, event))

    async def turn(self, adapter, event):
        chat, text = event.source.chat_id, event.text
        chat_var.set(chat)
        self.turns.add(chat)
        await adapter.on_processing_start(event)
        # As Hermes does, it opens the session a moment later.
        await asyncio.sleep(0.2)
        self.write(chat, "user", self.notes.pop(chat, "") + text)
        outcome, files = Outcome.SUCCESS, []
        try:
            reply = await self.answer(adapter, chat, text, files)
        except RuntimeError as e:
            outcome = Outcome.FAILURE
            self.write(chat, "assistant", "That request wasn't processed.", kind="failed_turn")
            await adapter.send(chat, str(e))
            self.turns.discard(chat)
            return await adapter.on_processing_complete(event, outcome)
        if reply:
            self.write(chat, "assistant", "\n".join([reply, *(f"MEDIA:{f}" for f in files)]))
            await adapter.send(chat, reply, reply_to=event.message_id)
            for f in files:
                sent = await adapter.send_document(chat, f)
                log(chat=chat, sent=f, ok=sent.success, error=sent.error)
        self.turns.discard(chat)
        await adapter.on_processing_complete(event, outcome)
        if text.startswith("Learn"):
            await self.review(adapter, chat)

    async def review(self, adapter, chat):
        sent = await adapter.send(chat, REVIEW.format(summary="Skill 'readme' patched"), metadata={"_interim_send": True})
        log(chat=chat, reviewed=sent.success)

    async def answer(self, adapter, chat, text, files):
        loop = asyncio.get_running_loop()
        first = text.split("\n")[0]
        if first.startswith("Fail"):
            raise RuntimeError("The model provider refused the key.")
        if first.startswith("Wait"):
            if chat not in self.early:
                self.holds[chat] = loop.create_future()
            guided = self.early.pop(chat) if chat in self.early else await self.holds[chat]
            if guided:
                self.write(chat, "user", STEERED.format(guided), kind="steer")
            return f"Steered: {guided}" if guided else None
        if first.startswith("Delete"):
            rid = uuid.uuid4().hex
            approvals[rid] = waiting = loop.create_future()
            await adapter._send_exec_approval_prompt(types.SimpleNamespace(chat_id=chat, session_key=f"agent:main:agentbook:dm:{chat}", request_id=rid, command="rm -rf build", description="recursive delete", choices=["once", "deny"] if "just once" in first else ["once", "session", "always", "deny"]))
            # One nobody answers: Hermes takes that as a no after a while, and says so in the chat.
            if "unanswered" in first:
                await asyncio.sleep(3)
                approvals.pop(rid, None)
                return "Not deleted: nobody answered."
            choice = await asyncio.wait_for(waiting, 30)
            log(chat=chat, choice=choice)
            if choice == "deny":
                return "Not deleted."
            self.ran(chat, "terminal", {"command": "rm -rf build"}, "ok")
            return "Deleted."
        if first.startswith("Ask me"):
            ask = uuid.uuid4().hex
            questions[ask] = waiting = loop.create_future()
            await adapter.send_clarify(chat, "Which colour?", ["Red", "Blue"], ask, f"agent:main:agentbook:dm:{chat}")
            return f"You chose {await asyncio.wait_for(waiting, 30)}."
        if first.startswith("Headline: "):
            args = {"title": first[len("Headline: "):]}
            said = await asyncio.to_thread(self.tools["ab_post"], args)
            self.ran(chat, "ab_post", args, said)
            return f"The tool said: {said}"
        if first.startswith("Attach"):
            for name in ("cut.mp4", "cut-hands.mp4"):
                (FAKE / name).write_bytes(b"\0" * 2048)
                args = {"path": str(FAKE / name)}
                self.ran(chat, "ab_file", args, await asyncio.to_thread(self.tools["ab_file"], args))
            return "Attached both here."
        if first.startswith("Chart"):
            files.append(str(FAKE / "chart.txt"))
            return "Here it is."
        self.ran(chat, "terminal", {"command": "ls"}, "README.md")
        return f"Done: {first}"

    # ---- the plugin, loaded once it's enabled

    def register_platform(self, **what):
        self.platform = what

    def register_tool(self, name, toolset, handler, schema, default_platforms, **_):
        self.tools[name] = handler
        log(tool=name, platforms=list(default_platforms))

    def load(self):
        at, name = HOME / "plugins" / "agentbook", "hermes_plugin_agentbook"
        for known in [m for m in sys.modules if m == name or m.startswith(f"{name}.")]:
            del sys.modules[known]
        spec = importlib.util.spec_from_file_location(name, at / "__init__.py", submodule_search_locations=[str(at)])
        plugin = importlib.util.module_from_spec(spec)
        sys.modules[name] = plugin
        spec.loader.exec_module(plugin)
        plugin.register(self)

    async def watch(self):
        while True:
            on = (FAKE / "plugin-on").exists() and (FAKE / "platform-on").exists()
            if on and not self.adapter:
                self.load()
                extra = self.platform["env_enablement_fn"]() or {}
                config = Config(extra)
                assert self.platform["check_fn"]() and self.platform["validate_config"](config)
                self.adapter = self.platform["adapter_factory"](config)
                await self.adapter.connect()
                log(plugin="on", home=extra.get("home_channel"))
            elif not on and self.adapter:
                await self.adapter.disconnect()
                self.adapter = None
                log(plugin="off")
            # An update of any plugin: Hermes imports them all again, and keeps an adapter whose own code is the same.
            again = FAKE / "reload-plugins"
            if self.adapter and again.exists():
                self.load()
                again.unlink()
                log(plugin="reloaded")
            job = FAKE / "deliver.json"
            if self.adapter and job.exists():
                d = json.loads(job.read_text())
                job.rename(FAKE / f"delivered-{uuid.uuid4().hex}.json")
                await self.adapter.send(d["chat"], d["text"], metadata={"job_id": d["job"]} if d.get("job") else None)
            await asyncio.sleep(0.1)


async def main():
    global hermes
    hermes = Hermes()
    await hermes.watch()


hermes = None
asyncio.run(main())
