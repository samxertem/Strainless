# Strainless

An app for keeping a university semester under control: deadlines, courses, attendance,
lecture slides, notes and a small daily journal, all in one place and all stored on your own
devices. Runs on Windows, macOS and Android, in English and Turkish.

![Dashboard](docs/screenshots/dashboard.png)

## What it does

**Today and the dashboard.** The dashboard sorts everything by when it's due: from
earlier, today, later this week, the next two weeks, later, and no date. Weeks are
calendar weeks (Monday to Sunday). Today mode hides everything else and shows the
day's classes and the first three tasks.

![Today mode](docs/screenshots/today.png)

**Start from the syllabus.** Add the syllabus PDF or Word file and Strainless reads the weekly
topics, the grading and the exam dates out of it, for you to check before saving. The academic
calendar of the university works the same way: holidays, exam weeks and deadlines.

**Schedules from a photo.** Add a photo or screenshot of the exam schedule or the weekly timetable and
Strainless reads the courses, dates and times out of it. It shows them next to the photo to check;
nothing is saved before that. The reading happens on the device (Tesseract), also without internet.

**Attendance (devamsızlık).** Set a limit per course, in percent or hours, with separate limits for
theory and lab. After a class the app asks "did you go?", and shows how many hours can still be
missed. Holidays don't count; make-up classes do.

**Ask.** Type "what do I have this week?" or "EE 301'de kaç saat hakkım kaldı?" and get the answer
from your own data, with links to where it came from. This isn't a language model: it recognises a
fixed set of questions in both languages and says so when it doesn't understand. On the computer the
round button at the bottom right opens it on top of any page.

**Add files anywhere.** Drop a file on the window, or share it to the app on Android, and it goes to
the course and topic it belongs to, judging by its name and first pages. Undo and change are one
click away, and corrections are remembered.

**Exam prep.** Topics, files and starred lines for each exam, flashcards made from the starred
lines, and a grade calculator that says what you need on the final.

**New files from IEU Learn (on a computer).** For students of İzmir University of Economics: sign in on
Learn's own page and Strainless lists the slides and handouts you don't have yet, then puts the ones
you pick into their course and week. It never sees the password, and closing the window signs you out.

**Phone and computer.** Connect two devices with a code and they keep each other up to date over the
same Wi-Fi, encrypted, without an account or a server.

**Courses.** Each course has a weekly timetable, semester dates and these tabs:

- Topics: the syllabus as a checklist with a progress bar. Paste a list and every line becomes a topic.
- Library: every file for the course (slides, PDFs, Word, Excel, images, code), in folders and grouped by topic. Drag files or whole folders in from Explorer or Finder; adding the same download again only brings in new files.
- Notes: markdown pages with syntax-highlighted code blocks. Screenshots can be pasted straight in.
- Starred: the quotes you starred in this course's files.
- Tasks: homework, quizzes and exams for the course.
- Attendance and Grades.

![Course topics](docs/screenshots/course-topics.png)

![Course library](docs/screenshots/course-library.png)

**Reading and highlighting.** PDF, Word (.docx), PowerPoint (.pptx) and spreadsheets
(.xlsx, .xls, .ods, .csv) open inside the app. Select text to highlight it in one of
four colours, star it, or copy it. Highlights are saved and come back when you reopen
the file, with a side panel for notes.

![Slides with highlights](docs/screenshots/slides-highlights.png)

![Starred quotes](docs/screenshots/starred.png)

**Notes with code.**

![Course notes](docs/screenshots/notes-code.png)

**Calendar.** Month and week views. The week view shows classes as blocks next to deadlines.

![Week view](docs/screenshots/calendar-week.png)

**Journal.** One page per day, with a photo for the day's mood and free-write spaces in a
handwritten, book or plain font.

![Journal](docs/screenshots/journal.png)

**Search.** `Ctrl+K` (`⌘K` on a Mac) searches tasks, notes, course topics, file names and the
journal, and the text inside PDFs, slides, photos and scanned pages. Printed text in photos is found;
handwriting mostly isn't. Turkish characters don't have to be typed exactly: `cap` finds `ÇAP`.

![Search](docs/screenshots/search.png)

Also included:

