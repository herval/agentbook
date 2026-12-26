//! Notifications: what an agent asks, with its buttons, a thread that stopped on you, the bell's news. Made from the
//! list of what waits, which the model looks at. What was seen to elsewhere is taken down again.

use std::collections::HashSet;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, SystemTime};

use crate::hub::Note;
use crate::model::{Model, View};
use crate::page;

/// What was told already, by key. What waited before the app opened isn't news.
static TOLD: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);
static SINCE: LazyLock<SystemTime> = LazyLock::new(|| SystemTime::now() - Duration::from_secs(60));

pub fn start() {
    LazyLock::force(&SINCE);
}

pub fn saw(m: &Arc<Model>, waiting: &[Note]) {
    let now: HashSet<&str> = waiting.iter().map(|n| n.key.as_str()).collect();
    let (new, gone) = {
        let mut told = TOLD.lock().unwrap();
        let gone: Vec<String> = told.iter().filter(|k| !now.contains(k.as_str())).cloned().collect();
        told.retain(|k| now.contains(k.as_str()));
        (waiting.iter().filter(|n| told.insert(n.key.clone())).collect::<Vec<_>>(), gone)
    };
    if !gone.is_empty() {
        clear(m, Some(gone));
    }
    for n in new {
        if crate::when::read(&n.at).is_some_and(|t| t > *SINCE) && !seen(m, n) {
            os::show(m, n);
        }
    }
}
/// You're looking at that very thread.
fn seen(m: &Model, n: &Note) -> bool {
    let Some(w) = page::window(m).filter(|w| w.is_focused().unwrap_or(false)) else { return false };
    let at = w.url().ok().and_then(|u| u.fragment().map(String::from)).unwrap_or_default();
    matches!(m.now().view, View::Page(_)) && n.hash.as_ref().is_some_and(|h| h.len() > 1 && at.starts_with(h.as_str()))
}

/// Taken down: the ones by these keys, or all.
pub fn clear(_: &Arc<Model>, keys: Option<Vec<String>>) {
    os::clear(keys);
}

/// As the app ends: its buttons would do nothing any more.
pub fn end() {
    os::end();
}

/// A notification was clicked, or a button on it: `i` says which option.
fn pressed(m: &Arc<Model>, key: &str, i: Option<usize>) {
    match i {
        Some(i) => crate::act(m, &format!("answer/{i}/{key}")),
        None => crate::act(m, &format!("note/{key}")),
    }
}

pub fn settings(m: &Arc<Model>) -> Result<(), String> {
    #[cfg(windows)]
    {
        crate::place::open(&m.app, "ms-settings:notifications")
    }
    #[cfg(not(windows))]
    {
        let _ = m;
        // Each desktop has its own.
        let there: [(&str, &[&str]); 5] = [("gnome-control-center", &["notifications"]), ("systemsettings", &["kcm_notifications"]), ("systemsettings5", &["kcm_notifications"]), ("cinnamon-settings", &["notifications"]), ("xfce4-notifyd-config", &[])];
        there.iter().any(|(program, page)| crate::place::start(program, page)).then_some(()).ok_or_else(|| "Notifications are in your desktop's settings.".into())
    }
}

#[cfg(windows)]
mod os {
    use super::*;
    use crate::keys::{base64url, sha256};
    use std::collections::HashMap;
    use windows::core::{IInspectable, Interface, HSTRING};
    use windows::Data::Xml::Dom::XmlDocument;
    use windows::Foundation::TypedEventHandler;
    use windows::UI::Notifications::{ToastActivatedEventArgs, ToastNotification, ToastNotificationManager};

    /// By key: Windows calls back only while something keeps them.
    static UP: LazyLock<Mutex<HashMap<String, ToastNotification>>> = LazyLock::new(Mutex::default);

