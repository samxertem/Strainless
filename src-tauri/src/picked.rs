//! Files and destinations the user chose in a system dialog. On a computer these are
//! ordinary paths. On Android they are `content://` addresses owned by another app
//! (Files, Drive…), and on iOS `file://` addresses that need permission to open, so
//! neither works with `std::fs` directly. Everything that touches a picked file goes
//! through here.

use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::str::FromStr;

use tauri::{AppHandle, Manager};
use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};

use crate::files::safe_component;

pub(crate) fn is_uri(source: &str) -> bool {
    source.starts_with("content://") || source.starts_with("file://")
}

fn file_path(source: &str) -> FilePath {
    let Ok(path) = FilePath::from_str(source);
    path
}

/// The name to show and store. A name reported by another app is cleaned, because
/// nothing guarantees that it is a bare file name.
pub(crate) fn name_of(app: &AppHandle, source: &str) -> Result<String, String> {
    let name = if source.starts_with("content://") {
        app.path().file_name(source).map(|n| safe_component(&n))
    } else {
        let path = file_path(source).into_path().map_err(|e| e.to_string())?;
        path.file_name().and_then(|n| n.to_str()).map(str::to_string)
    };
    name.ok_or_else(|| "the picked file has no name".into())
}

fn open_uri(app: &AppHandle, uri: &str, options: OpenOptions) -> Result<File, String> {
    app.fs().open(file_path(uri), options).map_err(|e| e.to_string())
}

pub(crate) fn open_read(app: &AppHandle, source: &str) -> Result<File, String> {
    if !is_uri(source) {
        return File::open(source).map_err(|e| e.to_string());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    open_uri(app, source, options)
}

/// Copies a picked file to a path the app owns. Returns its size.
pub(crate) fn copy_in(app: &AppHandle, source: &str, dest: &Path) -> Result<u64, String> {
    if !is_uri(source) {
        return fs::copy(source, dest).map_err(|e| e.to_string());
    }
    let mut from = open_read(app, source)?;
    let copied = File::create(dest).and_then(|mut to| io::copy(&mut from, &mut to)).map_err(|e| e.to_string());
    if copied.is_err() {
        let _ = fs::remove_file(dest); // no half-copied files in the library
    }
    copied
}

/// Copies a finished file to where the user chose to save it.
pub(crate) fn copy_out(app: &AppHandle, source: &Path, dest: &str) -> Result<(), String> {
    #[cfg(target_os = "android")]
    if dest.starts_with("content://") {
        return crate::phone::copy_out(app, source, dest);
    }
    let mut options = OpenOptions::new();
    options.write(true).truncate(true).create(true);
    let mut from = File::open(source).map_err(|e| e.to_string())?;
    let mut to = open_uri(app, dest, options)?;
    io::copy(&mut from, &mut to).and_then(|_| to.sync_all()).map_err(|e| e.to_string())
}

/// A path in the app's cache folder, removed again when dropped.
pub(crate) struct TempPath(PathBuf);

impl TempPath {
    pub(crate) fn new(app: &AppHandle, name: &str) -> Result<Self, String> {
        let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("work");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let temp = Self(dir.join(name));
        temp.clear();
        Ok(temp)
    }

    pub(crate) fn path(&self) -> &Path {
        &self.0
    }

    fn clear(&self) {
        let _ = if self.0.is_dir() { fs::remove_dir_all(&self.0) } else { fs::remove_file(&self.0) };
    }
}

impl Drop for TempPath {
    fn drop(&mut self) {
        self.clear();
    }
}

/// A picked file as a normal path: the path itself, or a temporary copy of a `content://` file.
pub(crate) enum Local {
    Path(PathBuf),
    Copy(TempPath),
}

impl Local {
    pub(crate) fn of(app: &AppHandle, source: &str, temp_name: &str) -> Result<Self, String> {
        if !is_uri(source) {
            return Ok(Self::Path(source.into()));
        }
        let temp = TempPath::new(app, temp_name)?;
        copy_in(app, source, temp.path())?;
        Ok(Self::Copy(temp))
    }

    pub(crate) fn path(&self) -> &Path {
        match self {
            Self::Path(p) => p,
            Self::Copy(t) => t.path(),
        }
    }
}
