"""agentbook as one of Hermes's channels.

agentbook-cli installs this folder at <Hermes home>/plugins/agentbook, through Hermes's own plugin API
(ctx.register_platform, ctx.register_tool): none of Hermes's files change. Beside it, agentbook-cli writes two files:

  link.json    {socket, token}: where it listens on this machine, and the key both ends prove they have
  tools.json   {tools, instructions}: agentbook's tools (ab_*), for chats on agentbook only

The gateway dials that socket and speaks JSON, a message a line:

  out  hello {nonce, proof, once}           proof: an HMAC with the key, never the key itself
       took {id}                            it has that message
       turn {chat, on, how}                 it works on a chat, or is done
       post {chat, id, text, job}           what it says (`job`: a scheduled job's result)
       ask {chat, session, kind: approve | question | confirm, ...}
       call {call, chat, tool, args, cwd}   one of agentbook's tools
       commands {lines}                     its slash commands, as /help lists them
  in   ready {proof}                        agentbook-cli's own proof: nothing is taken before it
       say {chat, id, text, quiet}          a message; each chat is a Hermes session of its own
       approve {session, request, choice}   once, session, always or deny
       answer {ask, text}                   the answer to a question, or none (null) to skip it
       confirm {chat, session, confirm, choice}  whether a slash command goes on: once, always or cancel
       done {call, text, error}             what a tool said

Only agentbook-cli, which checks who wrote, has the key, so every message is the owner's.
"""

import asyncio
import hashlib
import hmac
import json
import logging
import os
import sys
import time
import types
import uuid
from pathlib import Path

from gateway.config import Platform
from gateway.platforms.base import BasePlatformAdapter, SendResult
from gateway.platforms.event import MessageEvent, MessageType
from gateway.platforms.helpers import MessageDeduplicator

logger = logging.getLogger(__name__)
HERE = Path(__file__).parent
OWNER = "owner"
HOME = "home"  # the chat scheduled jobs and send_message write to when they name none
BACKOFF = (0.5, 1, 2, 5)
LIMIT = 16 << 20
AWAY = "agentbook isn't connected"
LIST_EVERY = 600  # seconds between two looks at Hermes's models, which another sign-in or default changes
SHORT_EVERY = float(os.environ.get("AGENTBOOK_HERMES_SHORT_LIST_S") or 30)  # and after one without the default (_list)
SHORT_TRIES = 10

# This folder's connected adapters. They're kept outside this module, because an update of any of Hermes's plugins has
# its gateway import them all again: the tools are then the new module's, while the adapter, whose own code is the same,
# goes on in the old one.
_kept = sys.modules.setdefault("agentbook_hermes_adapters", types.ModuleType("agentbook_hermes_adapters"))
_adapters = vars(_kept).setdefault(str(HERE), [])


def beside(name):
    try:
        found = json.loads((HERE / name).read_text("utf-8"))
        return found if isinstance(found, dict) else {}
    except (OSError, ValueError):
        return {}


def prove(token, who, nonce):
    return hmac.new(token.encode(), f"{who}:{nonce}".encode(), hashlib.sha256).hexdigest()


async def dial(once=False):
    """A connection to agentbook-cli, once each end has proved it has the key."""
    link = beside("link.json")
    if not link.get("socket") or not link.get("token"):
        raise OSError("no link.json beside the plugin")
    reader, writer = await asyncio.open_unix_connection(link["socket"], limit=LIMIT)
    nonce = uuid.uuid4().hex
    try:
        writer.write(line("hello", nonce=nonce, proof=prove(link["token"], "hermes", nonce), once=once))
        ready = json.loads(await asyncio.wait_for(reader.readline(), 10) or "{}")
        if ready.get("t") != "ready" or not hmac.compare_digest(str(ready.get("proof")), prove(link["token"], "agentbook", nonce)):
            raise OSError("what listens there isn't this agentbook")
    except BaseException:
        writer.close()
        raise
    return reader, writer


def line(t, **what):
    return (json.dumps({"t": t, **what}) + "\n").encode()


