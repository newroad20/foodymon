import type { MealStatus } from './growth.ts';
import { mayBeUnder14 } from './age.ts';

export interface VoiceMealDraft {
  heard: string;
  slot: number;
  status: MealStatus | null;
  menu: string;
  feeling: string;
  memo: string;
}

const VALID_STATUSES: readonly MealStatus[] = ['ate', 'much', 'little', 'hard', 'skipped'];
const EATEN_STATUSES: readonly MealStatus[] = ['ate', 'much', 'little', 'hard'];

const clip = (s: unknown, max: number) => (typeof s === 'string' ? s.trim().slice(0, max) : '');

/** Clamps and validates raw JSON returned by the parse-meal-voice Edge Function. */
export function normalizeParsedMeal(raw: unknown, fallbackSlot: number): VoiceMealDraft {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const safeFallback = Number.isInteger(fallbackSlot) && fallbackSlot >= 0 && fallbackSlot <= 5 ? fallbackSlot : 2;
  const rawSlot = Number(obj.slot);
  const slot = Number.isInteger(rawSlot) && rawSlot >= 0 && rawSlot <= 5 ? rawSlot : safeFallback;
  const status = VALID_STATUSES.includes(obj.status as MealStatus) ? (obj.status as MealStatus) : null;
  const eaten = status !== null && EATEN_STATUSES.includes(status);

  return {
    heard: clip(obj.heard, 300),
    slot,
    status,
    menu: eaten ? clip(obj.menu, 100) : '',
    feeling: eaten ? clip(obj.feeling, 200) : '',
    memo: clip(obj.memo, 300),
  };
}

/** True when the AI could not find any meal content or status in the audio. */
export function isDraftEmpty(draft: VoiceMealDraft): boolean {
  return draft.status === null && !draft.menu && !draft.feeling && !draft.memo;
}

/** Under-14 users may use voice AI only after a guardian consent record is saved on their profile. */
export function canUseVoiceMeal(
  birthYear: number | null,
  guardianConsented: boolean,
  now: Date = new Date()
): { allowed: boolean; reason?: 'under14_needs_guardian' } {
  if (birthYear !== null && mayBeUnder14(birthYear, now) && !guardianConsented) {
    return { allowed: false, reason: 'under14_needs_guardian' };
  }
  return { allowed: true };
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Pure JS base64 encoder that works identically in Node tests, Hermes, and Web without Buffer. */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += BASE64_CHARS[(triple >> 18) & 63];
    out += BASE64_CHARS[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? BASE64_CHARS[(triple >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? BASE64_CHARS[triple & 63] : '=';
  }
  return out;
}

export function inferAudioMimeType(uri: string): string {
  const lower = uri.toLowerCase();
  if (lower.endsWith('.webm')) return 'audio/webm';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.3gp')) return 'audio/3gpp';
  if (lower.endsWith('.aac')) return 'audio/aac';
  return 'audio/mp4';
}
