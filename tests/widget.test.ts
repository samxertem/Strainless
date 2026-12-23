import { expect, test } from 'vitest';
import { widgetData } from '../src/lib/widget';
import { folderLabel } from '../src/lib/autoBackup';
import type { Course, CourseSession, Item } from '../src/lib/types';

const now = new Date('2026-12-23T10:00');
const item = (title: string, due_at: string | null, extra: Partial<Item> = {}) =>
  ({ id: 1, title, due_at, all_day: due_at?.length === 10 ? 1 : 0, priority: 1, status: 'todo', ...extra }) as unknown as Item;

test('the widget gets the running class, coming ones and open deadlines in order', () => {
  const course = { id: 1, name: 'EE 301', term_start: null, term_end: null } as Course;
  const at = (id: number, start_time: string, end_time: string) => ({ id, course_id: 1, weekday: 2, start_time, end_time, location: 'M205' }) as CourseSession;
  const data = JSON.parse(widgetData(
    [item('later', '2027-01-04'), item('past', '2026-12-22'), item('done', '2026-12-24', { status: 'done' }), item('today', '2026-12-23'), item('no date', null)],
    [course], [at(1, '08:00', '09:00'), at(2, '09:30', '10:30')], { events: [], extras: [] }, now));
  expect(data.classes[0]).toMatchObject({ name: 'EE 301 · M205', time: '09:30–10:30' });
  expect(data.classes).toHaveLength(5); // the one running now, then two on each of the next two Wednesdays
  expect(data.due.map((d: { title: string }) => d.title)).toEqual(['today', 'later']);
});

test('a picked Android folder has a readable name', () => {
  expect(folderLabel('content://com.android.externalstorage.documents/tree/primary%3ADownload%2FStrainless')).toBe('Download/Strainless');
  expect(folderLabel('content://com.google.android.apps.docs.storage/tree/acc%3D1%3Bdoc%3D9')).toBe('A folder in another app');
  expect(folderLabel('D:\\Backups')).toBe('D:\\Backups');
});
