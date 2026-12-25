//! What the app keeps from one launch to the next, in its own folder (servers.json): the servers this PC was added to,
//! each with its key and its sign-in, and the window as you left it.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::io::Write;
use std::path::{Path, PathBuf};
use url::Url;

use crate::keys::{Key, Site};

/// The theme agentbook starts with (DEFAULT_THEME in plugin/shared/themes.ts).
pub const THEME: &str = "cutout";

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Saved {
    /// The first is the one in use.
    pub servers: Vec<Server>,
    /// Your machines with a page, as this PC's agentbook last listed them.
    pub machines: Vec<Machine>,
    /// Which Linux agentbook runs in, on Windows.
    pub linux: Option<String>,
    /// A checkout of agentbook that runs here in place of the one the app carries.
    pub checkout: Option<String>,
    pub theme: Option<String>,
    pub window: Option<Window>,
    pub zoom: Option<f64>,
    /// "Open at login" was turned on for you once: from then on the choice is yours.
    pub login: bool,
}

/// A server this PC was added to: agentbook's page on one of your machines.
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Server {
    pub id: String,
    pub url: String,
    pub name: String,
    pub user: String,
    /// This PC there: its id in the server's list of phones and computers.
    pub phone: String,
    /// The key's id, and the key.
    pub key: String,
    pub secret: Sealed,
    pub session: Sealed,
    pub expires: String,
    /// This PC's own agentbook, whatever address its page is at now.
    pub here: bool,
}

impl Server {
    pub fn site(&self) -> Option<Site> {
        Site::read(&self.url)
    }
    pub fn key(&self) -> Option<Key> {
        Key::open(&self.key, &self.secret.0)
    }
    pub fn token(&self) -> String {
        String::from_utf8_lossy(&self.session.0).into_owned()
    }
}

/// One of your machines, as `agentbook-cli machines --json` says it (plugin/cli/machines.ts).
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(default)]
pub struct Machine {
    pub id: String,
    pub name: String,
    pub page: String,
    pub here: bool,
    pub hub: bool,
    pub primary: bool,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct Window {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub max: bool,
}

/// A secret, which nobody but its person's own account on this PC reads from the file: Windows keeps it for the account
/// (DPAPI), and on Linux the file is its owner's alone.
#[derive(Clone, Default, PartialEq)]
pub struct Sealed(pub Vec<u8>);

impl std::fmt::Debug for Sealed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "({} bytes)", self.0.len())
    }
}
impl Serialize for Sealed {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let kept = seal(&self.0).ok_or_else(|| serde::ser::Error::custom("Windows couldn't seal a key."))?;
        s.serialize_str(&STANDARD.encode(kept))
    }
}
impl<'de> Deserialize<'de> for Sealed {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        // One this account can't open is as good as none: its server says to sign in again.
        let text = String::deserialize(d)?;
        Ok(Sealed(STANDARD.decode(text).ok().and_then(|b| open(&b)).unwrap_or_default()))
    }
}

#[cfg(not(windows))]
fn seal(b: &[u8]) -> Option<Vec<u8>> {
    Some(b.to_vec())
}
#[cfg(not(windows))]
fn open(b: &[u8]) -> Option<Vec<u8>> {
    Some(b.to_vec())
}
#[cfg(windows)]
fn seal(b: &[u8]) -> Option<Vec<u8>> {
    dpapi(b, true)
}
#[cfg(windows)]
fn open(b: &[u8]) -> Option<Vec<u8>> {
    dpapi(b, false)
}
#[cfg(windows)]
fn dpapi(b: &[u8], seal: bool) -> Option<Vec<u8>> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
    if b.is_empty() {
        return Some(Vec::new());
    }
    let from = CRYPT_INTEGER_BLOB { cbData: b.len() as u32, pbData: b.as_ptr() as *mut u8 };
    let mut to = CRYPT_INTEGER_BLOB::default();
    unsafe {
        let done = if seal {
            CryptProtectData(&from, PCWSTR::null(), None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut to)
        } else {
            CryptUnprotectData(&from, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut to)
        };
        done.ok()?;
        let out = std::slice::from_raw_parts(to.pbData, to.cbData as usize).to_vec();
        LocalFree(Some(HLOCAL(to.pbData as *mut _)));
        Some(out)
    }
}

