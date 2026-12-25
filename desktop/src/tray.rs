//! The tray: your theme's icon, with a dot when something waits on you, and the menu.

use std::sync::{Arc, Mutex};
use tauri::menu::{CheckMenuItem, ContextMenu, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{WebviewWindow, Wry};
use tauri_plugin_autostart::ManagerExt;

use crate::agentbook::State;
use crate::hub::Note;
use crate::model::{here, name, Model, Now};
use crate::saved::{Choice, Server};
use crate::{icons, page, update};

const ID: &str = "agentbook";

/// A menu before it's one of the system's: made again after each change, and put up only when another.
#[derive(Clone, Debug, PartialEq)]
pub enum Item {
    Line,
    /// Only says something.
    Says(String),
    Act(String, String),
    Check(String, String, bool),
    Sub(String, Vec<Item>),
}
fn act(id: impl Into<String>, name: impl Into<String>) -> Item {
    Item::Act(id.into(), name.into())
}

/// What the menu needs beside `Now`.
pub struct With<'a> {
    pub server: Option<&'a Server>,
    pub choices: &'a [Choice],
    pub carries: Option<String>,
    pub login: bool,
    pub update: Option<Option<String>>,
    /// Which Linux agentbook runs in, and the others there are.
    pub linux: Option<(String, Vec<String>)>,
}

pub fn items(now: &Now, x: &With) -> Vec<Item> {
    let mut all = Vec::new();
    all.extend(now.waiting.iter().take(12).map(note));
    if now.waiting.len() > 12 {
        all.push(act("open", format!("{} more", now.waiting.len() - 12)));
    }
    if !all.is_empty() {
        all.push(Item::Line);
    }
    let mut away = None;
    if let Some(s) = x.server {
        let name = name(x.choices, s);
        if now.signed_out {
            all.push(act("again", format!("Sign in to {name}")));
        } else if now.missed > 1 {
            away = Some(match now.state.says().filter(|_| here(x.choices, s) && now.runs.is_none()) {
                Some(says) => says,
                None => format!("Can't reach {name}."),
            });
            all.extend(away.clone().map(Item::Says));
        }
    }
    all.push(act("open", "Open agentbook"));
    all.push(Item::Line);
    if let Some(says) = now.state.says().filter(|s| Some(s) != away.as_ref()) {
        all.push(Item::Says(cut(&says, 80)));
    }
    all.push(Item::Sub("Server".into(), servers(x.server, x.choices)));
    all.push(Item::Sub("This PC".into(), this_pc(now, x)));
    all.push(Item::Line);
    all.push(Item::Check("login".into(), "Open at login".into(), x.login));
    match &x.update {
        Some(Some(v)) => all.push(act("update", format!("Update to {v}"))),
        Some(None) => all.push(act("update", "Check for updates")),
        None => {}
    }
    all.push(Item::Line);
    all.push(act("quit", "Quit"));
    all
}
fn note(n: &Note) -> Item {
    let (open, title) = (format!("note/{}", n.key), cut(n.title(), 60));
    if n.options().is_empty() {
        return act(open, title);
    }
    let mut all = Vec::new();
    if !n.about().is_empty() {
        all.push(Item::Says(cut(&n.about(), 60)));
    }
    all.extend([act(open, "Open"), Item::Line]);
    // The key last: a value is an agent's, and has anything in it.
    all.extend(n.options().iter().enumerate().map(|(i, o)| act(format!("answer/{i}/{}", n.key), cut(&o.label, 60))));
    Item::Sub(title, all)
}
/// Your machines with a page, the one in use checked.
pub fn servers(server: Option<&Server>, choices: &[Choice]) -> Vec<Item> {
    let mut all: Vec<Item> = choices
        .iter()
        .map(|c| {
            let used = server.is_some_and(|s| c.added.as_ref().is_some_and(|a| a.id == s.id));
            let name = if c.note.is_empty() { c.name.clone() } else { format!("{} ({})", c.name, c.note) };
            Item::Check(format!("server/{}", c.page), name, used)
        })
        .collect();
    if all.is_empty() {
        all.push(Item::Says("No servers yet".into()));
    }
    if let Some(s) = server {
        all.extend([Item::Line, act("signout", format!("Sign out of {}", name(choices, s)))]);
    }
    all
}
fn this_pc(now: &Now, x: &With) -> Vec<Item> {
    let mut all = Vec::new();
    if let Some(v) = now.runs.as_ref().map(|h| h.version.clone()).or_else(|| x.carries.clone()) {
        all.push(Item::Says(format!("agentbook {v}")));
    }
    let on = now.runs.is_some();
    match now.state {
        State::Starting => {}
        _ if on => all.extend([act("restart", "Restart"), act("off", "Turn off")]),
        State::Stopped | State::Off | State::Trouble(_) => all.push(act("start", "Turn on")),
        _ => {}
    }
    all.push(act("log", "Show log"));
    if let Some((used, others)) = x.linux.as_ref().filter(|(_, o)| !o.is_empty()) {
        let mut names: Vec<&String> = others.iter().chain([used]).collect();
        names.sort();
        all.extend([Item::Line, Item::Sub("Linux".into(), names.into_iter().map(|n| Item::Check(format!("linux/use/{n}"), n.clone(), n == used)).collect())]);
    }
    all
}
/// A menu is as wide as its longest line.
fn cut(s: &str, most: usize) -> String {
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if s.chars().count() <= most {
        return s;
    }
    s.chars().take(most - 1).collect::<String>().trim_end().to_string() + "…"
}

