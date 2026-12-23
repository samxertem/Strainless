mod backup;
mod files;
#[cfg(desktop)]
mod learn;
mod phone;
mod picked;
mod seal;
mod sync;

use tauri_plugin_sql::{Migration, MigrationKind};

/// Must match the URL the frontend passes to `Database.load` (src/lib/db.ts).
const DB_URL: &str = "sqlite:strainless.db";

/// Migrations are append-only: never edit one that has shipped. sqlx stores a
/// checksum of each applied migration and refuses to start if the file changes.
const MIGRATIONS: &[(i64, &str, &str)] = &[
    (1, "initial schema", include_str!("../migrations/001_init.sql")),
    (2, "full-text search", include_str!("../migrations/002_search.sql")),
    (3, "settings and reminders", include_str!("../migrations/003_settings_reminders.sql")),
    (4, "journal and soft colours", include_str!("../migrations/004_journal_soft_colors.sql")),
    (5, "courses, library, highlights", include_str!("../migrations/005_courses_highlights.sql")),
    (6, "text inside files", include_str!("../migrations/006_file_text.sql")),
    (7, "exam topics", include_str!("../migrations/007_exam_topics.sql")),
    (8, "pen drawings", include_str!("../migrations/008_ink.sql")),
    (9, "folders and documents", include_str!("../migrations/009_folders.sql")),
    (10, "general categories", include_str!("../migrations/010_general_categories.sql")),
    (11, "attendance, academic calendar, grades, flashcards", include_str!("../migrations/011_student_life.sql")),
    (12, "sync between devices", include_str!("../migrations/012_sync.sql")),
];

/// Highest schema version this build understands; backups from newer builds are refused.
pub(crate) const LATEST_SCHEMA: i64 = MIGRATIONS[MIGRATIONS.len() - 1].0;

/// Ends the app completely, so the next start upgrades a restored database. Closing it the
/// normal way on Android keeps the process, and upgrades only run once per process.
#[tauri::command]
fn end_process() {
    std::process::exit(0);
}

#[tauri::command]
fn latest_schema_version() -> i64 {
    LATEST_SCHEMA
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations = MIGRATIONS
        .iter()
        .map(|&(version, description, sql)| Migration { version, description, sql, kind: MigrationKind::Up })
        .collect();

    tauri::Builder::default()
        .manage(sync::SyncState::default())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(DB_URL, migrations)
                .build(),
        )
        // Rust side only: opens files picked on a phone. The frontend has no fs permissions.
        .plugin(tauri_plugin_fs::init())
        .plugin(phone::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            latest_schema_version,
            end_process,
            phone::exact_alarms,
            phone::set_bars,
            phone::ask_exact_alarms,
            phone::take_shared,
            phone::pick_backup_folder,
            phone::save_backup,
            phone::update_widget,
            phone::nearby,
            files::import_file,
            files::import_bytes,
            files::stash_file,
            files::file_path,
            files::read_file,
            files::read_picked,
            files::open_file,
            files::delete_file,
            files::delete_owner_files,
            files::open_data_folder,
            files::scan_paths,
            files::export_folder,
            files::export_zip,
            files::write_calendar_file,
            files::import_journal_photo,
            files::journal_photo_path,
            files::delete_journal_photo,
            backup::backup_snapshot_path,
            backup::write_backup,
            backup::inspect_backup,
            backup::restore_backup,
            backup::prune_auto_backups,
            backup::set_backup_password,
            backup::backup_has_password,
            #[cfg(desktop)]
            learn::learn_open,
            #[cfg(desktop)]
            learn::learn_state,
            #[cfg(desktop)]
            learn::learn_hide,
            #[cfg(desktop)]
            learn::learn_close,
            #[cfg(desktop)]
            learn::learn_get,
            #[cfg(desktop)]
            learn::learn_switch,
            #[cfg(desktop)]
            learn::learn_download,
            sync::sync_status,
            sync::sync_start,
            sync::sync_invite,
            sync::sync_stop_inviting,
            sync::sync_join,
            sync::sync_now,
            sync::sync_typing,
            sync::sync_forget,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Strainless");
}