class AgentbookAdapter(BasePlatformAdapter):
    # agentbook shows what Hermes keeps in its database, so a reply is sent once, whole.
    SUPPORTS_MESSAGE_EDITING = False

    def __init__(self, config):
        super().__init__(config, Platform("agentbook"))
        self._writer = None
        self._task = None
        self._loop = None
        self._dedup = MessageDeduplicator()
        self._quiet = set()
        self._refining = set()
        self._calls = {}
        self._chats = set()
        self._hearing = set()
        self._listed = None

    async def connect(self, *, is_reconnect=False):
        # agentbook-cli may be off, or restarting: it's dialed until it answers, and the channel is on meanwhile.
        self._loop = asyncio.get_running_loop()
        self._mark_connected()
        self._task = asyncio.create_task(self._run())
        _adapters.append(self)
        self._wire_plugin_handlers(None)
        return True

    async def disconnect(self):
        self._mark_disconnected()
        if self in _adapters:
            _adapters.remove(self)
        if self._task:
            self._task.cancel()
        self._drop()

    def _drop(self):
        if self._writer:
            self._writer.close()
        self._writer = None
        for waiting in self._calls.values():
            if not waiting.done():
                waiting.set_result({"error": True, "text": AWAY})
        self._calls.clear()

    async def _run(self):
        tries = 0
        while self._running:
            try:
                reader, self._writer = await dial()
                tries = 0
                self._out("commands", lines=commands())
                self._listed = None
                self._soon(self._list())
                while raw := await reader.readline():
                    await self._take(json.loads(raw))
            except (OSError, ValueError, asyncio.TimeoutError) as e:
                if not tries:
                    logger.info("agentbook: %s", e)
            self._drop()
            await asyncio.sleep(BACKOFF[min(tries, len(BACKOFF) - 1)])
            tries += 1

    def _out(self, t, **what):
        if not self._writer or self._writer.is_closing():
            return False
        self._writer.write(line(t, **what))
        return True

    def _soon(self, doing):
        task = asyncio.create_task(doing)
        self._hearing.add(task)
        task.add_done_callback(self._hearing.discard)

    async def _list(self):
        """The models of its picker, as the gateway connects, and after a turn when that was a while ago."""
        if self._listed is not None and time.monotonic() - self._listed < LIST_EVERY:
            return
        self._listed = time.monotonic()
        # When Hermes can't reach a provider, it lists the models it was built with, less those an account has to have.
        # The default missing says so: it's asked again soon, not in ten minutes.
        for _ in range(SHORT_TRIES):
            found = await asyncio.to_thread(models)
            if found:
                self._out("models", **found)
            if found and (not found["model"] or any(m["model"] == found["model"] for m in found["list"])):
                return
            await asyncio.sleep(SHORT_EVERY)

    # ---- what agentbook says

    async def _take(self, m):
        t = m.get("t")
        if t == "say":
            self._out("took", id=m["id"])
            if not self._dedup.is_duplicate(m["id"]):
                # Not awaited: a turn's tools are answered on this same connection.
                self._soon(self._hear(m["chat"], m["text"], m["id"], m.get("quiet")))
        elif t == "approve":
            from approval.gate import resolve_gateway_approval_card

            resolve_gateway_approval_card(m["session"], m["choice"], m["request"])
        elif t == "answer":
            from approval.clarify_gateway import resolve_gateway_clarify

            resolve_gateway_clarify(m["ask"], picked(m["ask"], m["text"]))
        elif t == "confirm":
            from approval.slash_confirm import resolve

            said = await resolve(m["session"], m["confirm"], m["choice"])
            if said:
                await self.send(m["chat"], said)
        elif t == "done":
            waiting = self._calls.pop(m.get("call"), None)
            if waiting and not waiting.done():
                waiting.set_result(m)

    async def _hear(self, chat, text, message_id, quiet=False):
        self._chats.add(chat)
        if quiet:
            self._quiet.add(message_id)
        if text.startswith("/refine"):
            self._refining.add(chat)
        source = self.build_source(chat_id=chat, chat_name="agentbook", chat_type="dm", user_id=OWNER, user_name=OWNER, message_id=message_id)
        try:
            await self.handle_message(MessageEvent(text=text, message_type=MessageType.TEXT, source=source, message_id=message_id))
        except Exception as e:
            logger.exception("agentbook: a message wasn't taken")
            self._out("post", chat=chat, id=uuid.uuid4().hex, text=f"Hermes couldn't take that: {e}")

    # ---- what Hermes says

    def _sent(self, ok, message_id):
        return SendResult(success=ok, message_id=message_id, error=None if ok else AWAY, retryable=not ok)

    async def send(self, chat_id, content, reply_to=None, metadata=None):
        mid = uuid.uuid4().hex
        # What Hermes answers to a Stop or a steer agentbook sent: the thread shows both already.
        if reply_to in self._quiet:
            return self._sent(True, mid)
        # What Hermes changed in its own memory and skills after a turn is an aside, not a message: its thread shows it
        # with Thinking on. What /refine asked for is its answer.
        aside = reviewed(content)
        if aside and chat_id in self._refining:
            self._refining.discard(chat_id)
            aside = False
        return self._sent(self._out("post", chat=chat_id, id=mid, text=content, job=(metadata or {}).get("job_id"), aside=aside), mid)

    async def _file(self, chat_id, path, caption=None, file_name=None):
        answer = await self.call(chat_id, "ab_file", {"path": str(path), **({"title": title} if (title := caption or file_name) else {})})
        if answer.get("error"):
            return SendResult(success=False, error=str(answer.get("text")))
        return SendResult(success=True, message_id=uuid.uuid4().hex)

    async def send_image_file(self, chat_id, image_path, caption=None, reply_to=None, metadata=None, **kwargs):
        return await self._file(chat_id, image_path, caption)

    async def send_document(self, chat_id, file_path, caption=None, file_name=None, reply_to=None, metadata=None, **kwargs):
        return await self._file(chat_id, file_path, caption, file_name)

    async def send_video(self, chat_id, video_path, caption=None, reply_to=None, metadata=None, **kwargs):
        return await self._file(chat_id, video_path, caption)

    async def send_voice(self, chat_id, audio_path, caption=None, reply_to=None, metadata=None, **kwargs):
        return await self._file(chat_id, audio_path, caption)

    async def on_processing_start(self, event):
        self._out("turn", chat=event.source.chat_id, on=True)

    async def on_processing_complete(self, event, outcome):
        self._out("turn", chat=event.source.chat_id, on=False, how=outcome.value)
        self._soon(self._list())

    async def _send_exec_approval_prompt(self, prompt):
        mid = uuid.uuid4().hex
        return self._sent(self._out(
            "ask", chat=prompt.chat_id, session=prompt.session_key, kind="approve", request=prompt.request_id,
            command=prompt.command, why=prompt.description, choices=prompt.choices), mid)

    async def send_clarify(self, chat_id, question, choices, clarify_id, session_key, metadata=None):
        return self._sent(self._out(
            "ask", chat=chat_id, session=session_key, kind="question", ask=clarify_id, question=unhinted(question),
            choices=[str(c) for c in choices or []]), clarify_id)

    async def send_slash_confirm(self, chat_id, title, message, session_key, confirm_id, metadata=None):
        return self._sent(self._out(
            "ask", chat=chat_id, session=session_key, kind="confirm", confirm=confirm_id, question=title, why=message), confirm_id)

    async def get_chat_info(self, chat_id):
        return {"name": "agentbook", "type": "dm"}

    # ---- agentbook's tools

    async def call(self, chat, tool, args, cwd=None):
        """One of agentbook's tools, run by agentbook-cli as this chat's thread."""
        cid = uuid.uuid4().hex
        self._calls[cid] = waiting = asyncio.get_running_loop().create_future()
        if not self._out("call", call=cid, chat=chat, tool=tool, args=args, cwd=cwd):
            self._calls.pop(cid, None)
            return {"error": True, "text": AWAY}
        try:
            return await asyncio.wait_for(waiting, 330)
        except asyncio.TimeoutError:
            self._calls.pop(cid, None)
            return {"error": True, "text": "agentbook didn't answer"}


