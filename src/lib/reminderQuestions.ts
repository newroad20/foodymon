// Pure scheduling and copy logic for FoodyMon's post-meal reminders (kept Node-testable without RN imports).
// Questions invite noticing taste, body, or mood — never blaming, grading, or asking about calories.

export type MealReminderKey = 'breakfast' | 'lunch' | 'dinner';

export interface MealReminderPref {
  enabled: boolean;
  hour: number;
  minute: number;
}

export type ReminderPrefs = Record<MealReminderKey, MealReminderPref>;

export interface MealReminderMeta {
  key: MealReminderKey;
  slot: number; // index into MEAL_SLOTS
  label: string;
}

export const MEAL_REMINDER_META: readonly MealReminderMeta[] = [
  { key: 'breakfast', slot: 0, label: '아침 뒤' },
  { key: 'lunch', slot: 2, label: '점심 뒤' },
  { key: 'dinner', slot: 4, label: '저녁 뒤' },
] as const;

export const DEFAULT_REMINDER_PREFS: ReminderPrefs = {
  breakfast: { enabled: true, hour: 9, minute: 30 },
  lunch: { enabled: true, hour: 13, minute: 30 },
  dinner: { enabled: true, hour: 19, minute: 30 },
};

const BREAKFAST_POOL = [
  '아침 시간 잘 보냈어? 어젯밤 잠이나 아침 느낌을 짧게 들려줄래?',
  '아침에 몸이 어떤 기분인지, 말로 편하게 남겨 볼까?',
  '오늘 아침에 기억에 남는 맛이나 기분이 있었어?',
  '아침 식사 어땠는지 푸디몬에게 한마디만 들려줘.',
  '눈 뜨고 처음 먹은 것, 몸에는 어떤 느낌이었어?',
  '바쁜 아침이었다면 쉬어 간 것도 괜찮아. 지금 기분만 알려 줄래?',
  '오늘 나에게 가장 필요한 돌봄은 뭘까? 편하게 말로 남겨 봐.',
];

const LUNCH_POOL = [
  '점심 먹고 나서 속이나 마음은 좀 어때? 말로 툭 남겨 봐.',
  '오늘 점심에서 가장 기억에 남는 맛이나 향이 있었어?',
  '점심 시간은 편안했어? 떠오르는 느낌만 짧게 들려줘.',
  '오후로 넘어가는 지금, 몸과 마음의 날씨는 어때?',
  '점심에 뭐 먹었는지 푸디몬에게 목소리로 들려줄래?',
  '식사할 때 마음이 편했던 순간이 있었는지 궁금해.',
  '점심이 조금 급했어도 괜찮아. 지금 느낌을 그대로 나눠 줘.',
];

const DINNER_POOL = [
  '오늘 저녁은 어땠어? 말로 짧게 남기면 내가 적어 둘게.',
  '하루를 마무리하는 저녁, 몸이 보내는 느낌이 어때?',
  '오늘 식사 중 마음이 가장 따뜻했던 순간은 언제였어?',
  '저녁에 먹은 음식이나 오늘 내 마음 날씨를 들려줄래?',
  '지친 순간이 있었다면, 오늘 나에게 고생했다고 한마디 남겨 봐.',
  '오늘 하루, 푸디몬에게 들려주고 싶은 식사 이야기가 있어?',
  '이번 저녁, 내 몸은 어떤 느낌을 가장 반겼을까?',
];

const POOLS: Record<MealReminderKey, readonly string[]> = {
  breakfast: BREAKFAST_POOL,
  lunch: LUNCH_POOL,
  dinner: DINNER_POOL,
};

const clampHour = (h: number) => Math.max(0, Math.min(23, Math.floor(h)));
const clampMinute = (m: number) => Math.max(0, Math.min(59, Math.floor(m)));

/** Fills missing or invalid fields with safe defaults. */
export function normalizeReminderPrefs(raw: unknown): ReminderPrefs {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<MealReminderKey, Partial<MealReminderPref>>>;
  const pick = (key: MealReminderKey): MealReminderPref => {
    const def = DEFAULT_REMINDER_PREFS[key];
    const v = input[key];
    return {
      enabled: typeof v?.enabled === 'boolean' ? v.enabled : def.enabled,
      hour: typeof v?.hour === 'number' && Number.isFinite(v.hour) ? clampHour(v.hour) : def.hour,
      minute: typeof v?.minute === 'number' && Number.isFinite(v.minute) ? clampMinute(v.minute) : def.minute,
    };
  };
  return {
    breakfast: pick('breakfast'),
    lunch: pick('lunch'),
    dinner: pick('dinner'),
  };
}

/** Shifts hour/minute by `deltaMinutes` within a 24-hour day (wraps cleanly at midnight). */
export function shiftMealTime(hour: number, minute: number, deltaMinutes: number): { hour: number; minute: number } {
  const total = (((hour * 60 + minute + deltaMinutes) % 1440) + 1440) % 1440;
  return { hour: Math.floor(total / 60), minute: total % 60 };
}

export function formatReminderTime(hour: number, minute: number): string {
  const period = hour < 12 ? '오전' : '오후';
  const h12 = hour % 12 || 12;
  return `${period} ${h12}:${String(minute).padStart(2, '0')}`;
}

export interface UpcomingReminder {
  date: Date;
  slot: number;
  key: MealReminderKey;
  body: string;
}

/**
 * The next post-meal reminders from `now`, up to `days` ahead.
 * - Skips disabled meal slots.
 * - Skips times already passed today.
 * - Skips today's reminder for any slot already logged today (`loggedTodaySlots`).
 * - Total count stays <= 42 for 14 days (under the iOS 64-notification limit).
 */
export function upcomingReminders(
  now: Date,
  days: number,
  prefs: ReminderPrefs = DEFAULT_REMINDER_PREFS,
  loggedTodaySlots: readonly number[] = []
): UpcomingReminder[] {
  const loggedSet = new Set(loggedTodaySlots);
  const result: UpcomingReminder[] = [];
  for (let d = 0; d < days; d++) {
    for (const meta of MEAL_REMINDER_META) {
      const pref = prefs[meta.key];
      if (!pref.enabled) continue;
      if (d === 0 && loggedSet.has(meta.slot)) continue;
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d, pref.hour, pref.minute, 0, 0);
      if (date <= now) continue;
      const dayNumber = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
      const pool = POOLS[meta.key];
      result.push({
        date,
        slot: meta.slot,
        key: meta.key,
        body: pool[dayNumber % pool.length],
      });
    }
  }
  result.sort((a, b) => a.date.getTime() - b.date.getTime());
  return result;
}
