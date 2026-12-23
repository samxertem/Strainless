// What Android's home screen widget shows: the next class and the next three deadlines. It can't
// open the database, so it gets two weeks ahead and moves on by itself (AgendaWidget.kt).

import { invoke } from '@tauri-apps/api/core';
import type { Course, CourseSession, Item } from './types';
import type { TimetableData } from './attendance';
import { classesBetween } from './courses';
import { compareItems } from './buckets';
import { addDays, effectiveDue, formatTime } from './dates';
import { language, t } from './i18n';

const DAYS_AHEAD = 14;
/** More than fit: some will be over before the app is opened again. */
const DEADLINES = 12;

export function widgetData(items: Item[], courses: Course[], sessions: CourseSession[], school: Pick<TimetableData, 'events' | 'extras'>, now: Date): string {
  const classes = classesBetween(sessions, courses, now, addDays(now, DAYS_AHEAD), school)
    .filter((c) => c.end > now)
    .map((c) => ({
      name: [c.course.name, c.session.location].filter(Boolean).join(' · '),
      start: c.start.getTime(),
      end: c.end.getTime(),
      time: `${formatTime(c.start)}–${formatTime(c.end)}`,
    }));
  const due = items
    .filter((i) => i.status !== 'done' && i.due_at && effectiveDue(i)! > now)
    .sort(compareItems)
    .slice(0, DEADLINES)
    .map((i) => ({ title: i.title, at: effectiveDue(i)!.getTime(), until: effectiveDue(i)!.getTime() }));
  const words = {
    language, today: t('Today'), tomorrow: t('Tomorrow'), nextClass: t('Next class'), due: t('Due next'),
    noClass: t('No classes in the next two weeks'), nothingDue: t('Nothing due. Enjoy the calm.'),
  };
  return JSON.stringify({ classes, due, words });
}

export const updateWidget = (data: string) => invoke<void>('update_widget', { data });
