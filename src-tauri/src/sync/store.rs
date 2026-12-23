//! What one device knows, and how the other device's changes are merged into it.
//!
//! Every row has a `uid` that is the same on both devices and the time of its last change
//! (migration 012). The newer version of a row wins; a deleted row counts as a change. When a
//! long text was edited on both devices since they last met, both texts are kept, one below the
//! other. Both devices apply the same rules to the same two versions, so they end up equal.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sqlx::sqlite::{SqliteConnectOptions, SqliteRow};
use sqlx::{ConnectOptions, Row as _, SqliteConnection};

use crate::files::{bare_name, safe_component};

type Res<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

struct Table {
    name: &'static str,
    /// (column, table it points to, whether the row can't exist without it)
    refs: &'static [(&'static str, &'static str, bool)],
    /// Long texts that are joined when both devices changed them.
    texts: &'static [&'static str],
    /// Folder on disk and the column with the owner's id, for rows that stand for a file.
    file: Option<(&'static str, Option<&'static str>)>,
}

const fn table(name: &'static str, refs: &'static [(&'static str, &'static str, bool)]) -> Table {
    Table { name, refs, texts: &[], file: None }
}

/// Parents come before their children.
const TABLES: [Table; 21] = [
    table("categories", &[]),
    table("courses", &[]),
    Table { texts: &["notes_md"], ..table("items", &[("category_id", "categories", true), ("repeat_next_id", "items", false)]) },
    table("course_sessions", &[("course_id", "courses", true)]),
    Table { texts: &["notes_md"], ..table("course_topics", &[("course_id", "courses", true)]) },
    table("folders", &[("course_id", "courses", false), ("item_id", "items", false), ("parent_id", "folders", false)]),
    Table { file: Some(("documents", None)), ..table("documents", &[("folder_id", "folders", false)]) },
    Table { file: Some(("attachments", Some("item_id"))), ..table("attachments", &[("item_id", "items", true), ("folder_id", "folders", false)]) },
    Table {
        file: Some(("courses", Some("course_id"))),
        ..table("course_files", &[("course_id", "courses", true), ("topic_id", "course_topics", false), ("folder_id", "folders", false)])
    },
    Table { texts: &["body_md"], ..table("course_notes", &[("course_id", "courses", true)]) },
    table("journal_days", &[]),
    Table { texts: &["body"], ..table("journal_blocks", &[]) },
    Table { texts: &["note"], ..table("annotations", &[]) },
    table("ink_strokes", &[]),
    table("academic_events", &[]),
    table("extra_classes", &[("course_id", "courses", true)]),
    table("attendance", &[("course_id", "courses", true)]),
    table("attendance_rules", &[("course_id", "courses", true)]),
    table("grade_parts", &[("course_id", "courses", true)]),
    table("exam_topics", &[("item_id", "items", true), ("topic_id", "course_topics", true)]),
    table("flashcards", &[("annotation_id", "annotations", true)]),
];

/// "course_file:12" in `file_ref` columns.
const FILE_KINDS: [(&str, &str); 3] = [("course_file", "course_files"), ("attachment", "attachments"), ("document", "documents")];
/// Images in notes, written as `(strainless-file:course_file/12)`.
const IMAGE: &str = "strainless-file:course_file/";
const JOURNAL: &str = "journal_days";

fn spec(name: &str) -> Res<&'static Table> {
    TABLES.iter().find(|t| t.name == name).ok_or_else(|| format!("unknown table: {name}"))
}

/// The expression that identifies a row, as in the triggers of migration 012.
fn key_of(table: &str) -> &'static str {
    match table {
        JOURNAL => "day",
        "attendance_rules" => "course_id",
        "flashcards" => "annotation_id",
        "exam_topics" => "item_id || '-' || topic_id",
        _ => "id",
    }
}

