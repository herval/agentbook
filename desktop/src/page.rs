//! The app's window: one web view, with the app's own screens (ui/) or a server's page in it, and what the page asks of
//! this PC (web/lib/shell.ts in agentbook): its key's signature, a sign-in, the badge. Only that page, at the server's
//! own address, has any of this, not a frame in it (an agent's artifact) nor anything opened from it.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tauri::ipc::CapabilityBuilder;
use tauri::webview::cookie::{time::Duration as CookieTime, Cookie, SameSite};
use tauri::webview::DownloadEvent;
use tauri::{Emitter, Manager, State, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_opener::OpenerExt;
use url::Url;

use crate::hub::AGENT;
use crate::keys::{random, Site};
use crate::model::{Model, Screen, View};
use crate::saved::{self, Server, Window};
use crate::{icons, tray};

const MAIN: &str = "main";
/// How the page's address says which key is this PC's. The script keeps that for the page's next loads.
const KEY: &str = "agentbook-app";
/// Known to the window's own script alone, which the page's frames don't have: `shell` answers nobody else.
static PASS: LazyLock<String> = LazyLock::new(random);

/// What the page finds as `window.agentbookShell` before any of its code runs. And the keys that a browser has and
/// WebKitGTK leaves to the app.
fn script() -> String {
    let platform = if cfg!(windows) { "windows" } else { "linux" };
    format!(
        r#"(() => {{
  if (!/^https?:$/.test(location.protocol) || location.hostname === "tauri.localhost" || window !== window.top) return;
  const tauri = window.__TAURI_INTERNALS__;
  const ask = (t, body) => (tauri || window.__TAURI_INTERNALS__).invoke("shell", {{ pass: {pass}, t, body: JSON.stringify(body || {{}}) }});
  let key = null;
  try {{
    const here = new URL(location.href);
    key = here.searchParams.get("{KEY}");
    if (key) {{
      sessionStorage.setItem("{KEY}", key);
      here.searchParams.delete("{KEY}");
      history.replaceState(history.state, "", here);
    }}
    key ||= sessionStorage.getItem("{KEY}");
  }} catch {{}}
  if (key) {{
    Object.defineProperty(window, "agentbookShell", {{ value: Object.freeze({{ v: 1, platform: "{platform}", key,
      request: (t, body) => ask(t, body).then((s) => JSON.parse(s), (e) => {{ throw new Error(typeof e === "string" ? e : (e && e.message) || "The app didn't answer."); }}) }}) }});
  }}
  if ({keys}) addEventListener("keydown", (e) => {{
    const go = e.altKey && !e.ctrlKey ? {{ ArrowLeft: () => history.back(), ArrowRight: () => history.forward() }}[e.key]
      : e.key === "F5" || (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === "r") ? () => location.reload()
      : e.ctrlKey && !e.altKey && {{ "+": 1, "=": 1, "-": -1, 0: 0 }}[e.key] !== undefined ? () => void ask("zoom", {{ by: {{ "+": 1, "=": 1, "-": -1, 0: 0 }}[e.key] }}) : null;
    if (!go || e.defaultPrevented) return;
    e.preventDefault();
    go();
  }});
}})();"#,
        pass = Value::from(PASS.as_str()),
        keys = cfg!(target_os = "linux"),
    )
}

pub fn window(m: &Model) -> Option<WebviewWindow> {
    m.app.get_webview_window(MAIN)
}

