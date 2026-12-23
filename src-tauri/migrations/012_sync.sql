-- Sync between a phone and a computer. Row ids are different on every device, so each row also
-- gets a `uid` that is the same everywhere. Triggers keep it, and the time of the last change,
-- without the rest of the app knowing. A deleted row leaves its uid behind, so it stays deleted.
--
-- Rows with a natural identity get their uid from it: a course called "EE 301" made on both
-- devices is one course. Everything else gets a random uid.
CREATE TABLE sync_rows (
  tbl         TEXT    NOT NULL,
  uid         TEXT    NOT NULL,
  row_key     TEXT,                          -- the row on this device; NULL once deleted
  changed_at  TEXT    NOT NULL,
  synced_at   TEXT,                          -- changed_at when both devices last agreed on this row
  deleted     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tbl, uid)
) WITHOUT ROWID;
CREATE UNIQUE INDEX idx_sync_rows_key ON sync_rows(tbl, row_key) WHERE row_key IS NOT NULL;

-- 1 while changes from the other device are written, so they don't count as changes made here.
CREATE TABLE sync_state (
  applying  INTEGER NOT NULL,
  -- How recent the data was when this file ran. Changes from before then have no time of their own.
  legacy_at TEXT
);
INSERT INTO sync_state (applying) VALUES (0);

