//! The agentbook this PC runs: the one the app carries, unpacked into ~/.agentbook/runtime/<name>/ of the Linux it runs in
//! (place.rs) and started there by `agentbook-cli runtime use` (plugin/cli/runtime.ts in agentbook), which takes the
//! running one's place at a moment no agent is mid-turn, and goes back if the new one doesn't start. Or, for someone who
//! works on agentbook, a checkout of it that runs already. Or none (Off): this PC's agents are followed only while one
//! runs. As agentbook for Mac's Runtime (mac/App/Sources/Runtime.swift).
//!
//! That agentbook then updates itself to main's newest commit (alpha releases, plugin/cli/alpha.ts in agentbook), unless
//! that's off in Settings › Updates. The app keeps such a one until it carries a newer one itself.

use serde_json::Value;
use std::fs::File;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tauri::Manager;

use crate::hub;
use crate::model::{here, own_page, Model, Screen};
use crate::notify;
use crate::page;
use crate::place::Place;

#[derive(Clone, Debug, Default, PartialEq)]
pub enum State {
    #[default]
    Starting,
    Running,
    Stopped,
    /// By you, until you turn it on.
    Off,
    /// Agents are mid-turn: the version the app carries waits for them.
    Waiting(String),
    Trouble(String),
    /// Getting something Windows lacks, in words.
    #[cfg(windows)]
    Getting(String),
    #[cfg(windows)]
    Lacks(crate::wsl::Needs),
    /// Why getting it failed.
    #[cfg(windows)]
    Missed(crate::wsl::Needs, String),
}
impl State {
    /// Beside this PC's name in the list of servers.
    pub fn word(&self) -> Option<&'static str> {
        match self {
            State::Off => Some("Off"),
            State::Starting => Some("Starting…"),
            _ => None,
        }
    }
    /// For the menu, when agentbook doesn't run as it should.
    pub fn says(&self) -> Option<String> {
        match self {
            State::Running | State::Off => None,
            State::Starting => Some("Starting agentbook…".into()),
            State::Stopped => Some("agentbook isn't running.".into()),
            State::Waiting(why) => Some(why.clone()),
            State::Trouble(why) => Some(why.clone()),
            #[cfg(windows)]
            State::Getting(what) => Some(what.clone()),
            #[cfg(windows)]
            State::Lacks(_) | State::Missed(..) => Some(self.screen().title),
        }
    }
    pub fn screen(&self) -> Screen {
        match self {
            State::Starting | State::Running => Screen::busy("Starting agentbook…"),
            State::Stopped => Screen::says("agentbook isn't running.").button("start", "Start"),
            State::Off => Screen::says("agentbook is off on this PC.").button("start", "Turn on"),
            State::Waiting(why) => Screen::busy(why),
            State::Trouble(why) => Screen::says("agentbook didn't start.").text(why).button("start", "Try again").button("log", "Show log"),
            #[cfg(windows)]
            State::Getting(what) => Screen::busy(what),
            #[cfg(windows)]
            State::Lacks(needs) => {
                use crate::wsl::Needs;
                match needs {
                    Needs::Linux => Screen::says("agentbook needs Ubuntu.").text("Ubuntu runs inside Windows, in WSL 2.").button("linux/install", "Install Ubuntu"),
                    Needs::Restart => Screen::says("WSL 2 needs a restart.").button("linux/restart", "Restart Windows"),
                    Needs::User(l) => Screen::says(format!("Pick a name and a password in {l}.")).button("linux/open", format!("Open {l}")),
                    Needs::Two(l) => Screen::says(format!("{l} is on WSL 1.")).text("agentbook needs WSL 2.").button("linux/convert", "Move to WSL 2"),
                    Needs::Start(l) => Screen::says(format!("{l} doesn't answer.")).text(format!("A restart ends what runs in {l}.")).button("linux/end", format!("Restart {l}")),
                }
            }
            #[cfg(windows)]
            State::Missed(needs, why) => {
                use crate::wsl::Needs;
                let (what, again) = match needs {
                    Needs::Linux => ("install Ubuntu".into(), "linux/install"),
                    Needs::Restart => ("restart Windows".into(), "linux/restart"),
                    Needs::User(l) => (format!("open {l}"), "linux/open"),
                    Needs::Two(l) => (format!("move {l} to WSL 2"), "linux/convert"),
                    Needs::Start(l) => (format!("restart {l}"), "linux/end"),
                };
                Screen::says(format!("Couldn't {what}.")).text(why).button(again, "Try again")
            }
        }
    }
}