fn has_id(table: &str) -> bool {
    key_of(table) == "id"
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub(crate) struct Entry {
    tbl: String,
    uid: String,
    changed_at: String,
    synced_at: Option<String>,
    deleted: bool,
}

impl Entry {
    fn changed_since_sync(&self) -> bool {
        self.synced_at.as_ref().is_some_and(|s| &self.changed_at > s)
    }
}

/// Changed on both devices since they last met.
fn both_changed(a: &Entry, b: &Entry) -> bool {
    !a.deleted && !b.deleted && a.changed_at != b.changed_at && a.changed_since_sync() && b.changed_since_sync()
}

pub(crate) type Name = (String, String);

/// A row on its way to the other device: ids are replaced by uids.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub(crate) struct Row {
    tbl: String,
    uid: String,
    changed_at: String,
    values: Map<String, Value>,
}

#[derive(Default, Serialize, Clone, Debug, PartialEq)]
pub struct Report {
    /// Rows added, changed or removed here because of the other device.
    pub changed: usize,
    pub files: usize,
}

/// uid ↔ key on this device, for every row that exists.
#[derive(Default)]
struct Ids {
    uid: HashMap<Name, String>,
    key: HashMap<Name, String>,
}

impl Ids {
    fn uid_of(&self, table: &str, key: &str) -> Option<&String> {
        self.uid.get(&(table.to_string(), key.to_string()))
    }
    fn key_of(&self, table: &str, uid: &str) -> Option<&String> {
        self.key.get(&(table.to_string(), uid.to_string()))
    }
    fn add(&mut self, table: &str, uid: &str, key: &str) {
        self.uid.insert((table.into(), key.into()), uid.into());
        self.key.insert((table.into(), uid.into()), key.into());
    }
}

pub(crate) struct Store {
    dir: PathBuf,
    db: SqliteConnection,
    columns: HashMap<String, Vec<String>>,
}

impl Store {
    pub(crate) async fn open(dir: &Path) -> Res<Self> {
        let options = SqliteConnectOptions::new().filename(dir.join("strainless.db")).foreign_keys(true);
        Ok(Self { dir: dir.to_path_buf(), db: options.connect().await.map_err(err)?, columns: HashMap::new() })
    }

    async fn run(&mut self, sql: &str) -> Res<()> {
        sqlx::query(sql).execute(&mut self.db).await.map(|_| ()).map_err(err)
    }

    async fn text(&mut self, sql: &str) -> Res<String> {
        sqlx::query_scalar(sql).fetch_one(&mut self.db).await.map_err(err)
    }

    pub(crate) async fn now(&mut self) -> Res<String> {
        self.text("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')").await
    }

    pub(crate) async fn legacy_at(&mut self) -> Res<String> {
        self.text("SELECT ifnull(legacy_at, '') FROM sync_state").await
    }

    /// Makes rows from before syncing existed win against equally old ones, and only those.
    pub(crate) async fn favour_legacy_rows(&mut self) -> Res<()> {
        self.run("UPDATE sync_rows SET changed_at = changed_at || '+' WHERE synced_at IS NULL AND deleted = 0 AND changed_at NOT LIKE '%+' AND changed_at <= (SELECT legacy_at FROM sync_state)").await
    }

    /// How far apart two times are, in seconds.
    pub(crate) async fn seconds_between(&mut self, a: &str, b: &str) -> Res<f64> {
        sqlx::query_scalar("SELECT abs(julianday($1) - julianday($2)) * 86400.0").bind(a).bind(b).fetch_one(&mut self.db).await.map_err(err)
    }

    pub(crate) async fn schema(&mut self) -> Res<i64> {
        sqlx::query_scalar("SELECT MAX(version) FROM _sqlx_migrations").fetch_one(&mut self.db).await.map_err(err)
    }

