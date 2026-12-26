//! A new version of the app, which brings its agentbook too: from the releases on GitHub (latest.json), checked against
//! the key the app was built with (AGENTBOOK_UPDATE_KEY). One built without a key doesn't look.

use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::model::Model;

const KEY: Option<&str> = option_env!("AGENTBOOK_UPDATE_KEY");
const LATEST: &str = "https://github.com/herval/agentbook/releases/latest/download/latest.json";
static FOUND: Mutex<Option<Update>> = Mutex::new(None);

fn key() -> Option<&'static str> {
    KEY.filter(|k| !k.is_empty())
}
/// For the menu: none when this app doesn't look, else the version that's out, if any is.
pub fn found() -> Option<Option<String>> {
    key().map(|_| FOUND.lock().unwrap().as_ref().map(|u| u.version.clone()))
}

async fn look(m: &Arc<Model>) -> Result<Option<Update>, String> {
    let Some(key) = key() else { return Ok(None) };
    let at = LATEST.parse().map_err(|_| "No address.")?;
    let look = || m.app.updater_builder().pubkey(key).endpoints(vec![at])?.build();
    look().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())
}

/// Now and then, for the menu to say one is out.
pub async fn watch(m: Arc<Model>) {
    if key().is_none() {
        return;
    }
    loop {
        if let Ok(u) = look(&m).await {
            *FOUND.lock().unwrap() = u;
            m.changed();
        }
        tokio::time::sleep(Duration::from_secs(6 * 3600)).await;
    }
}

/// From the menu: the one that's out, put in and started, or a look for one.
pub async fn press(m: &Arc<Model>) {
    let there = FOUND.lock().unwrap().take();
    if let Some(u) = there {
        m.changed();
        return match u.download_and_install(|_, _| {}, || {}).await {
            Ok(()) => m.app.restart(),
            Err(e) => crate::alert(m, &format!("Couldn't update to {}: {e}", u.version)),
        };
    }
    match look(m).await {
        Ok(Some(u)) => {
            *FOUND.lock().unwrap() = Some(u);
            m.changed();
        }
        Ok(None) => crate::alert(m, &format!("agentbook {} is the newest.", m.app.package_info().version)),
        Err(e) => crate::alert(m, &format!("Couldn't look for updates: {e}")),
    }
}