    fn escaped(s: &str) -> String {
        s.chars().filter(|c| !c.is_control() || *c == '\n').collect::<String>().replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
    }
    pub fn xml(n: &Note) -> String {
        let text = |t: Option<&str>| t.filter(|t| !t.is_empty()).map(|t| format!("<text>{}</text>", escaped(t))).unwrap_or_default();
        let actions: String = n.options().iter().take(5).enumerate().map(|(i, o)| format!(r#"<action content="{}" arguments="{i}"/>"#, escaped(&o.label))).collect();
        format!(
            r#"<toast><visual><binding template="ToastGeneric">{}{}{}</binding></visual><actions>{actions}</actions></toast>"#,
            text(Some(n.title())),
            text(n.subtitle.as_deref()),
            text(n.body.as_deref())
        )
    }

    pub fn show(m: &Arc<Model>, n: &Note) {
        let make = || -> windows::core::Result<()> {
            let doc = XmlDocument::new()?;
            doc.LoadXml(&HSTRING::from(xml(n)))?;
            let toast = ToastNotification::CreateToastNotification(&doc)?;
            toast.SetTag(&HSTRING::from(base64url(&sha256(n.key.as_bytes())[..12])))?;
            toast.SetGroup(&HSTRING::from("agentbook"))?;
            let (m, key) = (m.clone(), n.key.clone());
            toast.Activated(&TypedEventHandler::new(move |_, e: windows::core::Ref<IInspectable>| {
                let said = e.as_ref().and_then(|e| e.cast::<ToastActivatedEventArgs>().ok()).and_then(|a| a.Arguments().ok()).map(|a| a.to_string());
                pressed(&m, &key, said.and_then(|s| s.parse().ok()));
                Ok(())
            }))?;
            ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(crate::APP))?.Show(&toast)?;
            UP.lock().unwrap().insert(n.key.clone(), toast);
            Ok(())
        };
        if let Err(e) = make() {
            eprintln!("agentbook: no notification: {e}");
        }
    }

    pub fn end() {
        let gone = || ToastNotificationManager::History()?.ClearWithId(&HSTRING::from(crate::APP));
        let _ = gone();
    }

    pub fn clear(keys: Option<Vec<String>>) {
        let mut up = UP.lock().unwrap();
        let keys = keys.unwrap_or_else(|| up.keys().cloned().collect());
        for k in keys {
            if let Some(t) = up.remove(&k) {
                let gone = || ToastNotificationManager::History()?.RemoveGroupedTagWithId(&t.Tag()?, &t.Group()?, &HSTRING::from(crate::APP));
                let _ = gone();
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod os {
    use super::*;
    use std::collections::HashMap;
    use zbus::blocking::{Connection, Proxy};
    use zbus::zvariant::Value;

    const NAME: &str = "org.freedesktop.Notifications";
    /// The desktop's number for each that's up, and its key.
    static UP: LazyLock<Mutex<HashMap<u32, String>>> = LazyLock::new(Mutex::default);

    fn proxy() -> zbus::Result<Proxy<'static>> {
        Proxy::new(&Connection::session()?, NAME, "/org/freedesktop/Notifications", NAME)
    }
    /// Hears the clicks, from the first notification on.
    fn listen(m: &Arc<Model>) {
        static ONCE: std::sync::Once = std::sync::Once::new();
        let m = m.clone();
        ONCE.call_once(move || {
            std::thread::spawn(move || {
                let hear = || -> zbus::Result<()> {
                    for s in proxy()?.receive_signal("ActionInvoked")? {
                        let (id, what): (u32, String) = s.body().deserialize()?;
                        let key = UP.lock().unwrap().get(&id).cloned();
                        if let Some(key) = key {
                            pressed(&m, &key, what.parse().ok());
                        }
                    }
                    Ok(())
                };
                if let Err(e) = hear() {
                    eprintln!("agentbook: notifications can't be clicked: {e}");
                }
            });
        });
    }

    pub fn show(m: &Arc<Model>, n: &Note) {
        listen(m);
        let n = n.clone();
        std::thread::spawn(move || {
            let make = || -> zbus::Result<u32> {
                let plain = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
                let body = [n.subtitle.as_deref(), n.body.as_deref()].into_iter().flatten().filter(|t| !t.is_empty()).map(plain).collect::<Vec<_>>().join("\n");
                let names: Vec<String> = (0..n.options().len()).map(|i| i.to_string()).collect();
                let mut actions = vec!["default", "Open"];
                for (i, o) in names.iter().zip(n.options()) {
                    actions.extend([i.as_str(), o.label.as_str()]);
                }
                let hints = HashMap::from([("desktop-entry", Value::from("agentbook")), ("urgency", Value::from(1u8))]);
                proxy()?.call("Notify", &("agentbook", 0u32, "agentbook-app", n.title(), body, actions, hints, -1i32))
            };
            match make() {
                Ok(id) => drop(UP.lock().unwrap().insert(id, n.key.clone())),
                Err(e) => eprintln!("agentbook: no notification: {e}"),
            }
        });
    }

    pub fn clear(keys: Option<Vec<String>>) {
        drop(close(keys));
    }
    pub fn end() {
        if let Some(t) = close(None) {
            let _ = t.join();
        }
    }
    fn close(keys: Option<Vec<String>>) -> Option<std::thread::JoinHandle<()>> {
        let gone: Vec<u32> = {
            let mut up = UP.lock().unwrap();
            let ids: Vec<u32> = up.iter().filter(|(_, k)| keys.as_ref().is_none_or(|all| all.contains(k))).map(|(id, _)| *id).collect();
            ids.iter().for_each(|id| drop(up.remove(id)));
            ids
        };
        if gone.is_empty() {
            return None;
        }
        Some(std::thread::spawn(move || {
            let Ok(p) = proxy() else { return };
            for id in gone {
                let _ = p.call::<_, _, ()>("CloseNotification", &id);
            }
        }))
    }
}

// Only for looking at the app on the Mac it's written on.
#[cfg(target_os = "macos")]
mod os {
    use super::*;
    pub fn show(m: &Arc<Model>, n: &Note) {
        eprintln!("agentbook: {} ({})", n.title(), n.about());
        let _ = (m, pressed as fn(&Arc<Model>, &str, Option<usize>));
    }
    pub fn clear(_: Option<Vec<String>>) {}
    pub fn end() {}
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::hub::{Question, Reply};

    #[test]
    fn writes_a_toast() {
        let q = Question { id: "q".into(), options: vec![Reply { value: "y".into(), label: "Yes & no".into() }] };
        let n = Note { title: Some("a < b".into()), body: Some("\"c\"\u{7}".into()), question: Some(q), ..Default::default() };
        assert_eq!(os::xml(&n), r#"<toast><visual><binding template="ToastGeneric"><text>a &lt; b</text><text>&quot;c&quot;</text></binding></visual><actions><action content="Yes &amp; no" arguments="0"/></actions></toast>"#);
    }
}