    /// Nothing has been put in this app yet, apart from the categories it starts with.
    pub(crate) async fn is_new(&mut self) -> Res<bool> {
        let n: i64 = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM items) + EXISTS (SELECT 1 FROM courses) + EXISTS (SELECT 1 FROM journal_blocks) + EXISTS (SELECT 1 FROM documents)",
        )
        .fetch_one(&mut self.db)
        .await
        .map_err(err)?;
        Ok(n == 0)
    }

    pub(crate) async fn manifest(&mut self) -> Res<Vec<Entry>> {
        let rows = sqlx::query("SELECT tbl, uid, changed_at, synced_at, deleted FROM sync_rows").fetch_all(&mut self.db).await.map_err(err)?;
        rows.iter()
            .map(|r: &SqliteRow| {
                Ok(Entry {
                    tbl: r.try_get(0).map_err(err)?,
                    uid: r.try_get(1).map_err(err)?,
                    changed_at: r.try_get(2).map_err(err)?,
                    synced_at: r.try_get(3).map_err(err)?,
                    deleted: r.try_get(4).map_err(err)?,
                })
            })
            .collect()
    }

    async fn ids(&mut self) -> Res<Ids> {
        let rows: Vec<(String, String, String)> =
            sqlx::query_as("SELECT tbl, uid, row_key FROM sync_rows WHERE row_key IS NOT NULL").fetch_all(&mut self.db).await.map_err(err)?;
        let mut ids = Ids::default();
        for (tbl, uid, key) in rows {
            ids.add(&tbl, &uid, &key);
        }
        Ok(ids)
    }

    async fn columns(&mut self, table: &str) -> Res<Vec<String>> {
        if let Some(known) = self.columns.get(table) {
            return Ok(known.clone());
        }
        let sql = format!("SELECT name FROM pragma_table_info('{table}') WHERE name <> 'id'");
        let columns: Vec<String> = sqlx::query_scalar(&sql).fetch_all(&mut self.db).await.map_err(err)?;
        self.columns.insert(table.into(), columns.clone());
        Ok(columns)
    }

    async fn read_row(&mut self, table: &str, key: &str) -> Res<Option<Map<String, Value>>> {
        let pairs: Vec<String> = self.columns(table).await?.iter().map(|c| format!("'{c}', {c}")).collect();
        let sql = format!("SELECT json_object({}) FROM {table} WHERE {} = $1", pairs.join(", "), key_of(table));
        let query = sqlx::query_scalar::<_, String>(&sql);
        let query = if has_id(table) { query.bind(key.parse::<i64>().map_err(err)?) } else { query.bind(key) };
        let json = query.fetch_optional(&mut self.db).await.map_err(err)?;
        json.map(|j| serde_json::from_str(&j).map_err(err)).transpose()
    }

    /// The rows the other device asked for, with ids turned into uids.
    pub(crate) async fn rows(&mut self, wanted: &[Name]) -> Res<Vec<Row>> {
        let ids = self.ids().await?;
        let mut rows = Vec::new();
        for (tbl, uid) in wanted {
            let table = spec(tbl)?;
            let Some(key) = ids.key_of(tbl, uid).cloned() else { continue };
            let Some(mut values) = self.read_row(tbl, &key).await? else { continue };
            for (column, target, _) in table.refs {
                let id = values.get(*column).and_then(Value::as_i64);
                let uid = id.and_then(|id| ids.uid_of(target, &id.to_string()));
                values.insert((*column).into(), uid.map_or(Value::Null, |u| Value::String(u.clone())));
            }
            if let Some(Value::String(file_ref)) = values.get("file_ref") {
                let there = translate_ref(file_ref, |table, id| ids.uid_of(table, id).cloned());
                values.insert("file_ref".into(), there.map_or(Value::Null, Value::String));
            }
            for column in table.texts {
                if let Some(Value::String(text)) = values.get(*column) {
                    let text = translate_images(text, |id| ids.uid_of("course_files", id).cloned());
                    values.insert((*column).into(), Value::String(text));
                }
            }
            let changed_at: String = sqlx::query_scalar("SELECT changed_at FROM sync_rows WHERE tbl = $1 AND uid = $2")
                .bind(tbl)
                .bind(uid)
                .fetch_one(&mut self.db)
                .await
                .map_err(err)?;
            rows.push(Row { tbl: tbl.clone(), uid: uid.clone(), changed_at, values });
        }
        Ok(rows)
    }

    /// Writes the other device's changes, all or nothing. `adopt` is set on a new device, which
    /// takes over the categories of the other one instead of adding its own to them.
    pub(crate) async fn apply(&mut self, theirs: &[Entry], rows: Vec<Row>, adopt: bool) -> Res<Report> {
        self.run("BEGIN IMMEDIATE").await?;
        match self.apply_inside(theirs, rows, adopt).await {
            Ok((report, files)) => {
                self.run("COMMIT").await?;
                for file in files {
                    let _ = fs::remove_file(file);
                }
                Ok(report)
            }
            Err(e) => {
                let _ = self.run("ROLLBACK").await;
                Err(e)
            }
        }
    }

    async fn apply_inside(&mut self, theirs: &[Entry], mut rows: Vec<Row>, adopt: bool) -> Res<(Report, Vec<PathBuf>)> {
        self.run("UPDATE sync_state SET applying = 1").await?;
        if adopt {
            // First, so that the other device's categories can have their names.
            self.run("DELETE FROM categories").await?;
            self.run("DELETE FROM sync_rows WHERE tbl = 'categories'").await?;
        }
        let mine: HashMap<Name, Entry> = self.manifest().await?.into_iter().map(|e| ((e.tbl.clone(), e.uid.clone()), e)).collect();
        let their: HashMap<Name, &Entry> = theirs.iter().map(|e| ((e.tbl.clone(), e.uid.clone()), e)).collect();
        let mut ids = self.ids().await?;
        let mut report = Report::default();
        let mut leftover = Vec::new();

        let order: HashMap<&str, usize> = TABLES.iter().enumerate().map(|(i, t)| (t.name, i)).collect();
        rows.retain(|r| order.contains_key(r.tbl.as_str()));
        rows.sort_by_key(|r| order[r.tbl.as_str()]);

        // 1. Which rows are written, joining texts where both sides changed them.
        let mut write = Vec::new();
        for mut row in rows {
            let name = (row.tbl.clone(), row.uid.clone());
            if let (Some(m), Some(t)) = (mine.get(&name), their.get(&name)) {
                let newer = row.changed_at > m.changed_at;
                let table = spec(&row.tbl)?;
                if both_changed(m, t) && !table.texts.is_empty() {
                    let Some(own) = self.rows(std::slice::from_ref(&name)).await?.pop() else { continue };
                    let (mut win, lose) = if newer { (row, own) } else { (own, row) };
                    let mut joined = false;
                    for column in table.texts {
                        let (a, b) = (text_in(&win.values, column), text_in(&lose.values, column));
                        let both = join_texts(a, b);
                        joined |= both != a;
                        win.values.insert((*column).into(), Value::String(both));
                    }
                    if joined {
                        win.changed_at.push('+'); // later than both versions, and the same on both devices
                    } else if !newer {
                        continue;
                    }
                    row = win;
                } else if !newer {
                    continue;
                }
            }
            write.push(row);
        }

        // 2. New rows, again and again until all that can be placed are: a folder may come before
        // the folder it is in. What points to something that isn't here waits for the next meeting.
        let mut written = Vec::new();
        let mut waiting = write;
        loop {
            let before = waiting.len();
            for row in std::mem::take(&mut waiting) {
                if ids.key_of(&row.tbl, &row.uid).is_some() {
                    written.push(row);
                } else if let Some(key) = self.insert(&row, &ids).await? {
                    ids.add(&row.tbl, &row.uid, &key);
                    written.push(row);
                } else {
                    waiting.push(row);
                }
            }
            if waiting.is_empty() || waiting.len() == before {
                break;
            }
        }
        for row in &written {
            let key = ids.key_of(&row.tbl, &row.uid).cloned().expect("inserted above");
            let Some(unused) = self.update(row, &key, &ids).await? else { continue };
            leftover.extend(unused);
            self.remember(&row.tbl, &row.uid, Some(&key), &row.changed_at).await?;
            report.changed += 1;
        }

        // 3. What was deleted there, unless something was added to it here in the meantime.
        for t in theirs.iter().filter(|t| t.deleted) {
            let Some(m) = mine.get(&(t.tbl.clone(), t.uid.clone())) else { continue };
            if m.deleted || t.changed_at <= m.changed_at || spec(&t.tbl).is_err() {
                continue;
            }
            // Gone already if its parent was deleted just before.
            let key: Option<Option<String>> = sqlx::query_scalar("SELECT row_key FROM sync_rows WHERE tbl = $1 AND uid = $2")
                .bind(&t.tbl)
                .bind(&t.uid)
                .fetch_optional(&mut self.db)
                .await
                .map_err(err)?;
            if let Some(Some(key)) = key {
                if self.has_newer_children(&t.tbl, &key, &t.changed_at).await? {
                    let now = self.now().await?;
                    self.remember(&t.tbl, &t.uid, Some(&key), &now).await?;
                    continue;
                }
                leftover.extend(self.files_under(&t.tbl, &key).await?);
                self.delete(&t.tbl, &key).await?;
                report.changed += 1;
            }
            self.remember(&t.tbl, &t.uid, None, &t.changed_at).await?;
        }

        self.run("UPDATE sync_state SET applying = 0").await?;
        Ok((report, leftover))
    }

    async fn remember(&mut self, table: &str, uid: &str, key: Option<&str>, changed_at: &str) -> Res<()> {
        sqlx::query(
            "INSERT INTO sync_rows (tbl, uid, row_key, changed_at, deleted) VALUES ($1, $2, $3, $4, $3 IS NULL)
             ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = excluded.deleted",
        )
        .bind(table)
        .bind(uid)
        .bind(key)
        .bind(changed_at)
        .execute(&mut self.db)
        .await
        .map(|_| ())
        .map_err(err)
    }

    /// Values as this device stores them. `None` when the row needs something that isn't here.
    fn localize(&self, row: &Row, ids: &Ids) -> Res<Option<Map<String, Value>>> {
        let table = spec(&row.tbl)?;
        let mut values = row.values.clone();
        for (column, target, required) in table.refs {
            let uid = values.get(*column).and_then(Value::as_str);
            let id = uid.and_then(|uid| ids.key_of(target, uid)).and_then(|k| k.parse::<i64>().ok());
            if id.is_none() && (*required || uid.is_some()) {
                return Ok(None);
            }
            values.insert((*column).into(), id.into());
        }
        if values.contains_key("file_ref") {
            let here = values["file_ref"].as_str().and_then(|r| translate_ref(r, |table, uid| ids.key_of(table, uid).cloned()));
            let Some(here) = here else { return Ok(None) };
            values.insert("file_ref".into(), here.into());
        }
        for column in table.texts {
            if let Some(Value::String(text)) = values.get(*column) {
                let text = translate_images(text, |uid| ids.key_of("course_files", uid).cloned());
                values.insert((*column).into(), text.into());
            }
        }
        Ok(Some(values))
    }

    async fn insert(&mut self, row: &Row, ids: &Ids) -> Res<Option<String>> {
        // An item whose category isn't here any more still has to go somewhere.
        let mut row = row.clone();
        if row.tbl == "items" && ids.key_of("categories", text_in(&row.values, "category_id")).is_none() {
            let first: Option<String> = sqlx::query_scalar("SELECT uid FROM sync_rows WHERE tbl = 'categories' AND deleted = 0 ORDER BY CAST(row_key AS INTEGER) LIMIT 1")
                .fetch_optional(&mut self.db)
                .await
                .map_err(err)?;
            row.values.insert("category_id".into(), first.into());
        }
        let Some(mut values) = self.localize(&row, ids)? else { return Ok(None) };
        let table = spec(&row.tbl)?;
        if let Some((area, owner)) = table.file {
            let owner = owner.map_or(0, |c| values[c].as_i64().unwrap_or(0));
            let name = safe_component(text_in(&values, "stored_name"));
            let name = self.free_name(table.name, table.file.unwrap().1, area, owner, &name).await?;
            values.insert("stored_name".into(), name.into());
        }
        self.make_name_free(&row.tbl, None, &mut values).await?;

        let columns: Vec<String> = self.columns(&row.tbl).await?.into_iter().filter(|c| values.contains_key(c)).collect();
        let marks: Vec<String> = (1..=columns.len()).map(|i| format!("${i}")).collect();
        let sql = format!("INSERT INTO {} ({}) VALUES ({}) RETURNING CAST({} AS TEXT)", row.tbl, columns.join(", "), marks.join(", "), key_of(&row.tbl));
        let mut query = sqlx::query_scalar::<_, String>(&sql);
        for c in &columns {
            query = match &values[c] {
                Value::Null => query.bind(None::<String>),
                Value::Bool(b) => query.bind(*b),
                Value::Number(n) if n.is_i64() => query.bind(n.as_i64()),
                Value::Number(n) => query.bind(n.as_f64()),
                Value::String(s) => query.bind(s.clone()),
                other => query.bind(other.to_string()),
            };
        }
        query.fetch_one(&mut self.db).await.map(Some).map_err(|e| format!("{}: {e}", row.tbl))
    }

    /// Sets every column. Returns files that are no longer used, or `None` when the row has to wait.
    async fn update(&mut self, row: &Row, key: &str, ids: &Ids) -> Res<Option<Vec<PathBuf>>> {
        let Some(mut values) = self.localize(row, ids)? else { return Ok(None) };
        let table = spec(&row.tbl)?;
        let mut unused = vec![];
        if let Some((_, owner)) = table.file {
            // The file keeps its place on this device.
            values.remove("stored_name");
            owner.map(|o| values.remove(o));
        }
        if row.tbl == JOURNAL {
            if let Some(Value::String(photo)) = values.get("mood_photo") {
                bare_name(photo)?;
            }
            let old: Option<Option<String>> = sqlx::query_scalar("SELECT mood_photo FROM journal_days WHERE day = $1").bind(key).fetch_optional(&mut self.db).await.map_err(err)?;
            if let Some(Some(old)) = old {
                // Fetched again: another photo can have the same name.
                let kept = values.get("mood_photo").and_then(Value::as_str) == Some(old.as_str());
                if !kept {
                    unused.push(self.dir.join("journal").join(journal_day(key)?).join(bare_name(&old)?));
                }
            }
        }
        self.make_name_free(&row.tbl, Some(key), &mut values).await?;

        let columns: Vec<String> = self.columns(&row.tbl).await?.into_iter().filter(|c| values.contains_key(c)).collect();
        let sets: Vec<String> = columns.iter().enumerate().map(|(i, c)| format!("{c} = ${}", i + 1)).collect();
        let sql = format!("UPDATE {} SET {} WHERE {} = ${}", row.tbl, sets.join(", "), key_of(&row.tbl), columns.len() + 1);
        let mut query = sqlx::query(&sql);
        for c in &columns {
            query = match &values[c] {
                Value::Null => query.bind(None::<String>),
                Value::Bool(b) => query.bind(*b),
                Value::Number(n) if n.is_i64() => query.bind(n.as_i64()),
                Value::Number(n) => query.bind(n.as_f64()),
                Value::String(s) => query.bind(s.clone()),
                other => query.bind(other.to_string()),
            };
        }
        let query = if has_id(&row.tbl) || matches!(row.tbl.as_str(), "attendance_rules" | "flashcards") { query.bind(key.parse::<i64>().map_err(err)?) } else { query.bind(key.to_string()) };
        query.execute(&mut self.db).await.map_err(|e| format!("{}: {e}", row.tbl))?;
        Ok(Some(unused))
    }

    /// Two courses (or categories) can't share a name: a different one that arrives gets a number.
    async fn make_name_free(&mut self, table: &str, key: Option<&str>, values: &mut Map<String, Value>) -> Res<()> {
        if table != "courses" && table != "categories" {
            return Ok(());
        }
        let wanted = text_in(values, "name").to_string();
        let own = key.and_then(|k| k.parse::<i64>().ok()).unwrap_or(-1);
        for n in 1.. {
            let name = if n == 1 { wanted.clone() } else { format!("{wanted} ({n})") };
            let taken: bool = sqlx::query_scalar(&format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE name = $1 AND id <> $2)"))
                .bind(&name)
                .bind(own)
                .fetch_one(&mut self.db)
                .await
                .map_err(err)?;
            if !taken {
                values.insert("name".into(), name.into());
                break;
            }
        }
        Ok(())
    }

    /// A stored name no other row uses, even one whose file hasn't arrived yet.
    async fn free_name(&mut self, table: &str, owner_column: Option<&str>, area: &str, owner: i64, name: &str) -> Res<String> {
        let dir = self.dir.join(area).join(owner.to_string());
        let taken: Vec<String> = sqlx::query_scalar(&format!("SELECT lower(stored_name) FROM {table} WHERE {} = $1", owner_column.unwrap_or("0")))
            .bind(owner)
            .fetch_all(&mut self.db)
            .await
            .map_err(err)?;
        let taken: HashSet<String> = taken.into_iter().collect();
        let mut candidate = name.to_string();
        let mut n = 1;
        while taken.contains(&candidate.to_lowercase()) || dir.join(&candidate).exists() {
            n += 1;
            let (stem, ext) = name.rsplit_once('.').map_or((name, String::new()), |(s, e)| (s, format!(".{e}")));
            candidate = format!("{stem} ({n}){ext}");
        }
        Ok(candidate)
    }

    async fn has_newer_children(&mut self, table: &str, key: &str, than: &str) -> Res<bool> {
        for child in &TABLES {
            for (column, target, _) in child.refs {
                if *target != table || table == "categories" {
                    continue;
                }
                let sql = format!(
                    "SELECT EXISTS (SELECT 1 FROM {0} JOIN sync_rows s ON s.tbl = '{0}' AND s.row_key = CAST({1} AS TEXT) WHERE {0}.{column} = $1 AND s.changed_at > $2)",
                    child.name,
                    key_of(child.name)
                );
                let found: bool = sqlx::query_scalar(&sql).bind(key.parse::<i64>().map_err(err)?).bind(than).fetch_one(&mut self.db).await.map_err(err)?;
                if found {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    async fn delete(&mut self, table: &str, key: &str) -> Res<()> {
        if table == "categories" {
            let other: Option<i64> = sqlx::query_scalar("SELECT id FROM categories WHERE id <> $1 ORDER BY sort_order, id LIMIT 1").bind(key.parse::<i64>().map_err(err)?).fetch_optional(&mut self.db).await.map_err(err)?;
            let Some(other) = other else { return Ok(()) };
            sqlx::query("UPDATE items SET category_id = $1 WHERE category_id = $2").bind(other).bind(key.parse::<i64>().map_err(err)?).execute(&mut self.db).await.map_err(err)?;
        }
        let sql = format!("DELETE FROM {table} WHERE CAST({} AS TEXT) = $1", key_of(table));
        sqlx::query(&sql).bind(key).execute(&mut self.db).await.map(|_| ()).map_err(err)
    }

    /// Files on disk that go when this row goes.
    async fn files_under(&mut self, table: &str, key: &str) -> Res<Vec<PathBuf>> {
        let sql = match table {
            "courses" => "SELECT 'courses/' || course_id, stored_name FROM course_files WHERE CAST(course_id AS TEXT) = $1",
            "items" => "SELECT 'attachments/' || item_id, stored_name FROM attachments WHERE CAST(item_id AS TEXT) = $1",
            "course_files" => "SELECT 'courses/' || course_id, stored_name FROM course_files WHERE CAST(id AS TEXT) = $1",
            "attachments" => "SELECT 'attachments/' || item_id, stored_name FROM attachments WHERE CAST(id AS TEXT) = $1",
            "documents" => "SELECT 'documents/0', stored_name FROM documents WHERE CAST(id AS TEXT) = $1",
            JOURNAL => "SELECT 'journal/' || day, mood_photo FROM journal_days WHERE day = $1 AND mood_photo IS NOT NULL",
            _ => return Ok(vec![]),
        };
        let found: Vec<(String, String)> = sqlx::query_as(sql).bind(key).fetch_all(&mut self.db).await.map_err(err)?;
        found.into_iter().map(|(folder, name)| Ok(self.dir.join(folder).join(bare_name(&name)?))).collect()
    }
    /// Rows that stand for a file: (table, uid, where the file belongs).
    async fn file_rows(&mut self) -> Res<Vec<(String, String, PathBuf)>> {
        let sql = "SELECT s.tbl, s.uid, f.folder, f.name FROM (
              SELECT 'course_files' AS tbl, CAST(id AS TEXT) AS k, 'courses/' || course_id AS folder, stored_name AS name FROM course_files
              UNION ALL SELECT 'attachments', CAST(id AS TEXT), 'attachments/' || item_id, stored_name FROM attachments
              UNION ALL SELECT 'documents', CAST(id AS TEXT), 'documents/0', stored_name FROM documents
              UNION ALL SELECT 'journal_days', day, 'journal/' || day, mood_photo FROM journal_days WHERE mood_photo IS NOT NULL
            ) f JOIN sync_rows s ON s.tbl = f.tbl AND s.row_key = f.k";
        let rows: Vec<(String, String, String, String)> = sqlx::query_as(sql).fetch_all(&mut self.db).await.map_err(err)?;
        let mut found = Vec::new();
        for (tbl, uid, folder, name) in rows {
            let day_ok = tbl != JOURNAL || journal_day(&uid).is_ok();
            if let (true, Ok(name)) = (day_ok, bare_name(&name)) {
                found.push((tbl, uid, self.dir.join(folder).join(name)));
            }
        }
        Ok(found)
    }

    /// Files that belong to rows here but aren't on this device, plus changed journal photos.
    /// Looking at the disk means that an interrupted sync simply continues next time.
    pub(crate) async fn missing_files(&mut self, changed_days: &HashSet<String>) -> Res<Vec<(Name, PathBuf)>> {
        let rows = self.file_rows().await?;
        Ok(rows.into_iter().filter(|(t, uid, path)| !path.exists() || (t == JOURNAL && changed_days.contains(uid))).map(|(t, u, p)| ((t, u), p)).collect())
    }

    pub(crate) async fn files(&mut self) -> Res<HashMap<Name, PathBuf>> {
        Ok(self.file_rows().await?.into_iter().map(|(t, u, p)| ((t, u), p)).collect())
    }

    /// Both devices now agree on everything that changed up to `until`.
    pub(crate) async fn mark_synced(&mut self, until: &str) -> Res<()> {
        sqlx::query("UPDATE sync_rows SET synced_at = changed_at WHERE changed_at <= $1").bind(format!("{until}+")).execute(&mut self.db).await.map(|_| ()).map_err(err)
    }
}

/// The rows to ask the other device for.
pub(crate) fn wanted(mine: &[Entry], theirs: &[Entry]) -> Vec<Name> {
    let mine: HashMap<(&str, &str), &Entry> = mine.iter().map(|e| ((e.tbl.as_str(), e.uid.as_str()), e)).collect();
    theirs
        .iter()
        .filter(|t| !t.deleted)
        .filter(|t| match mine.get(&(t.tbl.as_str(), t.uid.as_str())) {
            None => true,
            Some(m) => t.changed_at > m.changed_at || (both_changed(m, t) && spec(&t.tbl).is_ok_and(|s| !s.texts.is_empty())),
        })
        .map(|t| (t.tbl.clone(), t.uid.clone()))
        .collect()
}

pub(crate) fn without_categories(entries: Vec<Entry>) -> Vec<Entry> {
    entries.into_iter().filter(|e| e.tbl != "categories").collect()
}

pub(crate) fn journal_days_in(rows: &[Row]) -> HashSet<String> {
    rows.iter().filter(|r| r.tbl == JOURNAL).map(|r| r.uid.clone()).collect()
}

fn journal_day(day: &str) -> Res<&str> {
    let valid = day.len() == 10 && day.chars().all(|c| c.is_ascii_digit() || c == '-');
    valid.then_some(day).ok_or_else(|| format!("invalid journal day: {day}"))
}

fn text_in<'a>(values: &'a Map<String, Value>, column: &str) -> &'a str {
    values.get(column).and_then(Value::as_str).unwrap_or("")
}

/// Both texts, the newer first. Just one of them if it already contains the other.
fn join_texts(newer: &str, older: &str) -> String {
    let (n, o) = (newer.trim(), older.trim());
    if n.contains(o) {
        newer.into()
    } else if o.contains(n) {
        older.into()
    } else {
        format!("{n}\n\n———\n\n{o}")
    }
}

fn translate_ref(file_ref: &str, find: impl Fn(&str, &str) -> Option<String>) -> Option<String> {
    let (kind, id) = file_ref.split_once(':')?;
    let table = FILE_KINDS.iter().find(|(k, _)| *k == kind)?.1;
    find(table, id).map(|other| format!("{kind}:{other}"))
}

fn translate_images(text: &str, find: impl Fn(&str) -> Option<String>) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(IMAGE) {
        let from = at + IMAGE.len();
        out.push_str(&rest[..from]);
        rest = &rest[from..];
        let end = rest.find(')').unwrap_or(rest.len());
        out.push_str(&find(&rest[..end]).unwrap_or_else(|| rest[..end].to_string()));
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}
