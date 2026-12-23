//! Two devices with real databases, meeting over a real local connection.

use super::session;
use super::store::Store;
use super::*;
use crate::MIGRATIONS;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, SqliteConnection};
use std::collections::BTreeMap;
use tauri::async_runtime::block_on;

struct Device {
    dir: PathBuf,
    db: SqliteConnection,
}

impl Device {
    fn new(name: &str) -> Self {
        Self::updated(name, "")
    }

    /// A device whose data is from the version before syncing.
    fn updated(name: &str, old_data: &str) -> Self {
        static N: AtomicU32 = AtomicU32::new(0);
        let n = N.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("strainless-sync-{}-{n}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let options = SqliteConnectOptions::new().filename(dir.join("strainless.db")).create_if_missing(true).foreign_keys(true).synchronous(sqlx::sqlite::SqliteSynchronous::Off);
        let mut device = Self { db: block_on(options.connect()).unwrap(), dir };
        for (version, _, sql) in MIGRATIONS {
            if *version == 12 {
                device.run(old_data);
            }
            block_on(sqlx::raw_sql(sql).execute(&mut device.db)).unwrap();
        }
        device.run(&format!("CREATE TABLE _sqlx_migrations (version INTEGER); INSERT INTO _sqlx_migrations VALUES ({})", crate::LATEST_SCHEMA));
        device
    }

    fn run(&mut self, sql: &str) {
        block_on(sqlx::raw_sql(sql).execute(&mut self.db)).unwrap_or_else(|e| panic!("{sql}: {e}"));
        // Times have milliseconds; two changes in the same one would be a tie.
        std::thread::sleep(Duration::from_millis(2));
    }

    fn get(&mut self, sql: &str) -> String {
        block_on(sqlx::query_scalar::<_, Option<String>>(&format!("SELECT CAST(({sql}) AS TEXT)")).fetch_one(&mut self.db)).unwrap().unwrap_or_default()
    }

    fn file(&self, path: &str, contents: &str) {
        let path = self.dir.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, contents).unwrap();
    }

    fn read(&self, path: &str) -> String {
        fs::read_to_string(self.dir.join(path)).unwrap_or_else(|_| "missing".into())
    }

    /// Everything, in a form that is comparable between devices.
    fn contents(&self) -> BTreeMap<String, String> {
        let mut store = block_on(Store::open(&self.dir)).unwrap();
        let entries = block_on(store.manifest()).unwrap();
        let live: Vec<_> = serde_json::from_value::<Vec<serde_json::Value>>(serde_json::to_value(&entries).unwrap())
            .unwrap()
            .into_iter()
            .filter(|e| e["deleted"] == false)
            .map(|e| (e["tbl"].as_str().unwrap().to_string(), e["uid"].as_str().unwrap().to_string()))
            .collect();
        let rows = serde_json::to_value(block_on(store.rows(&live)).unwrap()).unwrap();
        rows.as_array()
            .unwrap()
            .iter()
            .map(|r| {
                let mut values = r["values"].clone();
                values.as_object_mut().unwrap().remove("stored_name");
                (format!("{} {}", r["tbl"], r["uid"]), format!("{} {values}", r["changed_at"]))
            })
            .collect()
    }
}

/// `a` calls `b`.
fn sync(a: &Device, b: &Device) -> (Report, Report) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let secret = [7; 32];
    let me = |id: &str| Me { device_id: id.into(), name: id.into(), port: 1, secret: None };
    let dir = b.dir.clone();
    let answering = std::thread::spawn(move || {
        let mut channel = Channel::accept(listener.accept().unwrap().0, |_| Some(secret)).unwrap();
        session::run(&mut channel, &dir, &me("b"), false).unwrap().1
    });
    let mut channel = Channel::connect(TcpStream::connect(address).unwrap(), [1; 16], &secret).unwrap();
    let report = session::run(&mut channel, &a.dir, &me("a"), true).unwrap().1;
    (report, answering.join().unwrap())
}

fn same(a: &Device, b: &Device) {
    let (a, b) = (a.contents(), b.contents());
    for (k, v) in &a {
        assert_eq!(Some(v), b.get(k), "{k}");
    }
    assert_eq!(a.len(), b.len());
}