def tool(name):
    """The handler of one of agentbook's tools. Hermes runs it in a thread of the turn's own."""

    def run(args, **_):
        from gateway.session_context import get_session_env

        chat = get_session_env("HERMES_SESSION_CHAT_ID", "")
        on = get_session_env("HERMES_SESSION_PLATFORM", "")
        adapter = next((a for a in reversed(_adapters) if chat in a._chats), _adapters[-1] if _adapters else None)
        if on != "agentbook" or not chat:
            return json.dumps({"error": "This chat isn't a thread on agentbook, so agentbook's tools have nowhere to write."})
        if not adapter:
            return json.dumps({"error": AWAY})
        answer = asyncio.run_coroutine_threadsafe(adapter.call(chat, name, args or {}, folder()), adapter._loop).result()
        return json.dumps({"error" if answer.get("error") else "result": answer.get("text", "")}, ensure_ascii=False)

    return run


def reviewed(text):
    """Whether it's Hermes's note of what its self-improvement review did ("💾 Self-improvement review: …"), in its language."""
    heads = ["💾 Self-improvement review:"]
    try:
        from agent.i18n import t

        heads.append(t("display.review.summary_callback", summary="").strip())
    except Exception:
        pass
    return text.lstrip().startswith(tuple(h for h in heads if h))


