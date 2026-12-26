//! What the app knows, and what follows from it: the server in use, what waits on you there, the agentbook that runs on
//! this PC, and what the window shows. As agentbook for Mac's Model (mac/App/Sources/Model.swift).

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::future::Future;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};
use tauri::AppHandle;

use crate::agentbook::{Health, State};
use crate::hub::{self, Note};
use crate::keys::{canonical, reason, SessionKey, Site};
use crate::saved::{self, choices, local, Choice, Saved, Server, THEME};
use crate::signin::Signing;
use crate::{notify, page, tray};

/// How often the server is asked what waits on you. While the window waits for a page: every second.
const LOOK: Duration = Duration::from_secs(15);

pub struct Model {
    pub app: AppHandle,
    /// The app's own folder.
    pub dir: PathBuf,
    saved: Mutex<Saved>,
    now: Mutex<Now>,
    /// The keys that sign commands for a while, by the server they're for.
    signing: Mutex<HashMap<String, SessionKey>>,
    /// Starting, restarting and turning off this PC's agentbook go one after another.
    pub acting: tokio::sync::Mutex<()>,
}

#[derive(Clone, Default)]
pub struct Now {
    pub state: State,
    /// What answered on this PC last, whatever the state.
    pub runs: Option<Health>,
    pub waiting: Vec<Note>,
    pub badge: i64,
    /// The server turned the sign-in down.
    pub signed_out: bool,
    /// The server doesn't answer, and for how many looks in a row.
    pub missed: u32,
    /// The server answered at least once since it's the one in use.
    pub met: bool,
    /// What it said when the answer wasn't the list.
    pub refused: Option<String>,
    pub adding: Option<Signing>,
    /// Which sign-in is under way: one that was closed, or took another's place, stops.
    pub turn: u64,
    pub view: View,
    /// What the window's own screen says.
    pub screen: Screen,
    pub moving: bool,
    /// Windows has to restart to turn WSL 2 on.
    #[cfg(windows)]
    pub restart: bool,
    /// The last address opened in the browser, for a test.
    pub opened: Option<String>,
}

/// What the window has on it: one of the app's own screens, or a server's page.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum View {
    #[default]
    Screen,
    Page(Server),
}

