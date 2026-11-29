import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_REMINDER_PREFS,
  formatReminderTime,
  normalizeReminderPrefs,
  shiftMealTime,
  upcomingReminders,
} from './reminderQuestions.ts';

test('skips times already passed today and keeps chronological order', () => {
  const list = upcomingReminders(new Date(2026, 10, 4, 14, 0), 2);
  assert.deepEqual(
    list.map((r) => [r.date.getDate(), r.date.getHours(), r.date.getMinutes(), r.slot]),
    [
      [4, 19, 30, 4],
      [5, 9, 30, 0],
      [5, 13, 30, 2],
      [5, 19, 30, 4],
    ]
  );
});

test('skips today reminder for meal slots already logged today, but keeps tomorrow', () => {
  const list = upcomingReminders(new Date(2026, 10, 4, 8, 0), 2, DEFAULT_REMINDER_PREFS, [0, 2]);
  assert.deepEqual(
    list.map((r) => [r.date.getDate(), r.slot]),
    [
      [4, 4],
      [5, 0],
      [5, 2],
      [5, 4],
    ]
  );
});

test('respects disabled meal slots and custom times', () => {
  const prefs = normalizeReminderPrefs({
    breakfast: { enabled: false, hour: 8, minute: 0 },
    lunch: { enabled: true, hour: 12, minute: 45 },
  });
  const list = upcomingReminders(new Date(2026, 10, 4, 7, 0), 1, prefs);
  assert.deepEqual(
    list.map((r) => [r.slot, r.date.getHours(), r.date.getMinutes()]),
    [
      [2, 12, 45],
      [4, 19, 30],
    ]
  );
});

test('the question changes from day to day, across a month end', () => {
  const list = upcomingReminders(new Date(2026, 10, 29, 21), 3);
  assert.equal(list.length, 6);
  assert.equal(list[0].date.getMonth(), 10);
  assert.equal(list[3].date.getMonth(), 11);
  assert.notEqual(list[0].body, list[3].body);
  assert.notEqual(list[1].body, list[4].body);
});

test('stays under the iOS limit of 64 pending notifications for 14 days', () => {
  assert.ok(upcomingReminders(new Date(2026, 10, 4, 0), 14).length <= 64);
});

test('shiftMealTime and formatReminderTime wrap cleanly', () => {
  assert.deepEqual(shiftMealTime(0, 0, -15), { hour: 23, minute: 45 });
  assert.deepEqual(shiftMealTime(23, 45, 15), { hour: 0, minute: 0 });
  assert.equal(formatReminderTime(9, 30), '오전 9:30');
  assert.equal(formatReminderTime(13, 30), '오후 1:30');
});