- Tasks with category, course, due date and time, status (to do, in progress, waiting, done), priority, repeats and markdown notes
- A pen and highlighter for drawing on PDFs and slides
- Attachments on any task, in folders, including copies of files from Documents
- Documents: a page with folders for files that aren't for one course (CV, transcripts, application papers)
- Export a course, a task or any folder to disk as a normal folder
- Reminders a day before and shortly before a deadline (on a computer while the app is open, on Android always)
- Android: a home screen widget, and a photo of the board that files itself under the class you're in
- Export of deadlines and the weekly timetable as an `.ics` file for Google, Apple or Outlook calendar
- Backup to a single file, by hand or every week, with an optional password (encrypted with XChaCha20-Poly1305)
- Light and dark theme

## Running it

You need [Node.js](https://nodejs.org) 20 or newer and [Rust](https://rustup.rs). On Windows you
also need the Microsoft C++ Build Tools; see the
[Tauri prerequisites](https://tauri.app/start/prerequisites/).

```sh
npm install
npm run tauri dev
```

The first run compiles the Rust side and takes a few minutes. After that it starts in seconds.

## Building an installer

```sh
npm run tauri build
```

The Windows installers end up in `src-tauri/target/release/bundle/` (`nsis/` and `msi/`).

A macOS build has to be made on a Mac. The workflow in `.github/workflows/build.yml` builds
both platforms on GitHub Actions: run it from the Actions tab, or push a tag such as `v1.0.0`
to attach the installers to a draft release.

The Mac app isn't signed with an Apple developer account, so macOS blocks it the first time.
Open it once, then go to System Settings → Privacy & Security and click Open Anyway. If macOS
says the app is damaged, run this in Terminal and open it again:

```sh
xattr -dr com.apple.quarantine /Applications/Strainless.app
```

For Android and the app stores, see [docs/SHIPPING.md](docs/SHIPPING.md).

## Where the data is

| OS | Folder |
|---|---|
| Windows | `%APPDATA%\com.strainless.app\` |
| macOS | `~/Library/Application Support/com.strainless.app/` |
| Android | The app's private storage; use a backup or sync to get at it |

The folder holds `strainless.db` (SQLite) and the copied files: `attachments/`, `courses/`,
`documents/` and `journal/`. Settings has buttons to open it and to make a backup.

## Keyboard shortcuts

| Keys | |
|---|---|
| `Ctrl/⌘ N` | Add a task |
| `Ctrl/⌘ K` | Search |
| `Ctrl/⌘ ,` | Settings |
| `Esc` | Close the top panel (preview, then task, then Today mode) |
| `←` `→` | Previous or next file in the preview |

## How it's built

Tauri 2 with a React and TypeScript front end, SQLite through `tauri-plugin-sql`, and Tailwind
for styling.

```
src/
  lib/          data access and logic (db, courses, annotations, dates, reminders, ics, pptx, markdown)
  components/   views; course/ is the course page, annotate/ the highlighting layer
src-tauri/
  migrations/   SQL schema, applied in order at startup
  src/          file storage, backup and restore, encryption (seal.rs), sync (sync/), IEU Learn (learn.rs)
  gen/android/  the Android project: widget, share target, backup folder (PhonePlugin.kt and friends)
tests/          the logic without a window: syllabus, calendar, attendance, Ask, filing files
```

A few notes for anyone changing it:

- Migrations are append-only. sqlx stores a checksum of each applied migration and refuses to
  start if one changes, so add a new numbered file instead of editing an old one.
- PowerPoint files are read by a small renderer in `src/lib/pptx.ts` instead of a library,
  so slide text is always rendered as plain text and a file can never run code in the app.
  Charts and SmartArt show as labelled boxes.
- Word documents are rendered inside a shadow root with embedded HTML disabled.
- Every text on screen goes through `t('English text')`. The English text is the key, Turkish is in
  `src/lib/tr.ts`, and a test fails when one is missing.
- Photos are cleaned up (`photoClean.ts`) and read (`photoText.ts`) before `examPhoto.ts` and
  `photoTimetable.ts` make sense of the words. The reader's files are copied into `public/ocr` by
  `scripts/copy-assets.mjs`.
- The Learn window is in no capability, so the website can't call anything in the app. If Learn changes
  its pages, `src/lib/learn.ts` is the place to look.
- Sync keeps a list of changed rows, filled in by database triggers (`migrations/012_sync.sql`).
  A new table that should sync needs triggers there and an entry in `src-tauri/src/sync/store.rs`.
- `npm test` runs the tests in `tests/`; `cargo test --manifest-path src-tauri/Cargo.toml` runs the
  ones for backup, encryption and sync.

## Licence

No licence has been chosen yet, so the usual copyright rules apply.
