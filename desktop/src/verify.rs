//! "Is this you?", as the system asks: Windows Hello, or your Windows password where Hello isn't set up; on Linux your
//! password, by polkit. Before this PC's key signs something for a machine to run.

use tauri::WebviewWindow;

/// Whether you said yes. An error says why nobody could be asked. `what`: "Send a message".
pub async fn verify(window: &WebviewWindow, what: &str) -> Result<bool, String> {
    let what = what.to_string();
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        tauri::async_runtime::spawn_blocking(move || windows_asks(HWND(hwnd as *mut _), &what)).await.map_err(|e| e.to_string())?
    }
    #[cfg(target_os = "linux")]
    {
        let _ = (window, what);
        tauri::async_runtime::spawn_blocking(polkit).await.map_err(|e| e.to_string())?
    }
    // Only for looking at the app on the Mac it's written on.
    #[cfg(target_os = "macos")]
    {
        let _ = (window, what);
        Ok(true)
    }
}

#[cfg(windows)]
fn windows_asks(hwnd: windows::Win32::Foundation::HWND, what: &str) -> Result<bool, String> {
    use windows::core::{factory, HSTRING};
    use windows::Security::Credentials::UI::{UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability};
    use windows::Win32::System::WinRT::IUserConsentVerifierInterop;
    use windows_future::IAsyncOperation;
    let hello = UserConsentVerifier::CheckAvailabilityAsync().and_then(|a| a.join()).unwrap_or(UserConsentVerifierAvailability::DeviceNotPresent);
    if hello != UserConsentVerifierAvailability::Available {
        return password(hwnd, what);
    }
    let ask = || {
        factory::<UserConsentVerifier, IUserConsentVerifierInterop>()
            .and_then(|f| unsafe { f.RequestVerificationForWindowAsync::<IAsyncOperation<UserConsentVerificationResult>>(hwnd, &HSTRING::from(what)) })
            .and_then(|a| a.join())
    };
    let asked = in_front(ask).map_err(|e| e.message())?;
    match asked {
        UserConsentVerificationResult::Verified => Ok(true),
        UserConsentVerificationResult::Canceled => Ok(false),
        UserConsentVerificationResult::RetriesExhausted => Err("Windows Hello took too many tries.".into()),
        _ => password(hwnd, what),
    }
}

