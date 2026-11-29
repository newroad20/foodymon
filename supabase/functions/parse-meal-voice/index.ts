// Supabase Edge Function: transcribes a short meal voice note and extracts structured fields via Gemini.
// Audio is forwarded in-memory for one inference call and never stored in Storage or DB.
// Secret (Dashboard -> Edge Functions -> Secrets): GEMINI_API_KEY
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const env = (k: string) => Deno.env.get(k) ?? '';

const MAX_BASE64_LEN = 6_000_000; // ~4.5 MB audio cap
const GEMINI_MODEL = 'gemini-2.5-flash';

const SYSTEM_PROMPT = [
  '너는 정서 돌봄 앱 "푸디몬"의 식사 기록 도우미야.',
  '사용자가 방금 말한 짧은 음성에서 식사 정보를 JSON으로만 정리해 줘.',
  '절대 지켜야 할 원칙:',
  '- 칼로리, 체중, 영양 점수, 다이어트 평가를 절대 추측하거나 쓰지 마.',
  '- 사용자를 비난하거나 평가하는 표현("과식", "잘못", "살찜" 등)을 쓰지 마.',
  '- 말이 너무 짧거나 식사와 전혀 관련 없는 소음·무음이면 status를 null, 나머지는 빈 문자열로 돌려줘.',
  '',
  '필드 기준:',
  '- heard: 들린 한국어 문장 그대로 짧게 (없으면 "")',
  '- slot: 0=아침, 1=오전 간식, 2=점심, 3=오후 간식, 4=저녁, 5=저녁 간식. 사용자가 다른 끼니를 직접 말하지 않았으면 defaultSlot을 그대로 써.',
  '- status: "ate"(적당히/보통/잘 먹음), "much"(많이/배부르게 먹음), "little"(조금/살짝 먹음), "hard"(먹기 힘들었음/속 불편), "skipped"(안 먹음/거름), 또는 null(인식 불가)',
  '- menu: 먹은 음식 이름만 간결히 쉼표로 구분해 적어(예: "김밥, 우유"). 안 먹었거나 말하지 않았으면 "".',
  '- feeling: 맛·속 느낌·기분을 판단 없이 짧은 구절로 정리(예: "고소하고 속이 편했어요"). 없으면 "".',
  '- memo: 그 밖에 상황이나 짧은 메모가 있으면 1문장, 없으면 "".',
].join('\n');

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    heard: { type: 'STRING' },
    slot: { type: 'INTEGER' },
    status: { type: 'STRING', nullable: true, enum: ['ate', 'much', 'little', 'hard', 'skipped'] },
    menu: { type: 'STRING' },
    feeling: { type: 'STRING' },
    memo: { type: 'STRING' },
  },
  required: ['heard', 'slot', 'status', 'menu', 'feeling', 'memo'],
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const supabase = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: authData, error: authErr } = await supabase.auth.getUser();
  if (authErr || !authData.user) return json({ error: 'unauthorized' }, 401);

  const apiKey = env('GEMINI_API_KEY');
  if (!apiKey) return json({ error: 'gemini_not_configured' }, 503);

  const body = await req.json().catch(() => null);
  const audioBase64 = typeof body?.audioBase64 === 'string' ? body.audioBase64 : '';
  const mimeType = typeof body?.mimeType === 'string' && body.mimeType.startsWith('audio/') ? body.mimeType : 'audio/mp4';
  const defaultSlot =
    typeof body?.defaultSlot === 'number' && Number.isInteger(body.defaultSlot) && body.defaultSlot >= 0 && body.defaultSlot <= 5
      ? body.defaultSlot
      : 2;

  if (!audioBase64 || audioBase64.length > MAX_BASE64_LEN) {
    return json({ error: 'invalid_audio' }, 400);
  }

  const geminiRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [
          {
            role: 'user',
            parts: [
              { text: `defaultSlot=${defaultSlot}. 이 음성을 식사 기록 JSON으로 정리해 줘.` },
              { inlineData: { mimeType, data: audioBase64 } },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
          temperature: 0.1,
        },
      }),
    }
  );

  if (!geminiRes.ok) {
    const detail = await geminiRes.text().catch(() => '');
    console.error('Gemini error:', geminiRes.status, detail.slice(0, 300));
    return json({ error: 'ai_failed' }, 502);
  }

  const payload = await geminiRes.json().catch(() => null);
  const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof rawText !== 'string') return json({ error: 'ai_empty' }, 502);

  try {
    const parsed = JSON.parse(rawText);
    return json(parsed);
  } catch {
    return json({ error: 'ai_invalid_json' }, 502);
  }
});
