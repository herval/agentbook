//! Where agentbook runs: this Linux, or on Windows a Linux in WSL2 (wsl.rs). Whatever the app does there goes through
//! here, as a program and its words, or a script for /bin/sh, so the rest of the app is the same on both.

use std::fs::File;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::time::timeout;

#[derive(Clone, Debug, PartialEq)]
pub struct Place {
    /// Which Linux, by its name in WSL.
    #[cfg(windows)]
    pub linux: String,
}

impl Place {
    /// What to call it: "Ubuntu" on Windows, "this PC" on Linux.
    pub fn name(&self) -> &str {
        #[cfg(windows)]
        return &self.linux;
        #[cfg(not(windows))]
        "this PC"
    }

    pub fn command(&self, program: &str) -> Command {
        #[cfg(windows)]
        let mut c = {
            let mut c = crate::wsl::command();
            c.args(["-d", &self.linux, "--exec", program]);
            c
        };
        #[cfg(not(windows))]
        let mut c = Command::from(self::program(program));
        c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        c
    }

    /// What `program` prints. An error is the last line it said.
    pub async fn run(&self, program: &str, words: &[&str], seconds: u64) -> Result<String, String> {
        let mut c = self.command(program);
        c.args(words);
        ended(c, None, seconds).await
    }

    /// Whether anything gets through to this Linux: a locked up one leaves every call hanging. Where that Linux still has
    /// to start, a slow PC can take most of a minute.
    #[cfg(windows)]
    pub async fn answers(&self, seconds: u64) -> bool {
        within(self.command("true"), None, seconds).await.is_some()
    }

    /// What a script prints. It goes in on /bin/sh's input: Windows' command line would change its quotes and dollars.
    pub async fn sh(&self, script: &str, words: &[&str], seconds: u64) -> Result<String, String> {
        let mut c = self.command("/bin/sh");
        c.args(["-s", "--"]).args(words);
        ended(c, Some(script), seconds).await
    }

    /// `file`, a .tar.gz, unpacked into `folder`, which is there already.
    pub async fn unpack(&self, file: File, folder: &str) -> Result<(), String> {
        let mut c = self.command("tar");
        c.args(["-xzf", "-", "-C", folder]).stdin(Stdio::from(file));
        ended(c, None, 300).await.map(|_| ())
    }
}

/// A program of this PC's, in the environment the app was started from.
#[cfg(not(windows))]
pub fn program(name: &str) -> std::process::Command {
    let mut c = std::process::Command::new(name);
    let vars = std::env::vars_os().filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)));
    for (k, was) in before_appimage(&std::env::var("APPDIR").unwrap_or_default(), vars) {
        match was {
            Some(v) => c.env(k, v),
            None => c.env_remove(k),
        };
    }
    c
}
/// What an AppImage, unpacked in `dir`, puts in its environment for its own libraries and folders, which another program
/// would load in place of the system's: each as it was before, or None where it wasn't there.
#[cfg(not(windows))]
fn before_appimage(dir: &str, vars: impl Iterator<Item = (String, String)>) -> Vec<(String, Option<String>)> {
    const ITS_OWN: [&str; 7] = ["APPDIR", "APPIMAGE", "ARGV0", "OWD", "GDK_BACKEND", "GTK_PATH", "GTK_THEME"];
    if dir.is_empty() {
        return Vec::new();
    }
    vars.filter_map(|(k, v)| {
        if ITS_OWN.contains(&k.as_str()) {
            return Some((k, None));
        }
        let was = v.contains(dir).then(|| v.split(':').filter(|p| !p.is_empty() && !p.starts_with(dir)).collect::<Vec<_>>().join(":"))?;
        Some((k, Some(was).filter(|w| !w.is_empty())))
    })
    .collect()
}
/// One started and left to itself: whether there's one by that name.
#[cfg(not(windows))]
pub fn start(name: &str, words: &[&str]) -> bool {
    let child = program(name).args(words).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
    // Waited for, or it stays on the list of programs once it ended.
    child.map(|mut c| drop(std::thread::spawn(move || c.wait()))).is_ok()
}
/// A file or an address, in whatever this PC opens those with.
pub fn open(app: &tauri::AppHandle, what: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use tauri_plugin_opener::OpenerExt;
        app.opener().open_url(what, None::<&str>).map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        (start("xdg-open", &[what]) || start("gio", &["open", what])).then_some(()).ok_or_else(|| "this desktop has no xdg-open.".into())
    }
}

