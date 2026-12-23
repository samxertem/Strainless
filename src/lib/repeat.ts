// Repeating tasks. Only one copy is open at a time: finishing it creates the next one.

import type { Item, RepeatRule } from './types';
import { addDays, toDateInput } from './dates';

const inMonth = (from: Date, months: number, dayOfMonth: number) => {
  const d = new Date(from);
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  // The 31st repeats on the last day of shorter months.
  d.setDate(Math.min(dayOfMonth, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d;
};

/**
 * The next due date after `item`, never in the past: finishing last week's task late
 * gives you this week's, not a pile of missed ones. Null when the series is over.
 */
export function nextDue(item: Pick<Item, 'due_at' | 'all_day' | 'repeat_rule' | 'repeat_until'>, now: Date): string | null {
  const rule = item.repeat_rule;
  if (!rule || !item.due_at) return null;
  const first = item.all_day ? new Date(`${item.due_at}T00:00`) : new Date(item.due_at);
  const today = toDateInput(now);
  let next = first;
  for (let i = 1; i < 2000; i++) {
    next = step(first, rule, i);
    if (rule === 'weekdays' && (next.getDay() === 0 || next.getDay() === 6)) continue;
    if (toDateInput(next) >= today) break;
  }
  if (item.repeat_until && toDateInput(next) > item.repeat_until) return null;
  return item.all_day ? toDateInput(next) : next.toISOString();
}

function step(first: Date, rule: RepeatRule, i: number): Date {
  if (rule === 'monthly') return inMonth(first, i, first.getDate());
  return addDays(first, i * (rule === 'weekly' ? 7 : rule === 'biweekly' ? 14 : 1));
}
