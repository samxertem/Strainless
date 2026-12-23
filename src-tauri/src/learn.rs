//! IEU Learn (learn.ieu.edu.tr), the university's course site. It opens in a window of its own,
//! where the user signs in on the site's own page. That window is private: nothing of it reaches
//! the disk, and closing it ends the session. Strainless never sees the password or the session;
//! it asks the open page to fetch other pages and files of the same site, and gets their contents.
//!
//! The window is in no capability, so the site can't call anything in the app.

use base64::Engine;
use serde::Serialize;
use std::io::Write;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::files::safe_component;

const WINDOW: &str = "learn";
const SITE: &str = "https://learn.ieu.edu.tr";
const LARGEST: u64 = 300 * 1024 * 1024;
/// Bytes per piece when a file comes over; divisible by three, so pieces of base64 join up.
const PIECE: u64 = 3 * 1024 * 1024;

fn site() -> Url {
    // A stand-in for the site, only for trying this out in a debug build.
    #[cfg(debug_assertions)]
    if let Some(url) = std::env::var("STRAINLESS_LEARN").ok().and_then(|u| Url::parse(&u).ok()) {
        return url;
    }
    Url::parse(SITE).expect("a fixed address")
}

/// Pages the window may show: the site, and the university's other pages (a forgotten password).
fn allowed(url: &Url, site: &Url) -> bool {
    url.as_str() == "about:blank"
        || url.origin() == site.origin()
        || (url.scheme() == "https" && url.host_str().is_some_and(|h| h == "ieu.edu.tr" || h.ends_with(".ieu.edu.tr")))
}

/// Only pages and files of the student's side of the site are ever asked for.
fn checked(path: &str) -> Result<&str, String> {
    let fine = (path == "/student" || path.starts_with("/student/") || path.starts_with("/uploads/"))
        && !path.contains("..") && !path.contains('\\') && !path.chars().any(char::is_control);
    fine.then_some(path).ok_or_else(|| "that isn't a page of Learn".into())
}

fn window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window(WINDOW).ok_or_else(|| "the Learn window was closed".into())
}

// Async on purpose: on Windows a window made in a normal command would block itself.
#[tauri::command]
pub async fn learn_open(app: AppHandle, title: String) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(WINDOW) {
        w.show().map_err(|e| e.to_string())?;
        return w.set_focus().map_err(|e| e.to_string());
    }
    let site = site();
    let start = site.join("/student").map_err(|e| e.to_string())?;
    WebviewWindowBuilder::new(&app, WINDOW, WebviewUrl::External(start))
        .title(title)
        .inner_size(1000.0, 760.0)
        .center()
        .incognito(true)
        .on_navigation(move |url| allowed(url, &site))
        .on_download(|_, _| false)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct LearnState {
    open: bool,
    signed_in: bool,
}

#[tauri::command]
pub async fn learn_state(app: AppHandle) -> LearnState {
    let url = app.get_webview_window(WINDOW).map(|w| w.url());
    LearnState {
        open: url.is_some(),
        signed_in: url.and_then(Result::ok).is_some_and(|u| u.origin() == site().origin() && (u.path() == "/student" || u.path().starts_with("/student/"))),
    }
}

/// Out of the way while it works; it has to stay open for that.
#[tauri::command]
pub async fn learn_hide(app: AppHandle) -> Result<(), String> {
    window(&app)?.hide().map_err(|e| e.to_string())
}

/// Ends the session and removes what was fetched for importing.
#[tauri::command]
pub async fn learn_close(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(WINDOW) {
        w.destroy().map_err(|e| e.to_string())?;
    }
    if let Ok(dir) = app.path().app_cache_dir() {
        let _ = std::fs::remove_dir_all(dir.join("learn"));
    }
    Ok(())
}

/// The value of an expression in the page.
fn ask(w: &WebviewWindow, js: String) -> Result<serde_json::Value, String> {
    let (tx, rx) = mpsc::channel();
    w.eval_with_callback(js, move |value| {
        let _ = tx.send(value);
    })
    .map_err(|e| e.to_string())?;
    let value = rx.recv_timeout(Duration::from_secs(20)).map_err(|_| "Learn didn’t answer".to_string())?;
    serde_json::from_str(&value).map_err(|e| e.to_string())
}

static NEXT: AtomicU64 = AtomicU64::new(1);

/// Runs an async function in the page and waits for what it returns. The page keeps the result
/// under `key` until `forget`.
fn run(w: &WebviewWindow, body: &str, limit: Duration) -> Result<(String, serde_json::Value), String> {
    let key = format!("job{}", NEXT.fetch_add(1, Ordering::Relaxed));
    ask(w, format!(
        "(()=>{{const all=window.__strainless??={{}};const o=all['{key}']={{s:0}};(async()=>{{{body}}})().then(v=>{{o.v=v;o.s=1}},e=>{{o.v=String(e&&e.message||e);o.s=2}});return 0}})()"
    ))?;
    let start = Instant::now();
    loop {
        std::thread::sleep(Duration::from_millis(60));
        let state = ask(w, format!("(()=>{{const o=window.__strainless?.['{key}'];return o?[o.s,o.s&&!(o.v instanceof Uint8Array)?o.v:null]:null}})()"))?;
        match state.get(0).and_then(|s| s.as_u64()) {
            Some(0) if start.elapsed() < limit => {}
            Some(0) => return Err("Learn didn’t answer".into()),
            Some(1) => return Ok((key, state[1].clone())),
            Some(_) => return Err(state[1].as_str().unwrap_or("Learn didn’t answer").to_string()),
            None => return Err("the Learn window moved to another page".into()),
        }
    }
}

