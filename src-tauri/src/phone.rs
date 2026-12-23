//! What needs Android itself; the other half is PhonePlugin.kt. "Open in another app": other apps
//! can't read this app's private folder, so the file is copied to the cache and offered through
//! Android's FileProvider. Files shared by other apps, the folder for weekly backups, the home
//! screen widget, exact alarms, the Wi-Fi permission and the colour of the system bars.
//! On a computer these commands do nothing: the interface doesn't call them there.

use serde_json::json;
use tauri::plugin::{Builder, TauriPlugin};
use tauri::Wry;

#[cfg(target_os = "android")]
struct Handle(tauri::plugin::PluginHandle<Wry>);

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("phone")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = _api.register_android_plugin("com.strainless.app", "PhonePlugin")?;
                _app.manage(Handle(handle));
                // Copies from earlier sessions; the apps that opened them are done by now.
                if let Ok(cache) = _app.path().app_cache_dir() {
                    let _ = std::fs::remove_dir_all(cache.join(OPENED));
                }
            }
            Ok(())
        })
        .build()
}

/// Must match the folder shared in gen/android/app/src/main/res/xml/file_paths.xml.
#[cfg(target_os = "android")]
const OPENED: &str = "opened";

#[cfg(target_os = "android")]
pub(crate) fn open(app: &tauri::AppHandle, path: &std::path::Path) -> Result<(), String> {
    use tauri::Manager;
    let name = path.file_name().ok_or("file has no name")?;
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join(OPENED);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let shared = dir.join(name);
    std::fs::copy(path, &shared).map_err(|e| e.to_string())?;
    app.state::<Handle>()
        .0
        .run_mobile_plugin::<()>("open", json!({ "path": shared }))
        .map_err(|e| e.to_string())
}

/// Calls a command of PhonePlugin.kt. Off Android there is nobody to ask, so the default is the answer.
fn call<T: serde::de::DeserializeOwned + Default>(_app: &tauri::AppHandle, _command: &str, _args: serde_json::Value) -> Result<T, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        return _app.state::<Handle>().0.run_mobile_plugin::<T>(_command, _args).map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "android"))]
    Ok(T::default())
}

/// Whether the user allows something. Off Android nobody has to be asked.
#[derive(serde::Deserialize)]
struct Allowed {
    allowed: bool,
}

impl Default for Allowed {
    fn default() -> Self {
        Self { allowed: true }
    }
}

/// Whether reminders can fire on the minute.
#[tauri::command(async)]
pub fn exact_alarms(app: tauri::AppHandle) -> Result<bool, String> {
    call::<Allowed>(&app, "exactAlarms", json!({})).map(|r| r.allowed)
}

/// Opens the system page where the user can allow that.
#[tauri::command(async)]
pub fn ask_exact_alarms(app: tauri::AppHandle) -> Result<(), String> {
    call(&app, "askExactAlarms", json!({}))
}

/// Whether the app may talk to other devices on the Wi-Fi, asking the user first if `ask`.
#[tauri::command(async)]
pub fn nearby(app: tauri::AppHandle, ask: bool) -> Result<bool, String> {
    call::<Allowed>(&app, "nearby", json!({ "ask": ask })).map(|r| r.allowed)
}

/// Gives Android's system bars the page's background colour.
#[tauri::command(async)]
pub fn set_bars(app: tauri::AppHandle, color: String, dark: bool) -> Result<(), String> {
    call(&app, "setBars", json!({ "color": color, "dark": dark }))
}

/// Files another app shared with this one, each handed out once.
#[tauri::command(async)]
pub fn take_shared(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    #[derive(serde::Deserialize, Default)]
    struct Shared {
        files: Vec<String>,
    }
    call::<Shared>(&app, "takeShared", json!({})).map(|r| r.files)
}

/// The system's folder picker; `None` when the user changes their mind.
#[tauri::command(async)]
pub fn pick_backup_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    #[derive(serde::Deserialize, Default)]
    struct Picked {
        folder: Option<String>,
    }
    call::<Picked>(&app, "pickBackupFolder", json!({})).map(|r| r.folder)
}

/// Moves a finished backup from the cache into the picked folder and removes old automatic ones there.
#[tauri::command(async)]
pub fn save_backup(app: tauri::AppHandle, path: String, folder: String, keep: usize) -> Result<(), String> {
    let saved = call(&app, "saveBackup", json!({ "path": path, "folder": folder, "keep": keep }));
    let _ = std::fs::remove_file(&path);
    saved
}

/// Copies a finished file to the `content://` address the user picked.
#[cfg(target_os = "android")]
pub(crate) fn copy_out(app: &tauri::AppHandle, source: &std::path::Path, target: &str) -> Result<(), String> {
    call(app, "copyOut", json!({ "path": source, "target": target }))
}

/// The next classes and deadlines for the home screen.
#[tauri::command(async)]
pub fn update_widget(app: tauri::AppHandle, data: String) -> Result<(), String> {
    call(&app, "updateWidget", json!({ "data": data }))
}