/// The window, made once: closing it hides it, as the app goes on in the tray.
pub fn make(m: &Arc<Model>, hidden: bool) -> tauri::Result<()> {
    let saved = m.saved();
    for s in &saved.servers {
        allow(m, s);
    }
    let at = saved.window.unwrap_or_default();
    let (nav, down, moved) = (m.clone(), m.clone(), m.clone());
    let mut b = WebviewWindowBuilder::new(&m.app, MAIN, WebviewUrl::App("index.html".into()))
        .title("agentbook")
        .inner_size(if at.w > 0 { at.w as f64 } else { 1240.0 }, if at.h > 0 { at.h as f64 } else { 820.0 })
        .min_inner_size(400.0, 480.0)
        .maximized(at.max)
        .visible(false)
        .initialization_script(script())
        // Files dropped on the page are the page's.
        .disable_drag_drop_handler()
        .zoom_hotkeys_enabled(cfg!(windows))
        .on_document_title_changed(|w, title| drop(w.set_title(if title.is_empty() { "agentbook" } else { &title })))
        .on_navigation(move |url| may_go(&nav, url))
        .on_download(move |_, e| download(&down, e));
    // On Windows native.rs has this, as Tauri doesn't say whether you clicked. WebKitGTK asks only when you did.
    #[cfg(not(windows))]
    {
        let new = m.clone();
        b = b.on_new_window(move |url, _| {
            opens(&new, &url);
            tauri::webview::NewWindowResponse::Deny
        });
    }
    // The first time, no larger than the screen.
    b = if at.w > 0 && on_a_screen(m, &at) { b.position(at.x as f64, at.y as f64) } else { b.center().prevent_overflow() };
    let w = b.icon(icons::window(&m.theme()))?.build()?;
    native::set_up(m, &w)?;
    if let Some(z) = saved.zoom {
        let _ = w.set_zoom(z);
    }
    let kept = w.clone();
    w.on_window_event(move |e| match e {
        WindowEvent::CloseRequested { api, .. } => {
            remember(&moved, &kept);
            if tray::shows(&moved) {
                api.prevent_close();
                let _ = kept.hide();
            } else {
                // Nothing would bring the window back, nor end the app.
                moved.app.exit(0);
            }
        }
        WindowEvent::Focused(true) => {
            let m = moved.clone();
            moved.spawn(async move { m.look().await });
        }
        _ => {}
    });
    if !hidden {
        let _ = w.show();
    }
    Ok(())
}

/// Where you left the window is still on a screen: one of them may be unplugged.
fn on_a_screen(m: &Model, at: &Window) -> bool {
    m.app.available_monitors().unwrap_or_default().iter().any(|s| {
        let (p, z, f) = (s.position(), s.size(), s.scale_factor());
        let (x, y) = (at.x as f64 * f + 60.0, at.y as f64 * f + 10.0);
        x >= p.x as f64 && y >= p.y as f64 && x < p.x as f64 + z.width as f64 && y < p.y as f64 + z.height as f64
    })
}
pub fn remember(m: &Model, w: &WebviewWindow) {
    if w.is_minimized().unwrap_or(false) || !w.is_visible().unwrap_or(false) {
        return;
    }
    let max = w.is_maximized().unwrap_or(false);
    let f = w.scale_factor().unwrap_or(1.0);
    let (Ok(p), Ok(z)) = (w.outer_position(), w.inner_size()) else { return };
    let (p, z) = (p.to_logical::<i32>(f), z.to_logical::<u32>(f));
    m.save(|s| {
        s.window = Some(match s.window {
            // As it was before it filled the screen.
            Some(was) if max => Window { max, ..was },
            _ => Window { x: p.x, y: p.y, w: z.width, h: z.height, max },
        })
    });
}