/// What agentbook-cli says of itself on its own port.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Health {
    pub version: String,
    /// Where you open its page: at an address of its own (AGENTBOOK_SERVER_URL), else at localhost.
    pub page: Option<String>,
    /// Where it is on this PC, and where your phone opens it (plugin/cli/page-address.ts in agentbook).
    pub local: Option<String>,
    pub phone: Option<String>,
    pub root: Option<String>,
}

/// The version the app carries: its files in one, and its name (scripts/desktop-runtime.ts).
struct Carried {
    file: PathBuf,
    name: String,
    version: String,
    node: Option<String>,
    /// How many commits main had with it: which of two is newer. None on one built from changes nobody committed.
    build: Option<u64>,
}
/// One that's in there.
#[derive(Debug, PartialEq)]
struct Put {
    dir: String,
    version: String,
    node: Option<String>,
}

/// Where it goes. Prints the version's folder when that's there already, or else one to unpack into, marked with a +.
const ROOM: &str = r#"
root="${AGENTBOOK_RUNTIMES:-${AGENTBOOK_ROOT:-$HOME/.agentbook}/runtime}"
if [ -f "$root/$1/runtime.json" ]; then echo "$root/$1"; exit 0; fi
tmp="$root/.$1.$$"
mkdir -p "$root" && rm -rf "$tmp" && mkdir "$tmp" && echo "+$tmp"
"#;
/// Renamed when it's whole, so half a copy is never one.
const PUT: &str = r#"
to="$(dirname "$1")/$2"
rm -rf "$to" && mv "$1" "$to" && echo "$to"
"#;
/// The version in use: its folder, its runtime.json and what the versions did there (state.json), a line each. Nothing
/// where there's none.
const USED: &str = r#"
root="${AGENTBOOK_RUNTIMES:-${AGENTBOOK_ROOT:-$HOME/.agentbook}/runtime}"
dir="$(readlink -f "$root/current" 2>/dev/null)"
[ -f "$dir/runtime.json" ] || exit 0
echo "$dir"
tr -d '\n' < "$dir/runtime.json"; echo
if [ -f "$root/state.json" ]; then tr -d '\n' < "$root/state.json"; echo; fi
"#;
/// What USED said, when that's an alpha release that `carried` isn't newer than, and that hasn't failed to start there.
fn alpha(said: &str, carried: Option<u64>) -> Option<Put> {
    let mut lines = said.lines();
    let dir = lines.next()?.trim();
    let info: Value = serde_json::from_str(lines.next()?).ok()?;
    let did: Value = lines.next().and_then(|l| serde_json::from_str(l).ok()).unwrap_or_default();
    let newer = info["alpha"] == true && info["build"].as_u64()? >= carried?;
    let bad = !did["bad"][info["name"].as_str()?].is_null();
    (newer && !bad).then(|| Put { dir: dir.into(), version: info["version"].as_str().unwrap_or("").into(), node: info["node"].as_str().map(String::from) })
}
/// The checkout that `root`, the plugin folder of what runs, is in, unless that's one of the app's versions. An
/// agentbook whose page is elsewhere doesn't say its root: its command line does.
const CHECKOUT: &str = r#"
root="$1"
if [ -z "$root" ]; then
  main="$(cat /proc/[0-9]*/cmdline 2>/dev/null | tr '\0' '\n' | grep -m1 '/plugin/cli/main\.mjs$')"
  root="${main%/cli/main.mjs}"