fn forget(w: &WebviewWindow, key: &str) {
    let _ = w.eval(format!("delete window.__strainless?.['{key}']"));
}

/// Fetches in the page. A request that ends on the sign-in page means the session is over.
fn fetching(path: &str) -> String {
    let path = serde_json::Value::from(path);
    format!("const r=await fetch({path},{{credentials:'same-origin'}});if(!new URL(r.url).pathname.match(/^\\/(student|uploads)(\\/|$)/))throw new Error('signed out of Learn');if(!r.ok)throw new Error('Learn doesn’t give out this file or page');")
}

#[tauri::command(async)]
pub fn learn_get(app: AppHandle, path: String) -> Result<String, String> {
    let w = window(&app)?;
    let (key, value) = run(&w, &format!("{}return await r.text()", fetching(checked(&path)?)), Duration::from_secs(40))?;
    forget(&w, &key);
    value.as_str().map(str::to_string).ok_or_else(|| "Learn didn’t answer".into())
}

/// Students of two departments have two numbers; Learn shows the courses of the active one.
#[tauri::command(async)]
pub fn learn_switch(app: AppHandle, number: String) -> Result<(), String> {
    if number.is_empty() || number.len() > 20 || !number.chars().all(|c| c.is_ascii_digit()) {
        return Err("that isn't a student number".into());
    }
    let w = window(&app)?;
    let body = format!(
        "const f=new FormData();f.append('number','{number}');f.append('csrf_token',document.querySelector('meta[name=csrf-token]')?.content??'');\
         const r=await fetch('/student/profile/switch-number',{{method:'POST',body:f,headers:{{'X-Requested-With':'XMLHttpRequest','Accept':'application/json'}}}});\
         const j=await r.json().catch(()=>null);if(!r.ok||!j?.success)throw new Error('Learn did not switch to the other student number');return 1"
    );
    let (key, _) = run(&w, &body, Duration::from_secs(30))?;
    forget(&w, &key);
    Ok(())
}

/// Fetches a file into the cache folder and returns where it is. `name` is what it's called.
#[tauri::command(async)]
pub fn learn_download(app: AppHandle, path: String, name: String) -> Result<String, String> {
    let w = window(&app)?;
    let body = format!(
        "{}if(/text\\/html/.test(r.headers.get('content-type')??''))throw new Error('Learn sent a page instead of the file');\
         if(Number(r.headers.get('content-length')??0)>{LARGEST})throw new Error('the file is too large');return new Uint8Array(await r.arrayBuffer())",
        fetching(checked(&path)?)
    );
    let (key, _) = run(&w, &body, Duration::from_secs(300))?;
    let saved = save(&app, &w, &key, &name);
    forget(&w, &key);
    saved
}

fn save(app: &AppHandle, w: &WebviewWindow, key: &str, name: &str) -> Result<String, String> {
    let at = format!("window.__strainless?.['{key}']?.v");
    let size = ask(w, format!("{at}?.length??-1"))?.as_u64().ok_or("Learn didn’t answer")?;
    if size == 0 || size > LARGEST {
        return Err(if size == 0 { "the file is empty".into() } else { "the file is too large".to_string() });
    }
    // One folder per file: two weeks may both have a "slides.pdf".
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("learn").join(key);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dir.join(safe_component(name));
    let failed = |e: std::io::Error| format!("could not save {name}: {e}");
    let mut file = std::fs::File::create(&dest).map_err(failed)?;
    let mut from = 0;
    while from < size {
        let to = (from + PIECE).min(size);
        let piece = ask(w, format!("(()=>{{const b={at}?.subarray({from},{to});if(!b)return null;let s='';for(let i=0;i<b.length;i+=32768)s+=String.fromCharCode.apply(null,b.subarray(i,i+32768));return btoa(s)}})()"))?;
        let bytes = base64::engine::general_purpose::STANDARD.decode(piece.as_str().ok_or("Learn didn’t answer")?).map_err(|e| e.to_string())?;
        if bytes.len() as u64 != to - from {
            return Err("the file didn’t arrive whole".into());
        }
        file.write_all(&bytes).map_err(failed)?;
        from = to;
    }
    Ok(dest.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stays_on_the_university_site() {
        let site = Url::parse(SITE).unwrap();
        let ok = |u: &str| allowed(&Url::parse(u).unwrap(), &site);
        assert!(ok("https://learn.ieu.edu.tr/login"));
        assert!(ok("https://www.ieu.edu.tr/en"));
        assert!(!ok("https://learn.ieu.edu.tr.evil.com/"));
        assert!(!ok("https://notieu.edu.tr/"));
        assert!(!ok("http://learn.ieu.edu.tr/login"));
        assert!(!ok("file:///C:/secret"));
    }

    #[test]
    fn only_asks_for_student_pages() {
        for fine in ["/student", "/student/courses/12/overview/unit-plan", "/uploads/editor-files/a.docx"] {
            assert!(checked(fine).is_ok(), "{fine}");
        }
        for bad in ["/logout", "//evil.com/student", "https://evil.com", "/student/../admin", "/studentx", "/student\\x", ""] {
            assert!(checked(bad).is_err(), "{bad}");
        }
    }
}
