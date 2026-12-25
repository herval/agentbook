//! This PC's key: a passkey of its person's like any other (plugin/shared/signed.ts in agentbook), made here as the PC is
//! added to a server. It signs the PC in, and commands for machines that take them only signed. As a phone's
//! (agentbook-ios, Sources/AgentbookKit/Keys.swift), it answers as WebAuthn does.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use p256::ecdsa::signature::Signer;
use p256::ecdsa::{Signature, SigningKey};
use p256::pkcs8::EncodePublicKey;
use rand_core::{OsRng, RngCore};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::{Duration, SystemTime};
use url::Url;

use crate::when::iso;

pub fn base64url(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}
pub fn from_base64url(text: &str) -> Option<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(text.trim_end_matches('=')).ok()
}
pub fn random() -> String {
    let mut b = [0u8; 32];
    OsRng.fill_bytes(&mut b);
    base64url(&b)
}
pub fn sha256(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

/// JSON with its keys sorted at every level and no spaces, as every side signs and checks it (`canonical` in signed.ts).
pub fn canonical(v: &Value) -> String {
    match v {
        Value::Array(a) => format!("[{}]", a.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Value::Object(o) => {
            let mut keys: Vec<&String> = o.keys().collect();
            // As JavaScript sorts: by UTF-16 units.
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            format!("{{{}}}", keys.iter().map(|k| format!("{}:{}", Value::from(k.as_str()), canonical(&o[k.as_str()]))).collect::<Vec<_>>().join(","))
        }
        v => v.to_string(),
    }
}

/// The address a key signs for: its server's page, as a passkey is bound to one. Only https, or this PC's own.
#[derive(Clone, Debug, PartialEq)]
pub struct Site {
    pub origin: String,
    pub host: String,
}
impl Site {
    pub fn of(url: &Url) -> Option<Site> {
        let host = url.host_str()?.to_string();
        if url.scheme() != "https" && !(url.scheme() == "http" && host == "localhost") {
            return None;
        }
        Some(Site { origin: url.origin().ascii_serialization(), host })
    }
    pub fn read(url: &str) -> Option<Site> {
        Site::of(&Url::parse(url).ok()?)
    }
}

#[derive(Clone)]
pub struct Key {
    pub id: String,
    key: SigningKey,
}
impl Key {
    pub fn make() -> Key {
        Key { id: random(), key: SigningKey::random(&mut OsRng) }
    }
    pub fn open(id: &str, secret: &[u8]) -> Option<Key> {
        Some(Key { id: id.to_string(), key: SigningKey::from_slice(secret).ok()? })
    }
    pub fn secret(&self) -> Vec<u8> {
        self.key.to_bytes().to_vec()
    }
    /// The public half, as everything on the wire has it.
    pub fn spki(&self) -> String {
        base64url(p256::PublicKey::from(self.key.verifying_key()).to_public_key_der().expect("a P-256 key").as_bytes())
    }

    /// The key's signature on `what`, for `site`. It says its person was there and shown to be its owner: what runs
    /// something elsewhere is signed only once verify.rs has asked, and the rest is this PC speaking for itself, in the
    /// Windows or Linux account its person is signed in to.
    pub fn sign(&self, what: &str, site: &Site) -> Value {
        let client = canonical(&json!({
            "type": "webauthn.get",
            "challenge": base64url(&sha256(what.as_bytes())),
            "origin": site.origin,
            "crossOrigin": false,
        }));
        let mut auth = sha256(site.host.as_bytes()).to_vec();
        auth.extend([0x05, 0, 0, 0, 0]);
        let mut over = auth.clone();
        over.extend(sha256(client.as_bytes()));
        let signature: Signature = self.key.sign(&over);
        json!({
            "key": self.id,
            "signature": base64url(signature.to_der().as_bytes()),
            "authenticatorData": base64url(&auth),
            "clientDataJSON": base64url(client.as_bytes()),
        })
    }
}

/// A key made here that signs commands for a while with nobody asked again, since this PC's key signed it once. It's
/// gone when the app closes.
pub struct SessionKey {
    key: SigningKey,
    envelope: Value,
    sig: Value,
    at: SystemTime,
    pub until: SystemTime,
}
impl SessionKey {
    pub fn make(by: &Key, site: &Site, hours: u64) -> SessionKey {
        let key = Key::make();
        let at = SystemTime::now();
        let until = at + Duration::from_secs(hours * 3600);
        let envelope = json!({ "v": 1, "kind": "session", "at": iso(at), "expires": iso(until), "key": { "alg": -7, "spki": key.spki() } });
        SessionKey { sig: by.sign(&canonical(&envelope), site), key: key.key, envelope, at, until }
    }
    /// Whether it signs for a machine that takes one for `hours` at most, with a minute to spare on the way there.
    pub fn good(&self, hours: u64) -> bool {
        let long = self.until.duration_since(self.at).unwrap_or(Duration::MAX);
        self.until > SystemTime::now() + Duration::from_secs(60) && long <= Duration::from_secs(hours * 3600)
    }
    pub fn sign(&self, what: &str) -> Value {
        let s: Signature = self.key.sign(what.as_bytes());
        json!({ "key": self.sig["key"], "signature": base64url(&s.to_bytes()), "session": { "envelope": self.envelope, "sig": self.sig } })
    }
}

/// The number the app and the page both show as a PC is added (pairNumber in plugin/shared/phones.ts): worked out here,
/// not taken from the server, as it's what says this is the PC its person says yes to.
pub fn pair_number(code: &str, spki: &str) -> String {
    let h = sha256(format!("agentbook pair\n{code}\n{spki}").as_bytes());
    format!("{:06}", u32::from_be_bytes([h[0], h[1], h[2], h[3]]) % 1_000_000)
}

/// What a page asks this PC to sign, read before the key comes near it: a command for a machine, or one of the few other
/// things a passkey signs (SignRequest.swift). -> what to ask its person, in words, and whether it's a command, which a
/// SessionKey may sign too.
pub fn reason(what: &str) -> Result<(&'static str, bool), String> {
    let v: Value = serde_json::from_str(what).unwrap_or(Value::Null);
    let kind = v["kind"].as_str().unwrap_or("");
    if !v.is_object() || v["v"] != 1 || kind.is_empty() || canonical(&v) != what {
        return Err("The page asked for a signature this app can't read. Update the app.".into());
    }
    let command = v["machine"].is_string() && v["cid"].is_string() && !v["args"].is_null() && v["expires"].is_string();
    let words = match kind {
        "post.start" if command => "Start a thread",
        "post.deliver" if command => "Send a message",
        "post.side" if command => "Start a side thread",
        "post.answer" if command => "Answer an agent",
        "post.mode" if command => "Change what an agent may do",
        "post.run" if command => "Run code on your machine",
        "post.apply" if command => "Apply changes on your machine",
        "term.open" | "term.lease" if command => "Open a terminal",
        "cli.update" if command => "Update agentbook",
        "wip.discard" | "wip.clean" if command => "Discard changes",
        "routine.do" if command => "Change a routine",
        "page_routine.run" if command => "Run a routine",
        "seat.secret" if command => "Hand over a key",
        _ if command => "Run a command on your machine",
        "routine.ok" => "Approve a routine",
        "keys.change" => "Change which keys your machines trust",
        "keys.vouch" => "Trust another server's keys",
        "mesh.hubs" => "Change which machines are hubs",
        // Never what makes someone else's key sign for its person, nor this PC's own sign-in.
        _ => return Err("The page asked for a signature this app doesn't give. Update the app.".into()),
    };
    Ok((words, command))
}

#[cfg(test)]
mod tests {
    use super::*;
    use p256::ecdsa::signature::Verifier;

    #[test]
    fn canonical_is_sorted_and_tight() {
        let v: Value = serde_json::from_str(r#"{"b":[1,{"z":null,"a":"é\n"}],"a":true,"é":1,"B":0.5}"#).unwrap();
        assert_eq!(canonical(&v), "{\"B\":0.5,\"a\":true,\"b\":[1,{\"a\":\"é\\n\",\"z\":null}],\"é\":1}");
    }

    #[test]
    fn signs_as_a_passkey() {
        let key = Key::make();
        let again = Key::open(&key.id, &key.secret()).unwrap();
        assert_eq!(key.spki(), again.spki());
        let site = Site::read("http://localhost:4310/").unwrap();
        let s = again.sign("{\"v\":1}", &site);
        let auth = from_base64url(s["authenticatorData"].as_str().unwrap()).unwrap();
        let client = from_base64url(s["clientDataJSON"].as_str().unwrap()).unwrap();
        assert_eq!(auth[..32], sha256(b"localhost"));
        assert_eq!(auth[32], 0x05);
        let c: Value = serde_json::from_slice(&client).unwrap();
        assert_eq!(c["origin"], "http://localhost:4310");
        assert_eq!(c["challenge"], base64url(&sha256(b"{\"v\":1}")).as_str());
        let mut over = auth;
        over.extend(sha256(&client));
        let sig = Signature::from_der(&from_base64url(s["signature"].as_str().unwrap()).unwrap()).unwrap();
        key.key.verifying_key().verify(&over, &sig).unwrap();
    }

    #[test]
    fn a_session_key_signs_for_a_while() {
        let (key, site) = (Key::make(), Site::read("https://pc.example").unwrap());
        let s = SessionKey::make(&key, &site, 12);
        assert!(s.good(12) && s.good(24) && !s.good(8));
        let v = s.sign("{}");
        assert_eq!((&v["key"], &v["session"]["sig"]["key"]), (&json!(key.id), &json!(key.id)));
        assert_eq!(from_base64url(v["signature"].as_str().unwrap()).unwrap().len(), 64);
        assert_eq!(v["session"]["envelope"]["kind"], "session");
        assert!(!SessionKey::make(&key, &site, 0).good(12));
    }

    #[test]
    fn signs_only_for_pages_a_passkey_works_at() {
        assert_eq!(Site::read("https://studio.tail1.ts.net/").unwrap().origin, "https://studio.tail1.ts.net");
        assert_eq!(Site::read("https://studio.tail1.ts.net:8443/x#/y").unwrap().origin, "https://studio.tail1.ts.net:8443");
        assert!(Site::read("http://127.0.0.1:4310").is_none());
        assert!(Site::read("http://studio.local:4310").is_none());
    }

    #[test]
    fn number_is_the_pages() {
        // pairNumber("code", "spki") in plugin/shared/phones.ts.
        assert_eq!(pair_number("code", "spki"), "092807");
    }

    #[test]
    fn asks_only_for_what_it_knows() {
        let command = r#"{"args":{"text":"hi"},"cid":"c1","expires":"2026-12-25T00:00:00.000Z","kind":"post.deliver","machine":"studio","v":1}"#;
        assert_eq!(reason(command).unwrap(), ("Send a message", true));
        assert_eq!(reason(&command.replace("post.deliver", "new.thing")).unwrap(), ("Run a command on your machine", true));
        assert_eq!(reason(r#"{"add":[],"at":"x","kind":"keys.change","remove":[],"v":1}"#).unwrap(), ("Change which keys your machines trust", false));
        for no in [r#"{"kind":"session","v":1}"#, r#"{"kind":"phone.signin","nonce":"n","v":1}"#, r#"{"kind": "post.deliver", "v": 1}"#, "nothing", r#"{"v":2,"kind":"routine.ok"}"#] {
            assert!(reason(no).is_err(), "{no}");
        }
    }
}