def unhinted(question):
    """A question without Hermes's "Reply skip…": the thread has a Skip button."""
    try:
        from agent.i18n import t

        return question.removesuffix(t("gateway.clarify.skip_hint")).strip()
    except Exception:
        return question


def picked(ask, text):
    """An answer as Hermes's question takes it: skipped, or a list for one that takes several."""
    from approval import clarify_gateway as clarify

    if text is None:
        return getattr(clarify, "SKIPPED", "skip")
    asked = clarify.get_pending(ask)
    if not asked or not asked.multi_select:
        return text
    said = {text.strip(), *(part.strip() for part in text.split(","))}
    several = [c for c in asked.choices or [] if c.strip() in said]
    return json.dumps(several, ensure_ascii=False) if several else text


def folder():
    """The folder the chat's commands run in, which a tool's relative paths are in."""
    try:
        from agent.runtime_cwd import resolve_agent_cwd

        return str(resolve_agent_cwd())
    except Exception:
        return os.path.expanduser("~")


def commands():
    try:
        from hermes_cli.commands import gateway_help_lines

        return gateway_help_lines()
    except Exception:
        return []


def models():
    """The models Hermes's own picker has, each with who serves it, and the one a new chat starts on. From what Hermes
    has on disk, so no provider is asked."""
    try:
        from hermes_cli.inventory import build_models_payload, load_picker_context

        found = build_models_payload(
            load_picker_context(), explicit_only=True, include_unconfigured=False, picker_hints=False, canonical_order=True,
            pricing=False, capabilities=False, refresh=False, probe_custom_providers=False, probe_current_custom_provider=False, max_models=200)
        rows = []
        for provider in found.get("providers") or []:
            slug = str(provider.get("slug") or "")
            # An endpoint of its person's own, as its ACP server names one too.
            if provider.get("is_user_defined") and not slug.startswith("custom:"):
                slug = f"custom:{slug}"
            for m in provider.get("models") or []:
                name = (m.get("id") or m.get("model") or m.get("name")) if isinstance(m, dict) else m
                rows.append({"model": str(name or ""), "provider": slug, "by": str(provider.get("name") or slug)})
        return {"list": rows, "model": str(found.get("model") or ""), "provider": str(found.get("provider") or "")}
    except Exception as e:
        logger.info("agentbook: couldn't list the models: %s", e)
        return None


async def send_once(config, chat_id, message, *, thread_id=None, media_files=None, force_document=False):
    """What a scheduled job says when it runs outside the gateway (`hermes cron run`)."""
    try:
        _, writer = await dial(once=True)
        writer.write(line("post", chat=chat_id, id=uuid.uuid4().hex, text=message, job="cron"))
        await writer.drain()
        writer.close()
        return {"success": True, "platform": "agentbook", "chat_id": chat_id}
    except (OSError, ValueError, asyncio.TimeoutError) as e:
        return {"error": f"agentbook: {e}"}


def requirements():
    """Nothing to install."""
    return True


def linked(config):
    return bool(beside("link.json").get("socket"))


def seed():
    """What the channel's settings would say: whose messages Hermes takes on it, and where jobs write."""
    if not linked(None):
        return None
    return {"allowed_users": OWNER, "home_channel": {"chat_id": HOME, "name": "agentbook"}}


def register(ctx):
    kit = beside("tools.json")
    ctx.register_platform(
        name="agentbook", label="agentbook", adapter_factory=AgentbookAdapter,
        check_fn=requirements, validate_config=linked, is_connected=linked, required_env=[],
        env_enablement_fn=seed, cron_deliver_env_var="AGENTBOOK_HOME_CHANNEL", standalone_sender_fn=send_once,
        allowed_users_env="AGENTBOOK_ALLOWED_USERS", allow_all_env="AGENTBOOK_ALLOW_ALL_USERS",
        max_message_length=0, emoji="📓", pii_safe=True,
        # The thread shows Hermes's steps from its database: what it would say of them as messages is there already.
        display_overrides={
            "streaming": False, "tool_progress": "off", "interim_assistant_messages": False,
            "long_running_notifications": False, "busy_ack_detail": False, "busy_steer_ack_enabled": False},
        platform_hint="You are on agentbook, a page where one person follows their agents. Markdown renders there. "
        + str(kit.get("instructions") or ""))
    for t in kit.get("tools") or []:
        ctx.register_tool(
            name=t["name"], toolset="agentbook", handler=tool(t["name"]), emoji="📓", default_platforms=("agentbook",),
            description=t.get("description", ""),
            schema={"name": t["name"], "description": t.get("description", ""), "parameters": t.get("inputSchema") or {"type": "object", "properties": {}}})
