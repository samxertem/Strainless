import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { cancelAll, isPermissionGranted, requestPermission, Schedule, sendNotification } from '@tauri-apps/plugin-notification';
import * as db from './db';
import type { Category, Course, CourseSession, Item, SchoolData, Settings } from './types';
import { classHours, keyOf, markKey } from './attendance';
import { classesBetween } from './courses';
import { addDays, effectiveDue, formatDay, formatDue, startOfDay } from './dates';
import { t, tn } from './i18n';
import { isMobile } from './platform';

const HOUR_MS = 60 * 60 * 1000;

export type ReminderKind = 'day' | 'same';

/** When each enabled reminder for an item should fire. */
export function reminderTimes(item: Item, settings: Settings): { kind: ReminderKind; at: Date }[] {
  const due = effectiveDue(item);
  if (!due) return [];
  const times: { kind: ReminderKind; at: Date }[] = [];
  if (item.all_day) {
    // "1 hour before 23:59" is useless for an all-day deadline; use mornings instead.
    const day = startOfDay(due);
    if (settings.remindDayBefore) times.push({ kind: 'day', at: new Date(addDays(day, -1).setHours(9, 0, 0, 0)) });
    if (settings.remindSameDay) times.push({ kind: 'same', at: new Date(new Date(day).setHours(9, 0, 0, 0)) });
  } else {
    if (settings.remindDayBefore) times.push({ kind: 'day', at: new Date(due.getTime() - 24 * HOUR_MS) });
    if (settings.remindSameDay) times.push({ kind: 'same', at: new Date(due.getTime() - HOUR_MS) });
  }
  return times;
}

/** Everything reminders are made from. */
export interface ReminderData {
  items: Item[];
  categoriesById: Map<number, Category>;
  courses: Course[];
  sessions: CourseSession[];
  school: SchoolData;
}

/** A reminder that isn't about a task: a class that just ended, or a date in the academic calendar. */
export interface SchoolReminder {
  /** Stable, so it's never shown twice. */
  key: string;
  /** For the phone's own list; far away from the numbers tasks use. */
  id: number;
  at: Date;
  /** Pointless after this moment. */
  until: Date;
  title: string;
  body: string;
}

const EVENT_IDS = 1_000_000_000;
const CLASS_IDS = 1_500_000_000;
const CLASS_DAYS_AHEAD = 7;

/** "Did you go?" when a class ends, and exam weeks, add/drop and withdrawal, from a little in the past to a week ahead. */
export function schoolReminders({ courses, sessions, school }: Omit<ReminderData, 'items' | 'categoriesById'>, settings: Settings, now: Date): SchoolReminder[] {
  const out: SchoolReminder[] = [];

  if (settings.remindClasses) {
    const counted = courses.filter((c) => school.rules.has(c.id));
    const marked = new Set(school.marks.map((m) => markKey(m.course_id, m.day, m.start_time)));
    for (const c of classesBetween(sessions, counted, now, addDays(now, CLASS_DAYS_AHEAD), school)) {
      if (marked.has(keyOf(c))) continue;
      const hours = classHours(c.session.start_time, c.session.end_time);
      out.push({
        key: `class:${keyOf(c)}`,
        // Minutes since 1970, kept inside the range Android allows; two classes can't end in the same minute for one person.
        id: CLASS_IDS + (Math.round(c.end.getTime() / 60_000) % 500_000_000),
        at: c.end,
        until: new Date(c.end.getTime() + 3 * HOUR_MS),
        title: t('Were you in {course}?', { course: c.course.name }),
        body: tn(hours, 'One tap keeps your attendance right (1 hour).', 'One tap keeps your attendance right ({n} hours).'),
      });
    }
  }

  if (settings.remindAcademic) {
    for (const e of school.events) {
      const period = e.kind === 'midterms' || e.kind === 'finals';
      if (!period && e.kind !== 'add_drop' && e.kind !== 'withdrawal') continue;
      const day = new Date(`${period ? e.start_day : e.end_day}T00:00`);
      const before = new Date(addDays(day, period ? -7 : -1).setHours(9, 0, 0, 0));
      const same = new Date(new Date(day).setHours(9, 0, 0, 0));
      const add = (n: 0 | 1, at: Date, body: string) => out.push({
        key: `event:${e.id}:${n}:${e.start_day}:${e.end_day}`, id: EVENT_IDS + e.id * 2 + n, at, until: addDays(startOfDay(at), 1), title: e.title, body,
      });
      if (period) add(0, before, t('Starts in a week, on {day}.', { day: formatDay(day) }));
      else {
        add(0, before, t('Tomorrow is the last day.'));
        add(1, same, t('Today is the last day.'));
      }
    }
  }
  return out;
}