/// `ask` with its question in front. That's another program's window, and Windows lets only whoever had the last key or
/// click say what comes to the front: the page's own process, the window where a wrong password was typed, or a hand
/// still on the mouse. So this app moves the mouse by nothing, which counts as one (PowerToys does the same).
#[cfg(windows)]
fn in_front<T>(ask: impl FnOnce() -> T) -> T {
    use std::sync::{atomic::AtomicBool, atomic::Ordering::Relaxed, Arc};
    use windows::core::w;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_MOUSE};
    use windows::Win32::UI::WindowsAndMessaging::{AllowSetForegroundWindow, FindWindowExW, GetForegroundWindow, IsWindowVisible, SetForegroundWindow, ASFW_ANY};
    let nudge = || unsafe { SendInput(&[INPUT { r#type: INPUT_MOUSE, ..Default::default() }], std::mem::size_of::<INPUT>() as i32) };
    // The topmost of them: one that's done with stays for a moment, hidden.
    let theirs = || {
        let mut at: Option<HWND> = None;
        loop {
            let w = unsafe { FindWindowExW(None, at, w!("Credential Dialog Xaml Host"), None) }.ok()?;
            if unsafe { IsWindowVisible(w) }.as_bool() {
                return Some(w);
            }
            at = Some(w);
        }
    };
    let answered = Arc::new(AtomicBool::new(false));
    let over = answered.clone();
    std::thread::spawn(move || {
        // Until it stayed in front for a second: the one before can be there still, on its way out.
        let mut stayed = 0;
        for _ in 0..100 {
            std::thread::sleep(std::time::Duration::from_millis(100));
            if over.load(Relaxed) || stayed == 10 {
                return;
            }
            let Some(w) = theirs() else { continue };
            stayed = if unsafe { GetForegroundWindow() } == w { stayed + 1 } else { 0 };
            if stayed == 0 {
                nudge();
                let _ = unsafe { SetForegroundWindow(w) };
            }
        }
    });
    nudge();
    let _ = unsafe { AllowSetForegroundWindow(ASFW_ANY) };
    let said = ask();
    answered.store(true, Relaxed);
    said
}

/// Windows' own window for a password, and Windows to say whether the password is this account's.
#[cfg(windows)]
fn password(hwnd: windows::Win32::Foundation::HWND, what: &str) -> Result<bool, String> {
    use std::ffi::c_void;
    use windows::core::{HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, ERROR_ACCOUNT_RESTRICTION, ERROR_CANCELLED, ERROR_LOGON_FAILURE, HANDLE};
    use windows::Win32::Security::Credentials::{CredPackAuthenticationBufferW, CredUIPromptForWindowsCredentialsW, CredUnPackAuthenticationBufferW, CREDUIWIN_ENUMERATE_CURRENT_USER, CREDUI_INFOW, CRED_PACK_FLAGS, CRED_PACK_PROTECTED_CREDENTIALS};
    use windows::Win32::Security::{LogonUserW, LOGON32_LOGON_NETWORK, LOGON32_PROVIDER_DEFAULT, TOKEN_QUERY};
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::System::WindowsProgramming::GetUserNameW;
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDOK, MB_ICONQUESTION, MB_OKCANCEL};

    // Whose account a name and a password are: compared with this one, as someone else's password isn't yours.
    let logon = |user: PCWSTR, domain: PCWSTR, pass: PCWSTR| unsafe {
        let mut token = HANDLE::default();
        LogonUserW(user, domain, pass, LOGON32_LOGON_NETWORK, LOGON32_PROVIDER_DEFAULT, &mut token)?;
        let whose = account(token);
        let _ = CloseHandle(token);
        whose
    };
    let mine = unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).map_err(|e| e.message())?;
        let whose = account(token);
        let _ = CloseHandle(token);
        whose.map_err(|e| e.message())?
    };
    let (text, title) = (HSTRING::from(what), HSTRING::from("agentbook"));
    let mut me = [0u16; 257];
    let mut len = me.len() as u32;
    unsafe { GetUserNameW(Some(PWSTR(me.as_mut_ptr())), &mut len) }.map_err(|e| e.message())?;
    // An account with no password: Windows takes an empty one, but only at the PC itself, and says so. Tried once: for
    // an account that has one, Windows counts a wrong password.
    static NONE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    let empty = HSTRING::new();
    let none = *NONE.get_or_init(|| match logon(PCWSTR(me.as_ptr()), PCWSTR(HSTRING::from(".").as_ptr()), PCWSTR(empty.as_ptr())) {
        Ok(whose) => whose == mine,
        Err(e) => e.code() == ERROR_ACCOUNT_RESTRICTION.to_hresult(),
    });
    if none {
        return Ok(unsafe { MessageBoxW(Some(hwnd), &text, &title, MB_OKCANCEL | MB_ICONQUESTION) } == IDOK);
    }
    // Your name is filled in.
    let mut named = vec![0u8; 1024];
    let mut size = named.len() as u32;
    let filled = unsafe { CredPackAuthenticationBufferW(CRED_PACK_FLAGS(0), PCWSTR(me.as_ptr()), PCWSTR(empty.as_ptr()), Some(named.as_mut_ptr()), &mut size) }.is_ok();
    let ui = CREDUI_INFOW { cbSize: std::mem::size_of::<CREDUI_INFOW>() as u32, hwndParent: hwnd, pszMessageText: PCWSTR(text.as_ptr()), pszCaptionText: PCWSTR(title.as_ptr()), ..Default::default() };
    let mut wrong = 0;
    for _ in 0..5 {
        let (mut package, mut out, mut out_size) = (0u32, std::ptr::null_mut::<c_void>(), 0u32);
        let given = filled.then_some(named.as_ptr() as *const c_void);
        let said = in_front(|| unsafe { CredUIPromptForWindowsCredentialsW(Some(&ui), wrong, &mut package, given, if filled { size } else { 0 }, &mut out, &mut out_size, None, CREDUIWIN_ENUMERATE_CURRENT_USER) });
        if said == ERROR_CANCELLED.0 {
            return Ok(false);
        }
        if said != 0 || out.is_null() {
            return Err(format!("Windows couldn't ask for your password ({said}). Approve in the browser."));
        }
        let (mut user, mut domain, mut pass) = ([0u16; 514], [0u16; 338], [0u16; 514]);
        let (mut ul, mut dl, mut pl) = (user.len() as u32, domain.len() as u32, pass.len() as u32);
        let opened = unsafe {
            let r = CredUnPackAuthenticationBufferW(CRED_PACK_PROTECTED_CREDENTIALS, out, out_size, Some(PWSTR(user.as_mut_ptr())), &mut ul, Some(PWSTR(domain.as_mut_ptr())), Some(&mut dl), Some(PWSTR(pass.as_mut_ptr())), &mut pl);
            std::ptr::write_bytes(out as *mut u8, 0, out_size as usize);
            CoTaskMemFree(Some(out));
            r
        };
        // DOMAIN\name comes whole in the name.
        let whole = String::from_utf16_lossy(&user[..user.iter().position(|c| *c == 0).unwrap_or(0)]);
        let parts = whole.split_once('\\').map(|(d, u)| (HSTRING::from(d), HSTRING::from(u)));
        let whose = opened.and_then(|_| match &parts {
            Some((d, u)) => logon(PCWSTR(u.as_ptr()), PCWSTR(d.as_ptr()), PCWSTR(pass.as_ptr())),
            None => logon(PCWSTR(user.as_ptr()), if domain[0] == 0 { PCWSTR::null() } else { PCWSTR(domain.as_ptr()) }, PCWSTR(pass.as_ptr())),
        });
        pass.fill(0);
        std::hint::black_box(&pass);
        if whose.is_ok_and(|w| w == mine) {
            return Ok(true);
        }
        wrong = ERROR_LOGON_FAILURE.0;
    }
    Err("Five wrong passwords.".into())
}

