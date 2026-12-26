//! agentbook for Windows and Linux: agentbook's page in a window, what waits on you in the tray, and agentbook itself,
//! which the app carries, puts in place and keeps running (docs/desktop.md). On Windows that's inside WSL 2.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agentbook;
mod hub;
mod icons;
mod keys;
mod look;
mod model;
mod notify;
mod page;
mod place;
mod saved;
mod signin;
mod tray;
mod update;
mod verify;
mod when;
#[cfg(windows)]
mod wsl;

use std::sync::Arc;
use tauri::{AppHandle, Manager, RunEvent};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

use model::Model;

/// The app's name to Windows and to the desktop (identifier in tauri.conf.json).
#[cfg(windows)]
pub const APP: &str = "com.useagentbook.desktop";

fn main() {
    before();
    let app = tauri::Builder::default()
        // First of all: a second one only brings the first one's window up.
        .plugin(tauri_plugin_single_instance::init(|app: &AppHandle, _, _| {
            if let Some(m) = app.try_state::<Arc<Model>>() {
                page::open(m.inner());
            }
        }))
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::Builder::new().app_name("agentbook").arg("--hidden").build())
        .invoke_handler(tauri::generate_handler![page::shell, page::screen, page::press])
        .on_menu_event(|app, e| {
            if let Some(m) = app.try_state::<Arc<Model>>() {
                act(m.inner(), e.id().as_ref());
            }
        })
        .setup(|app| {
            let m = Model::new(app.handle().clone(), app.path().app_data_dir()?);
            app.manage(m.clone());
            notify::start();
            page::make(&m, std::env::args().any(|a| a == "--hidden"))?;
            if let Err(e) = tray::make(&m) {
                eprintln!("agentbook: no tray: {e}");
            }
            m.changed();
            m.spawn(m.clone().launch());
            m.spawn(m.clone().watch());
            m.spawn(m.clone().keep_an_eye());
            m.spawn(update::watch(m.clone()));
            look::start(&m);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("agentbook couldn't start");
    app.run(|app, e| match e {
        // The last window closing isn't the end: the tray is.
        RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
        RunEvent::Exit => {
            if let Some(m) = app.try_state::<Arc<Model>>() {
                if let Some(w) = page::window(m.inner()) {
                    page::remember(m.inner(), &w);
                }
            }
            notify::end();
        }
        _ => {}
    });
}

fn before() {
    #[cfg(windows)]
    unsafe {
        // Notifications and the taskbar know the app by the name its shortcut has.
        let _ = windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID(&windows::core::HSTRING::from(APP));
    }
    // Its icon in the tray, by name.
    #[cfg(target_os = "linux")]
    webkit2gtk::glib::set_application_name("agentbook");
    // WebKitGTK shows an empty window on NVIDIA's own driver unless told to draw another way.
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() && std::path::Path::new("/proc/driver/nvidia/version").exists() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
}

/// What a button, a menu item or a notification does, by its id.
pub fn act(m: &Arc<Model>, id: &str) {
    let (what, rest) = id.split_once('/').unwrap_or((id, ""));
    let (me, rest) = (m.clone(), rest.to_string());
    match what {
        "open" => page::open(m),
        "note" => m.open_note(&rest),
        "answer" => m.spawn(async move {
            let Some((i, key)) = rest.split_once('/') else { return };
            let value = me.now().waiting.iter().find(|n| n.key == key).and_then(|n| n.options().get(i.parse::<usize>().ok()?).map(|o| o.value.clone()));
            let done = match value {
                Some(v) => me.answer(key, &v).await,
                None => Err("That question is closed.".into()),
            };
            if let Err(why) = done {
                alert(&me, &format!("Not sent: {why}"));
            }
        }),
        "server" => m.spawn(async move { me.pick(&rest).await }),
        "signin" => m.spawn(async move { me.sign_in_here().await }),
        "reopen" => m.reopen(),
        "cancel" => m.cancel(),
        // The server in use, once more: its sign-in, or only its answer.
        "again" => m.spawn(async move {
            if let (true, Some(s)) = (me.now().signed_out, me.server()) {
                if let Err(why) = me.sign_in(&s).await {
                    alert(&me, &why);
                }
            }
            me.set(|n| (n.missed, n.refused) = (0, None));
            me.changed();
            me.look().await;
        }),
        "signout" => {
            let Some(s) = m.server() else { return };
            let name = model::name(&m.choices(), &s);
            let ask = m.app.dialog().message(format!("Sign out of {name}?")).title("agentbook").buttons(MessageDialogButtons::OkCancelCustom("Sign out".into(), "Cancel".into()));
            ask.show(move |yes| {
                if yes {
                    me.sign_out();
                }
            });
        }
        "start" => m.spawn(async move { me.start().await }),
        "restart" => m.spawn(async move { me.restart().await }),
        "off" => m.spawn(async move { me.turn_off().await }),
        "log" => m.spawn(async move {
            let shown = match me.log().await {
                Some(p) => place::open(&me.app, &p.to_string_lossy()),
                None => Err("agentbook hasn't run here yet.".into()),
            };
            if let Err(e) = shown {
                alert(&me, &format!("Couldn't show the log: {e}"));
            }
        }),
        #[cfg(windows)]
        "linux" => m.spawn(async move {
            match rest.strip_prefix("use/") {
                Some(name) => me.use_linux(name).await,
                None => me.linux(&rest).await,
            }
        }),
        "login" => {
            let login = m.app.autolaunch();
            let done = if login.is_enabled().unwrap_or(false) { login.disable() } else { login.enable() };
            if let Err(e) = done {
                alert(m, &format!("Couldn't change Open at login: {e}"));
            }
            m.save(|s| s.login = true);
            m.changed();
        }
        "update" => m.spawn(async move { update::press(&me).await }),
        "quit" => m.app.exit(0),
        _ => eprintln!("agentbook: nothing does {id}"),
    }
}

impl Model {
    /// The app opens at login from your first sign-in on, unless you say otherwise: nothing else starts agentbook here
    /// after a restart.
    pub fn login_once(self: &Arc<Self>) {
        if self.saved().login {
            return;
        }
        match self.app.autolaunch().enable() {
            Ok(()) => self.save(|s| s.login = true),
            Err(e) => eprintln!("agentbook: won't open at login: {e}"),
        }
        self.changed();
    }
}

/// Said in a window of the system's.
pub fn alert(m: &Arc<Model>, text: &str) {
    m.app.dialog().message(text).title("agentbook").show(|_| {});
}
