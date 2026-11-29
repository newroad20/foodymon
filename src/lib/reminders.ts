import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';

import {
  DEFAULT_REMINDER_PREFS,
  normalizeReminderPrefs,
  upcomingReminders,
  type ReminderPrefs,
} from '@/lib/reminderQuestions';

const DAYS_AHEAD = 14;
const PREFS_KEY = 'foodymon:reminder-prefs-v1';
const REMINDER_CHANNEL_ID = 'reminders';

let reminderEnd: Date | null = null;
let lastLoggedSlots: number[] = [];

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

/** No reminders are queued from this moment on (the end of the 100 days). */
export function setReminderEnd(end: Date | null) {
  reminderEnd = end;
}

// shortcut: local notifications only (no web, no server push); fine for daily nudges.
export const remindersSupported = Platform.OS !== 'web';

/** Reads saved per-meal reminder times and toggles, falling back to defaults. */
export async function getReminderPrefs(): Promise<ReminderPrefs> {
  try {
    const raw = await AsyncStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_REMINDER_PREFS;
    return normalizeReminderPrefs(JSON.parse(raw));
  } catch {
    return DEFAULT_REMINDER_PREFS;
  }
}

/** Saves per-meal reminder preferences and refreshes scheduled notifications when enabled. */
export async function saveReminderPrefs(
  prefs: ReminderPrefs,
  loggedTodaySlots: readonly number[] = lastLoggedSlots
): Promise<void> {
  const normalized = normalizeReminderPrefs(prefs);
  lastLoggedSlots = [...loggedTodaySlots];
  await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(normalized));
  if (await remindersEnabled()) {
    const { granted } = await Notifications.getPermissionsAsync();
    if (granted) await scheduleUpcoming(normalized, loggedTodaySlots);
  }
}

/** Reminders are on when any are scheduled on this device. */
export async function remindersEnabled(): Promise<boolean> {
  if (!remindersSupported) return false;
  return (await Notifications.getAllScheduledNotificationsAsync()).length > 0;
}

/** Asks for permission and schedules the post-meal reminders. Returns false if not allowed. */
export async function enableReminders(loggedTodaySlots: readonly number[] = lastLoggedSlots): Promise<boolean> {
  if (!remindersSupported) return false;
  lastLoggedSlots = [...loggedTodaySlots];
  const { granted } = await Notifications.requestPermissionsAsync();
  if (!granted) return false;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL_ID, {
      name: '푸디몬 식사 알림',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  const prefs = await getReminderPrefs();
  await scheduleUpcoming(prefs, loggedTodaySlots);
  return true;
}

/** Tops the reminder queue back up; skips today's already-logged meal slots. */
export async function refreshReminders(loggedTodaySlots?: readonly number[]): Promise<void> {
  if (!remindersSupported) return;
  if (loggedTodaySlots) lastLoggedSlots = [...loggedTodaySlots];
  if (!(await remindersEnabled())) return;
  const { granted } = await Notifications.getPermissionsAsync();
  if (!granted) return;
  const prefs = await getReminderPrefs();
  await scheduleUpcoming(prefs, lastLoggedSlots);
}

// shortcut: a repeating trigger can't change its text or skip today's logged slot, so reminders are queued 14 days ahead.
async function scheduleUpcoming(prefs: ReminderPrefs, loggedTodaySlots: readonly number[]) {
  await Notifications.cancelAllScheduledNotificationsAsync();
  for (const r of upcomingReminders(new Date(), DAYS_AHEAD, prefs, loggedTodaySlots)) {
    if (reminderEnd && r.date >= reminderEnd) break;
    await Notifications.scheduleNotificationAsync({
      identifier: `reminder-${r.slot}-${r.date.getTime()}`,
      content: {
        title: '푸디몬',
        body: r.body,
        data: { screen: 'voice-meal', slot: r.slot },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: r.date,
        channelId: REMINDER_CHANNEL_ID,
      },
    });
  }
}

export async function disableReminders(): Promise<void> {
  if (remindersSupported) await Notifications.cancelAllScheduledNotificationsAsync();
}

/** Extracts the target meal slot if a tapped notification points to the voice-meal screen. */
export function parseVoiceNotificationResponse(
  response: Notifications.NotificationResponse | null | undefined
): { id: string; slot: number } | null {
  if (!response) return null;
  if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return null;
  const data = response.notification.request.content.data as Record<string, unknown> | undefined;
  if (!data || data.screen !== 'voice-meal') return null;
  const slot = Number(data.slot);
  if (!Number.isInteger(slot) || slot < 0 || slot > 5) return null;
  return { id: response.notification.request.identifier, slot };
}
