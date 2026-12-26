//! The Linux that agentbook runs in on Windows, in WSL 2: which there are, as Windows' registry says (asking wsl.exe
//! would start WSL), what one still lacks before agentbook runs there, and getting that.

use std::os::windows::process::CommandExt as _;
use tokio::process::Command;
use windows::core::{w, HSTRING, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject, INFINITE};
use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
use winreg::RegKey;

use crate::place::{ended, text};

const LXSS: &str = r"Software\Microsoft\Windows\CurrentVersion\Lxss";
/// The Linux to install where there's none.
pub const UBUNTU: &str = "Ubuntu";

/// What the app is started with after a restart of Windows that finished turning WSL 2 on (after_restart).
pub const GO_ON: &str = "--go-on";

/// What CreateProcess is told: no console window.
const NO_WINDOW: u32 = 0x0800_0000;

/// wsl.exe, from the home folder of whoever Linux starts as, with no console window.
pub fn command() -> Command {
    let mut c = bare();
    c.args(["--cd", "~"]);
    c
}
fn bare() -> Command {
    let mut c = Command::new("wsl.exe");
    c.creation_flags(NO_WINDOW).env("WSL_UTF8", "1");
    c.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    c
}

#[derive(Clone, Debug, PartialEq)]
pub struct Linux {
    pub name: String,
    /// On WSL 2, not WSL 1.
    pub two: bool,
    /// Not started yet: its first start asks for a name and a password.
    pub new: bool,
    /// The one wsl.exe starts when none is named.
    pub main: bool,
}

/// What's missing before agentbook can run in Linux here.
#[derive(Clone, Debug, PartialEq)]
pub enum Needs {
    /// A Linux.
    Linux,
    /// A restart of Windows, which finishes turning WSL 2 on.
    Restart,
    /// This Linux's first start.
    User(String),
    /// WSL 2 for this Linux.
    Two(String),
    /// A new start: this Linux is locked up, and leaves every call hanging.
    Start(String),
}

/// Every Linux there is, wsl.exe's own first. Docker's, Podman's and Rancher's are for their containers.
pub fn all() -> Vec<Linux> {
    let Ok(lxss) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(LXSS) else { return Vec::new() };
    let main: String = lxss.get_value("DefaultDistribution").unwrap_or_default();
    let mut found: Vec<Linux> = lxss
        .enum_keys()
        .flatten()
        .filter_map(|id| {
            let k = lxss.open_subkey(&id).ok()?;
            let number = |name: &str| k.get_value::<u32, _>(name).unwrap_or(0);
            // 1: installed. Others are on their way in or out.
            if number("State") != 1 {
                return None;
            }
            Some(Linux { name: k.get_value("DistributionName").ok()?, two: number("Flags") & 8 != 0, new: number("RunOOBE") == 1, main: id == main })
        })
        .filter(|l| !["docker-desktop", "podman-", "rancher-desktop"].iter().any(|p| l.name.starts_with(p)))
        .collect();
    found.sort_by_key(|l| !l.main);
    found
}

/// The Linux to run agentbook in: `kept`, the one picked, while there is one by that name, else wsl.exe's own.
pub fn pick(kept: Option<&str>) -> Result<String, Needs> {
    let all = all();
    let Some(l) = all.iter().find(|l| Some(l.name.as_str()) == kept).or_else(|| all.first()) else { return Err(Needs::Linux) };
    if l.new {
        return Err(Needs::User(l.name.clone()));
    }
    if !l.two {
        return Err(Needs::Two(l.name.clone()));
    }
    Ok(l.name.clone())
}

/// Ubuntu, in WSL 2. -> whether Windows has to restart before Ubuntu can come.
pub async fn install() -> Result<bool, String> {
    turn_on().await?;
    // Where WSL was as old as Windows 10, a new Linux is still WSL 1 unless told otherwise.
    let _ = say(&["--set-default-version", "2"], 90).await;
    let said = say(&["--install", "-d", UBUNTU, "--no-launch"], 3600).await;
    or_restart(said, !all().is_empty())
}
/// A Linux that's WSL 1, moved to WSL 2. -> whether Windows has to restart first.
pub async fn convert(name: &str) -> Result<bool, String> {
    turn_on().await?;
    let said = say(&["--set-version", name, "2"], 3600).await;
    or_restart(said, all().iter().any(|l| l.name == name && l.two))
}
/// Stops a Linux, and all that runs there. The next call into that Linux starts it again.
pub async fn end(name: &str) -> Result<(), String> {
    say(&["--terminate", name], 60).await.map(|_| ())
}
async fn say(words: &[&str], seconds: u64) -> Result<String, String> {
    let mut c = bare();
    c.args(words);
    ended(c, None, seconds).await
}
/// `there`: what was asked for came. Else what was turned on waits for a restart: Windows says so, or all went well and
/// nothing came.
fn or_restart(said: Result<String, String>, there: bool) -> Result<bool, String> {
    if there {
        return Ok(false);
    }
    if let (Err(why), false) = (said, restart_waits()) {
        return Err(why);
    }
    after_restart();
    Ok(true)
}

