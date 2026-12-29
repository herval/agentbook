//! Signing in to a server, which adds this PC there. The relay's sign-in and your passkeys work in the browser, not in the
//! app's window, so the browser does that part (web/views/auth/AddMac.tsx in agentbook), and the app says what to
//! compare with it:
//!
//! 1. A new PC's agentbook is on nobody's account yet (plugin/cli/first-run.ts): the browser signs you in, shows a code,
//!    and adds the machine.
//! 2. The browser opens the server's page at #/add-pc/<hash>, of a secret only this app has, with which the app collects
//!    the pairing's link from the server (POST /api/auth/phone/link in server/api/phones.ts). The app claims the link's
//!    code with this PC's new key, both show the same number, and you press Add in the browser.

use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};
use url::Url;

use crate::hub;
use crate::keys::{base64url, canonical, from_base64url, pair_number, random, sha256, Key, Site};
use crate::model::{Model, Screen};
use crate::page;
use crate::saved::{self, Sealed, Server};

#[derive(Clone, Debug, PartialEq)]
pub enum Signing {
    /// The browser is on its way.
    Browser,
    /// The first sign-in's code.
    Code(String),
    /// The pairing's number.
    Number(String),
    /// Signed in: agentbook starts again, on your account now.
    Settling,
    Failed(String),
}
impl Signing {
    pub fn screen(&self) -> Screen {
        let on = |s: Screen| s.button("reopen", "Reopen page").button("cancel", "Cancel");
        match self {
            Signing::Browser => on(Screen::busy("Sign in").text("Continue in the browser.")),
            Signing::Code(code) => on(Screen { big: code.clone(), ..Screen::says("Sign in").text("Add this machine if the page shows this code.") }),
            Signing::Number(n) => on(Screen { big: format!("{} {}", &n[..3], &n[3..]), ..Screen::says("Add this PC").text("Press Add if the page shows this number.") }),
            Signing::Settling => Screen::busy("Starting agentbook…"),
            Signing::Failed(why) => Screen::says(why).button("signin", "Try again").button("cancel", "Cancel"),
        }
    }
}

/// What the browser is open at, for "Reopen page", and which server is being signed in to, for "Try again".
#[derive(Clone, Debug, Default, PartialEq)]
pub struct At {
    pub url: String,
    pub page: String,
    pub here: bool,
    pub name: String,
}
static AT: std::sync::Mutex<Option<At>> = std::sync::Mutex::new(None);

/// How long the browser has.
const LONG: Duration = Duration::from_secs(15 * 60);
/// Nobody waits for this sign-in any more.
struct Over;
enum Ended {
    Over,
    Failed(String),
}
impl From<Over> for Ended {
    fn from(_: Over) -> Ended {
        Ended::Over
    }
}
impl From<String> for Ended {
    fn from(s: String) -> Ended {
        Ended::Failed(s)
    }
}

impl Model {
    /// "Sign in", at this PC's own page, or again at the one that failed.
    pub async fn sign_in_here(self: &Arc<Self>) {
        let last = AT.lock().unwrap().clone().filter(|_| matches!(self.now().adding, Some(Signing::Failed(_))));
        if let Some(at) = last {
            return self.sign_in_at(&at.page, at.here, &at.name).await;
        }
        if let Some(page) = self.now().runs.and_then(|h| h.page) {
            self.sign_in_at(&page, true, &saved::name()).await;
        }
    }

    pub async fn sign_in_at(self: &Arc<Self>, at: &str, here: bool, name: &str) {
        let turn = self.set(|n| {
            n.turn += 1;
            n.adding = Some(Signing::Browser);
            n.turn
        });
        *AT.lock().unwrap() = Some(At { page: at.into(), here, name: name.into(), ..Default::default() });
        self.changed();
        let done = async {
            let at = if here { self.first_run(turn, at).await? } else { at.to_string() };
            self.pair(turn, &at, here, name).await
        }
        .await;
        match done {
            Ok(server) => {
                self.set(|n| n.adding = None);
                self.added(server);
                page::open(self);
                self.login_once();
                self.refresh_machines().await;
            }
            Err(Ended::Over) => {}
            Err(Ended::Failed(why)) => self.step(turn, Signing::Failed(why)).unwrap_or(()),
        }
    }

