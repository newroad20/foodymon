import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  arrayBufferToBase64,
  canUseVoiceMeal,
  inferAudioMimeType,
  isDraftEmpty,
  normalizeParsedMeal,
} from './voiceMeal.ts';

test('normalizeParsedMeal clamps slots, validates status, and clears food fields when skipped', () => {
  const ate = normalizeParsedMeal(
    {
      heard: '점심에 김밥 먹었어요',
      slot: 2,
      status: 'ate',
      menu: '  김밥, 우유  ',
      feeling: '고소했어요',
      memo: '천천히 먹음',
    },
    0
  );
  assert.deepEqual(ate, {
    heard: '점심에 김밥 먹었어요',
    slot: 2,
    status: 'ate',
    menu: '김밥, 우유',
    feeling: '고소했어요',
    memo: '천천히 먹음',
  });

  const skipped = normalizeParsedMeal(
    {
      slot: 99,
      status: 'skipped',
      menu: '아무것도',
      feeling: '없음',
      memo: '바빴어',
    },
    4
  );
  assert.equal(skipped.slot, 4);
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.menu, '');
  assert.equal(skipped.feeling, '');
  assert.equal(skipped.memo, '바빴어');
});

test('isDraftEmpty flags unrecognized speech', () => {
  const empty = normalizeParsedMeal({ heard: '', slot: 2, status: null, menu: '', feeling: '', memo: '' }, 2);
  assert.equal(isDraftEmpty(empty), true);

  const nonEmpty = normalizeParsedMeal({ heard: '빵', slot: 2, status: 'ate', menu: '빵', feeling: '', memo: '' }, 2);
  assert.equal(isDraftEmpty(nonEmpty), false);
});

test('canUseVoiceMeal blocks under-14 users without guardian consent', () => {
  const now = new Date(2026, 10, 29);
  assert.deepEqual(canUseVoiceMeal(2014, false, now), { allowed: false, reason: 'under14_needs_guardian' });
  assert.deepEqual(canUseVoiceMeal(2014, true, now), { allowed: true });
  assert.deepEqual(canUseVoiceMeal(2000, false, now), { allowed: true });
  assert.deepEqual(canUseVoiceMeal(null, false, now), { allowed: true });
});

test('arrayBufferToBase64 matches Node Buffer base64 output', () => {
  const samples = ['', 'a', 'ab', 'abc', 'FoodyMon 푸디몬!'];
  for (const s of samples) {
    const bytes = new TextEncoder().encode(s);
    const expected = Buffer.from(bytes).toString('base64');
    assert.equal(arrayBufferToBase64(bytes.buffer), expected);
  }
});

test('inferAudioMimeType selects expected container types', () => {
  assert.equal(inferAudioMimeType('file:///tmp/rec.m4a'), 'audio/mp4');
  assert.equal(inferAudioMimeType('blob:http://localhost/123.webm'), 'audio/webm');
  assert.equal(inferAudioMimeType('file:///tmp/rec.3gp'), 'audio/3gpp');
});