/// A computer with a bit of everything.
fn full() -> Device {
    let mut d = Device::new("computer");
    d.run("INSERT INTO items (title, category_id) VALUES ('shifts the ids', 1); DELETE FROM items");
    d.run("INSERT INTO courses (name, title) VALUES ('EE 301', 'Signals')");
    d.run("INSERT INTO course_topics (course_id, title) VALUES (1, 'Fourier')");
    d.run("INSERT INTO folders (course_id, name) VALUES (1, 'Slides'); INSERT INTO folders (course_id, parent_id, name) VALUES (1, 1, 'Old')");
    d.run("INSERT INTO course_files (course_id, topic_id, folder_id, original_name, stored_name, size) VALUES (1, 1, 2, 'Week 3.pdf', 'Week 3.pdf', 6)");
    d.file("courses/1/Week 3.pdf", "slides");
    d.run("INSERT INTO course_notes (course_id, title, body_md) VALUES (1, 'n', 'see ![x](strainless-file:course_file/1) there')");
    d.run("INSERT INTO annotations (file_ref, quote, starred) VALUES ('course_file:1', 'T is the period', 1); INSERT INTO flashcards (annotation_id) VALUES (1)");
    d.run("INSERT INTO ink_strokes (file_ref, location, tool, color, width, points) VALUES ('course_file:1', 0, 'pen', '#fff', 0.004, '[1,2]')");
    d.run("INSERT INTO items (title, category_id, due_at, notes_md) VALUES ('Final', 4, '2027-01-04', 'çalış')");
    d.run("INSERT INTO exam_topics (item_id, topic_id) VALUES (2, 1)");
    d.run("INSERT INTO attachments (item_id, original_name, stored_name) VALUES (2, 'q.pdf', 'q.pdf')");
    d.file("attachments/2/q.pdf", "questions");
    d.run("INSERT INTO attendance_rules (course_id, percent) VALUES (1, 70); INSERT INTO attendance (course_id, day, start_time, end_time, status) VALUES (1, '2026-12-01', '09:00', '10:00', 'missed')");
    d.run("INSERT INTO journal_days (day, mood_photo) VALUES ('2026-12-01', 'sky.jpg'); INSERT INTO journal_blocks (day, body) VALUES ('2026-12-01', 'calm')");
    d.file("journal/2026-12-01/sky.jpg", "blue");
    d.run("INSERT INTO documents (original_name, stored_name) VALUES ('CV.pdf', 'CV.pdf')");
    d.file("documents/0/CV.pdf", "cv");
    d
}

#[test]
fn a_new_phone_gets_everything_and_ids_are_translated() {
    let mut a = full();
    a.run("UPDATE categories SET name = 'Vizeler' WHERE name = 'Midterms'; DELETE FROM categories WHERE name = 'Research'");
    let mut b = Device::new("phone");
    // Same name, but started out as something else: a device in another language.
    b.run("UPDATE categories SET name = 'Vizeler' WHERE name = 'Quizzes'");
    let (_, there) = sync(&b, &a);
    assert_eq!(there, Report::default(), "a new phone has nothing to add");
    same(&a, &b);
    assert_eq!(b.get("SELECT count(*) FROM categories"), a.get("SELECT count(*) FROM categories"));
    assert_eq!(b.get("SELECT count(*) FROM categories WHERE name LIKE '%(2)'"), "0");
    assert_eq!(b.get("SELECT count(*) FROM categories WHERE name = 'Research'"), "0", "categories are taken over");
    let item = b.get("SELECT id FROM items WHERE title = 'Final'");
    assert_ne!(item, "2", "ids differ between devices");
    assert_eq!(b.read(&format!("attachments/{item}/q.pdf")), "questions");
    assert_eq!(b.read("courses/1/Week 3.pdf"), "slides");
    assert_eq!(b.read("journal/2026-12-01/sky.jpg"), "blue");
    assert_eq!(b.read("documents/0/CV.pdf"), "cv");
    assert_eq!(b.get("SELECT p.name FROM course_files f JOIN folders c ON c.id = f.folder_id JOIN folders p ON p.id = c.parent_id"), "Slides");
    assert_eq!(sync(&a, &b), (Report::default(), Report::default()), "nothing left to do");
}

#[test]
fn courses_made_on_both_devices_become_one() {
    let (mut a, mut b) = (Device::new("a"), Device::new("b"));
    b.run("INSERT INTO courses (name) VALUES ('MATH 101')");
    for d in [&mut a, &mut b] {
        d.run("INSERT INTO courses (name) VALUES ('EE 301')");
        d.run("INSERT INTO attendance (course_id, day, start_time, end_time, status) SELECT id, '2026-12-01', '09:00', '10:00', 'went' FROM courses WHERE name = 'EE 301'");
    }
    a.run("INSERT INTO course_topics (course_id, title) VALUES (1, 'Fourier')");
    b.run("UPDATE attendance SET status = 'missed'");
    sync(&a, &b);
    same(&a, &b);
    assert_eq!(a.get("SELECT group_concat(name) FROM (SELECT name FROM courses ORDER BY name)"), "EE 301,MATH 101");
    assert_eq!(a.get("SELECT group_concat(status) FROM attendance"), "missed", "the newer answer");
    assert_eq!(b.get("SELECT c.name FROM course_topics t JOIN courses c ON c.id = t.course_id"), "EE 301");
}