let permission: Promise<boolean> | null = null;

export function ensureNotificationPermission(): Promise<boolean> {
  return (permission ??= (async () => (await isPermissionGranted()) || (await requestPermission()) === 'granted')());
}

/** Whether Android lets reminders fire on the minute. Without that they can come up to an hour late. */
export const exactAlarms = () => invoke<boolean>('exact_alarms');
export const askExactAlarms = () => invoke<void>('ask_exact_alarms');

/** iOS keeps at most 64 scheduled notifications per app; the soonest ones matter. */
const MAX_SCHEDULED = 60;
let scheduling: Promise<void> = Promise.resolve();

/**
 * Phones: hands the upcoming reminders to the system, which shows them even when the app is
 * closed. Every change replaces the whole set, so finished, moved or deleted items can't
 * leave an old reminder behind.
 */
async function schedule(data: ReminderData, settings: Settings): Promise<void> {
  await cancelAll();
  if (!settings.remindersEnabled) return;
  const now = new Date();
  const tasks = data.items
    .filter((item) => item.status !== 'done')
    .flatMap((item) => reminderTimes(item, settings).map((r) => ({
      id: item.id * 2 + (r.kind === 'day' ? 0 : 1),
      at: r.at,
      // A late "1 hour before" would arrive at the deadline itself, so it can be asked for an hour sooner.
      canBeSooner: r.kind === 'same' && !item.all_day,
      title: item.title,
      body: (at: Date) => reminderText(item, data.categoriesById, at),
    })));
  const school = schoolReminders(data, settings, now).map((r) => ({ id: r.id, at: r.at, canBeSooner: false, title: r.title, body: () => r.body }));
  const upcoming = [...tasks, ...school]
    .filter((r) => r.at > now)
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, MAX_SCHEDULED);
  if (upcoming.length === 0 || !(await ensureNotificationPermission())) return;
  const exact = await exactAlarms();
  const planned = upcoming.map((r) => {
    const sooner = new Date(r.at.getTime() - HOUR_MS);
    const at = !exact && r.canBeSooner && sooner > now ? sooner : r.at;
    const body = r.body(at);
    const notification = {
      id: r.id,
      title: r.title,
      body,
      largeBody: body, // what Android shows when the notification is opened up
      icon: 'ic_stat_strainless', // gen/android/…/res/drawable
      schedule: Schedule.at(at, false, true),
    };
    // Android's half of the plugin keeps this copy, and only for a batch. It needs it to plan the
    // reminders again after the phone restarts, and to know what `cancelAll` has to cancel.
    return { ...notification, sourceJson: JSON.stringify(notification) };
  });
  await invoke('plugin:notification|batch', { notifications: planned });
}