/// In front of you.
pub fn open(m: &Arc<Model>) {
    if let Some(w) = window(m) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn say(m: &Arc<Model>, s: &Screen) {
    let _ = m.app.emit_to(MAIN, "screen", s);
}

/// Your theme's icon on the window.
pub fn dress(m: &Arc<Model>) {
    if let Some(w) = window(m) {
        let _ = w.set_icon(icons::window(&m.theme()));
    }
}

// MARK: Which is on it

/// The server's page once the server answers, and the app's own screen before that, or while you sign in.
pub fn follow(m: &Arc<Model>) {
    let now = m.now();
    let want = match m.server() {
        Some(s) if now.adding.is_none() && (now.met || matches!(&now.view, View::Page(p) if p.id == s.id)) => View::Page(s),
        _ => View::Screen,
    };
    let same = match (&now.view, &want) {
        (View::Page(a), View::Page(b)) => a.id == b.id && a.url == b.url,
        (a, b) => a == b,
    };
    if same || !m.set(|n| std::mem::replace(&mut n.view, want.clone()) == now.view) {
        return;
    }
    match want {
        View::Screen => {
            let _ = window(m).map(|w| w.navigate(own()));
        }
        View::Page(s) => load(m, s, None),
    }
}
/// The page didn't load: the app's own screen says so, until the server answers again.
pub fn lost(m: &Arc<Model>) {
    m.set(|n| (n.met, n.missed, n.view) = (false, 2, View::Screen));
    let _ = window(m).map(|w| w.navigate(own()));
    m.changed();
}

fn own() -> Url {
    Url::parse(if cfg!(windows) { "http://tauri.localhost/" } else { "tauri://localhost/" }).unwrap()
}
fn is_own(url: &Url) -> bool {
    url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost") || url.as_str() == "about:blank"
}
/// The server whose page the window shows.
fn shown(m: &Model) -> Option<Server> {
    match m.now().view {
        View::Page(s) => Some(s),
        View::Screen => None,
    }
}
/// The page itself, and nothing else the server has: its files, say, open in the browser.
fn is_page(m: &Model, url: &Url) -> bool {
    url.path() == "/" && shown(m).and_then(|s| s.site()).is_some_and(|s| Site::of(url) == Some(s))
}

fn load(m: &Arc<Model>, s: Server, hash: Option<String>) {
    allow(m, &s);
    let m = m.clone();
    // Cookies aren't to be waited for on the window's own thread.
    m.clone().spawn(async move {
        session(&m, &s).await;
        let (Some(w), Ok(mut url)) = (window(&m), Url::parse(&s.url)) else { return };
        url.query_pairs_mut().append_pair(KEY, &s.key);
        url.set_fragment(hash.as_deref());
        let _ = w.navigate(url);
    });
}
/// The page at `hash`, its address after the #.
pub fn go(m: &Arc<Model>, hash: &str) {
    open(m);
    if let (Some(_), Some(w)) = (shown(m), window(m)) {
        let _ = w.eval(format!("location.hash = {}", Value::from(hash)));
    }
}

/// `server`'s page may call `shell`.
fn allow(m: &Model, server: &Server) {
    static DONE: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let Some(site) = server.site() else { return };
    let mut done = DONE.lock().unwrap();
    if done.contains(&site.origin) {
        return;
    }
    let c = CapabilityBuilder::new(format!("page-{}", done.len())).local(false).remote(format!("{}/*", site.origin)).window(MAIN).permission("allow-shell");
    match m.app.add_capability(c) {
        Ok(()) => done.push(site.origin),
        Err(e) => eprintln!("agentbook: {e}"),
    }
}

/// The server's sign-in, as the cookie the page would have.
pub async fn session(m: &Model, s: &Server) {
    let (Some(w), Some(site)) = (window(m), s.site()) else { return };
    let mut c = Cookie::build(("agentbook_session", s.token())).domain(site.host).path("/").http_only(true).same_site(SameSite::Lax).secure(site.origin.starts_with("https:"));
    if let Some(left) = crate::when::read(&s.expires).and_then(|t| t.duration_since(std::time::SystemTime::now()).ok()) {
        c = c.max_age(CookieTime::seconds(left.as_secs() as i64));
    }
    if let Err(e) = w.set_cookie(c.build()) {
        eprintln!("agentbook: no sign-in for the page: {e}");
    }
}
/// Nothing of a server's page stays once you sign out of it.
pub fn forget(m: &Arc<Model>) {
    if let Some(w) = window(m) {
        let _ = w.navigate(own());
        let _ = w.clear_all_browsing_data();
    }
    m.set(|n| n.view = View::Screen);
}

/// Loading the page again would lose something: words you're writing, say (agentbookBusy in web/main.tsx).
pub async fn busy(m: &Model) -> bool {
    let (Some(_), Some(w)) = (shown(m), window(m)) else { return false };
    let (tell, said) = tokio::sync::oneshot::channel();
    let tell = Mutex::new(Some(tell));
    let asked = w.eval_with_callback("!!(window.agentbookBusy && window.agentbookBusy())", move |v| {
        if let Some(t) = tell.lock().unwrap().take() {
            let _ = t.send(v == "true");
        }
    });
    asked.is_ok() && tokio::time::timeout(Duration::from_secs(3), said).await.is_ok_and(|v| v == Ok(true))
}

// MARK: Leaving it

/// Whether the window goes to an address. The browser opens what isn't the page.
fn may_go(m: &Arc<Model>, url: &Url) -> bool {
    if is_own(url) || is_page(m, url) {
        return true;
    }
    // On Linux this asks for the page's frames too, and doesn't say which it is: native.rs stops what's the window's own.
    if cfg!(target_os = "linux") {
        return true;
    }
    elsewhere(m, url);
    false
}
/// A link that wants a window of its own: the page's is this one.
fn opens(m: &Arc<Model>, url: &Url) {
    if is_page(m, url) {
        return go(m, url.fragment().unwrap_or("/"));
    }
    elsewhere(m, url);
}
/// What an address may open outside the app: web pages and mail, and a few apps by name. A frame in the page runs code
/// from anywhere, and Windows has addresses that run programs.
fn elsewhere(m: &Arc<Model>, url: &Url) {
    const APPS: [&str; 16] = ["http", "https", "mailto", "tel", "vscode", "vscode-insiders", "cursor", "zed", "slack", "zoommtg", "msteams", "linear", "notion", "figma", "obsidian", "discord"];
    if APPS.contains(&url.scheme()) {
        browse(m, url.as_str());
    }
}
pub fn browse(m: &Arc<Model>, url: &str) {
    m.set(|n| n.opened = Some(url.into()));
    // A test opens the address itself.
    if std::env::var("AGENTBOOK_APP_BROWSER").is_ok_and(|b| b == "0") {
        return;
    }
    if let Err(e) = crate::place::open(&m.app, url) {
        crate::alert(m, &format!("Couldn't open the browser: {e}"));
    }
}

/// A file from a thread: into Downloads, then shown there.
fn download(m: &Arc<Model>, e: DownloadEvent<'_>) -> bool {
    static GOING: LazyLock<Mutex<HashMap<String, PathBuf>>> = LazyLock::new(Mutex::default);
    match e {
        DownloadEvent::Requested { url, destination } => {
            let Ok(dir) = m.app.path().download_dir() else { return false };
            let name = destination.file_name().map(|n| n.to_string_lossy().into_owned()).filter(|n| !n.is_empty()).unwrap_or_else(|| "file".into());
            *destination = free(&dir, &name);
            GOING.lock().unwrap().insert(url.to_string(), destination.clone());
        }
        DownloadEvent::Finished { url, path, success } => {
            let to = GOING.lock().unwrap().remove(url.as_str()).or(path);
            match to.filter(|_| success) {
                Some(p) => drop(m.app.opener().reveal_item_in_dir(p)),
                None => crate::alert(m, "The download stopped."),
            }
        }
        _ => {}
    }
    true
}
/// A name that nothing in `dir` has yet.
fn free(dir: &Path, name: &str) -> PathBuf {
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, format!(".{e}")),
        _ => (name, String::new()),
    };
    let nth = |n: u32| dir.join(if n < 2 { name.to_string() } else { format!("{stem} {n}{ext}") });
    (1..).map(nth).find(|p| !p.exists()).unwrap()
}

