//! For a test, which can't read a tray: with AGENTBOOK_APP_LOOK naming a folder, how the app is goes into state.json
//! there twice a second, an item of the menu or of a screen named in the file `do` there is pressed, and what's in the
//! file `js` is run in the page on screen: its value goes into said.json.

use serde_json::json;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use crate::model::Model;
use crate::{page, tray};

pub fn start(m: &Arc<Model>) {
    let Some(dir) = std::env::var_os("AGENTBOOK_APP_LOOK").map(PathBuf::from) else { return };
    let _ = std::fs::create_dir_all(&dir);
    let m = m.clone();
    std::thread::spawn(move || loop {
        let now = m.now();
        let says = json!({
            "state": format!("{:?}", now.state),
            "runs": now.runs.map(|h| json!({ "version": h.version, "page": h.page })),
            "screen": now.screen,
            "window": page::look(&m),
            "menu": tray::lines(&tray::now(&m), ""),
            "tray": tray::shows(&m),
            "badge": now.badge,
            "waiting": now.waiting.iter().map(|n| json!({ "key": n.key, "title": n.title(), "options": n.options().iter().map(|o| &o.label).collect::<Vec<_>>() })).collect::<Vec<_>>(),
            "opened": now.opened,
            "missed": now.missed,
        });
        let (file, next) = (dir.join("state.json"), dir.join(".state.json"));
        if std::fs::write(&next, serde_json::to_vec_pretty(&says).unwrap_or_default()).is_ok() {
            let _ = std::fs::rename(next, file);
        }
        if let Ok(what) = std::fs::read_to_string(dir.join("do")) {
            let _ = std::fs::remove_file(dir.join("do"));
            crate::act(&m, what.trim());
        }
        if let (Ok(code), Some(w)) = (std::fs::read_to_string(dir.join("js")), page::window(&m)) {
            let _ = std::fs::remove_file(dir.join("js"));
            let (file, next) = (dir.join("said.json"), dir.join(".said.json"));
            let _ = w.eval_with_callback(code, move |v| {
                let _ = std::fs::write(&next, v).and_then(|_| std::fs::rename(&next, &file));
            });
        }
        std::thread::sleep(Duration::from_millis(500));
    });
}