/// What a program says, once it ended. `input` goes in first.
pub async fn ended(c: Command, input: Option<&str>, seconds: u64) -> Result<String, String> {
    within(c, input, seconds).await.unwrap_or_else(|| Err(format!("Took longer than {seconds} seconds.")))
}
/// None: not within so many seconds, and stopped then.
async fn within(mut c: Command, input: Option<&str>, seconds: u64) -> Option<Result<String, String>> {
    if input.is_some() {
        c.stdin(Stdio::piped());
    }
    let mut child = match c.spawn() {
        Ok(child) => child,
        Err(e) => return Some(Err(e.to_string())),
    };
    if let (Some(text), Some(mut pipe)) = (input, child.stdin.take()) {
        let text = text.to_string();
        tokio::spawn(async move {
            let _ = pipe.write_all(text.as_bytes()).await;
        });
    }
    let out = match timeout(Duration::from_secs(seconds), child.wait_with_output()).await.ok()? {
        Ok(out) => out,
        Err(e) => return Some(Err(e.to_string())),
    };
    let said = text(&out.stdout);
    if out.status.success() {
        return Some(Ok(said));
    }
    Some(Err([text(&out.stderr), said].iter().find_map(|t| why(t)).unwrap_or_else(|| format!("Ended with {}.", out.status.code().unwrap_or(-1)))))
}
/// Why a program failed: the last line it said. wsl.exe's own reasons come first, once it's said what it was doing
/// ("Installing: Ubuntu"): after them it has a command to try, a page to read, a code (Wsl/…) and where to report it.
fn why(said: &str) -> Option<String> {
    let lines = || said.lines().map(str::trim);
    let after = |l: &str| l.contains("Wsl/") || l.contains("//aka.ms/");
    if lines().any(after) {
        let reason: Vec<&str> = lines().skip_while(|l| l.is_empty() || l.ends_with("Ubuntu")).take_while(|l| !l.is_empty() && !after(l)).collect();
        if !reason.is_empty() {
            return Some(reason.join(" "));
        }
    }
    lines().rfind(|l| !l.is_empty()).map(String::from)
}

/// Programs in Linux write UTF-8. wsl.exe itself can write UTF-16.
pub fn text(bytes: &[u8]) -> String {
    if bytes.len() > 1 && bytes[1] == 0 {
        let wide: Vec<u16> = bytes.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
        return String::from_utf16_lossy(&wide).trim_start_matches('\u{feff}').to_string();
    }
    String::from_utf8_lossy(bytes).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_both_ways_of_writing() {
        assert_eq!(text("é ok\n".as_bytes()), "é ok\n");
        let wide: Vec<u8> = "No Linux".encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert_eq!(text(&wide), "No Linux");
        assert_eq!(text(b""), "");
    }

    #[test]
    fn says_why() {
        assert_eq!(why("tar: a\n\ntar: No space left on device\n  \n").as_deref(), Some("tar: No space left on device"));
        assert_eq!(why("\r\n"), None);
        let wsl = "Downloading: Ubuntu\r\nInstalling: Ubuntu\r\nWSL2 is unable to start.\r\nPlease turn virtualization on.\r\n\r\nFor information please visit https://aka.ms/enablevirtualization\r\nError code: Wsl/InstallDistro/HCS_E_HYPERV_NOT_INSTALLED\r\nIf this error was unexpected, please file an issue.\r\n";
        assert_eq!(why(wsl).as_deref(), Some("WSL2 is unable to start. Please turn virtualization on."));
        assert_eq!(why("WSL is not installed. Run 'wsl.exe --install'.\r\nFor more information please visit https://aka.ms/wslinstall\r\n").as_deref(), Some("WSL is not installed. Run 'wsl.exe --install'."));
        assert_eq!(why("There is no distribution with the supplied name.\nError code: Wsl/Service/WSL_E_DISTRO_NOT_FOUND\n").as_deref(), Some("There is no distribution with the supplied name."));
    }

    #[cfg(not(windows))]
    #[test]
    fn leaves_an_appimage_behind() {
        let vars = [
            ("LD_LIBRARY_PATH", "/tmp/.mount_a1/usr/lib:/tmp/.mount_a1/usr/lib/x86_64-linux-gnu:"),
            ("PATH", "/tmp/.mount_a1/usr/bin:/usr/local/bin:/usr/bin"),
            ("GTK_THEME", "Adwaita:light"),
            ("APPDIR", "/tmp/.mount_a1"),
            ("HOME", "/home/robin"),
        ];
        let vars = || vars.iter().map(|(k, v)| (k.to_string(), v.to_string()));
        let one = |k: &str, v: Option<&str>| (k.to_string(), v.map(String::from));
        assert_eq!(before_appimage("/tmp/.mount_a1", vars()), [one("LD_LIBRARY_PATH", None), one("PATH", Some("/usr/local/bin:/usr/bin")), one("GTK_THEME", None), one("APPDIR", None)]);
        assert_eq!(before_appimage("", vars()), []);
    }

    #[cfg(not(windows))]
    #[test]
    fn runs_scripts_whole() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let here = Place {};
            assert_eq!(here.sh("printf '%s|%s' \"$1\" \"$2\"", &["a b", "$HOME \"c\""], 5).await.unwrap(), "a b|$HOME \"c\"");
            assert_eq!(here.sh("echo first; echo why >&2; exit 3", &[], 5).await.unwrap_err(), "why");
            assert_eq!(here.sh("sleep 5", &[], 1).await.unwrap_err(), "Took longer than 1 seconds.");
        });
    }
}