fi
[ -n "$root" ] || exit 0
runtimes="${AGENTBOOK_RUNTIMES:-${AGENTBOOK_ROOT:-$HOME/.agentbook}/runtime}"
runtimes="$(readlink -f "$runtimes" 2>/dev/null || echo "$runtimes")"
case "$root" in "$runtimes"/*) exit 0;; esac
repo="$(dirname "$root")"
if [ -x "$repo/bin/agentbook" ] && [ -e "$repo/.git" ]; then echo "$repo"; fi
"#;

pub async fn health() -> Option<Health> {
    let port = std::env::var("AGENTBOOK_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(4320u16);
    let j = hub::ask(&format!("http://127.0.0.1:{port}"), None, "/api/health", None, 2).await.ok()?.json;
    let text = |k: &str| j[k].as_str().filter(|s| !s.is_empty());
    (j["cli"] == true).then(|| Health {
        version: text("version").unwrap_or("").into(),
        page: own_page(text("address").or_else(|| text("page"))),
        local: own_page(text("page")),
        phone: text("phone").map(String::from),
        root: text("root").map(String::from),
    })
}

impl Model {
    fn carried(&self) -> Result<Carried, String> {
        let dir = self.app.path().resource_dir().map_err(|e| e.to_string())?;
        let said: Value = std::fs::read(dir.join("runtime.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let (Some(name), Some(version)) = (said["name"].as_str(), said["version"].as_str()) else {
            return Err("This build of the app carries no agentbook.".into());
        };
        Ok(Carried { file: dir.join("runtime.tar.gz"), name: name.into(), version: version.into(), node: said["node"].as_str().map(String::from), build: said["build"].as_u64() })
    }
    pub fn carries(&self) -> Option<String> {
        self.carried().ok().map(|c| c.version)
    }

    /// Where agentbook runs here; on Windows, what's missing first.
    #[cfg(not(windows))]
    fn place(&self) -> Result<Place, State> {
        Ok(Place {})
    }
    #[cfg(windows)]
    fn place(&self) -> Result<Place, State> {
        let kept = self.saved().linux;
        match crate::wsl::pick(kept.as_deref()) {
            Ok(linux) => {
                self.save(|s| s.linux = Some(linux.clone()));
                Ok(Place { linux })
            }
            Err(crate::wsl::Needs::Linux | crate::wsl::Needs::Two(_)) if self.now().restart => Err(State::Lacks(crate::wsl::Needs::Restart)),
            Err(needs) => Err(State::Lacks(needs)),
        }
    }

    /// The one that runs there, or would: an alpha release in use, else the version the app carries.
    async fn own(&self, place: &Place, c: &Carried) -> Result<Put, String> {
        if let Some(used) = alpha(&place.sh(USED, &[], 60).await.unwrap_or_default(), c.build) {
            return Ok(used);
        }
        Ok(Put { dir: self.install(place, c, &c.name).await?, version: c.version.clone(), node: c.node.clone() })
    }
    /// The version the app carries, unpacked once as `name`. -> its folder in there.
    async fn install(&self, place: &Place, c: &Carried, name: &str) -> Result<String, String> {
        let room = place.sh(ROOM, &[name], 60).await?;
        let at = room.lines().last().unwrap_or("").trim();
        let Some(tmp) = at.strip_prefix('+') else { return Ok(at.into()) };
        let file = File::open(&c.file).map_err(|e| format!("{}: {e}", c.file.display()))?;
        place.unpack(file, tmp).await?;
        Ok(place.sh(PUT, &[tmp, name], 60).await?.trim().into())
    }

    /// agentbook's own command, from the checkout or the version that runs there: what it prints.
    pub async fn cli(&self, words: &[&str]) -> Result<String, String> {
        let place = self.place().map_err(|s| s.says().unwrap_or_default())?;
        let dir = self.own(&place, &self.carried()?).await?.dir;
        let checkout = self.saved().checkout;
        let mut all: Vec<&str> = checkout.as_deref().map(|c| vec!["--at", c]).unwrap_or_default();
        all.extend(words);
        place.run(&format!("{dir}/run"), &all, 180).await
    }

    fn state(self: &Arc<Self>, state: State) {
        self.set(|n| n.state = state);
        self.changed();
    }

    /// What answers here now.
    async fn check(self: &Arc<Self>) -> Option<Health> {
        let h = health().await;
        let new = self.set(|n| std::mem::replace(&mut n.runs, h.clone()) != h);
        if new {
            self.changed();
        }
        h
    }

    /// As the app opens: not while agentbook is off.
    pub async fn launch(self: Arc<Self>) {
        {
            let _one = self.acting.lock().await;
            self.begin(true).await;
        }
        // Windows restarted to turn WSL 2 on: what that was for is still to come.
        #[cfg(windows)]
        if std::env::args().any(|a| a == crate::wsl::GO_ON) {
            match self.now().state {
                State::Lacks(crate::wsl::Needs::Linux) => self.linux("install").await,
                State::Lacks(crate::wsl::Needs::Two(_)) => self.linux("convert").await,
                _ => {}
            }
        }
        self.refresh_machines().await;
    }

    /// Turned off, here or in a terminal (`agentbook off`), until you turn it on.
    async fn is_off(&self) -> bool {
        self.at("off").await.is_some_and(|s| s == "true")
    }
    /// One of the things run.mjs knows of the agentbook here: whether it's `off`, and where its `log` is.
    async fn at(&self, what: &str) -> Option<String> {
        let place = self.place().ok()?;
        let dir = self.own(&place, &self.carried().ok()?).await.ok()?.dir;
        let said = place.run(&format!("{dir}/run"), &["--where"], 30).await.ok()?;
        let v: Value = serde_json::from_str(said.trim()).ok()?;
        match &v[what] {
            Value::String(s) => Some(s.clone()),
            Value::Bool(b) => Some(b.to_string()),
            _ => None,
        }
    }

    pub async fn start(self: &Arc<Self>) {
        {
            let _one = self.acting.lock().await;
            self.begin(false).await;
        }
        self.refresh_machines().await;
    }

    /// Whether agentbook answers here, once it's started if it didn't.
    pub async fn up(self: &Arc<Self>) -> bool {
        if self.check().await.is_some() {
            return true;
        }
        self.start().await;
        self.now().runs.is_some()
    }

    /// `opens`: the app has just been opened, so not while agentbook is off.
    async fn begin(self: &Arc<Self>, opens: bool) {
        #[cfg(windows)]
        let new = matches!(self.now().state, State::Lacks(crate::wsl::Needs::User(_)) | State::Missed(crate::wsl::Needs::User(_), _));
        self.state(State::Starting);
        let place = match self.place() {
            Ok(p) => p,
            Err(lacks) => return self.state(lacks),
        };
        #[cfg(windows)]
        {
            // WSL 3.0.5 can lock a Linux up while a user's first shell there starts, and every call into that Linux hangs
            // from then on. As the setup ends, that's before anything of yours runs there: no need to ask.
            if new && !place.answers(20).await {
                eprintln!("agentbook: {} locked up as its setup ended: restarting", place.linux);
                let _ = crate::wsl::end(&place.linux).await;
            }
            if !place.answers(60).await {
                return self.state(State::Lacks(crate::wsl::Needs::Start(place.linux)));
            }
        }
        if opens && self.check().await.is_none() && self.is_off().await {
            return self.state(State::Off);
        }
        // Someone who works on agentbook runs a checkout of it here: the app keeps to that.
        if let Some(runs) = self.check().await {
            let repo = place.sh(CHECKOUT, &[runs.root.as_deref().unwrap_or("")], 30).await.unwrap_or_default().trim().to_string();
            self.save(|s| s.checkout = Some(repo.clone()).filter(|r| !r.is_empty()));
            if !repo.is_empty() {
                return self.state(State::Running);
            }
        }
        let carried = match self.carried() {
            Ok(c) => c,
            Err(why) => return self.failed(why).await,
        };
        let own = match self.own(&place, &carried).await {
            Ok(o) => o,
            Err(why) => return self.failed(format!("Couldn't put agentbook {} on {}: {why}", carried.version, place.name())).await,
        };
        // An alpha release brings no Node: the next one takes the app's, once that's there. In a folder of its own, as an
        // alpha release of the same commit has the name.
        if own.node != carried.node {
            let _ = self.install(&place, &carried, &format!("{}-app", carried.name)).await;
        }
        if let Some(repo) = self.saved().checkout {
            match place.run(&format!("{}/run", own.dir), &["--at", &repo, "webui", "--no-open"], 180).await {
                Ok(_) => return self.settle().await,
                // Gone, or broken: the one the app carries.
                Err(why) if !self.answers().await => {
                    eprintln!("agentbook: {repo}: {why}");
                    self.save(|s| s.checkout = None);
                }
                Err(_) => return self.settle().await,
            }
        }
        self.take_over(&place, own).await
    }

    async fn take_over(self: &Arc<Self>, place: &Place, own: Put) {
        let version = own.version;
        let out = match place.run(&format!("{}/run", own.dir), &["runtime", "use", "--json", "--wait", "0"], 180).await {
            Ok(out) => out,
            Err(why) => return self.failed(why).await,
        };
        let said: Value = out.lines().rev().find_map(|l| serde_json::from_str(l).ok()).unwrap_or_default();
        match said["state"].as_str() {
            Some("busy") => {
                self.check().await;
                self.state(State::Waiting(format!("agentbook {version} waits for agents to finish.")));
                let (me, place) = (self.clone(), place.clone());
                self.spawn(async move {
                    loop {
                        tokio::time::sleep(Duration::from_secs(30)).await;
                        // Not while this PC is being added at the running one's page: only that server knows of it.
                        if me.now().adding.is_none() {
                            break;
                        }
                    }
                    let _one = me.acting.lock().await;
                    // Something else was asked for meanwhile.
                    if matches!(me.now().state, State::Waiting(_)) {
                        me.clone().again(place).await;
                    }
                });
            }
            Some("bad") => {
                let why = format!("{version} {}.", said["why"].as_str().unwrap_or("didn't start here").trim_end_matches('.'));
                self.failed(match said["instead"].as_str() {
                    Some(old) => format!("agentbook {old} is running, as {why}"),
                    None => format!("agentbook {why}"),
                })
                .await
            }
            _ => self.settle().await,
        }
    }
    // Boxed: one that waits again starts itself. The one that runs may have updated itself meanwhile.
    fn again(self: Arc<Self>, place: Place) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>> {
        Box::pin(async move {
            let own = match self.carried() {
                Ok(c) => self.own(&place, &c).await,
                Err(why) => Err(why),
            };
            match own {
                Ok(own) => self.take_over(&place, own).await,
                Err(why) => self.failed(why).await,
            }
        })
    }

    /// Whether agentbook answers here within 20 seconds.
    async fn answers(self: &Arc<Self>) -> bool {
        for _ in 0..20 {
            if self.check().await.is_some() {
                return true;
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        false
    }
    async fn settle(self: &Arc<Self>) {
        let up = self.answers().await;
        self.state(if up { State::Running } else { State::Stopped });
    }
    async fn failed(self: &Arc<Self>, why: String) {
        eprintln!("agentbook: {why}");
        self.check().await;
        self.state(State::Trouble(why));
    }

    pub async fn restart(self: &Arc<Self>) {
        let _one = self.acting.lock().await;
        if self.check().await.is_none() {
            return self.begin(false).await;
        }
        let waited = matches!(self.now().state, State::Waiting(_));
        self.state(State::Starting);
        if let Err(why) = self.cli(&["restart", "--webui"]).await {
            // It stops the one that ran first: what answers now is the new one, slow to start.
            if !self.answers().await {
                return self.failed(why).await;
            }
        }
        // The version that waited is still to come.
        if waited {
            return self.begin(false).await;
        }
        self.settle().await
    }

    /// Off, and no agent's hook starts it again (`agentbook-cli off`).
    pub async fn turn_off(self: &Arc<Self>) {
        let _one = self.acting.lock().await;
        match self.cli(&["off"]).await {
            Ok(_) => {
                self.check().await;
                let mine = self.server().is_some_and(|s| here(&self.choices(), &s));
                if mine {
                    // Nothing there can be answered now.
                    self.set(|n| (n.waiting, n.badge) = (Vec::new(), 0));
                    notify::clear(self, None);
                }
                self.state(State::Off);
                // Its page has nobody to ask any more: the window says so, unless you're writing something there.
                if mine && !page::busy(self).await {
                    page::lost(self);
                }
            }
            Err(why) => self.failed(why).await,
        }
    }

    /// Every few seconds: whether it still runs, or runs again.
    pub async fn keep_an_eye(self: Arc<Self>) {
        loop {
            tokio::time::sleep(Duration::from_secs(5)).await;
            let was = self.now().runs.is_some();
            let up = self.check().await.is_some();
            // What's under way says how it ends.
            let Ok(_one) = self.acting.try_lock() else { continue };
            let state = self.now().state;
            match (up, &state) {
                (true, State::Stopped | State::Off | State::Starting) => self.state(State::Running),
                (true, State::Trouble(_)) if !was => self.state(State::Running),
                (false, State::Running) if !was => {
                    let off = self.is_off().await;
                    self.state(if off { State::Off } else { State::Stopped })
                }
                // Restarting that Linux is up to you. The screen goes once agentbook answers again, whoever saw to that.
                #[cfg(windows)]
                (_, State::Lacks(crate::wsl::Needs::Start(_)) | State::Missed(crate::wsl::Needs::Start(_), _)) => {
                    if up {
                        self.state(State::Running)
                    }
                }
                #[cfg(windows)]
                (false, State::Lacks(_) | State::Missed(..)) if self.place().is_ok() => {
                    drop(_one);
                    // Ubuntu asked the last of its questions, in a window over this one.
                    if page::window(&self).is_some_and(|w| w.is_visible().unwrap_or(false)) {
                        page::open(&self);
                    }
                    self.start().await
                }
                _ => {}
            }
        }
    }

    pub async fn log(self: &Arc<Self>) -> Option<PathBuf> {
        let log = self.at("log").await?;
        #[cfg(windows)]
        {
            let linux = self.saved().linux?;
            Some(PathBuf::from(format!(r"\\wsl.localhost\{linux}{}", log.replace('/', "\\"))))
        }
        #[cfg(not(windows))]
        Some(PathBuf::from(log))
    }

    // MARK: Getting a Linux

    #[cfg(windows)]
    pub async fn linux(self: &Arc<Self>, what: &str) {
        use crate::wsl;
        let needs = match self.now().state {
            State::Lacks(n) | State::Missed(n, _) => n,
            _ => return,
        };
        let done = match (what, &needs) {
            ("install", _) => {
                self.state(State::Getting("Installing Ubuntu…".into()));
                let done = wsl::install().await.map(|restart| self.set(|n| n.restart = restart));
                // Its first start asks for a name and a password: at once. The screen that comes has a button for it too.
                if let (Ok(()), Some(l)) = (&done, wsl::all().first().filter(|l| l.new)) {
                    let _ = wsl::open(&l.name);
                }
                done
            }
            ("convert", wsl::Needs::Two(l)) => {
                self.state(State::Getting(format!("Moving {l} to WSL 2…")));
                wsl::convert(l).await.map(|restart| self.set(|n| n.restart = restart))
            }
            ("open", wsl::Needs::User(l)) => wsl::open(l),
            ("end", wsl::Needs::Start(l)) => {
                self.state(State::Getting(format!("Restarting {l}…")));
                wsl::end(l).await
            }
            ("restart", _) => wsl::restart(),
            _ => return,
        };
        match done {
            Ok(()) => {
                self.state(State::Lacks(needs));
                self.start().await
            }
            Err(why) => self.state(State::Missed(needs, why)),
        }
    }
    /// Another Linux to run in, picked in the menu.
    #[cfg(windows)]
    pub async fn use_linux(self: &Arc<Self>, name: &str) {
        if self.saved().linux.as_deref() == Some(name) {
            return;
        }
        // One at a time: they'd share the ports.
        if self.check().await.is_some() {
            self.turn_off().await;
        }
        self.save(|s| s.linux = Some(name.into()));
        self.start().await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_alpha_release_stays_until_a_newer_one_is_carried() {
        let said = |info: &str, state: &str| format!("/home/oscar/.agentbook/runtime/0.9.0-bbbbbbb\n{info}\n{state}\n");
        let info = r#"{ "name": "0.9.0-bbbbbbb", "version": "0.9.0", "build": 101, "node": "v24.1.0", "alpha": true }"#;
        let put = alpha(&said(info, r#"{ "used": ["0.9.0-bbbbbbb"], "bad": {} }"#), Some(100)).expect("newer than the one carried");
        assert_eq!((put.dir.as_str(), put.version.as_str(), put.node.as_deref()), ("/home/oscar/.agentbook/runtime/0.9.0-bbbbbbb", "0.9.0", Some("v24.1.0")));
        assert!(alpha(&said(info, "{}"), Some(101)).is_some(), "the same commit");
        assert!(alpha(&said(info, ""), Some(100)).is_some(), "no state.json");
        assert!(alpha(&said(info, "{}"), Some(102)).is_none(), "the app carries a newer one");
        assert!(alpha(&said(info, "{}"), None).is_none(), "the app carries one from changes nobody committed");
        assert!(alpha(&said(info, r#"{ "bad": { "0.9.0-bbbbbbb": { "why": "didn't answer" } } }"#), Some(100)).is_none(), "it didn't start here");
        assert!(alpha(&said(r#"{ "name": "0.9.0-aaaaaaa", "version": "0.9.0", "build": 101 }"#, "{}"), Some(100)).is_none(), "one an app brought");
        assert!(alpha("", Some(100)).is_none(), "none in use");
    }
}