/// As a test reads it: one item a line, a submenu's under its name.
pub fn lines(items: &[Item], indent: &str) -> Vec<String> {
    items
        .iter()
        .flat_map(|i| match i {
            Item::Line => vec![format!("{indent}---")],
            Item::Says(s) => vec![format!("{indent}- {s}")],
            Item::Act(_, n) => vec![format!("{indent}{n}")],
            Item::Check(_, n, on) => vec![format!("{indent}{}{n}", if *on { "* " } else { "" })],
            Item::Sub(n, all) => [vec![format!("{indent}{n}")], lines(all, &format!("{indent}  "))].concat(),
        })
        .collect()
}

// MARK: The system's

fn made(m: &Model, items: &[Item]) -> tauri::Result<Vec<Box<dyn IsMenuItem<Wry>>>> {
    // An & in a name would underline the letter after.
    let plain = |s: &str| s.replace('&', "&&");
    items
        .iter()
        .map(|i| -> tauri::Result<Box<dyn IsMenuItem<Wry>>> {
            Ok(match i {
                Item::Line => Box::new(PredefinedMenuItem::separator(&m.app)?),
                Item::Says(s) => Box::new(MenuItem::new(&m.app, plain(s), false, None::<&str>)?),
                Item::Act(id, n) => Box::new(MenuItem::with_id(&m.app, id, plain(n), true, None::<&str>)?),
                Item::Check(id, n, on) => Box::new(CheckMenuItem::with_id(&m.app, id, plain(n), true, *on, None::<&str>)?),
                Item::Sub(n, all) => {
                    let all = made(m, all)?;
                    Box::new(Submenu::with_items(&m.app, plain(n), true, &all.iter().map(|i| i.as_ref()).collect::<Vec<_>>())?)
                }
            })
        })
        .collect()
}
fn menu(m: &Model, items: &[Item]) -> tauri::Result<Menu<Wry>> {
    let all = made(m, items)?;
    Menu::with_items(&m.app, &all.iter().map(|i| i.as_ref()).collect::<Vec<_>>())
}

pub fn now(m: &Model) -> Vec<Item> {
    let (server, choices, saved) = (m.server(), m.choices(), m.saved());
    #[cfg(windows)]
    let linux = saved.linux.map(|used| {
        let others = crate::wsl::all().into_iter().map(|l| l.name).filter(|n| *n != used).collect();
        (used, others)
    });
    #[cfg(not(windows))]
    let linux = {
        let _ = saved;
        None
    };
    let x = With { server: server.as_ref(), choices: &choices, carries: m.carries(), login: m.app.autolaunch().is_enabled().unwrap_or(false), update: update::found(), linux };
    items(&m.now(), &x)
}

pub fn make(m: &Arc<Model>) -> tauri::Result<()> {
    let clicked = m.clone();
    TrayIconBuilder::with_id(ID)
        .icon(icons::tray(&m.theme(), false))
        .tooltip("agentbook")
        .menu(&menu(m, &now(m))?)
        // As a tray icon does on Windows: a click opens the app, the other button the menu.
        .show_menu_on_left_click(!cfg!(windows))
        .on_tray_icon_event(move |_, e| {
            if let (true, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) = (cfg!(windows), e) {
                page::open(&clicked);
            }
        })
        .build(&m.app)?;
    Ok(())
}