-- categories
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'categories', 'n:' || r.name, CAST(r.id AS TEXT), '2000-01-01T00:00:00.000Z' FROM categories AS r;
CREATE TRIGGER sync_categories_insert AFTER INSERT ON categories WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('categories', CASE WHEN EXISTS (SELECT 1 FROM sync_rows WHERE tbl = 'categories' AND uid = 'n:' || NEW.name AND deleted = 0) THEN lower(hex(randomblob(16))) ELSE 'n:' || NEW.name END, CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_categories_update AFTER UPDATE ON categories WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'categories' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_categories_delete AFTER DELETE ON categories BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'categories' AND row_key = CAST(OLD.id AS TEXT);
END;

-- courses
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'courses', 'n:' || r.name, CAST(r.id AS TEXT), r.created_at FROM courses AS r;
CREATE TRIGGER sync_courses_insert AFTER INSERT ON courses WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('courses', CASE WHEN EXISTS (SELECT 1 FROM sync_rows WHERE tbl = 'courses' AND uid = 'n:' || NEW.name AND deleted = 0) THEN lower(hex(randomblob(16))) ELSE 'n:' || NEW.name END, CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_courses_update AFTER UPDATE ON courses WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'courses' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_courses_delete AFTER DELETE ON courses BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'courses' AND row_key = CAST(OLD.id AS TEXT);
END;

-- items
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'items', 'm:' || r.id || ':' || r.created_at, CAST(r.id AS TEXT), r.updated_at FROM items AS r;
CREATE TRIGGER sync_items_insert AFTER INSERT ON items WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('items', lower(hex(randomblob(16))), CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_items_update AFTER UPDATE ON items WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'items' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_items_delete AFTER DELETE ON items BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'items' AND row_key = CAST(OLD.id AS TEXT);
END;

-- course_sessions
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'course_sessions', 'm:' || r.id || ':' || r.weekday || r.start_time, CAST(r.id AS TEXT), '2000-01-01T00:00:00.000Z' FROM course_sessions AS r;
CREATE TRIGGER sync_course_sessions_insert AFTER INSERT ON course_sessions WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('course_sessions', lower(hex(randomblob(16))), CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_course_sessions_update AFTER UPDATE ON course_sessions WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'course_sessions' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_course_sessions_delete AFTER DELETE ON course_sessions BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'course_sessions' AND row_key = CAST(OLD.id AS TEXT);
END;

-- course_topics
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'course_topics', 'm:' || r.id || ':' || r.created_at, CAST(r.id AS TEXT), r.updated_at FROM course_topics AS r;
CREATE TRIGGER sync_course_topics_insert AFTER INSERT ON course_topics WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('course_topics', lower(hex(randomblob(16))), CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_course_topics_update AFTER UPDATE ON course_topics WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'course_topics' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_course_topics_delete AFTER DELETE ON course_topics BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'course_topics' AND row_key = CAST(OLD.id AS TEXT);
END;

-- folders
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'folders', 'm:' || r.id || ':' || r.created_at, CAST(r.id AS TEXT), r.created_at FROM folders AS r;
CREATE TRIGGER sync_folders_insert AFTER INSERT ON folders WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('folders', lower(hex(randomblob(16))), CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_folders_update AFTER UPDATE ON folders WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'folders' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_folders_delete AFTER DELETE ON folders BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'folders' AND row_key = CAST(OLD.id AS TEXT);
END;

-- documents
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'documents', 'm:' || r.id || ':' || r.added_at, CAST(r.id AS TEXT), r.added_at FROM documents AS r;
CREATE TRIGGER sync_documents_insert AFTER INSERT ON documents WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('documents', lower(hex(randomblob(16))), CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_documents_update AFTER UPDATE ON documents WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'documents' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_documents_delete AFTER DELETE ON documents BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'documents' AND row_key = CAST(OLD.id AS TEXT);
END;

-- attachments
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'attachments', 'm:' || r.id || ':' || r.added_at, CAST(r.id AS TEXT), r.added_at FROM attachments AS r;
CREATE TRIGGER sync_attachments_insert AFTER INSERT ON attachments WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('attachments', lower(hex(randomblob(16))), CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_attachments_update AFTER UPDATE ON attachments WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'attachments' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_attachments_delete AFTER DELETE ON attachments BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'attachments' AND row_key = CAST(OLD.id AS TEXT);
END;

-- course_files
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'course_files', 'm:' || r.id || ':' || r.added_at, CAST(r.id AS TEXT), r.added_at FROM course_files AS r;
CREATE TRIGGER sync_course_files_insert AFTER INSERT ON course_files WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('course_files', lower(hex(randomblob(16))), CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_course_files_update AFTER UPDATE ON course_files WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'course_files' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_course_files_delete AFTER DELETE ON course_files BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'course_files' AND row_key = CAST(OLD.id AS TEXT);
END;

-- course_notes
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'course_notes', 'm:' || r.id || ':' || r.created_at, CAST(r.id AS TEXT), r.updated_at FROM course_notes AS r;
CREATE TRIGGER sync_course_notes_insert AFTER INSERT ON course_notes WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('course_notes', lower(hex(randomblob(16))), CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_course_notes_update AFTER UPDATE ON course_notes WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'course_notes' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_course_notes_delete AFTER DELETE ON course_notes BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'course_notes' AND row_key = CAST(OLD.id AS TEXT);
END;

-- journal_days
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'journal_days', r.day, r.day, r.updated_at FROM journal_days AS r;
CREATE TRIGGER sync_journal_days_insert AFTER INSERT ON journal_days WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('journal_days', NEW.day, NEW.day, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_journal_days_update AFTER UPDATE ON journal_days WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'journal_days' AND row_key = NEW.day;
END;
CREATE TRIGGER sync_journal_days_delete AFTER DELETE ON journal_days BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'journal_days' AND row_key = OLD.day;
END;

-- journal_blocks
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'journal_blocks', 'm:' || r.id || ':' || r.created_at, CAST(r.id AS TEXT), r.updated_at FROM journal_blocks AS r;
CREATE TRIGGER sync_journal_blocks_insert AFTER INSERT ON journal_blocks WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('journal_blocks', lower(hex(randomblob(16))), CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_journal_blocks_update AFTER UPDATE ON journal_blocks WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'journal_blocks' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_journal_blocks_delete AFTER DELETE ON journal_blocks BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'journal_blocks' AND row_key = CAST(OLD.id AS TEXT);
END;

-- annotations
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'annotations', 'm:' || r.id || ':' || r.created_at, CAST(r.id AS TEXT), r.created_at FROM annotations AS r;
CREATE TRIGGER sync_annotations_insert AFTER INSERT ON annotations WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('annotations', lower(hex(randomblob(16))), CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_annotations_update AFTER UPDATE ON annotations WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'annotations' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_annotations_delete AFTER DELETE ON annotations BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'annotations' AND row_key = CAST(OLD.id AS TEXT);
END;

-- ink_strokes
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'ink_strokes', 'm:' || r.id || ':' || r.created_at, CAST(r.id AS TEXT), r.created_at FROM ink_strokes AS r;
CREATE TRIGGER sync_ink_strokes_insert AFTER INSERT ON ink_strokes WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('ink_strokes', lower(hex(randomblob(16))), CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_ink_strokes_update AFTER UPDATE ON ink_strokes WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'ink_strokes' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_ink_strokes_delete AFTER DELETE ON ink_strokes BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'ink_strokes' AND row_key = CAST(OLD.id AS TEXT);
END;

-- academic_events
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'academic_events', 'm:' || r.id || ':' || r.created_at, CAST(r.id AS TEXT), r.created_at FROM academic_events AS r;
CREATE TRIGGER sync_academic_events_insert AFTER INSERT ON academic_events WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('academic_events', CASE WHEN EXISTS (SELECT 1 FROM sync_rows WHERE tbl = 'academic_events' AND uid = NEW.kind || ':' || NEW.start_day || ':' || NEW.title AND deleted = 0) THEN lower(hex(randomblob(16))) ELSE NEW.kind || ':' || NEW.start_day || ':' || NEW.title END, CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_academic_events_update AFTER UPDATE ON academic_events WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'academic_events' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_academic_events_delete AFTER DELETE ON academic_events BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'academic_events' AND row_key = CAST(OLD.id AS TEXT);
END;

-- extra_classes
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'extra_classes', 'm:' || r.id || ':' || r.created_at, CAST(r.id AS TEXT), r.created_at FROM extra_classes AS r;
CREATE TRIGGER sync_extra_classes_insert AFTER INSERT ON extra_classes WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('extra_classes', lower(hex(randomblob(16))), CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_extra_classes_update AFTER UPDATE ON extra_classes WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'extra_classes' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_extra_classes_delete AFTER DELETE ON extra_classes BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'extra_classes' AND row_key = CAST(OLD.id AS TEXT);
END;

-- attendance
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'attendance', (SELECT uid FROM sync_rows WHERE tbl = 'courses' AND row_key = CAST(r.course_id AS TEXT)) || '|' || r.day || '|' || r.start_time, CAST(r.id AS TEXT), r.created_at FROM attendance AS r;
CREATE TRIGGER sync_attendance_insert AFTER INSERT ON attendance WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('attendance', (SELECT uid FROM sync_rows WHERE tbl = 'courses' AND row_key = CAST(NEW.course_id AS TEXT)) || '|' || NEW.day || '|' || NEW.start_time, CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_attendance_update AFTER UPDATE ON attendance WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'attendance' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_attendance_delete AFTER DELETE ON attendance BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'attendance' AND row_key = CAST(OLD.id AS TEXT);
END;

-- attendance_rules
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'attendance_rules', (SELECT uid FROM sync_rows WHERE tbl = 'courses' AND row_key = CAST(r.course_id AS TEXT)), CAST(r.course_id AS TEXT), '2000-01-01T00:00:00.000Z' FROM attendance_rules AS r;
CREATE TRIGGER sync_attendance_rules_insert AFTER INSERT ON attendance_rules WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('attendance_rules', (SELECT uid FROM sync_rows WHERE tbl = 'courses' AND row_key = CAST(NEW.course_id AS TEXT)), CAST(NEW.course_id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_attendance_rules_update AFTER UPDATE ON attendance_rules WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'attendance_rules' AND row_key = CAST(NEW.course_id AS TEXT);
END;
CREATE TRIGGER sync_attendance_rules_delete AFTER DELETE ON attendance_rules BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'attendance_rules' AND row_key = CAST(OLD.course_id AS TEXT);
END;

-- grade_parts
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'grade_parts', 'm:' || r.id || ':' || r.created_at, CAST(r.id AS TEXT), r.created_at FROM grade_parts AS r;
CREATE TRIGGER sync_grade_parts_insert AFTER INSERT ON grade_parts WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('grade_parts', lower(hex(randomblob(16))), CAST(NEW.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_grade_parts_update AFTER UPDATE ON grade_parts WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'grade_parts' AND row_key = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER sync_grade_parts_delete AFTER DELETE ON grade_parts BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'grade_parts' AND row_key = CAST(OLD.id AS TEXT);
END;

-- exam_topics
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'exam_topics', (SELECT uid FROM sync_rows WHERE tbl = 'items' AND row_key = CAST(r.item_id AS TEXT)) || '|' || (SELECT uid FROM sync_rows WHERE tbl = 'course_topics' AND row_key = CAST(r.topic_id AS TEXT)), r.item_id || '-' || r.topic_id, '2000-01-01T00:00:00.000Z' FROM exam_topics AS r;
CREATE TRIGGER sync_exam_topics_insert AFTER INSERT ON exam_topics WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('exam_topics', (SELECT uid FROM sync_rows WHERE tbl = 'items' AND row_key = CAST(NEW.item_id AS TEXT)) || '|' || (SELECT uid FROM sync_rows WHERE tbl = 'course_topics' AND row_key = CAST(NEW.topic_id AS TEXT)), NEW.item_id || '-' || NEW.topic_id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_exam_topics_update AFTER UPDATE ON exam_topics WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'exam_topics' AND row_key = NEW.item_id || '-' || NEW.topic_id;
END;
CREATE TRIGGER sync_exam_topics_delete AFTER DELETE ON exam_topics BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'exam_topics' AND row_key = OLD.item_id || '-' || OLD.topic_id;
END;

-- flashcards
INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  SELECT 'flashcards', (SELECT uid FROM sync_rows WHERE tbl = 'annotations' AND row_key = CAST(r.annotation_id AS TEXT)), CAST(r.annotation_id AS TEXT), r.updated_at FROM flashcards AS r;
CREATE TRIGGER sync_flashcards_insert AFTER INSERT ON flashcards WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  INSERT INTO sync_rows (tbl, uid, row_key, changed_at)
  VALUES ('flashcards', (SELECT uid FROM sync_rows WHERE tbl = 'annotations' AND row_key = CAST(NEW.annotation_id AS TEXT)), CAST(NEW.annotation_id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (tbl, uid) DO UPDATE SET row_key = excluded.row_key, changed_at = excluded.changed_at, deleted = 0;
END;
CREATE TRIGGER sync_flashcards_update AFTER UPDATE ON flashcards WHEN (SELECT applying FROM sync_state) = 0 BEGIN
  UPDATE sync_rows SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'flashcards' AND row_key = CAST(NEW.annotation_id AS TEXT);
END;
CREATE TRIGGER sync_flashcards_delete AFTER DELETE ON flashcards BEGIN
  UPDATE sync_rows SET deleted = 1, row_key = NULL, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tbl = 'flashcards' AND row_key = CAST(OLD.annotation_id AS TEXT);
END;

-- Highlights and drawings go with their file, also when it goes because its course or task does.
CREATE TRIGGER marks_course_files_delete AFTER DELETE ON course_files BEGIN
  DELETE FROM annotations WHERE file_ref = 'course_file:' || OLD.id;
  DELETE FROM ink_strokes WHERE file_ref = 'course_file:' || OLD.id;
END;
CREATE TRIGGER marks_attachments_delete AFTER DELETE ON attachments BEGIN
  DELETE FROM annotations WHERE file_ref = 'attachment:' || OLD.id;
  DELETE FROM ink_strokes WHERE file_ref = 'attachment:' || OLD.id;
END;
CREATE TRIGGER marks_documents_delete AFTER DELETE ON documents BEGIN
  DELETE FROM annotations WHERE file_ref = 'document:' || OLD.id;
  DELETE FROM ink_strokes WHERE file_ref = 'document:' || OLD.id;
END;
DELETE FROM annotations WHERE file_ref NOT IN (SELECT 'course_file:' || id FROM course_files UNION ALL SELECT 'attachment:' || id FROM attachments UNION ALL SELECT 'document:' || id FROM documents);
DELETE FROM ink_strokes WHERE file_ref NOT IN (SELECT 'course_file:' || id FROM course_files UNION ALL SELECT 'attachment:' || id FROM attachments UNION ALL SELECT 'document:' || id FROM documents);

UPDATE sync_state SET legacy_at = (SELECT max(changed_at) FROM sync_rows);