// MARK: What the page asks

#[tauri::command]
pub async fn shell(window: WebviewWindow, m: State<'_, Arc<Model>>, pass: String, t: String, body: String) -> Result<String, String> {
    let m = m.inner();
    let at = window.url().ok();
    let server = shown(m).filter(|_| pass == *PASS && at.is_some_and(|u| is_page(m, &u))).ok_or("Only agentbook's own page can ask that.")?;
    // The one kept now: signed in to again since the page loaded, maybe.
    let server = m.saved().servers.into_iter().find(|s| s.id == server.id).ok_or("This PC isn't signed in there any more.")?;
    let body: Value = serde_json::from_str(&body).map_err(|_| OLDER)?;
    let answer = match t.as_str() {
        "sign" => {
            let keys: Vec<String> = body["keys"].as_array().map(|l| l.iter().filter_map(|k| k.as_str().map(String::from)).collect()).unwrap_or_default();
            m.sign(&server, body["what"].as_str().unwrap_or(""), &keys, body["hours"].as_u64().unwrap_or(0)).await?
        }
        "session" => m.signs_until(&server).map(|t| json!({ "expires": crate::when::iso(t) })).unwrap_or(Value::Null),
        "forget" => {
            m.stop_signing(&server);
            json!({})
        }
        "signin" => {
            m.sign_in(&server).await?;
            json!({})
        }
        "badge" => {
            m.set(|n| n.badge = body["n"].as_i64().unwrap_or(0).max(0));
            m.changed();
            json!({})
        }
        "theme" => {
            let _ = window.set_theme(match body["theme"].as_str() {
                Some("light") => Some(Theme::Light),
                Some("dark") => Some(Theme::Dark),
                _ => None,
            });
            json!({})
        }
        "icon" => {
            m.use_theme(body["theme"].as_str().unwrap_or(""));
            json!({})
        }
        "hubs" => {
            tray::pop_up_servers(m, &window)?;
            json!({})
        }
        "notifications" => {
            crate::notify::settings(m)?;
            json!({})
        }
        // The app's own: the keys in `script`.
        "zoom" => {
            let z = m.saved().zoom.unwrap_or(1.0);
            let z = match body["by"].as_i64() {
                Some(1) => (z * 1.1).min(3.0),
                Some(-1) => (z / 1.1).max(0.5),
                _ => 1.0,
            };
            window.set_zoom(z).map_err(|e| e.to_string())?;
            m.save(|s| s.zoom = Some(z));
            json!({})
        }
        _ => return Err(OLDER.into()),
    };
    Ok(answer.to_string())
}
const OLDER: &str = "The agentbook app is older than the page: update the app.";