/// The icon and the menu, as things are now.
pub fn update(m: &Arc<Model>) {
    static SHOWN: Mutex<Option<(Vec<Item>, String, i64)>> = Mutex::new(None);
    let Some(tray) = m.app.tray_by_id(ID) else { return };
    let (items, theme, badge) = (now(m), m.theme(), m.now().badge);
    let next = Some((items, theme, badge));
    let mut shown = SHOWN.lock().unwrap();
    if *shown == next {
        return;
    }
    let was = std::mem::replace(&mut *shown, next.clone());
    drop(shown);
    let (items, theme, badge) = next.unwrap();
    if was.as_ref().map(|w| &w.0) != Some(&items) {
        if let Ok(menu) = menu(m, &items) {
            let _ = tray.set_menu(Some(menu));
        }
    }
    if was.as_ref().map(|w| (&w.1, w.2)) != Some((&theme, badge)) {
        let _ = tray.set_icon(Some(icons::tray(&theme, badge > 0)));
        let _ = tray.set_tooltip(Some(if badge > 0 { format!("agentbook ({badge})") } else { "agentbook".into() }));
        if let Some(w) = page::window(m) {
            #[cfg(windows)]
            let _ = w.set_overlay_icon(icons::count(badge));
            #[cfg(not(windows))]
            let _ = w.set_badge_count((badge > 0).then_some(badge));
        }
    }
}

/// Server, where the page's button for it was pressed.
pub fn pop_up_servers(m: &Arc<Model>, w: &WebviewWindow) -> Result<(), String> {
    let menu = menu(m, &servers(m.server().as_ref(), &m.choices())).map_err(|e| e.to_string())?;
    let w = w.as_ref().window();
    // Once the page has its answer: a menu keeps the window until it closes.
    m.app.run_on_main_thread(move || drop(menu.popup(w))).map_err(|e| e.to_string())
}

/// Whether there's a tray for the icon to be in. GNOME has none, but for an extension that Ubuntu brings and others
/// don't.
pub fn shows(m: &Model) -> bool {
    if m.app.tray_by_id(ID).is_none() {
        return false;
    }
    #[cfg(target_os = "linux")]
    {
        let there = || -> zbus::Result<bool> {
            let bus = zbus::blocking::Connection::session()?;
            let a = bus.call_method(Some("org.freedesktop.DBus"), "/org/freedesktop/DBus", Some("org.freedesktop.DBus"), "NameHasOwner", &"org.kde.StatusNotifierWatcher")?;
            a.body().deserialize()
        };
        there().unwrap_or(false)
    }
    #[cfg(not(target_os = "linux"))]
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agentbook::Health;
    use crate::hub::{Question, Reply};

    #[test]
    fn says_what_waits_and_what_runs() {
        let s = Server { id: "s".into(), name: "studio".into(), url: "https://studio.example".into(), ..Default::default() };
        let choices = [
            Choice { name: "studio".into(), page: "https://studio.example".into(), added: Some(s.clone()), note: "Primary".into(), ..Default::default() },
            Choice { name: "pc".into(), page: "http://localhost:4310".into(), here: true, note: "This PC".into(), ..Default::default() },
        ];
        let q = Question { id: "q".into(), options: vec![Reply { value: "yes".into(), label: "Merge".into() }, Reply { value: "no".into(), label: "Not yet".into() }] };
        let now = Now {
            state: State::Running,
            runs: Some(Health { version: "0.8.1".into(), ..Default::default() }),
            waiting: vec![
                Note { key: "q".into(), title: Some("Merge the app?".into()), subtitle: Some("Claude conure 4".into()), question: Some(q), ..Default::default() },
                Note { key: "n".into(), title: Some("Opened   PR #1290\nwith a very long name that goes on and on past the edge of any menu".into()), ..Default::default() },
            ],
            ..Default::default()
        };
        let x = With { server: Some(&s), choices: &choices, carries: None, login: true, update: Some(None), linux: Some(("Ubuntu".into(), vec!["Debian".into()])) };
        let all = lines(&items(&now, &x), "").join("\n");
        assert_eq!(
            all,
            "Merge the app?\n  - Claude conure 4\n  Open\n  ---\n  Merge\n  Not yet\nOpened PR #1290 with a very long name that goes on and on p…\n---\nOpen agentbook\n---\nServer\n  * studio (Primary)\n  pc (This PC)\n  ---\n  Sign out of studio\nThis PC\n  - agentbook 0.8.1\n  Restart\n  Turn off\n  Show log\n  ---\n  Linux\n    Debian\n    * Ubuntu\n---\n* Open at login\nCheck for updates\n---\nQuit"
        );
        // Out of reach, with agentbook here off.
        let now = Now { state: State::Off, missed: 2, ..Default::default() };
        let x = With { server: Some(&s), choices: &choices, carries: Some("0.8.2".into()), login: false, update: None, linux: None };
        let all = lines(&items(&now, &x), "").join("\n");
        assert!(all.starts_with("- Can't reach studio.\nOpen agentbook\n---\nServer\n"), "{all}");
        assert!(all.contains("This PC\n  - agentbook 0.8.2\n  Turn on\n  Show log\n---\nOpen at login\n---\nQuit"), "{all}");
    }
}