/// One of the app's own screens (ui/main.js draws it).
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Screen {
    pub title: String,
    pub text: String,
    /// A code or a number, to compare with the page's.
    pub big: String,
    pub busy: bool,
    pub rows: Vec<Row>,
    pub buttons: Vec<Button>,
    pub theme: String,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Row {
    pub id: String,
    pub name: String,
    pub note: String,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Button {
    pub id: String,
    pub name: String,
}
impl Screen {
    pub fn busy(title: impl Into<String>) -> Screen {
        Screen { title: title.into(), busy: true, ..Default::default() }
    }
    pub fn says(title: impl Into<String>) -> Screen {
        Screen { title: title.into(), ..Default::default() }
    }
    pub fn text(mut self, text: impl Into<String>) -> Screen {
        self.text = text.into();
        self
    }
    pub fn button(mut self, id: impl Into<String>, name: impl Into<String>) -> Screen {
        self.buttons.push(Button { id: id.into(), name: name.into() });
        self
    }
}

/// What the window's own screen says, as things are.
pub fn screen(saved: &Saved, now: &Now, choices: &[Choice]) -> Screen {
    if let Some(s) = &now.adding {
        return s.screen();
    }
    let Some(server) = saved.servers.first() else {
        // Before this PC is signed in anywhere: the servers to pick from, or with this PC's alone, its own sign-in.
        if choices.iter().any(|c| !c.here) {
            let rows = choices.iter().map(|c| Row { id: format!("server/{}", c.page), name: c.name.clone(), note: c.note.clone() }).collect();
            return Screen { rows, ..Screen::says("Server") };
        }
        let up = now.runs.as_ref().is_some_and(|h| h.page.is_some());
        // What runs may be about to give way to the version the app carries.
        return if up && now.state != State::Starting { Screen::says("agentbook").button("signin", "Sign in") } else { now.state.screen() };
    };
    let other = other(choices, server, now);
    if here(choices, server) && now.runs.is_none() {
        // This PC's own only has to start.
        let s = now.state.screen();
        return match other {
            Some(o) if !s.busy => s.button(format!("server/{}", o.page), format!("Use {}", o.name)),
            _ => s,
        };
    }
    if !now.met && now.missed < 2 {
        return Screen::busy(format!("Opening {}…", name(choices, server)));
    }
    let s = match &now.refused {
        Some(why) => Screen::says(why),
        None => Screen::says(format!("Can't reach {}.", name(choices, server))),
    };
    match other {
        Some(o) => s.button("again", "Try again").button(format!("server/{}", o.page), format!("Use {}", o.name)),
        None => s.button("again", "Try again"),
    }
}

/// Whether `server` is this PC's own agentbook.
pub fn here(choices: &[Choice], server: &Server) -> bool {
    server.here || choices.iter().any(|c| c.here && c.added.as_ref().is_some_and(|a| a.id == server.id))
}
/// A server by its machine's name on your account.
pub fn name(choices: &[Choice], server: &Server) -> String {
    choices.iter().find(|c| c.added.as_ref().is_some_and(|a| a.id == server.id)).map(|c| c.name.clone()).unwrap_or_else(|| server.name.clone())
}
/// The server to offer while `server` is out of reach: one you're signed in to, or else this PC's. One that's off, last.
fn other(choices: &[Choice], server: &Server, now: &Now) -> Option<Choice> {
    let others: Vec<&Choice> = choices.iter().filter(|c| c.added.as_ref().is_none_or(|a| a.id != server.id)).collect();
    let on: Vec<&&Choice> = others.iter().filter(|c| !c.here || now.runs.is_some()).collect();
    on.iter().find(|c| c.added.is_some()).or_else(|| on.iter().find(|c| c.here)).or_else(|| on.first()).map(|c| (**c).clone()).or_else(|| others.first().map(|c| (*c).clone()))
}

impl Model {
    pub fn new(app: AppHandle, dir: PathBuf) -> Arc<Model> {
        let saved = Saved::read(&dir);
        Arc::new(Model { app, dir, saved: Mutex::new(saved), now: Mutex::default(), signing: Mutex::default(), acting: tokio::sync::Mutex::new(()) })
    }

    // One of the two at a time, and never while something waits.
    pub fn saved(&self) -> Saved {
        self.saved.lock().unwrap().clone()
    }
    pub fn now(&self) -> Now {
        self.now.lock().unwrap().clone()
    }
    pub fn set<T>(&self, f: impl FnOnce(&mut Now) -> T) -> T {
        f(&mut self.now.lock().unwrap())
    }
    pub fn save(&self, f: impl FnOnce(&mut Saved)) {
        let mut s = self.saved.lock().unwrap();
        let was = s.clone();
        f(&mut s);
        if *s != was {
            if let Err(e) = s.write(&self.dir) {
                eprintln!("agentbook: couldn't save {}: {e}", self.dir.display());
            }
        }
    }
    pub fn spawn(self: &Arc<Self>, f: impl Future<Output = ()> + Send + 'static) {
        tauri::async_runtime::spawn(f);
    }

    /// The server in use.
    pub fn server(&self) -> Option<Server> {
        self.saved.lock().unwrap().servers.first().cloned()
    }
    pub fn choices(&self) -> Vec<Choice> {
        let (saved, now) = (self.saved(), self.now());
        choices(&saved, now.runs.as_ref().and_then(|h| h.page.as_deref()), now.state.word())
    }
    pub fn theme(&self) -> String {
        self.saved.lock().unwrap().theme.clone().unwrap_or_else(|| THEME.into())
    }

    /// Something is another than it was: the window, the tray and its menu follow.
    pub fn changed(self: &Arc<Self>) {
        let (saved, choices) = (self.saved(), self.choices());
        let mut s = screen(&saved, &self.now(), &choices);
        s.theme = self.theme();
        let new = self.set(|n| std::mem::replace(&mut n.screen, s.clone()) != s);
        if new {
            page::say(self, &s);
        }
        page::follow(self);
        tray::update(self);
    }

    // MARK: What waits on you

    pub async fn watch(self: Arc<Self>) {
        loop {
            self.look().await;
            // The window waits for the server's page.
            let waits = self.now().view == View::Screen && self.server().is_some();
            tokio::time::sleep(if waits { Duration::from_secs(1) } else { LOOK }).await;
        }
    }

    pub async fn look(self: &Arc<Self>) {
        let Some(server) = self.server() else { return };
        let me = self.clone();
        self.spawn(async move { me.follow_address().await });
        let a = hub::ask(&server.url, Some(&server.token()), "/api/phones/waiting", None, 8).await;
        // Another server was picked meanwhile, or this one signed in to again.
        if self.server().as_ref() != Some(&server) {
            return;
        }
        match a {
            Ok(a) if a.status == 401 => {
                let first = self.set(|n| {
                    (n.missed, n.met) = (0, true);
                    !std::mem::replace(&mut n.signed_out, true)
                });
                // The sign-in ran out: this PC's key signs in again, once.
                if first {
                    if let Err(why) = self.sign_in(&server).await {
                        eprintln!("agentbook: {why}");
                    }
                }
            }
            Ok(a) if a.ok() => {
                let waiting: Vec<Note> = a.json["waiting"].as_array().map(|l| l.iter().filter_map(|n| serde_json::from_value(n.clone()).ok()).collect()).unwrap_or_default();
                let badge = a.json["badge"].as_i64().unwrap_or(0);
                self.set(|n| {
                    (n.missed, n.met, n.signed_out, n.refused) = (0, true, false, None);
                    (n.waiting, n.badge) = (waiting.clone(), badge);
                });
                if let Some(theme) = a.json["theme"].as_str() {
                    self.use_theme(theme);
                }
                notify::saw(self, &waiting);
            }
            Ok(a) => self.set(|n| {
                n.missed += 1;
                n.refused = Some(a.error());
            }),
            Err(_) => {
                self.set(|n| {
                    n.missed += 1;
                    n.refused = None;
                });
                // This PC's page is at localhost all the same when its other address doesn't answer (Tailscale is off, or
                // the phone's address is).
                let now = self.now();
                let at = now.runs.and_then(|h| h.local);
                if let (true, true, Some(at)) = (now.missed > 1, here(&self.choices(), &server), at) {
                    if self.go_on_at(&server, &at).await {
                        return Box::pin(self.look()).await;
                    }
                }
            }
        }
        self.changed();
    }

    /// Your theme on the server, for the icons.
    pub fn use_theme(self: &Arc<Self>, theme: &str) {
        if theme.is_empty() || self.theme() == theme {
            return;
        }
        self.save(|s| s.theme = Some(theme.into()));
        page::dress(self);
        self.changed();
    }

    // MARK: Servers

    /// Your other machines take only what's signed at the one address they know a page by. So this PC's server goes on
    /// from localhost at the address you use once its agentbook has one, and at your phone's once one of them takes
    /// what's signed there. Not while one takes what's signed at localhost.
    async fn follow_address(self: &Arc<Self>) {
        let Some(was) = self.server().filter(|s| s.site().is_some_and(|x| x.host == "localhost")) else { return };
        let Some(runs) = self.now().runs else { return };
        let Some(to) = [&runs.page, &runs.phone].into_iter().flatten().find(|p| p.starts_with("https:")).cloned() else { return };
        let Ok(a) = hub::get_as(&was, "/api/passkeys").await else { return };
        let Some(machines) = a.json["machines"].as_array().filter(|_| a.ok()) else { return };
        let signed: Vec<&str> = machines.iter().filter_map(|m| m["origin"].as_str()).collect();
        let origin = Site::read(&to).map(|s| s.origin);
        if signed.contains(&was.url.as_str()) || (runs.page.as_ref() != Some(&to) && !signed.iter().any(|s| Some(*s) == origin.as_deref())) {
            return;
        }
        self.go_on_at(&was, &to).await;
    }

    /// `was` goes on at another of its addresses. This PC's key and sign-in are the same at each, and an address that
    /// takes the sign-in says the server there is this one. Its page loads again there, so not while that would lose
    /// something you're writing.
    async fn go_on_at(self: &Arc<Self>, was: &Server, at: &str) -> bool {
        let Some(site) = Site::read(at).filter(|s| Some(s) != was.site().as_ref()) else { return false };
        if self.set(|n| std::mem::replace(&mut n.moving, true)) {
            return false;
        }
        let moved = Server { url: site.origin, ..was.clone() };
        let answers = hub::get_as(&moved, "/api/passkeys").await.is_ok_and(|a| a.ok());
        let done = answers && !page::busy(self).await && self.server().as_ref() == Some(was);
        if done {
            self.save(|s| s.put(moved.clone(), false));
            // What it signs for a while was signed at the address before.
            self.signing.lock().unwrap().remove(&was.id);
        }
        self.set(|n| {
            n.moving = false;
            if done {
                (n.missed, n.met) = (0, true);
            }
        });
        done
    }

    /// This PC was added to `server`, which is the one in use from now on.
    pub fn added(self: &Arc<Self>, server: Server) {
        let choices = self.choices();
        self.save(|s| {
            // Added there again: the one from before goes.
            s.servers.retain(|old| old.id == server.id || !(old.site() == server.site() || (server.here && here(&choices, old))));
            s.put(server, true);
        });
        self.switched();
    }

    /// Picked: in use at once where you're signed in, else once the browser signs you in. This PC's agentbook starts for
    /// it when nothing runs here.
    pub async fn pick(self: &Arc<Self>, at: &str) {
        let Some(c) = self.choices().into_iter().find(|c| c.page == at) else { return };
        page::open(self);
        if let Some(s) = c.added.filter(|s| self.server().is_none_or(|now| now.id != s.id)) {
            self.save(|all| all.put(s, true));
            self.switched();
        }
        if c.here && !self.up().await {
            return;
        }
        if !self.saved().servers.iter().any(|s| s.url == c.page || (c.here && s.here)) {
            self.sign_in_at(&c.page, c.here, &c.name).await;
        }
    }

    fn switched(self: &Arc<Self>) {
        self.set(|n| {
            (n.waiting, n.badge, n.signed_out, n.missed, n.met, n.refused) = (Vec::new(), 0, false, 0, false, None);
        });
        notify::clear(self, None);
        self.changed();
        let me = self.clone();
        self.spawn(async move { me.look().await });
    }

    /// The one in use, off this PC, its key too: the next one signed in to, if there is one, is picked. The server keeps
    /// the PC in its list until it's removed there.
    pub fn sign_out(self: &Arc<Self>) {
        let Some(server) = self.server() else { return };
        self.save(|s| s.servers.retain(|x| x.id != server.id));
        self.signing.lock().unwrap().remove(&server.id);
        page::forget(self);
        self.switched();
    }

    /// A new sign-in at `server`, by this PC's key.
    pub async fn sign_in(self: &Arc<Self>, server: &Server) -> Result<Server, String> {
        let fresh = hub::sign_in(server).await?;
        self.save(|s| s.put(fresh.clone(), false));
        self.set(|n| {
            n.signed_out = false;
            // The page on screen is this server's still.
            if let View::Page(p) = &mut n.view {
                if p.id == fresh.id {
                    *p = fresh.clone();
                }
            }
        });
        page::session(self, &fresh).await;
        Ok(fresh)
    }

    // MARK: Signing

    /// What `server`'s page, or the app, has to have signed. `keys`: the passkeys its machine trusts. `hours`: how long a
    /// key signed once may sign for that machine (0: this PC's own each time).
    pub async fn sign(self: &Arc<Self>, server: &Server, what: &str, keys: &[String], hours: u64) -> Result<Value, String> {
        let (words, command) = reason(what)?;
        if !keys.contains(&server.key) {
            return Err("That machine doesn't trust this PC yet. In the browser, approve this PC under Settings, Passkeys.".into());
        }
        let (key, site) = server.key().zip(server.site()).ok_or("This PC's key is gone. Sign in again.")?;
        let good = |me: &Model| me.signing.lock().unwrap().get(&server.id).filter(|s| command && hours > 0 && s.good(hours)).map(|s| s.sign(what));
        if let Some(sig) = good(self) {
            return Ok(sig);
        }
        let window = page::window(self).ok_or("agentbook's window is closed.")?;
        // Windows puts its question over this window, and so behind the others when this one is.
        if cfg!(windows) && !window.is_focused().unwrap_or(false) {
            page::open(self);
        }
        if !crate::verify::verify(&window, words).await? {
            return Err("Not signed.".into());
        }
        if !command || hours == 0 {
            return Ok(key.sign(what, &site));
        }
        let s = SessionKey::make(&key, &site, hours.min(12));
        let sig = s.sign(what);
        self.signing.lock().unwrap().insert(server.id.clone(), s);
        Ok(sig)
    }
    /// Until when this PC signs with nobody asked.
    pub fn signs_until(&self, server: &Server) -> Option<SystemTime> {
        self.signing.lock().unwrap().get(&server.id).filter(|s| s.good(24)).map(|s| s.until)
    }
    pub fn stop_signing(&self, server: &Server) {
        self.signing.lock().unwrap().remove(&server.id);
    }

    /// An answer to what an agent asked, from the menu or a notification.
    pub async fn answer(self: &Arc<Self>, note: &str, value: &str) -> Result<(), String> {
        let mut server = self.server().ok_or("Not signed in.")?;
        let question = self.now().waiting.iter().find(|n| n.key == note).and_then(|n| n.question.as_ref().map(|q| q.id.clone())).ok_or("That question is closed.")?;
        let path = format!("/api/questions/{}/answer", hub::escaped(&question));
        let mut body = json!({ "value": value });
        // Once more after a sign-in that ran out, and once more signed.
        for _ in 0..3 {
            let a = hub::post_as(&server, &path, body.clone()).await.map_err(|_| format!("Can't reach {}.", server.name))?;
            match a.status {
                401 => server = self.sign_in(&server).await?,
                428 => {
                    let what = &a.json["sign"];
                    let keys: Vec<String> = a.json["keys"].as_array().map(|l| l.iter().filter_map(|k| k.as_str().map(String::from)).collect()).unwrap_or_default();
                    let sig = self.sign(&server, &canonical(what), &keys, a.json["session"].as_u64().unwrap_or(0)).await?;
                    body = hub::signed(&json!({ "value": value }), what, sig);
                }
                _ if a.ok() => {
                    self.look().await;
                    return Ok(());
                }
                _ => return Err(a.error()),
            }
        }
        Err("The server didn't take the answer.".into())
    }

    /// Your machines with a page, as this PC's agentbook lists them.
    pub async fn refresh_machines(self: &Arc<Self>) {
        #[derive(serde::Deserialize)]
        struct Said {
            machines: Vec<saved::Machine>,
        }
        // An older agentbook doesn't have the command: the list stays as it was.
        let Ok(out) = self.cli(&["machines", "--json"]).await else { return };
        let Some(said) = out.lines().rev().find_map(|l| serde_json::from_str::<Said>(l).ok()) else { return };
        self.save(|s| s.machines = said.machines);
        self.changed();
    }

    /// What a note names, at the server in use.
    pub fn open_note(self: &Arc<Self>, key: &str) {
        let hash = self.now().waiting.iter().find(|n| n.key == key).and_then(|n| n.hash.clone());
        page::go(self, hash.as_deref().unwrap_or("/"));
    }
}

/// An address that says 127.0.0.1, as a passkey signs there.
pub fn own_page(page: Option<&str>) -> Option<String> {
    page.map(local)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn runs() -> Option<Health> {
        Some(Health { version: "0.8.1".into(), page: Some("http://localhost:4310".into()), local: Some("http://localhost:4310".into()), ..Default::default() })
    }
    fn server(url: &str, here: bool) -> Server {
        Server { id: url.into(), name: "studio".into(), url: url.into(), here, ..Default::default() }
    }
    fn said(saved: &Saved, now: &Now) -> String {
        let own = now.runs.as_ref().and_then(|h| h.page.clone());
        let s = screen(saved, now, &choices(saved, own.as_deref(), now.state.word()));
        let mut all = vec![s.title];
        all.extend([s.big, s.text].into_iter().filter(|t| !t.is_empty()));
        all.extend(s.rows.iter().map(|r| format!("{} ({})", r.name, r.note)));
        all.extend(s.buttons.iter().map(|b| format!("[{}]", b.name)));
        if s.busy {
            all.push("…".into());
        }
        all.join(" / ")
    }

    #[test]
    fn a_new_pc() {
        let mut saved = Saved::default();
        let mut now = Now::default();
        assert_eq!(said(&saved, &now), "Starting agentbook… / …");
        (now.state, now.runs) = (State::Running, runs());
        assert_eq!(said(&saved, &now), "agentbook / [Sign in]");
        now.adding = Some(Signing::Code("KTRM-2207".into()));
        assert_eq!(said(&saved, &now), "Sign in / KTRM-2207 / Add this machine if the page shows this code. / [Reopen page] / [Cancel]");
        now.adding = Some(Signing::Number("092807".into()));
        assert_eq!(said(&saved, &now), "Add this PC / 092 807 / Press Add if the page shows this number. / [Reopen page] / [Cancel]");
        now.adding = None;
        now.state = State::Trouble("Took longer than 180 seconds.".into());
        now.runs = None;
        assert_eq!(said(&saved, &now), "agentbook didn't start. / Took longer than 180 seconds. / [Try again] / [Show log]");
        now.state = State::Off;
        assert_eq!(said(&saved, &now), "agentbook is off on this PC. / [Turn on]");
        // Your other machines are known: pick one.
        saved.machines = vec![saved::Machine { id: "b".into(), name: "studio".into(), page: "https://studio.example".into(), hub: true, primary: true, ..Default::default() }];
        (now.state, now.runs) = (State::Running, runs());
        assert!(said(&saved, &now).starts_with("Server / studio (Primary) / "), "{}", said(&saved, &now));
    }

    #[test]
    fn out_of_reach() {
        let mut saved = Saved { servers: vec![server("https://studio.example", false)], ..Default::default() };
        let mut now = Now { state: State::Running, runs: runs(), ..Default::default() };
        assert_eq!(said(&saved, &now), "Opening studio… / …");
        now.missed = 2;
        assert!(said(&saved, &now).starts_with("Can't reach studio. / [Try again] / [Use "), "{}", said(&saved, &now));
        now.refused = Some("The server answered 500.".into());
        assert!(said(&saved, &now).starts_with("The server answered 500. / [Try again]"));
        // This PC's own only has to start.
        saved.servers = vec![server("http://localhost:4310", true)];
        (now.state, now.runs) = (State::Stopped, None);
        assert_eq!(said(&saved, &now), "agentbook isn't running. / [Start]");
        now.state = State::Starting;
        assert_eq!(said(&saved, &now), "Starting agentbook… / …");
    }
}