    pub fn cancel(self: &Arc<Self>) {
        self.set(|n| {
            n.turn += 1;
            n.adding = None;
        });
        self.changed();
    }
    pub fn reopen(self: &Arc<Self>) {
        let url = AT.lock().unwrap().as_ref().map(|a| a.url.clone()).filter(|u| !u.is_empty());
        if let Some(url) = url {
            page::browse(self, &url);
        }
    }

    /// On to the next step, unless this sign-in was closed or another began.
    fn step(self: &Arc<Self>, turn: u64, s: Signing) -> Result<(), Over> {
        let on = self.set(|n| {
            let on = n.turn == turn && n.adding.is_some();
            if on {
                n.adding = Some(s);
            }
            on
        });
        if !on {
            return Err(Over);
        }
        self.changed();
        Ok(())
    }
    fn browser(self: &Arc<Self>, turn: u64, url: &str) -> Result<(), Over> {
        if self.now().turn != turn {
            return Err(Over);
        }
        if let Some(at) = AT.lock().unwrap().as_mut() {
            at.url = url.into();
        }
        page::browse(self, url);
        Ok(())
    }
    async fn wait(self: &Arc<Self>, turn: u64) -> Result<(), Over> {
        tokio::time::sleep(Duration::from_secs(1)).await;
        if self.now().turn == turn {
            Ok(())
        } else {
            Err(Over)
        }
    }

    /// This PC's agentbook on your account, when it isn't on anyone's yet. -> its page's address then.
    async fn first_run(self: &Arc<Self>, turn: u64, at: &str) -> Result<String, Ended> {
        let unreached = |_| "agentbook on this PC doesn't answer.".to_string();
        if hub::get(at, "/api/health").await.map_err(unreached)?.json["firstRun"] != true {
            return Ok(at.into());
        }
        let a = hub::ask(at, None, "/api/first-run/start", Some(&json!({})), 60).await.map_err(unreached)?;
        let (Some(url), Some(code)) = (a.json["url"].as_str(), a.json["code"].as_str()) else { return Err(a.error().into()) };
        self.browser(turn, url)?;
        self.step(turn, Signing::Code(code.into()))?;
        let until = Instant::now() + LONG;
        loop {
            self.wait(turn).await?;
            // Nothing answers for a moment once it's done, as agentbook takes that port itself.
            let Ok(a) = hub::get(at, "/api/first-run/status").await else { break };
            match a.json["state"].as_str() {
                Some("failed") => return Err(a.json["error"].as_str().unwrap_or("The sign-in failed.").to_string().into()),
                Some("waiting" | "starting") if Instant::now() < until => {}
                Some("waiting" | "starting") => return Err("Nobody signed in within 15 minutes.".to_string().into()),
                _ => break,
            }
        }
        self.step(turn, Signing::Settling)?;
        for _ in 0..90 {
            self.wait(turn).await?;
            let Some(page) = crate::agentbook::health().await.and_then(|h| h.page) else { continue };
            if hub::get(&page, "/api/health").await.is_ok_and(|a| a.ok() && a.json["firstRun"] != true) {
                return Ok(page);
            }
        }
        Err("agentbook didn't start again on your account.".to_string().into())
    }

