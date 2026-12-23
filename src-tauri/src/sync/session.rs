//! One meeting of two devices: compare, exchange rows, merge, then exchange files.
//! They take turns, so both can send a lot without waiting for each other forever.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::async_runtime::block_on;

use super::store::{journal_days_in, wanted, without_categories, Entry, Name, Report, Row, Store};
use super::wire::Channel;

type Res<T> = Result<T, String>;

const PROTOCOL: u32 = 1;
/// "The newer change wins" needs clocks that agree.
const CLOCK_SECONDS: f64 = 300.0;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub(crate) struct Hello {
    protocol: u32,
    schema: i64,
    now: String,
    is_new: bool,
    /// How recent this device's data was when it learned to sync.
    legacy_at: String,
    pub(crate) device_id: String,
    pub(crate) name: String,
    /// Port this device listens on, so the other one can start next time.
    pub(crate) port: u16,
    /// Sent once, by the device that shows the pairing code: the secret for all later meetings.
    pub(crate) secret: Option<[u8; 32]>,
}

pub(crate) struct Me {
    pub(crate) device_id: String,
    pub(crate) name: String,
    pub(crate) port: u16,
    pub(crate) secret: Option<[u8; 32]>,
}

#[derive(Serialize, Deserialize)]
struct Offer {
    entries: Vec<Entry>,
    want: Vec<Name>,
}

#[derive(Serialize, Deserialize)]
struct Answer {
    rows: Vec<Row>,
    want: Vec<Name>,
}

/// Runs a whole sync over an open channel. `starts` is true on the device that called.
pub(crate) fn run(channel: &mut Channel, dir: &Path, me: &Me, starts: bool) -> Res<(Hello, Report)> {
    let result = talk(channel, dir, me, starts);
    if let Err(reason) = &result {
        channel.send_problem(reason);
    }
    result
}

fn talk(channel: &mut Channel, dir: &Path, me: &Me, starts: bool) -> Res<(Hello, Report)> {
    let mut store = block_on(Store::open(dir))?;
    let is_new = block_on(store.is_new())?;
    let now = block_on(store.now())?;
    let hello = Hello {
        protocol: PROTOCOL,
        schema: block_on(store.schema())?,
        now: now.clone(),
        is_new,
        legacy_at: block_on(store.legacy_at())?,
        device_id: me.device_id.clone(),
        name: me.name.clone(),
        port: me.port,
        secret: me.secret,
    };
    let other: Hello = if starts {
        channel.send(&hello)?;
        channel.receive()?
    } else {
        let other = channel.receive()?;
        channel.send(&hello)?;
        other
    };
    if other.protocol != PROTOCOL || other.schema != hello.schema {
        return Err("update Strainless on both devices first".into());
    }
    if block_on(store.seconds_between(&now, &other.now))? > CLOCK_SECONDS {
        return Err("the clocks of the two devices differ; set the time automatically on both".into());
    }

    // A new device takes over the other one's categories, in any language, instead of adding its own.
    let adopt = is_new && !other.is_new;
    // Copies of the same old data can differ without a hint which one is newer: then it's the
    // device that was used last.
    if (&hello.legacy_at, &hello.device_id) > (&other.legacy_at, &other.device_id) {
        block_on(store.favour_legacy_rows())?;
    }
    let mut mine = block_on(store.manifest())?;
    if adopt {
        mine = without_categories(mine);
    }

    let (theirs, rows) = if starts {
        channel.send(&mine)?;
        let offer: Offer = channel.receive()?;
        let rows = block_on(store.rows(&offer.want))?;
        channel.send(&Answer { rows, want: wanted(&mine, &offer.entries) })?;
        (offer.entries, channel.receive::<Vec<Row>>()?)
    } else {
        let theirs: Vec<Entry> = channel.receive()?;
        let want = wanted(&mine, &theirs);
        channel.send(&Offer { entries: mine, want })?;
        let answer: Answer = channel.receive()?;
        let rows = block_on(store.rows(&answer.want))?;
        channel.send(&rows)?;
        (theirs, answer.rows)
    };

    let days = journal_days_in(&rows);
    let mut report = block_on(store.apply(&theirs, rows, adopt))?;

    if starts {
        report.files = fetch_files(channel, &mut store, dir, &days)?;
        give_files(channel, &mut store)?;
        channel.receive::<bool>()?;
    } else {
        give_files(channel, &mut store)?;
        report.files = fetch_files(channel, &mut store, dir, &days)?;
        channel.send(&true)?;
    }
    let until = if other.now > now { &other.now } else { &now };
    block_on(store.mark_synced(until))?;
    Ok((other, report))
}

fn fetch_files(channel: &mut Channel, store: &mut Store, dir: &Path, days: &HashSet<String>) -> Res<usize> {
    let missing = block_on(store.missing_files(days))?;
    channel.send(&missing.iter().map(|(name, _)| name).collect::<Vec<_>>())?;
    let partial = dir.join("sync-incoming.part");
    let mut fetched = 0;
    for (_, path) in &missing {
        if channel.receive::<bool>()? {
            channel.receive_file(&partial)?;
            if let Some(folder) = path.parent() {
                fs::create_dir_all(folder).map_err(|e| e.to_string())?;
            }
            fs::rename(&partial, path).map_err(|e| e.to_string())?;
            fetched += 1;
        }
    }
    Ok(fetched)
}

fn give_files(channel: &mut Channel, store: &mut Store) -> Res<()> {
    let asked: Vec<Name> = channel.receive()?;
    let files: HashMap<Name, PathBuf> = block_on(store.files())?;
    for name in asked {
        match files.get(&name).filter(|p| p.is_file()) {
            Some(path) => {
                channel.send(&true)?;
                channel.send_file(path)?;
            }
            None => channel.send(&false)?,
        }
    }
    Ok(())
}
