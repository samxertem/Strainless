-- The academic calendar: holidays, exam weeks, make-up days, deadlines. Days are 'YYYY-MM-DD', inclusive.
CREATE TABLE academic_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT    NOT NULL,
  kind          TEXT    NOT NULL CHECK (kind IN
                ('term_start', 'term_end', 'holiday', 'makeup', 'midterms', 'finals', 'add_drop', 'withdrawal', 'other')),
  start_day     TEXT    NOT NULL,
  end_day       TEXT    NOT NULL,
  -- Holidays: classes stop at this time on the first day. Make-up days: only classes from this time on.
  start_time    TEXT,
  -- Make-up days: the day whose timetable is held instead.
  replaces_day  TEXT,
  no_classes    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_academic_events ON academic_events(start_day);

-- One answer per class. A class is known by its course, day and start time, not by its
-- timetable row, because editing a timetable replaces its rows.
CREATE TABLE attendance (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id   INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  day         TEXT    NOT NULL,
  start_time  TEXT    NOT NULL,
  end_time    TEXT    NOT NULL,
  kind        TEXT    NOT NULL DEFAULT 'lecture',
  status      TEXT    NOT NULL CHECK (status IN ('went', 'missed', 'report', 'cancelled')),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (course_id, day, start_time)
);

-- Classes outside the weekly timetable, such as a make-up class the lecturer arranged.
CREATE TABLE extra_classes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id   INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  day         TEXT    NOT NULL,
  start_time  TEXT    NOT NULL,
  end_time    TEXT    NOT NULL,
  kind        TEXT    NOT NULL DEFAULT 'lecture',
  location    TEXT    NOT NULL DEFAULT '',
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_extra_classes ON extra_classes(course_id, day);

-- How much of a course must be attended, confirmed by the user. No row = not counting.
CREATE TABLE attendance_rules (
  course_id       INTEGER PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
  percent         REAL    NOT NULL CHECK (percent BETWEEN 0 AND 100),
  lab_percent     REAL    CHECK (lab_percent BETWEEN 0 AND 100),   -- NULL = labs count together with the rest
  reports_count   INTEGER NOT NULL DEFAULT 1,                      -- 1 = a medical report still counts as absent
  missed_before   REAL    NOT NULL DEFAULT 0                       -- hours missed before the app was used
);

-- What a course grade is made of, in percent, and the scores so far (out of 100).
CREATE TABLE grade_parts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id   INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  weight      REAL    NOT NULL DEFAULT 0,
  score       REAL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_grade_parts ON grade_parts(course_id, sort_order);

-- Repeating tasks: finishing one creates the next, remembered so that undoing removes it again.
ALTER TABLE items ADD COLUMN repeat_rule TEXT;       -- 'daily' | 'weekdays' | 'weekly' | 'biweekly' | 'monthly'
ALTER TABLE items ADD COLUMN repeat_until TEXT;      -- last day, or NULL
ALTER TABLE items ADD COLUMN repeat_next_id INTEGER;

-- Flashcards made from starred lines: which words are hidden, and when to see the card again.
CREATE TABLE flashcards (
  annotation_id  INTEGER PRIMARY KEY REFERENCES annotations(id) ON DELETE CASCADE,
  question       TEXT,                          -- a question typed by the user; NULL = hide words instead
  hidden_words   TEXT,                          -- JSON list of word numbers; NULL = chosen by the app
  skipped        INTEGER NOT NULL DEFAULT 0,
  due_day        TEXT,
  interval_days  REAL    NOT NULL DEFAULT 0,
  ease           REAL    NOT NULL DEFAULT 2.5,
  reviews        INTEGER NOT NULL DEFAULT 0,
  updated_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- What smart upload learned from corrections: files that look like `pattern` go to this place.
CREATE TABLE filing_memory (
  pattern     TEXT    PRIMARY KEY,
  course_id   INTEGER REFERENCES courses(id) ON DELETE CASCADE,   -- NULL = Documents
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