/** Null until known. Checked again whenever the app comes back to the front. */
export function useExactAlarms(): boolean | null {
  const [exact, setExact] = useState<boolean | null>(null);
  useEffect(() => {
    if (!isMobile) return;
    const check = () => {
      if (!document.hidden) exactAlarms().then(setExact, (e) => console.error('exact alarms', e));
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);
  return exact;
}

/** "Due tomorrow 14:00 · Homework", as it reads at the moment it's shown. */
const reminderText = (item: Item, categoriesById: Map<number, Category>, shownAt: Date) => {
  const due = formatDue(item, shownAt).replace(/^\p{L}/u, (first) => first.toLocaleLowerCase());
  return [t('Due {when}', { when: due }), categoriesById.get(item.category_id)?.name].filter(Boolean).join(' · ');
};

// Computers: school reminders already shown, remembered on this device.
const SHOWN_KEY = 'strainless.shownReminders';
function claimShown(keys: string[]): string[] {
  let shown: string[] = [];
  try {
    shown = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? '[]') as string[];
  } catch {
    /* start again */
  }
  const fresh = keys.filter((k) => !shown.includes(k));
  if (fresh.length) localStorage.setItem(SHOWN_KEY, JSON.stringify([...shown, ...fresh].slice(-200)));
  return fresh;
}

/**
 * On a phone, see `schedule` above. On a computer, shows notifications for upcoming deadlines while the app is open.
 * A reminder fires once its time has passed and the deadline hasn't, so opening
 * the app in the morning catches up on anything missed overnight. Each
 * (item, kind, due date) is recorded in the database and never shown twice;
 * moving a deadline re-arms its reminders.
 */
export function useReminders(data: ReminderData, settings: Settings | null, now: Date) {
  const { items, categoriesById, courses, sessions, school } = data;
  const claimed = useRef(new Set<string>());
  const running = useRef(false);

  // Coming back from the system page that allows exact times: schedule everything again.
  const exact = useExactAlarms();

  useEffect(() => {
    if (!isMobile || !settings) return;
    // Shortly after the last change, and one at a time: two overlapping runs would mix their sets.
    const timer = window.setTimeout(() => {
      scheduling = scheduling
        .then(() => schedule({ items, categoriesById, courses, sessions, school }, settings))
        .catch((e) => console.error('reminders failed', e));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [items, categoriesById, courses, sessions, school, settings, exact]);

  useEffect(() => {
    if (isMobile || !settings?.remindersEnabled || running.current) return;

    const pending: { item: Item; kinds: ReminderKind[] }[] = [];
    for (const item of items) {
      const due = effectiveDue(item);
      if (item.status === 'done' || !due || due <= now) continue;
      const kinds = reminderTimes(item, settings)
        .filter((r) => r.at <= now && !claimed.current.has(`${item.id}:${r.kind}:${item.due_at}`))
        .map((r) => r.kind);
      if (kinds.length > 0) pending.push({ item, kinds });
    }
    const schoolNow = schoolReminders({ courses, sessions, school }, settings, now)
      .filter((r) => r.at <= now && now < r.until && !claimed.current.has(r.key));
    if (pending.length === 0 && schoolNow.length === 0) return;

    running.current = true;
    void (async () => {
      try {
        if (!(await ensureNotificationPermission())) return;
        const fresh: Item[] = [];
        for (const { item, kinds } of pending) {
          let isNew = false;
          for (const kind of kinds) {
            claimed.current.add(`${item.id}:${kind}:${item.due_at}`);
            if (await db.claimReminder(item.id, kind, item.due_at!)) isNew = true;
          }
          // If both the day-before and same-day windows are open, notify only once.
          if (isNew) fresh.push(item);
        }
        notify(fresh, categoriesById, now);
        for (const r of schoolNow) claimed.current.add(r.key);
        const show = new Set(claimShown(schoolNow.map((r) => r.key)));
        for (const r of schoolNow) if (show.has(r.key)) sendNotification({ title: r.title, body: r.body });
      } catch (e) {
        console.error('reminders failed', e);
      } finally {
        running.current = false;
      }
    })();
  }, [items, categoriesById, courses, sessions, school, settings, now]);
}

function notify(items: Item[], categoriesById: Map<number, Category>, now: Date) {
  if (items.length === 0) return;
  if (items.length > 3) {
    // Opening the app after a few days away shouldn't produce a wall of popups.
    const lines = items.slice(0, 4).map((i) => `• ${i.title} (${formatDue(i, now)})`);
    if (items.length > 4) lines.push(t('…and {n} more', { n: items.length - 4 }));
    sendNotification({ title: t('{n} deadlines coming up', { n: items.length }), body: lines.join('\n') });
    return;
  }
  for (const item of items) sendNotification({ title: item.title, body: reminderText(item, categoriesById, now) });
}
