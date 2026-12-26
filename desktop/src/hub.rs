//! What the app itself asks a server: signing in, what waits on you, an answer to it. The rest is the server's page, in
//! the window.

use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::sync::OnceLock;
use std::time::Duration;

use crate::keys::{canonical, Site};
use crate::saved::Server;

/// In the page's User-Agent too: a server knows the app by it.
pub const AGENT: &str = "agentbook-app/1";

pub struct Answer {
    pub status: u16,
    pub json: Value,
}
impl Answer {
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }
    pub fn error(&self) -> String {
        self.json["error"].as_str().map(String::from).unwrap_or_else(|| format!("The server answered {}.", self.status))
    }
}

/// No answer at all, as against one that says no.
#[derive(Debug)]
pub struct Unreached;

fn client(own: bool) -> &'static reqwest::Client {
    static OWN: OnceLock<reqwest::Client> = OnceLock::new();
    static WIDE: OnceLock<reqwest::Client> = OnceLock::new();
    (if own { &OWN } else { &WIDE }).get_or_init(|| {
        #[allow(deprecated)] // ring, which builds everywhere: the updater has the same
        let _ = rustls::crypto::ring::default_provider().install_default();
        let b = reqwest::Client::builder().user_agent(AGENT).redirect(reqwest::redirect::Policy::none());
        // This PC's own page isn't reached through a proxy.
        (if own { b.no_proxy() } else { b }).build().expect("an HTTP client")
    })
}

pub async fn ask(base: &str, session: Option<&str>, path: &str, body: Option<&Value>, seconds: u64) -> Result<Answer, Unreached> {
    let url = format!("{}{path}", base.trim_end_matches('/'));
    let c = client(base.starts_with("http://"));
    let mut r = if body.is_some() { c.post(url) } else { c.get(url) };
    r = r.timeout(Duration::from_secs(seconds));
    if let Some(s) = session {
        r = r.header("cookie", format!("agentbook_session={s}"));
    }
    if let Some(b) = body {
        r = r.json(b);
    }
    let a = r.send().await.map_err(|_| Unreached)?;
    Ok(Answer { status: a.status().as_u16(), json: a.json().await.unwrap_or(Value::Null) })
}
pub async fn get(base: &str, path: &str) -> Result<Answer, Unreached> {
    ask(base, None, path, None, 20).await
}
pub async fn post(base: &str, path: &str, body: Value) -> Result<Answer, Unreached> {
    ask(base, None, path, Some(&body), 20).await
}
/// As the person signed in there.
pub async fn get_as(server: &Server, path: &str) -> Result<Answer, Unreached> {
    ask(&server.url, Some(&server.token()), path, None, 20).await
}
pub async fn post_as(server: &Server, path: &str, body: Value) -> Result<Answer, Unreached> {
    ask(&server.url, Some(&server.token()), path, Some(&body), 20).await
}

/// `server` with a sign-in of now, by this PC's key.
pub async fn sign_in(server: &Server) -> Result<Server, String> {
    let gone = || format!("This PC's key for {} is gone. Sign in again.", server.name);
    let unreached = |_| format!("Can't reach {}.", server.name);
    let (key, site) = (server.key().ok_or_else(gone)?, server.site().ok_or_else(gone)?);
    let nonce = post(&server.url, "/api/auth/phone/nonce", json!({})).await.map_err(unreached)?;
    let nonce = nonce.json["nonce"].as_str().ok_or_else(|| nonce.error())?.to_string();
    let what = canonical(&json!({ "v": 1, "kind": "phone.signin", "nonce": nonce }));
    let a = post(&server.url, "/api/auth/phone/signin", json!({ "nonce": nonce, "origin": site.origin, "sig": key.sign(&what, &site) })).await.map_err(unreached)?;
    if a.status == 410 {
        return Err(format!("This PC was removed from {}. Sign in again.", server.name));
    }
    let (token, expires) = session(&a.json).ok_or_else(|| a.error())?;
    Ok(Server { session: crate::saved::Sealed(token.into_bytes()), expires, ..server.clone() })
}
/// The sign-in in an answer: its token, and until when.
pub fn session(j: &Value) -> Option<(String, String)> {
    let s = &j["session"];
    Some((s["token"].as_str()?.into(), s["expires"].as_str()?.into()))
}

/// The page's origin, for a server's address as the pairing's link says it.
pub fn same_site(url: &str, site: &Site) -> bool {
    Site::read(url).as_ref() == Some(site)
}

/// Something that waits on you at the server (GET /api/phones/waiting; PhoneNote in plugin/shared/phones.ts).
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Note {
    pub kind: String,
    pub key: String,
    pub title: Option<String>,
    pub subtitle: Option<String>,
    pub body: Option<String>,
    pub hash: Option<String>,
    pub question: Option<Question>,
    pub at: String,
}
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Question {
    pub id: String,
    pub options: Vec<Reply>,
}
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Reply {
    pub value: String,
    pub label: String,
}
impl Note {
    pub fn title(&self) -> &str {
        self.title.as_deref().filter(|t| !t.is_empty()).unwrap_or("agentbook")
    }
    /// Whose, and the first line of what was said.
    pub fn about(&self) -> String {
        let first = self.body.as_deref().and_then(|b| b.lines().next());
        [self.subtitle.as_deref(), first].into_iter().flatten().filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" · ")
    }
    pub fn options(&self) -> &[Reply] {
        self.question.as_ref().map(|q| q.options.as_slice()).unwrap_or(&[])
    }
}

/// `body` again, signed, when the server says its machine takes it only so (a 428 says what to sign).
pub fn signed(body: &Value, what: &Value, sig: Value) -> Value {
    let mut all = body.as_object().cloned().unwrap_or_else(Map::new);
    all.insert("signed".into(), json!({ "envelope": what, "sig": sig }));
    Value::Object(all)
}

/// As encodeURIComponent writes it.
pub fn escaped(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_waits() {
        let j = json!({ "badge": 1, "theme": "slip", "waiting": [
            { "kind": "question", "key": "q1", "title": "Merge?", "subtitle": "Claude conure 4", "body": "Tests pass.\nAll of them.", "hash": "/t/1", "at": "2026-12-25T18:00:00.000Z",
              "question": { "id": "q1", "options": [{ "value": "yes", "label": "Merge" }, { "value": "no", "label": "Not yet", "bad": true }] } },
            { "kind": "news", "key": "n1", "at": "" }
        ] });
        let notes: Vec<Note> = serde_json::from_value(j["waiting"].clone()).unwrap();
        assert_eq!(notes[0].about(), "Claude conure 4 · Tests pass.");
        assert_eq!(notes[0].options().iter().map(|o| o.label.as_str()).collect::<Vec<_>>(), ["Merge", "Not yet"]);
        assert_eq!((notes[1].title(), notes[1].about().as_str(), notes[1].options().len()), ("agentbook", "", 0));
    }

    #[test]
    fn signs_over_the_same_body() {
        let b = signed(&json!({ "value": "yes" }), &json!({ "v": 1 }), json!({ "key": "k" }));
        assert_eq!(b, json!({ "value": "yes", "signed": { "envelope": { "v": 1 }, "sig": { "key": "k" } } }));
        assert_eq!(escaped("a b/ü"), "a%20b%2F%C3%BC");
    }
}