#[test]
fn deleting_and_editing_travel_both_ways() {
    let (mut a, mut b) = (full(), Device::new("b"));
    sync(&a, &b);
    a.run("UPDATE items SET title = 'Final exam', status = 'done'");
    b.run("DELETE FROM course_files");
    b.run("INSERT INTO items (title, category_id) SELECT 'from the phone', min(id) FROM categories");
    sync(&b, &a);
    same(&a, &b);
    assert_eq!(b.get("SELECT status FROM items WHERE title = 'Final exam'"), "done");
    assert_eq!(a.get("SELECT count(*) FROM course_files"), "0");
    assert_eq!(a.read("courses/1/Week 3.pdf"), "missing", "the file goes too");
    assert_eq!(a.get("SELECT count(*) FROM items"), "2");
    a.run("DELETE FROM courses");
    sync(&a, &b);
    same(&a, &b);
    assert_eq!(b.get("SELECT count(*) FROM courses"), "0");
    assert_eq!(b.get("SELECT count(*) FROM attendance"), "0");
}

#[test]
fn notes_written_on_both_devices_are_both_kept() {
    let (mut a, mut b) = (full(), Device::new("b"));
    sync(&a, &b);
    a.run("UPDATE items SET notes_md = 'written on the computer'");
    b.run("UPDATE items SET notes_md = 'written on the phone', priority = 3");
    sync(&a, &b);
    same(&a, &b);
    assert_eq!(a.get("SELECT notes_md FROM items"), "written on the phone\n\n———\n\nwritten on the computer");
    assert_eq!(a.get("SELECT priority FROM items"), "3");
    assert_eq!(sync(&b, &a), (Report::default(), Report::default()));
    // A longer version of the same note replaces the shorter one.
    a.run("UPDATE journal_blocks SET body = 'calm. slept well'");
    b.run("UPDATE journal_blocks SET body = 'calm.'");
    sync(&a, &b);
    same(&a, &b);
    assert_eq!(b.get("SELECT body FROM journal_blocks"), "calm. slept well");
}

#[test]
fn something_new_in_a_deleted_course_saves_the_course() {
    let (mut a, mut b) = (full(), Device::new("b"));
    sync(&a, &b);
    a.run("DELETE FROM courses");
    b.run("INSERT INTO course_notes (course_id, title, body_md) VALUES (1, 'important', 'do not lose me')");
    sync(&a, &b);
    sync(&a, &b);
    same(&a, &b);
    assert_eq!(a.get("SELECT n.body_md FROM course_notes n JOIN courses c ON c.id = n.course_id"), "do not lose me");
}

#[test]
fn the_same_old_data_with_different_edits_ends_up_equal() {
    let old = "INSERT INTO courses (name, term_start, created_at) VALUES ('EE 301', '2026-09-01', '2026-09-10T10:00:00.000Z');
               INSERT INTO course_topics (course_id, title, created_at, updated_at) VALUES (1, 'Fourier', '2026-09-10T10:00:00.000Z', '2026-09-10T10:00:00.000Z');";
    // On the computer it went on for a while; the phone got the backup from before.
    let edits = "UPDATE courses SET term_start = '2026-09-21'; UPDATE course_topics SET status = 'done', updated_at = '2026-10-20T10:00:00.000Z';
                 INSERT INTO items (title, category_id, created_at, updated_at) VALUES ('later', 1, '2026-11-01T10:00:00.000Z', '2026-11-01T10:00:00.000Z');";
    for phone_calls in [true, false] {
        let (mut computer, mut phone) = (Device::updated("computer", &format!("{old}{edits}")), Device::updated("phone", old));
        phone.run("INSERT INTO course_notes (course_id, title) VALUES (1, 'written on the phone')");
        if phone_calls { sync(&phone, &computer) } else { sync(&computer, &phone) };
        same(&computer, &phone);
        assert_eq!(phone.get("SELECT term_start FROM courses"), "2026-09-21");
        assert_eq!(phone.get("SELECT status FROM course_topics"), "done");
        assert_eq!(computer.get("SELECT title FROM course_notes"), "written on the phone");
        assert_eq!(sync(&phone, &computer), (Report::default(), Report::default()));
    }
}

#[test]
fn a_file_that_did_not_arrive_is_fetched_next_time() {
    let (a, b) = (full(), Device::new("b"));
    sync(&a, &b);
    fs::remove_file(b.dir.join("courses/1/Week 3.pdf")).unwrap();
    assert_eq!(sync(&a, &b).1.files, 1);
    assert_eq!(b.read("courses/1/Week 3.pdf"), "slides");
}