impl Saved {
    fn file(dir: &Path) -> PathBuf {
        dir.join("servers.json")
    }
    pub fn read(dir: &Path) -> Saved {
        std::fs::read(Self::file(dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }
    /// Whole or not at all: written beside the file, then put in its place.
    pub fn write(&self, dir: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(dir)?;
        let next = dir.join(".servers.json");
        let _ = std::fs::remove_file(&next);
        let mut how = std::fs::OpenOptions::new();
        how.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut how, 0o600);
        let mut f = how.open(&next)?;
        f.write_all(&serde_json::to_vec_pretty(self)?)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&next, Self::file(dir))
    }

    /// `server` in the place of the one with its id, or first: in use from now on.
    pub fn put(&mut self, server: Server, first: bool) {
        match self.servers.iter().position(|s| s.id == server.id) {
            Some(i) if !first => self.servers[i] = server,
            at => {
                if let Some(i) = at {
                    self.servers.remove(i);
                }
                self.servers.insert(0, server);
            }
        }
    }
}

/// A server to pick, in the menu and before you're signed in: one of your machines with a page, or a server this PC was
/// added to that isn't on that list.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Choice {
    pub name: String,
    pub page: String,
    pub here: bool,
    /// Its page has every machine's threads, not its own alone.
    pub whole: bool,
    /// The machine's id on your account; empty for one that isn't there.
    pub machine: String,
    /// This PC there, once you've signed in.
    pub added: Option<Server>,
    pub note: String,
}

/// `own`: the page this PC serves now. `state`: what to say of this PC, when it isn't running as it should.
pub fn choices(saved: &Saved, own: Option<&str>, state: Option<&str>) -> Vec<Choice> {
    let mut left = saved.servers.clone();
    let mut added = |page: &str, here: bool| {
        let site = Site::read(page);
        let i = left.iter().position(|s| (s.site().is_some() && s.site() == site) || (here && s.here))?;
        Some(left.remove(i))
    };
    let this = match state {
        Some(s) => format!("This PC · {s}"),
        None => "This PC".into(),
    };
    let mut all: Vec<Choice> = Vec::new();
    for m in &saved.machines {
        // A page that no passkey signs at (plain http, other than this PC's own) adds no PC.
        let page = if m.here { own.map(String::from).unwrap_or_else(|| local(&m.page)) } else { m.page.clone() };
        if Site::read(&page).is_none() {
            continue;
        }
        let says = [m.primary.then_some("Primary"), m.here.then_some(this.as_str()), (!m.hub).then_some("Own threads only")];
        let note = says.into_iter().flatten().collect::<Vec<_>>().join(" · ");
        all.push(Choice { name: m.name.clone(), added: added(&page, m.here), page, here: m.here, whole: m.hub, machine: m.id.clone(), note });
    }
    // Before this PC is on your account.
    if let (Some(own), false) = (own.filter(|p| Site::read(p).is_some()), all.iter().any(|c| c.here)) {
        let added = added(own, true);
        let name = added.as_ref().map(|s| s.name.clone()).unwrap_or_else(name);
        all.push(Choice { name, page: own.into(), here: true, whole: true, added, note: this, ..Default::default() });
    }
    all.extend(left.into_iter().map(|s| Choice { name: s.name.clone(), page: s.url.clone(), here: s.here, whole: true, added: Some(s), ..Default::default() }));
    all
}

/// Whether two servers have the same threads: the same page, or both are your machines' and have every machine's.
pub fn same(choices: &[Choice], a: &Server, b: &Server) -> bool {
    let whole = |s: &Server| choices.iter().any(|c| c.whole && !c.machine.is_empty() && c.added.as_ref().is_some_and(|x| x.id == s.id));
    a.site() == b.site() || (whole(a) && whole(b))
}