/// What wsl.exe is told, as an administrator, where WSL is off or not there, and where it's old.
const TURN_ON: &str = "--install --no-distribution";
const UPDATE: &str = "--update --web-download";

/// WSL 2 itself, up to date and on. Windows asks for an administrator where it isn't.
async fn turn_on() -> Result<(), String> {
    let words = match version().await {
        Version::Now if RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(PLATFORM).is_ok() => return Ok(()),
        Version::Old => UPDATE,
        Version::Now | Version::None => TURN_ON,
    };
    let get = move || elevated(words).map(|done| done || restart_waits() || (words == TURN_ON && elevated(UPDATE) == Some(true)));
    if tokio::task::spawn_blocking(get).await.ok().flatten().is_none() {
        return Err("Windows needs an administrator's OK.".into());
    }
    if version().await != Version::Now && !restart_waits() {
        return Err("Windows couldn't turn on WSL 2.".into());
    }
    Ok(())
}
/// Of the part of Windows that WSL 2 runs on: there once that's on.
const PLATFORM: &str = r"SYSTEM\CurrentControlSet\Services\vmcompute";

#[derive(PartialEq)]
enum Version {
    /// New Windows comes with only the start of WSL.
    None,
    /// As old as Windows 10: no way to say its version, and no way in for today's Ubuntu.
    Old,
    Now,
}
async fn version() -> Version {
    let mut c = bare();
    c.arg("--version");
    match tokio::time::timeout(std::time::Duration::from_secs(90), c.output()).await {
        Ok(Ok(out)) if out.status.success() => Version::Now,
        // Asked for something unknown, an old one lists all there is to ask for.
        Ok(Ok(out)) if text(&out.stdout).contains("--set-version") => Version::Old,
        _ => Version::None,
    }
}
/// Windows waits for a restart to finish turning something on.
fn restart_waits() -> bool {
    RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending").is_ok()
}

/// Linux in a window of its own, for its first start. Windows opens it: started from here, its questions would go where
/// this app's own words go, if that's anywhere, and its window stay empty.
pub fn open(name: &str) -> Result<(), String> {
    // Without quotes, which wsl.exe takes as part of the name. No name has a space.
    shell(w!("open"), "wsl.exe", &format!("-d {name} --cd ~")).map(|_| ()).ok_or_else(|| format!("Windows didn't open {name}."))
}

pub fn restart() -> Result<(), String> {
    std::process::Command::new("shutdown.exe").args(["/r", "/t", "0"]).creation_flags(NO_WINDOW).spawn().map(|_| ()).map_err(|e| e.to_string())
}
/// The app opens after the next restart, whoever does that, and goes on.
fn after_restart() {
    if let (Ok(exe), Ok((once, _))) = (std::env::current_exe(), RegKey::predef(HKEY_CURRENT_USER).create_subkey(r"Software\Microsoft\Windows\CurrentVersion\RunOnce")) {
        let _ = once.set_value("agentbook", &format!("\"{}\" {GO_ON}", exe.display()));
    }
}

/// wsl.exe run as an administrator, once Windows has asked: whether it ended well. None: nobody said yes.
fn elevated(words: &str) -> Option<bool> {
    let ran = shell(w!("runas"), "wsl.exe", words).filter(|p| !p.is_invalid())?;
    unsafe {
        WaitForSingleObject(ran, INFINITE);
        let mut code = 1;
        let read = GetExitCodeProcess(ran, &mut code);
        let _ = CloseHandle(ran);
        Some(read.is_ok() && code == 0)
    }
}

/// `program` in a window of its own, as Windows starts what you click.
fn shell(verb: PCWSTR, program: &str, words: &str) -> Option<HANDLE> {
    let (program, words) = (HSTRING::from(program), HSTRING::from(words));
    let mut x = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC,
        lpVerb: verb,
        lpFile: PCWSTR(program.as_ptr()),
        lpParameters: PCWSTR(words.as_ptr()),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };
    unsafe { ShellExecuteExW(&mut x) }.is_ok().then_some(x.hProcess)
}