/// The account a token is for (its SID).
#[cfg(windows)]
unsafe fn account(token: windows::Win32::Foundation::HANDLE) -> windows::core::Result<Vec<u8>> {
    use windows::Win32::Security::{GetLengthSid, GetTokenInformation, TokenUser, TOKEN_USER};
    let mut size = 0;
    let _ = GetTokenInformation(token, TokenUser, None, 0, &mut size);
    // As u64s, for a TOKEN_USER to lie at an address that suits one.
    let mut room = vec![0u64; size as usize / 8 + 1];
    GetTokenInformation(token, TokenUser, Some(room.as_mut_ptr() as *mut _), size, &mut size)?;
    let sid = (*(room.as_ptr() as *const TOKEN_USER)).User.Sid;
    Ok(std::slice::from_raw_parts(sid.0 as *const u8, GetLengthSid(sid) as usize).to_vec())
}

/// The action polkit asks about (linux/com.useagentbook.desktop.policy): the .deb and the .rpm bring its file. An
/// AppImage installs nothing, so that one asks to put the file there, once.
#[cfg(target_os = "linux")]
fn polkit() -> Result<bool, String> {
    use std::collections::HashMap;
    use std::process::Stdio;
    use zbus::zvariant::Value;
    const ACTION: &str = "com.useagentbook.desktop.approve";
    const FILE: &str = "/usr/share/polkit-1/actions/com.useagentbook.desktop.policy";

    if !std::path::Path::new(FILE).exists() {
        let mut put = crate::place::program("pkexec").args(["sh", "-c", &format!("umask 022; cat > {FILE}")]).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|_| NOBODY)?;
        if let Some(mut pipe) = put.stdin.take() {
            let _ = std::io::Write::write_all(&mut pipe, include_bytes!("../linux/com.useagentbook.desktop.policy"));
        }
        match put.wait().map_err(|e| e.to_string())?.code() {
            Some(0) => {}
            // 126: closed. 127: nothing here asks for a password.
            Some(126) => return Ok(false),
            _ => return Err(NOBODY.into()),
        }
    }
    let ask = || -> zbus::Result<(bool, bool, HashMap<String, String>)> {
        let bus = zbus::blocking::Connection::system()?;
        let me = std::process::id();
        let subject = ("unix-process", HashMap::from([("pid", Value::from(me)), ("start-time", Value::from(started(me)))]));
        // 1: ask. What it says is the policy file's: polkit takes other words only from root.
        let a = bus.call_method(Some("org.freedesktop.PolicyKit1"), "/org/freedesktop/PolicyKit1/Authority", Some("org.freedesktop.PolicyKit1.Authority"), "CheckAuthorization", &(subject, ACTION, HashMap::<String, String>::new(), 1u32, ""))?;
        a.body().deserialize::<((bool, bool, HashMap<String, String>),)>().map(|r| r.0)
    };
    let mut said = ask();
    // A file put there just now takes polkit a moment to read.
    for _ in 0..6 {
        if said.is_ok() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
        said = ask();
    }
    match said {
        Ok((true, ..)) => Ok(true),
        // Nothing here to ask with, as against an answer of no.
        Ok((false, true, _)) => Err(NOBODY.into()),
        Ok(_) => Ok(false),
        Err(e) => Err(format!("{NOBODY} ({e})")),
    }
}
#[cfg(target_os = "linux")]
const NOBODY: &str = "This desktop has no way to ask for your password (polkit). Approve in the browser.";
/// When a process started, in the kernel's ticks: polkit's way to tell one from a later one with its number.
#[cfg(target_os = "linux")]
fn started(pid: u32) -> u64 {
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
    // The name in brackets can have anything in it.
    stat.rsplit_once(')').and_then(|(_, rest)| rest.split_whitespace().nth(19)?.parse().ok()).unwrap_or(0)
}