    /// This PC, added to the server whose page is at `at`.
    async fn pair(self: &Arc<Self>, turn: u64, at: &str, here: bool, name: &str) -> Result<Server, Ended> {
        let unreached = |_| format!("Can't reach {name}.");
        let site = Site::read(at).ok_or(format!("{at} has no https address."))?;
        hub::ask(at, None, "/api/health", None, 8).await.map_err(unreached)?;
        let secret = random();
        self.step(turn, Signing::Browser)?;
        self.browser(turn, &format!("{}/#/add-pc/{}", site.origin, base64url(&sha256(secret.as_bytes()))))?;
        let until = Instant::now() + LONG;
        // The page makes a link for this app, and a new one as each runs out.
        let mut last = String::new();
        let mut claim: Option<(Key, String)> = None;
        while Instant::now() < until {
            self.wait(turn).await?;
            if let Ok(a) = hub::post(&site.origin, "/api/auth/phone/link", json!({ "secret": secret })).await {
                if let Some(link) = a.json["link"].as_str().filter(|l| *l != last).and_then(read_link) {
                    last = a.json["link"].as_str().unwrap_or("").into();
                    // Only one for that page: this PC's key would sign for another.
                    if hub::same_site(&link.url, &site) {
                        let key = Key::make();
                        let poll = claim_link(&site, &link, &key).await?;
                        self.step(turn, Signing::Number(pair_number(&link.code, &key.spki())))?;
                        claim = Some((key, poll));
                    }
                }
            }
            let Some((key, poll)) = &claim else { continue };
            let Ok(a) = hub::post(&site.origin, "/api/auth/phone/poll", json!({ "poll": poll })).await else { continue };
            match a.json["state"].as_str() {
                Some("waiting") => {}
                Some("added") => {
                    let (token, expires) = hub::session(&a.json).ok_or("The server gave no sign-in.".to_string())?;
                    return Ok(Server {
                        id: random(),
                        url: site.origin.clone(),
                        name: name.into(),
                        user: a.json["user"]["name"].as_str().unwrap_or("").into(),
                        phone: a.json["phone"].as_str().unwrap_or("").into(),
                        key: key.id.clone(),
                        secret: Sealed(key.secret()),
                        session: Sealed(token.into_bytes()),
                        expires,
                        here,
                    });
                }
                // Too late, or turned down: the page's next link starts again.
                _ => {
                    claim = None;
                    self.step(turn, Signing::Browser)?;
                }
            }
        }
        Err("Nobody pressed Add within 15 minutes.".to_string().into())
    }
}

struct Link {
    url: String,
    code: String,
}
/// agentbook://pair#v1.<{ u: the page, c: the code, n: its name }>
fn read_link(link: &str) -> Option<Link> {
    let part = Url::parse(link).ok().filter(|u| u.scheme() == "agentbook")?.fragment()?.strip_prefix("v1.")?.to_string();
    let v: Value = serde_json::from_slice(&from_base64url(&part)?).ok()?;
    Some(Link { url: v["u"].as_str()?.into(), code: v["c"].as_str()?.into() })
}
/// The code, claimed with this PC's key, signed for the server's address. -> what to poll with.
async fn claim_link(site: &Site, link: &Link, key: &Key) -> Result<String, String> {
    let what = canonical(&json!({ "v": 1, "kind": "phone.pair", "code": link.code }));
    let platform = if cfg!(windows) { "windows" } else { "linux" };
    let body = json!({ "code": link.code, "name": saved::name(), "platform": platform, "key": { "id": key.id, "alg": -7, "spki": key.spki() }, "sig": key.sign(&what, site) });
    let a = hub::post(&site.origin, "/api/auth/phone/claim", body).await.map_err(|_| format!("Can't reach {}.", site.host))?;
    a.json["poll"].as_str().filter(|_| a.ok()).map(String::from).ok_or_else(|| a.error())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_link() {
        let l = read_link(&format!("agentbook://pair#v1.{}", base64url(br#"{"u":"http://localhost:4310","c":"abc","n":"studio"}"#))).unwrap();
        assert_eq!((l.url.as_str(), l.code.as_str()), ("http://localhost:4310", "abc"));
        for no in ["", "https://pair#v1.e30", "agentbook://pair#v2.e30", "agentbook://pair#v1.e30"] {
            assert!(read_link(no).is_none(), "{no}");
        }
    }
}