#[test]
fn only_devices_with_the_secret_get_in() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let answering = std::thread::spawn(move || Channel::accept(listener.accept().unwrap().0, |_| Some([1; 32])).err().unwrap());
    let refused = Channel::connect(TcpStream::connect(address).unwrap(), PAIRING, &[2; 32]).err().unwrap();
    assert_eq!((refused.as_str(), answering.join().unwrap().as_str()), ("refused", "wrong code"));
    assert_eq!(clean_code(" k7qf2-mxp9d"), "K7QF2MXP9D");
    assert_eq!(clean_code(&new_code().unwrap()).len(), CODE_LENGTH);
}

/// Hundreds of random changes on both devices always end in the same place.
fn random_changes(seed: u64) {
    let (mut a, mut b) = (full(), Device::new("b"));
    let mut state = seed * 7919;
    let mut next = move |n: u64| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state % n
    };
    for round in 0..5 {
        for step in 0..24 {
            let d = if next(2) == 0 { &mut a } else { &mut b };
            let pick = |t: &str, n: u64| format!("(SELECT id FROM {t} ORDER BY id LIMIT 1 OFFSET {n} % max(1, (SELECT count(*) FROM {t})))");
            let (n, tag) = (next(50), format!("{seed}-{round}-{step}"));
            match next(14) {
                0 => d.run(&format!("INSERT OR IGNORE INTO courses (name) VALUES ('C {}')", n % 4)),
                1 => d.run(&format!("INSERT INTO items (title, category_id) VALUES ('{tag}', {})", pick("categories", n))),
                2 => d.run(&format!("UPDATE items SET notes_md = notes_md || '{tag}' WHERE id = {}", pick("items", n))),
                3 => d.run(&format!("DELETE FROM items WHERE id = {}", pick("items", n))),
                4 => d.run(&format!("INSERT INTO course_topics (course_id, title) SELECT {0}, '{tag}' WHERE {0} IS NOT NULL", pick("courses", n))),
                5 if n < 15 => d.run(&format!("DELETE FROM courses WHERE id = {}", pick("courses", n))),
                6 => d.run(&format!("INSERT INTO folders (course_id, parent_id, name) SELECT course_id, id, '{tag}' FROM folders WHERE id = {}", pick("folders", n))),
                7 => d.run(&format!("INSERT INTO course_files (course_id, topic_id, original_name, stored_name) SELECT course_id, id, 'a.pdf', '{tag}.pdf' FROM course_topics WHERE id = {}", pick("course_topics", n))),
                8 => d.run(&format!("INSERT OR IGNORE INTO exam_topics SELECT {0}, {1} WHERE {0} IS NOT NULL AND {1} IS NOT NULL", pick("items", n), pick("course_topics", n))),
                9 => d.run(&format!("UPDATE course_topics SET notes_md = '{tag}', status = 'done' WHERE id = {}", pick("course_topics", n))),
                10 => d.run(&format!("INSERT INTO annotations (file_ref, quote) SELECT 'course_file:' || id, '{tag}' FROM course_files WHERE id = {}", pick("course_files", n))),
                11 => d.run(&format!("DELETE FROM course_topics WHERE id = {}", pick("course_topics", n))),
                12 => d.run(&format!("INSERT INTO attendance (course_id, day, start_time, end_time, status) SELECT {0}, '2026-12-0{1}', '09:00', '10:00', 'went' WHERE {0} IS NOT NULL ON CONFLICT DO UPDATE SET status = 'missed'", pick("courses", n), n % 9 + 1)),
                _ => d.run(&format!("UPDATE courses SET title = '{tag}' WHERE id = {}", pick("courses", n))),
            }
        }
        if next(2) == 0 { sync(&a, &b) } else { sync(&b, &a) };
        // A course saved from deletion comes back with the following meeting.
        sync(&a, &b);
        sync(&a, &b);
        same(&a, &b);
        assert_eq!(sync(&b, &a), (Report::default(), Report::default()), "seed {seed}, round {round}");
        for d in [&mut a, &mut b] {
            assert_eq!(d.get("SELECT count(*) FROM pragma_foreign_key_check"), "0");
            assert_eq!(d.get("SELECT applying FROM sync_state"), "0");
        }
    }
}

macro_rules! seeds {
    ($($name:ident $seed:literal),*) => { $(#[test] fn $name() { random_changes($seed) })* };
}
seeds!(random_changes_converge_1 1, random_changes_converge_2 2, random_changes_converge_3 3, random_changes_converge_4 4, random_changes_converge_5 5, random_changes_converge_6 6);