/// This PC's name.
pub fn name() -> String {
    #[cfg(windows)]
    let said = std::env::var("COMPUTERNAME").ok();
    #[cfg(not(windows))]
    let said = std::fs::read_to_string("/etc/hostname").ok().or_else(|| std::env::var("HOSTNAME").ok());
    said.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| "PC".into())
}

/// This PC's own page is at localhost, as a passkey signs there and not at 127.0.0.1.
pub fn local(page: &str) -> String {
    let Ok(mut u) = Url::parse(page) else { return page.into() };
    if u.host_str() == Some("127.0.0.1") {
        let _ = u.set_host(Some("localhost"));
    }
    u.as_str().trim_end_matches('/').into()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server(id: &str, url: &str, here: bool) -> Server {
        Server { id: id.into(), url: url.into(), name: id.into(), here, secret: Sealed(vec![1, 2, 3]), ..Default::default() }
    }
    fn machine(id: &str, page: &str, here: bool, hub: bool, primary: bool) -> Machine {
        Machine { id: id.into(), name: id.into(), page: page.into(), here, hub, primary }
    }

    #[test]
    fn keeps_what_was_written() {
        let dir = std::env::temp_dir().join(format!("agentbook-app-saved-{}", std::process::id()));
        let mut s = Saved { zoom: Some(1.2), ..Default::default() };
        s.put(server("a", "http://localhost:4310", true), true);
        s.write(&dir).unwrap();
        s.put(server("b", "https://b.example", false), true);
        s.write(&dir).unwrap();
        let back = Saved::read(&dir);
        assert_eq!(back, s);
        assert_eq!(back.servers[0].id, "b");
        assert!(!format!("{back:?}").contains("[1, 2, 3]"));
        #[cfg(unix)]
        assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(dir.join("servers.json")).unwrap().permissions()) & 0o777, 0o600);
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(Saved::read(Path::new("/nowhere")), Saved::default());
    }

    #[test]
    fn puts_in_place_or_first() {
        let mut s = Saved { servers: vec![server("a", "", false), server("b", "", false)], ..Default::default() };
        s.put(Server { name: "new".into(), ..server("b", "", false) }, false);
        assert_eq!(s.servers.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["a", "new"]);
        s.put(server("b", "", false), true);
        assert_eq!(s.servers.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["b", "a"]);
    }

    #[test]
    fn lists_the_servers() {
        let own = "http://localhost:4310";
        // A new PC: its own page alone.
        let all = choices(&Saved::default(), Some(own), None);
        assert_eq!((all.len(), all[0].note.as_str(), all[0].added.is_none()), (1, "This PC", true));
        assert!(choices(&Saved::default(), None, None).is_empty());
        // Your machines, one not a hub, one with a page no passkey signs at, and a server that's on none of them.
        let saved = Saved {
            machines: vec![
                machine("studio", "https://studio.example", false, true, true),
                machine("pc", "http://127.0.0.1:4310", true, false, false),
                machine("old", "http://old.local:4310", false, true, false),
            ],
            servers: vec![server("s", own, true), server("other", "https://other.example", false)],
            ..Default::default()
        };
        let all = choices(&saved, Some(own), Some("Off"));
        assert_eq!(all.iter().map(|c| (c.name.as_str(), c.note.as_str())).collect::<Vec<_>>(), [("studio", "Primary"), ("pc", "This PC · Off · Own threads only"), ("other", "")]);
        assert_eq!(all[1].added.as_ref().unwrap().id, "s");
        // This PC's page moved to an address of its own: still the server it was added to.
        let moved = choices(&saved, Some("https://pc.example"), None);
        assert_eq!((moved[1].page.as_str(), moved[1].added.as_ref().unwrap().id.as_str()), ("https://pc.example", "s"));
        assert!(!same(&all, &saved.servers[0], &saved.servers[1]));
    }

    #[test]
    fn says_localhost() {
        assert_eq!(local("http://127.0.0.1:4310"), "http://localhost:4310");
        assert_eq!(local("https://pc.example/"), "https://pc.example");
    }
}
