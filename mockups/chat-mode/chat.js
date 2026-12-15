{
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const md = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  // agentbook's own icons (web/components/Icon.tsx)
  const ICON = {
    comment: '<path d="M4.5 6A1.5 1.5 0 0 1 6 4.5h12A1.5 1.5 0 0 1 19.5 6v9a1.5 1.5 0 0 1-1.5 1.5h-8l-4.5 3.5v-3.5A1.5 1.5 0 0 1 4.5 15z"/>',
    pin: '<path d="M9 3.5h6l-1 6.5 3.5 3.5h-11L10 10z"/><path d="M12 14v6.5"/>',
    archive: '<rect x="3" y="4" width="18" height="4.5" rx="1"/><path d="M5 8.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5M10 12.5h4"/>',
    x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    agents: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.5 3.3-5.5 6.5-5.5s5.9 2 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.7.8 2.8 2.6 3 5.2"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
    send: '<path d="M4 12 20 4l-6 16-3-7z"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    caret: '<path d="m9 6 6 6-6 6"/>',
    bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>',
    bot: '<path d="M4.5 19.5v-6a7.5 7.5 0 0 1 15 0v6a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z"/><path d="M12 6V3.5M9.5 13v1.5M14.5 13v1.5M9.5 17.5h5"/>',
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    swap: '<path d="M7 4 3.5 7.5 7 11M3.5 7.5H17M17 13l3.5 3.5L17 20M20.5 16.5H7"/>',
  };
  const I = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;

  const now = () => Date.now();
  const T0 = now();
  const T = THREADS.map((t) => ({ ...t, at: now() - t.min * 6e4, start: now() - t.began * 6e4, c: t.c.map((m) => (m[0] === "did" || m[0] === "subs" ? m : [m[0], m[1], now() - m[2] * 6e4])), tick: now(), guests: (t.guests || []).map((g) => ({ ...g, c: g.c.map((m) => [m[0], m[1], now() - m[2] * 6e4]) })) }));
  const byId = (id) => T.find((t) => t.id === id);
  const agent = (id) => AGENTS.find((a) => a.id === id);
  const chan = (id) => CHANNELS.find((c) => c.id === id);
  const HUES = [252, 205, 165, 130, 28, 345, 300, 90, 12, 185, 225, 50];
  const hue = (t) => t.h ?? HUES[THREADS.findIndex((x) => x.id === t.id) % HUES.length] ?? HUES[t.id.length % HUES.length];
  const BIRDS = ["jay", "robin", "ibis", "crane", "rook", "puffin", "merlin", "condor", "eider", "gull"];
  const S = { ch: "platform", mach: "all", open: null, look: "agentbook", lead: "reply", order: "latest", q: "", from: "claude", fresh: null, pick: 0 };
  const FLIPS = {
    look: { agentbook: "agentbook's colours", discord: "Discord's colours" },
    lead: { reply: "Reply leads", ask: "Your ask leads" },
    order: { latest: "Sorted by last reply", start: "Sorted by start" },
  };

  // ---- what's where
  // A thread with a guest asking you something needs you; one with a guest working is working.
  const asks = (t) => t.state === "needs" || t.guests.some((g) => g.state === "needs");
  const busy = (t) => t.state === "working" || t.guests.some((g) => g.state === "working");
  const atIt = (t) => [...(t.state === "working" ? [t.id] : []), ...t.guests.filter((g) => g.state === "working").map((g) => g.id)];
  const here = (t) => !t.gone && (S.mach === "all" || agent(t.agent).on === S.mach);
  const inCh = (t, c) => here(t) && (c === "all" || (c === "needs" ? asks(t) : t.ch.includes(c)));
  const needsIn = (c) => T.filter((t) => inCh(t, c) && asks(t)).length;
  const unreadIn = (c) => T.some((t) => inCh(t, c) && t.unread);
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  const day = (ms) => new Date(ms).toDateString();
  const dayName = (ms) => (day(ms) === day(now()) ? "Today" : day(ms) === day(now() - 864e5) ? "Yesterday" : new Date(ms).toLocaleDateString([], { month: "long", day: "numeric" }));
  const worked = (ms) => { const s = Math.max(1, Math.round(ms / 1e3)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };
  const badge = (n) => (n ? `<em class="n">${n}</em>` : "");
  const kindIcon = (c) => (c.id === "needs" ? "bell" : c.id === "all" ? "comment" : "folder");
  const mark = (c) => (c.emoji ? `<span class="emo">${c.emoji}</span>` : c.kind === "dm" ? face(agent(c.agent), 22) : `<span class="ico">${I(kindIcon(c))}</span>`);
  const face = (a, size = 32, on = false) => `<span class="av av--${size}" style="--h:${a.h}">${a.face || a.name[0]}${on ? `<i class="on${offline(a) ? " on--off" : ""}"></i>` : ""}</span>`;
  const offline = (a) => !!MACHINES.find((m) => m.id === a.on)?.off;
  const bird = (t, size = 40) => `<span class="av${size === 40 ? "" : ` av--${size}`}" style="--h:${hue(t)}" aria-hidden="true">${t.id[0].toUpperCase()}</span>`;

  // ---- the left
  function left() {
    $("rail").innerHTML = [
      srv("all", "Every machine", I("home"), false), "<hr>",
      ...MACHINES.map((m) => srv(m.id, m.name, m.letter, m.off)),
    ].join("");
    $("place").textContent = S.mach === "all" ? "agentbook" : S.mach;
    const group = (kind, name) => {
      const list = CHANNELS.filter((c) => c.kind === kind && (S.mach === "all" || T.some((t) => inCh(t, c.id)) || c.id === S.ch));
      return list.length ? (name ? `<span class="cat">${name}</span>` : "") + list.map(row).join("") : "";
    };
    $("chans").innerHTML = group("top") + group("ws", "Workspaces") + group("group", "Groups") + group("dm", "Direct messages");
    const live = T.filter((t) => here(t) && busy(t)).length;
    $("mine").textContent = `${live} working, ${needsIn("all")} need you`;
  }
  function srv(id, name, letter, off) {
    const ts = T.filter((t) => !t.gone && (id === "all" || agent(t.agent).on === id));
    const n = id === "all" ? 0 : ts.filter(asks).length;
    return `<button type="button" class="srv${S.mach === id ? " is-on" : ""}${off ? " is-off" : ""}${ts.some((t) => t.unread) ? " is-unread" : ""}" data-mach="${id}" title="${esc(name)}${off ? " (offline)" : ""}" aria-label="${esc(name)}"><span>${letter}</span>${badge(n)}</button>`;
  }
  // A channel, and under it the threads working in it now, as Discord lists a channel's active threads.
  function row(c) {
    const subs = c.kind === "top" || c.kind === "group" ? [] : T.filter((t) => inCh(t, c.id) && (busy(t) || t.id === S.open)).sort((a, b) => b.at - a.at);
    return `<button type="button" class="ch${c.id === S.ch ? " is-on" : ""}${unreadIn(c.id) && c.id !== "needs" ? " is-unread" : ""}" data-ch="${c.id}">${mark(c)}<span class="cut">${esc(c.name)}</span>${badge(needsIn(c.id))}</button>${
      subs.length ? `<div class="subs">${subs.map((t) => `<button type="button" class="sub${t.id === S.open ? " is-on" : ""}" data-open="${t.id}" title="${esc(t.title)}"><span class="cut">${esc(t.title)}</span>${kidsOn(t).length ? `<small title="Subagents running">${I("bot")}${kidsOn(t).length}</small>` : ""}${busy(t) ? '<i class="pulse"></i>' : ""}</button>`).join("")}</div>` : ""}`;
  }

  // ---- a message: one thread
  function pr(t) {
    const p = t.pr;
    if (!p) return "";
    const dots = ["ok", "bad", "wait"].flatMap((k) => Array(p[k] || 0).fill(`<i class="${k}"></i>`)).join("");
    const said = p.state === "merged" ? "Merged" : p.bad ? `${p.bad} check failing` : p.wait ? "Checks running" : "Ready to merge";
    return `<div class="embed${p.state === "merged" ? " is-merged" : p.bad ? " is-red" : ""}"><small>acme/platform, pull request #${p.n}</small><b>${esc(p.t)}</b><span class="cks">${dots}<span>${said}</span></span></div>`;
  }
  function ask(t) {
    if (t.state !== "needs" || !t.q) return "";
    return `<div class="ask"><p>${esc(t.q.title)}</p>${t.q.perm ? `<pre>${esc(t.q.perm)}</pre>` : ""}<div class="btns">${t.q.options.map((o, i) => `<button type="button" class="btn${i ? "" : " is-main"}" data-answer="${t.id}" data-says="${esc(o)}">${esc(o)}</button>`).join("")}</div></div>`;
  }
  const working = (t) => (t.state === "working" ? `<div class="working"><i class="pulse"></i><b class="cut" data-step="${t.id}" style="font-weight:500">${esc(stepOf(t))}</b><span data-took="${t.id}">${worked(now() - t.tick)}</span></div>` : "");
  // ---- subagents: never a message of their own. While they run, a line each under their agent's message; once they've
  // all ended, one line says so. In its thread, a card each that opens to what it said and did.
  const kidsOn = (t) => (t.subs || []).filter((x) => x.state === "running");
  const kidStep = (x) => x.steps[Math.floor((now() - T0) / 6e3) % x.steps.length];
  const kidKey = (t, x) => `${t.id}:${x.id}`;
  const kidFace = (t, x) => `<span class="kf${x.state === "running" ? " is-on" : ""}" style="--h:${hue(t)}" aria-hidden="true">${I(x.state === "done" ? "check" : x.state === "stopped" ? "stop" : "bot")}</span>`;
  const kidSay = (t, x) => (x.state === "running" ? `<span class="cut" data-kid-step="${kidKey(t, x)}">${esc(kidStep(x))}</span><time data-took="${t.id}">${worked(now() - t.tick)}</time>` : `<span class="cut">${x.state === "stopped" ? "You stopped it" : md(x.result)}</span>${x.took ? `<time>${x.took}</time>` : ""}`);
  function kids(t) {
    if (!t.subs?.length) return "";
    if (t.state !== "working" || !kidsOn(t).length) return `<div class="kids"><button type="button" class="kid is-over" data-open="${t.id}"><b>${t.subs.length} subagents</b><span>finished</span></button></div>`;
    return `<div class="kids">${t.subs.map((x) => `<button type="button" class="kid" data-kid="${kidKey(t, x)}">${kidFace(t, x)}<b>${esc(x.name)}</b>${kidSay(t, x)}</button>`).join("")}</div>`;
  }
  function kidCards(t) {
    return `<div class="kcards">${t.subs.map((x) => {
      const on = x.state === "running";
      const c = x.open ? `<div class="kc-b">${x.c.map((m) => (m[0] === "did" ? `<details class="steps"><summary>${I("caret")}${esc(m[1])}</summary><ol>${m[2].map((s) => `<li>${esc(s)}</li>`).join("")}</ol></details>` : `<p>${md(m[1])}</p>`)).join("")}${on ? `<div class="working"><i class="pulse"></i><b class="cut" data-kid-step="${kidKey(t, x)}" style="font-weight:500">${esc(kidStep(x))}</b></div>` : ""}<button type="button" class="chip" data-kid-ask="${kidKey(t, x)}">Ask ${t.id} about it</button></div>` : "";
      return `<div class="kcard${x.open ? " is-open" : ""}"><div class="kc-h"><button type="button" class="kc-t" aria-expanded="${!!x.open}" data-kid-fold="${kidKey(t, x)}">${kidFace(t, x)}<span><b class="cut">${esc(x.name)}</b><small>${x.open ? `Subagent, ${on ? "working" : x.state === "stopped" ? "you stopped it" : `done in ${x.took}`}` : kidSay(t, x)}</small></span></button>${on ? `<button type="button" class="ib" data-kid-stop="${kidKey(t, x)}" title="Stop it" aria-label="Stop ${esc(x.name)}">${I("stop")}</button>` : ""}</div>${c}</div>`;
    }).join("")}</div>`;
  }
  const kidOf = (key) => { const [a, b] = key.split(":"); const t = byId(a); return [t, t.subs.find((x) => x.id === b)]; };

  // ---- guests: agents you @-ed into a thread. Each is a thread of its own, so it has a bird, a round face and its
  // agent's tag. In the channel, a line under its host's message with the last thing it said; in the thread, a box with
  // its words, its question and a box to write to it, where its latest message is, never mixed with its host's.
  const gKey = (t, g) => `${t.id}:${g.id}`;
  const guestOf = (key) => { const [a, b] = key.split(":"); const t = byId(a); return [t, t.guests.find((g) => g.id === b)]; };
  const gLast = (g) => g.c.findLast((m) => m[0] === "say");
  const ago = (ms) => { const m = Math.floor((now() - ms) / 6e4); return m < 1 ? "now" : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h`; };
  const gAsk = (t, g) => (g.state === "needs" ? `<div class="ask"><p>${esc(g.q.title)}</p><div class="btns">${g.q.options.map((o, i) => `<button type="button" class="btn${i ? "" : " is-main"}" data-guest-answer="${gKey(t, g)}" data-says="${esc(o)}">${esc(o)}</button>`).join("")}</div></div>` : "");
  const guests = (t) => (t.guests.length ? `<div class="kids">${t.guests.map((g) => `<button type="button" class="kid is-guest" data-guest="${gKey(t, g)}">${bird(g, 22)}<b class="nm" style="--h:${hue(g)}">${g.id}</b>${tag(g)}${g.state === "working" ? '<span class="cut">is working</span><i class="pulse"></i>' : `<span class="cut">${md(gLast(g)?.[1] || "")}</span><time>${ago(g.c.at(-1)[2])}</time>`}</button>${gAsk(t, g)}`).join("")}</div>` : "");
  function guestBox(t, g) {
    const said = g.c.map((m) => `<div class="gm"><b class="${m[0] === "you" ? "you-nm" : "nm"}">${m[0] === "you" ? "You" : g.id}</b><time>${clock(m[2])}</time><p>${md(m[1])}</p></div>`).join("");
    return `<section class="gbox${g.state === "needs" ? " is-needs" : ""}" style="--h:${hue(g)}" data-gbox="${gKey(t, g)}"><header>${bird(g, 32)}<span><b class="nm">${g.id}</b>${tag(g)}<small>You brought it in</small></span><button type="button" class="ib" data-guest-out="${gKey(t, g)}" title="Take it out of the thread" aria-label="Take ${g.id} out of the thread">${I("x")}</button></header>${said}${gAsk(t, g)}${g.state === "working" ? `<div class="working"><span class="dots"><i></i><i></i><i></i></span>${g.c.length < 2 ? "Reading the thread" : "Working"}</div>` : ""}<form class="gsay" data-guest-form="${gKey(t, g)}"><input type="text" placeholder="Message ${g.id}" aria-label="Message ${g.id}" value="${esc(g.draft || "")}" data-guest-say="${gKey(t, g)}"><button class="ib" type="submit" title="Send" aria-label="Send to ${g.id}">${I("send")}</button></form></section>`;
  }
  const faces = (t) => (t.guests.length ? `<span class="faces">${[t, ...t.guests].map((x) => bird(x, 18)).join("")}</span>` : "");

  const stepOf = (t) => (kidsOn(t).length ? `Waiting for ${kidsOn(t).length === 1 ? "1 subagent" : `${kidsOn(t).length} subagents`}` : t.steps ? t.steps[Math.floor((now() - t.tick) / 5e3) % t.steps.length] : "Thinking");
  const chips = (t) => (t.state === "idle" && t.replies?.length ? `<div class="btns">${t.replies.map((r) => `<button type="button" class="chip" data-answer="${t.id}" data-says="${esc(r)}">${esc(r)}</button>`).join("")}</div>` : "");
  const tools = (t) => `<div class="tools"><button type="button" class="ib" data-open="${t.id}" title="Open the thread" aria-label="Open the thread">${I("comment")}</button><button type="button" class="ib${t.pinned ? " is-on" : ""}" data-pin="${t.id}" title="${t.pinned ? "Unpin" : "Pin"}" aria-label="${t.pinned ? "Unpin" : "Pin"}">${I("pin")}</button><button type="button" class="ib" data-archive="${t.id}" title="Archive" aria-label="Archive">${I("archive")}</button></div>`;
  const where = (t) => [t.branch, t.size].filter(Boolean).map(esc).join(", ");
  const count = (t) => `${t.n} message${t.n === 1 ? "" : "s"}`;
  const tag = (t) => `<span class="tag">${esc(agent(t.agent).name)}</span>`;
  const inTag = (t) => (S.ch === "all" || S.ch === "needs" ? `<button type="button" class="in" data-ch="${t.ch[0]}">in ${esc(chan(t.ch[0]).name)}</button>` : "");

  function message(t) {
    const cls = `msg${asks(t) ? " is-needs" : ""}${t.unread || t.wasNew ? " is-unread" : ""}${t.id === S.open ? " is-open" : ""}`;
    const pinned = t.pinned ? `<time title="Pinned">pinned</time>` : "";
    if (S.lead === "ask" && !t.routine)
      return `<article class="${cls}" data-t="${t.id}"><span class="av you">Y</span><div class="body"><header><b class="you-nm">You</b><time>${clock(S.order === "latest" ? t.at : t.start)}</time>${inTag(t)}${pinned}</header><p class="txt">${md(t.ask)}</p>
<button type="button" class="tbox" data-open="${t.id}"><span><b class="cut">${esc(t.title)}</b><em>${count(t)}</em></span><span class="last">${bird(t, 18)}<b class="nm" style="--h:${hue(t)}">${t.id}</b> ${md(t.say)}</span></button>${pr(t)}${ask(t)}${working(t)}${kids(t)}${guests(t)}${chips(t)}</div>${tools(t)}</article>`;
    const ref = t.routine ? `<span class="ref"><b>Routine</b><span class="cut">${esc(t.routine)}</span></span>` : `<span class="ref"><span class="av av--18 you">Y</span><b>You</b><span class="cut">${esc(t.ask)}</span></span>`;
    return `<article class="${cls}" data-t="${t.id}">${ref}${bird(t)}<div class="body" style="--h:${hue(t)}"><header><b class="nm">${t.id}</b>${tag(t)}<time>${clock(S.order === "latest" ? t.at : t.start)}</time>${inTag(t)}${pinned}</header>
${t.say ? `<p class="txt">${md(t.say)}</p>` : ""}${t.pic ? PHONES : ""}${pr(t)}${ask(t)}${working(t)}${kids(t)}${guests(t)}${chips(t)}
<button type="button" class="tbox" data-open="${t.id}"><span><b class="cut">${esc(t.title)}</b><em>${count(t)}</em>${faces(t)}</span>${where(t) ? `<small class="cut">${where(t)}</small>` : ""}</button></div>${tools(t)}</article>`;
  }

  // ---- the chat
  const listed = () => {
    const q = S.q.trim().toLowerCase();
    const at = (t) => (S.order === "latest" ? t.at : t.start);
    return T.filter((t) => inCh(t, S.ch) && (!q || [t.id, t.title, t.ask, t.say, t.branch, agent(t.agent).name].join(" ").toLowerCase().includes(q))).sort((a, b) => at(a) - at(b));
  };
  function stream(bottom) {
    const el = $("stream");
    const stick = bottom || el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    const top = el.scrollTop;
    const c = chan(S.ch);
    const list = listed();
    let last = "";
    let newed = false;
    const out = list.map((t) => {
      const at = S.order === "latest" ? t.at : t.start;
      let h = "";
      if (day(at) !== last) h += `<div class="day">${dayName(at)}</div>`;
      last = day(at);
      if (t.id === S.fresh && !newed) { h += '<div class="day is-new">New</div>'; newed = true; }
      return h + message(t);
    });
    const title = c.kind === "dm" ? c.name : c.id === "needs" ? "Needs you" : c.id === "all" ? "All threads" : c.name;
    const hello = S.q ? "" : `<div class="hello"><span class="big">${c.kind === "dm" ? agent(c.agent).face || c.name[0] : c.emoji || I(kindIcon(c))}</span><h2>${esc(title)}</h2><p>${esc(c.topic)}${S.mach === "all" ? "" : `, on ${S.mach}`}. ${list.length ? `${list.length} thread${list.length === 1 ? "" : "s"}, each one message.` : c.id === "needs" ? "Nothing does right now." : "No threads here yet. Write below to start one."}</p></div>`;
    el.innerHTML = hello + (S.q && !list.length ? `<div class="hello"><p>No thread here matches “${esc(S.q)}”.</p></div>` : "") + out.join("");
    el.scrollTop = stick ? el.scrollHeight : top;
    const live = list.flatMap(atIt);
    $("typing").innerHTML = live.length ? `<span class="dots"><i></i><i></i><i></i></span><span class="cut">${live.length > 3 ? `<b>${live.length} agents</b> are working` : `${live.map((id) => `<b>${id}</b>`).join(live.length === 2 ? " and " : ", ")} ${live.length === 1 ? "is" : "are"} working`}</span>` : "";
  }
  function bar() {
    const c = chan(S.ch);
    const n = needsIn("all");
    $("bar").innerHTML = `<button type="button" class="ib burger" data-act="drawer" title="Channels" aria-label="Channels">${I("menu")}${badge(n)}</button><h2>${mark(c)}<span class="cut">${esc(c.name)}</span></h2><span class="topic cut">${esc(c.topic)}</span>
<label class="find">${I("search")}<input id="find" type="search" placeholder="Search" aria-label="Search this channel" value="${esc(S.q)}"></label><button type="button" class="ib" data-act="members" title="Agents" aria-label="Agents">${I("agents")}</button>`;
  }
  function box() {
    const c = chan(S.ch);
    const a = c.kind === "dm" ? agent(c.agent) : agent(S.from);
    const ws = target();
    $("foot").style.display = S.ch === "needs" ? "none" : "";
    $("say").placeholder = c.kind === "dm" ? `Message ${c.name}` : `Message ${chan(ws).name}`;
    $("who").innerHTML = `${face(a, 22)}<span>${esc(a.name)}${a.on === "orchard" ? "" : ` on ${a.on}`}</span>`;
    $("who").title = `${a.name} on ${a.on} answers`;
    $("who").disabled = c.kind === "dm";
  }
  const target = () => (S.ch === "all" || S.ch === "needs" ? "platform" : S.ch);
  function members() {
    $("members").innerHTML = MACHINES.filter((m) => S.mach === "all" || m.id === S.mach).map((m) => `<span class="cat">${m.name}${m.off ? ", offline" : ""}</span>` + AGENTS.filter((a) => a.on === m.id).map((a) => {
      const mine = T.filter((t) => !t.gone).flatMap((t) => [t, ...t.guests.map((g) => ({ ...g, title: t.title }))]).filter((x) => x.agent === a.id);
      const live = mine.filter((t) => t.state === "working");
      const need = mine.filter((t) => t.state === "needs").length;
      const said = m.off ? "Starts when it's back" : live.length === 1 ? live[0].title : live.length ? `Working on ${live.length} threads` : need ? `${need} need you` : "Idle";
      return `<button type="button" class="mem${m.off ? " is-off" : ""}" data-mem="${a.id}" title="Write to ${esc(a.name)}">${face(a, 32, true)}<span><b class="cut">${esc(a.name)}</b><small class="cut">${esc(said)}</small></span></button>`;
    }).join("")).join("");
  }

  // ---- an open thread
  function thread(bottom) {
    const t = S.open && byId(S.open);
    $("thread").hidden = !t;
    $("app").classList.toggle("has-thread", !!t);
    if (!t) return;
    const a = agent(t.agent);
    $("t-bar").innerHTML = `<h2>${I("comment")}<span class="cut">${esc(t.title)}</span></h2><button type="button" class="ib${t.pinned ? " is-on" : ""}" data-pin="${t.id}" title="${t.pinned ? "Unpin" : "Pin"}" aria-label="${t.pinned ? "Unpin" : "Pin"}">${I("pin")}</button><button type="button" class="ib" data-archive="${t.id}" title="Archive" aria-label="Archive">${I("archive")}</button><button type="button" class="ib" data-act="close" title="Close" aria-label="Close the thread">${I("x")}</button>`;
    const el = $("t-stream");
    const stick = bottom || el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    const top = el.scrollTop;
    const lastSay = t.c.findLastIndex((m) => m[0] === "say");
    const parts = t.c.map((m, i) => {
      if (m[0] === "did") return `<details class="steps"${t.unfold === i ? " open" : ""}><summary>${I("caret")}${esc(m[1])}</summary><ol>${m[2].map((s) => `<li>${esc(s)}</li>`).join("")}</ol></details>`;
      if (m[0] === "subs") return kidCards(t);
      const you = m[0] === "you";
      const tail = i === lastSay;
      return `<article class="msg is-plain${tail && t.state === "needs" ? " is-needs" : ""}">${you ? '<span class="av av--32 you">Y</span>' : bird(t, 32)}<div class="body" style="--h:${hue(t)}"><header><b class="${you ? "you-nm" : "nm"}">${you ? "You" : t.id}</b>${you ? "" : tag(t)}<time>${clock(m[2])}</time></header><p class="txt">${md(m[1])}</p>${tail ? (t.pic ? PHONES : "") + pr(t) + ask(t) + chips(t) : ""}</div></article>`;
    });
    // A guest's box sits where its latest message falls among the host's.
    const at = t.c.map((m) => (typeof m[2] === "number" ? m[2] : 0));
    for (const g of [...t.guests].sort((a, b) => a.c.at(-1)[2] - b.c.at(-1)[2])) {
      const i = at.findLastIndex((x) => x && x <= g.c.at(-1)[2]);
      parts[Math.max(0, t.c[i + 1]?.[0] === "subs" ? i + 1 : i)] += guestBox(t, g);
    }
    const held = document.activeElement?.dataset?.guestSay;
    const caret = held ? document.activeElement.selectionStart : 0;
    const live = t.state === "working" ? `<div class="steps">${working(t)}</div>` : t.state === "waiting" ? `<div class="steps">${esc(t.say)}</div>` : "";
    el.innerHTML = `<div class="hello in-thread"><span class="big">${I("comment")}</span><h2>${esc(t.title)}</h2><p>${esc(a.name)} on ${a.on}${where(t) ? `, ${where(t)}` : ""}</p></div><div class="in-thread">${parts.join("")}${live}</div>`;
    const back = held && el.querySelector(`[data-guest-say="${held}"]`);
    if (back) { back.focus({ preventScroll: true }); back.setSelectionRange(caret, caret); }
    el.scrollTop = stick ? el.scrollHeight : top;
    $("t-say").placeholder = `Message ${t.id}`;
    const on = atIt(t);
    $("t-typing").innerHTML = on.length ? `<span class="dots"><i></i><i></i><i></i></span><span>${on.map((id) => `<b>${id}</b>`).join(" and ")} ${on.length === 1 ? "is" : "are"} working</span>` : "";
  }

  function draw({ bottom = false, tBottom = false } = {}) { left(); stream(bottom); members(); thread(tBottom); }
  function enter(ch) {
    S.ch = ch; S.q = "";
    const first = listed().find((t) => t.unread);
    S.fresh = ch === "needs" ? null : first?.id || null;
    // Opening a channel reads it: its messages keep their weight until you leave.
    T.forEach((t) => { t.wasNew = false; if (inCh(t, ch) && t.unread && ch !== "needs" && ch !== "all") { t.unread = false; t.wasNew = true; } });
    $("app").classList.remove("is-drawer");
    bar(); box(); draw({ bottom: true });
  }
  function open(id) {
    const t = byId(id);
    if (!t) return;
    S.open = id;
    t.unread = false;
    $("app").classList.remove("is-drawer", "members-asked");
    draw({ tBottom: true });
  }
  const close = () => { S.open = null; draw(); };

  // ---- what you do
  const later = (ms, f) => setTimeout(f, ms);
  function say(t, text) {
    t.c.push(["you", text, now()]);
    Object.assign(t, { state: "working", n: t.n + 1, tick: now(), steps: ["Reading your message", "Working on it", "Checking it"] });
    const answer = t.after || `This is a mock, so nothing ran. In the app, ${t.id}'s reply lands here, and the thread moves to the bottom of its channel.`;
    t.after = null; t.replies = null; t.finishes = null; t.wrap = null;
    const off = offline(agent(t.agent));
    if (off) Object.assign(t, { state: "waiting", say: `Starts when ${agent(t.agent).on} is back online.` });
    else later(3800, () => reply(t, answer));
  }
  function reply(t, text, replies = null) {
    if (t.gone) return;
    t.c.push(["say", text, now()]);
    for (const x of kidsOn(t)) Object.assign(x, { state: "done", result: "Reported back", took: worked(now() - T0) });
    Object.assign(t, { say: text, state: "idle", at: now(), n: t.n + 1, q: null, replies, pic: false, unread: !(inCh(t, S.ch) || S.open === t.id) });
    t.wasNew = !t.unread;
    draw();
  }
  // What you write to a guest goes to it only. Its host hears both with its next message.
  function sayGuest(t, g, text) {
    g.c.push(["you", text, now()]);
    Object.assign(g, { state: "working", q: null, draft: "" });
    const answer = g.after || `This is a mock, so nothing ran. In the app, ${g.id} has read the thread, and what it says shows in this box.`;
    g.after = null;
    draw({ tBottom: S.open === t.id });
    later(3800, () => {
      if (!t.guests.includes(g)) return;
      g.c.push(["say", answer, now()]);
      g.state = "idle";
      Object.assign(t, { at: now(), unread: !(inCh(t, S.ch) || S.open === t.id) });
      draw();
    });
  }
  function bringIn(t, who, text) {
    const g = { id: BIRDS.shift() || `lark${t.guests.length}`, agent: who, state: "working", c: [] };
    t.guests.push(g);
    sayGuest(t, g, text);
  }
  // In a thread's box, an @ at the start says who it's to: someone in it, or an agent to bring in.
  function sayIn(t, text) {
    const m = text.match(/^@([\w-]+)[,:]?\s+([\s\S]+)/);
    const name = m?.[1].toLowerCase();
    const g = m && t.guests.find((x) => x.id === name);
    if (g) return sayGuest(t, g, m[2]);
    const who = m && name !== t.id && (agent(S.guest)?.name.toLowerCase() === name ? agent(S.guest) : AGENTS.find((a) => a.name.toLowerCase() === name));
    S.guest = null;
    if (who) return bringIn(t, who.id, m[2]);
    say(t, m && name === t.id ? m[2] : text);
    draw({ tBottom: true });
  }
  function start(text) {
    const c = chan(S.ch);
    let who = c.kind === "dm" ? c.agent : S.from;
    const called = text.match(/^@(\w+)\s+/);
    if (called) { who = AGENTS.find((a) => a.name.toLowerCase() === called[1].toLowerCase())?.id || who; text = text.slice(called[0].length) || text; }
    const id = BIRDS.shift() || `wren${T.length}`;
    const one = text.split("\n")[0];
    const t = { id, agent: who, guests: [], ch: c.ws ? [c.ws, c.id] : [target()], title: one[0].toUpperCase() + one.slice(1, 70), ask: text, say: "", n: 0, at: now(), start: now(), c: [] };
    if (c.ws) t.ch.reverse();
    T.push(t);
    say(t, text);
    draw({ bottom: true });
  }
  let undo = null;
  function toast(text, f) {
    $("toast").innerHTML = `<span>${esc(text)}</span>${f ? '<button type="button" data-act="undo">Undo</button>' : ""}`;
    $("toast").hidden = false;
    undo = f;
    clearTimeout(toast.t);
    toast.t = later(5000, () => ($("toast").hidden = true));
  }

  // @ in the box: who answers.
  // In a thread's box: who's in it, then who you can bring in.
  const typed = (id) => ($(id).value.match(/^@(\w*)$/)?.[1] || "").toLowerCase();
  const place = (a) => `${a.model ? `${esc(a.model)} on ` : ""}${a.on}${offline(a) ? ", offline" : ""}`;
  const pickable = (id) => {
    const q = typed(id);
    if (id === "say") return AGENTS.filter((a) => a.model && a.name.toLowerCase().startsWith(q)).map((a) => ({ head: "Who answers", face: face(a, 22), name: a.name, small: place(a), run: () => from(a.id) }));
    const t = byId(S.open);
    const put = (name, guest) => () => { S.guest = guest; S.pick = 0; $(id).value = `@${name} `; pop(false); grow($(id)); $(id).focus(); };
    return [
      ...(t.guests.length ? [t, ...t.guests] : []).map((x) => ({ head: "In this thread", face: bird(x, 22), name: x.id, small: agent(x.agent).name, run: put(x.id, null) })),
      ...AGENTS.map((a) => ({ head: "Bring in", face: face(a, 22), name: a.name, small: place(a), run: put(a.name, a.id) })),
    ].filter((x) => x.name.toLowerCase().startsWith(q));
  };
  let picks = [];
  function pop(id) {
    picks = id ? pickable(id) : [];
    S.pick = Math.min(S.pick, Math.max(0, picks.length - 1));
    for (const [box, ta] of [["pop", "say"], ["t-pop", "t-say"]]) {
      const on = id === ta && picks.length;
      $(box).hidden = !on;
      $(box).innerHTML = on ? picks.map((x, i) => `${x.head !== picks[i - 1]?.head ? `<p>${x.head}</p>` : ""}<button type="button" class="${i === S.pick ? "is-on" : ""}" data-pick="${i}">${x.face}<b>${esc(x.name)}</b><small>${x.small}</small></button>`).join("") : "";
    }
  }
  const popped = () => !$("pop").hidden || !$("t-pop").hidden;
  function from(id) {
    S.from = id; S.pick = 0;
    if (/^@\w*$/.test($("say").value)) $("say").value = "";
    pop(false); box(); $("say").focus();
  }
  const grow = (ta) => { ta.style.height = "auto"; ta.style.height = `${Math.min(160, ta.scrollHeight)}px`; ta.closest(".box").classList.toggle("has-text", !!ta.value.trim()); };

  document.addEventListener("click", (e) => {
    const el = e.target.closest("button, summary, input, textarea, a");
    const d = el?.dataset || {};
    if (!e.target.closest(".pop, [data-act=at], [data-act=t-at]")) pop(false);
    if (d.flip) {
      const keys = Object.keys(FLIPS[d.flip]);
      S[d.flip] = keys[(keys.indexOf(S[d.flip]) + 1) % keys.length];
      flips(); enterless();
    } else if (d.mach) {
      S.mach = d.mach;
      const has = T.some((t) => inCh(t, S.ch));
      S.open = null;
      if (has) { bar(); box(); draw({ bottom: true }); } else enter("all");
    } else if (d.answer) {
      const t = byId(d.answer);
      t.unread = false;
      say(t, d.says);
      draw({ tBottom: true });
    } else if (d.pin) { const t = byId(d.pin); t.pinned = !t.pinned; draw(); }
    else if (d.archive) {
      const t = byId(d.archive);
      t.gone = true;
      if (S.open === t.id) S.open = null;
      draw();
      toast(`Archived “${t.title.length > 34 ? `${t.title.slice(0, 34)}…` : t.title}”`, () => { t.gone = false; draw(); });
    } else if (d.kid) { const [t, x] = kidOf(d.kid); t.subs.forEach((y) => (y.open = y === x)); open(t.id); }
    else if (d.kidFold) { const [, x] = kidOf(d.kidFold); x.open = !x.open; thread(); }
    else if (d.kidStop) { const [, x] = kidOf(d.kidStop); Object.assign(x, { state: "stopped", took: worked(now() - T0) }); draw(); }
    else if (d.kidAsk) { const [, x] = kidOf(d.kidAsk); $("t-say").value = `About “${x.name}”: `; grow($("t-say")); $("t-say").focus(); }
    else if (d.pick) picks[d.pick].run();
    else if (d.guest) { const [t] = guestOf(d.guest); open(t.id); $("t-stream").querySelector(`[data-gbox="${d.guest}"]`)?.scrollIntoView({ block: "nearest" }); }
    else if (d.guestAnswer) { const [t, g] = guestOf(d.guestAnswer); t.unread = false; sayGuest(t, g, d.says); }
    else if (d.guestOut) {
      const [t, g] = guestOf(d.guestOut);
      const was = t.guests;
      t.guests = t.guests.filter((x) => x !== g);
      draw();
      toast(`${g.id} is out of the thread`, () => { t.guests = was; draw(); });
    }
    else if (d.mem) { const a = agent(d.mem); if (a.dm) { S.mach = "all"; S.open = null; enter(a.id); } else from(a.id); $("app").classList.remove("members-asked"); }
    else if (d.ch) { if (matchMedia("(max-width: 1100px)").matches) S.open = null; enter(d.ch); }
    else if (d.open) { const t = byId(d.open); if (!inCh(t, S.ch)) enter(t.ch[0]); open(d.open); }
    else if (d.act === "close") close();
    else if (d.act === "drawer") $("app").classList.add("is-drawer");
    else if (d.act === "members") { if (matchMedia("(max-width: 1100px)").matches) $("app").classList.toggle("members-asked"); else $("members").hidden = !$("members").hidden; }
    else if (d.act === "at") pop($("pop").hidden ? "say" : false);
    else if (d.act === "t-at") pop($("t-pop").hidden ? "t-say" : false);
    else if (d.act === "undo") { undo?.(); $("toast").hidden = true; }
    else if (e.target.dataset.act === "drawer-shut") $("app").classList.remove("is-drawer");
    else if (!el && !String(getSelection())) { const m = e.target.closest("#stream [data-t]"); if (m) open(m.dataset.t); }
  });
  const enterless = () => draw({ bottom: true });
  $("box").addEventListener("submit", (e) => { e.preventDefault(); const v = $("say").value.trim(); if (!v) return; $("say").value = ""; grow($("say")); start(v); });
  $("t-box").addEventListener("submit", (e) => { e.preventDefault(); const v = $("t-say").value.trim(); if (!v) return; $("t-say").value = ""; grow($("t-say")); pop(false); sayIn(byId(S.open), v); });
  document.addEventListener("submit", (e) => { const key = e.target.dataset.guestForm; if (!key) return; e.preventDefault(); const [t, g] = guestOf(key); const v = e.target.querySelector("input").value.trim(); if (v) sayGuest(t, g, v); });
  for (const id of ["say", "t-say"]) {
    $(id).addEventListener("input", (e) => { grow(e.target); pop(/^@\w*$/.test(e.target.value) ? id : false); });
    $(id).addEventListener("keydown", (e) => {
      if (popped()) {
        const list = picks;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); S.pick = (S.pick + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length; return pop(id); }
        if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); return list[S.pick].run(); }
      }
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); }
    });
  }
  document.addEventListener("input", (e) => { if (e.target.dataset.guestSay) guestOf(e.target.dataset.guestSay)[1].draft = e.target.value; if (e.target.id === "find") { S.q = e.target.value; stream(true); } });
  document.addEventListener("toggle", (e) => { const t = S.open && byId(S.open); if (!t || !e.target.matches?.("#t-stream details")) return; if (e.target.open) t.unfold = t.c.findIndex((m) => m[0] === "did" && e.target.textContent.includes(m[1])); }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (popped()) return pop(false);
    if ($("app").classList.contains("is-drawer")) return $("app").classList.remove("is-drawer");
    if (S.open) close();
  });

  // ---- time passing: steps tick, and one thread that's working ends its turn
  setInterval(() => {
    for (const t of T) {
      if (t.state !== "working") continue;
      for (const el of document.querySelectorAll(`[data-step="${t.id}"]`)) el.textContent = stepOf(t);
      for (const el of document.querySelectorAll(`[data-took="${t.id}"]`)) el.textContent = worked(now() - t.tick);
      for (const x of kidsOn(t)) {
        for (const el of document.querySelectorAll(`[data-kid-step="${kidKey(t, x)}"]`)) el.textContent = kidStep(x);
        if (x.ends && now() - T0 > x.ends[0] * 1e3) { Object.assign(x, { state: "done", result: x.ends[1], took: worked(now() - t.tick) }); x.c.push(["say", x.ends[1]]); draw(); }
      }
      // All of them back: their agent answers.
      if (t.wrap && !kidsOn(t).length) { t.wrapAt ||= now(); if (now() - t.wrapAt > 4e3) { const [say, next] = t.wrap; t.wrap = null; reply(t, say, next); } }
      if (t.finishes && now() - T0 > t.finishes * 1e3) { t.finishes = null; reply(t, t.ends, t.replies); }
    }
  }, 1000);
  T.forEach((t) => { if (t.state === "working") t.tick = now() - (t.n0 || 10) * 5e3; });

  function flips() {
    document.documentElement.dataset.look = S.look;
    for (const b of document.querySelectorAll("[data-flip]")) b.innerHTML = `${I("swap")}${FLIPS[b.dataset.flip][S[b.dataset.flip]]}`;
  }
  for (const b of document.querySelectorAll(".send")) b.innerHTML = I("send");
  flips();
  enter("platform");
  if (matchMedia("(min-width: 1101px)").matches) open("finch");
  $("stream").scrollTop = $("stream").scrollHeight;
}