/// The app's own screens ask what to say.
#[tauri::command]
pub fn screen(m: State<'_, Arc<Model>>) -> Screen {
    m.now().screen
}
/// A button or a row there was pressed.
#[tauri::command]
pub fn press(m: State<'_, Arc<Model>>, id: String) {
    crate::act(m.inner(), &id);
}

/// What each system's web view has and Tauri doesn't pass on: the name the app goes by, a page that doesn't load, on
/// Windows who wants a new window, and on Linux a page that's left.
mod native {
    use super::*;

    #[cfg(windows)]
    pub fn set_up(m: &Arc<Model>, w: &WebviewWindow) -> tauri::Result<()> {
        use webview2_com::Microsoft::Web::WebView2::Win32::*;
        use webview2_com::{take_pwstr, NavigationCompletedEventHandler, NewWindowRequestedEventHandler};
        use windows::core::{Interface, BOOL, HSTRING, PWSTR};
        // A frame in the page runs code from anywhere: an artifact, a file someone made.
        let framed = |a: &ICoreWebView2NewWindowRequestedEventArgs| unsafe {
            let from: ICoreWebView2FrameInfo2 = a.cast::<ICoreWebView2NewWindowRequestedEventArgs3>()?.OriginalSourceFrameInfo()?.cast()?;
            let mut kind = COREWEBVIEW2_FRAME_KIND_UNKNOWN;
            from.FrameKind(&mut kind)?;
            windows::core::Result::Ok(kind != COREWEBVIEW2_FRAME_KIND_MAIN_FRAME)
        };
        let (m, new) = (m.clone(), m.clone());
        w.with_webview(move |v| {
            let done = || -> windows::core::Result<()> {
                unsafe {
                    let web = v.controller().CoreWebView2()?;
                    let settings: ICoreWebView2Settings2 = web.Settings()?.cast()?;
                    let mut agent = PWSTR::null();
                    settings.UserAgent(&mut agent)?;
                    settings.SetUserAgent(&HSTRING::from(format!("{} {AGENT}", take_pwstr(agent))))?;
                    let mut token = Default::default();
                    web.add_NewWindowRequested(
                        &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                            let Some(args) = args else { return Ok(()) };
                            let (mut url, mut clicked) = (PWSTR::null(), BOOL(0));
                            args.Uri(&mut url)?;
                            args.IsUserInitiated(&mut clicked)?;
                            let Ok(url) = Url::parse(&take_pwstr(url)) else { return Ok(()) };
                            // WebView2 blocks no window that nobody clicked for: a frame gets one for a web page or mail,
                            // once you click.
                            if !framed(&args).unwrap_or(true) || clicked.as_bool() && ["http", "https", "mailto"].contains(&url.scheme()) {
                                opens(&new, &url);
                            }
                            Ok(())
                        })),
                        &mut token,
                    )?;
                    web.add_NavigationCompleted(
                        &NavigationCompletedEventHandler::create(Box::new(move |_, args| {
                            let Some(args) = args else { return Ok(()) };
                            let (mut ok, mut why) = (BOOL(0), COREWEBVIEW2_WEB_ERROR_STATUS(0));
                            args.IsSuccess(&mut ok)?;
                            args.WebErrorStatus(&mut why)?;
                            if !ok.as_bool() && why != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED && shown(&m).is_some() {
                                lost(&m);
                            }
                            Ok(())
                        })),
                        &mut token,
                    )
                }
            };
            if let Err(e) = done() {
                eprintln!("agentbook: {e}");
            }
        })
    }

    #[cfg(target_os = "linux")]
    pub fn set_up(m: &Arc<Model>, w: &WebviewWindow) -> tauri::Result<()> {
        use webkit2gtk::{LoadEvent, SettingsExt, WebViewExt};
        let m = m.clone();
        w.with_webview(move |v| {
            let web = v.inner();
            if let Some(s) = WebViewExt::settings(&web) {
                let agent = s.user_agent().unwrap_or_default();
                s.set_user_agent(Some(&format!("{agent} {AGENT}")));
            }
            let left = m.clone();
            web.connect_load_changed(move |web, e| {
                if e != LoadEvent::Started {
                    return;
                }
                let Some(url) = web.uri().and_then(|u| Url::parse(&u).ok()) else { return };
                if !is_own(&url) && !is_page(&left, &url) {
                    web.stop_loading();
                    elsewhere(&left, &url);
                }
            });
            web.connect_load_failed(move |_, _, _, e| {
                // One that was stopped says so too.
                if !e.matches(webkit2gtk::NetworkError::Cancelled) && !e.matches(webkit2gtk::PolicyError::FrameLoadInterruptedByPolicyChange) && shown(&m).is_some() {
                    lost(&m);
                    return true;
                }
                false
            });
        })
    }

    // Only for looking at the app on the Mac it's written on.
    #[cfg(target_os = "macos")]
    pub fn set_up(_: &Arc<Model>, _: &WebviewWindow) -> tauri::Result<()> {
        let _ = AGENT;
        Ok(())
    }
}

/// How the window is, for a test.
pub fn look(m: &Model) -> Value {
    let w = window(m);
    json!({
        "visible": w.as_ref().and_then(|w| w.is_visible().ok()),
        "url": w.as_ref().and_then(|w| w.url().ok()).map(|u| u.to_string()),
        "title": w.as_ref().and_then(|w| w.title().ok()),
        "page": shown(m).map(|s| s.url),
        "name": saved::name(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_writes_over_a_file() {
        let dir = std::env::temp_dir().join(format!("agentbook-app-free-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(free(&dir, "a.tar.gz"), dir.join("a.tar.gz"));
        std::fs::write(dir.join("a.png"), "").unwrap();
        std::fs::write(dir.join("a 2.png"), "").unwrap();
        std::fs::write(dir.join(".env"), "").unwrap();
        assert_eq!(free(&dir, "a.png"), dir.join("a 3.png"));
        assert_eq!(free(&dir, ".env"), dir.join(".env 2"));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
