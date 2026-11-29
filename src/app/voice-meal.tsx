import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
  getRecordingPermissionsAsync,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';

import { useAuth } from '@/context/AuthContext';
import { useFoodyMon } from '@/context/FoodyMonContext';
import { useMusic } from '@/context/MusicContext';
import { mealStatuses } from '@/constants/foodymonData';
import { CATEGORY_COLORS, color, font, radius, shadow } from '@/constants/theme';
import { track } from '@/lib/analytics';
import * as gameApi from '@/lib/gameApi';
import { MEAL_SLOTS, type MealStatus } from '@/lib/growth';
import { mealSlotForHour } from '@/lib/mealType';
import { canUseVoiceMeal, isDraftEmpty, type VoiceMealDraft } from '@/lib/voiceMeal';
import { toast } from '@/components/Toast';

type Phase = 'consent' | 'permission_needed' | 'recording' | 'analyzing' | 'confirm' | 'error' | 'blocked';

const MAX_RECORD_SECONDS = 45;
const EATEN: MealStatus[] = ['ate', 'much', 'little', 'hard'];

const parseSlotParam = (raw: string | undefined): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 5 ? n : mealSlotForHour(new Date().getHours());
};

const formatTimer = (sec: number) => `0:${String(Math.min(MAX_RECORD_SECONDS, Math.max(0, sec))).padStart(2, '0')}`;

export default function VoiceMealScreen() {
  const params = useLocalSearchParams<{ slot?: string }>();
  const { user, recordVoiceConsent } = useAuth();
  const { state, saveMeal, openMealWithDraft } = useFoodyMon();
  const { setVoicePaused } = useMusic();

  const initialSlot = parseSlotParam(params.slot);
  const [slot, setSlot] = useState(initialSlot);
  const [phase, setPhase] = useState<Phase>('consent');
  const [draft, setDraft] = useState<VoiceMealDraft | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [consentSaving, setConsentSaving] = useState(false);

  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder, 200);
  const stoppingRef = useRef(false);
  const startedRef = useRef(false);

  const restoreAudio = useCallback(() => {
    setVoicePaused(false);
    setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: false,
      interruptionMode: 'mixWithOthers',
      shouldPlayInBackground: false,
    }).catch(() => {});
  }, [setVoicePaused]);

  const startRecording = useCallback(async () => {
    stoppingRef.current = false;
    try {
      setVoicePaused(true);
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setPhase('recording');
    } catch {
      restoreAudio();
      setErrorMsg('마이크를 켜지 못했어요. 잠시 후 다시 시도해 주세요.');
      setPhase('error');
    }
  }, [recorder, restoreAudio, setVoicePaused]);

  const ensureMicAndStart = useCallback(async () => {
    const current = await getRecordingPermissionsAsync();
    if (current.granted) {
      await startRecording();
      return;
    }
    const asked = await requestRecordingPermissionsAsync();
    if (asked.granted) {
      await startRecording();
    } else {
      setPhase('permission_needed');
    }
  }, [startRecording]);

  // Gate order on open: age/guardian -> one-time voice AI consent -> mic permission -> auto-record.
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    track('sheet_open', 'voice_meal');
    const access = canUseVoiceMeal(state.birthYear, Boolean(state.guardianConsented));
    if (!access.allowed) {
      setPhase('blocked');
      return;
    }
    if (!user?.user_metadata?.consent_voice_ai_at) {
      setPhase('consent');
      return;
    }
    ensureMicAndStart().catch(() => {
      setErrorMsg('마이크 상태를 확인하지 못했어요.');
      setPhase('error');
    });
  }, [ensureMicAndStart, state.birthYear, state.guardianConsented, user?.user_metadata?.consent_voice_ai_at]);

  // Clean up active recording & restore music when closing early.
  useEffect(() => {
    return () => {
      if (recorder.isRecording) {
        recorder.stop().catch(() => {});
      }
      restoreAudio();
    };
  }, [recorder, restoreAudio]);

  const finishRecording = useCallback(async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    setPhase('analyzing');
    try {
      await recorder.stop();
      const uri = recorder.uri;
      restoreAudio();
      if (!uri) {
        setErrorMsg('녹음한 소리가 비어 있어요. 한 번 더 말해 줄래요?');
        setPhase('error');
        return;
      }
      const parsed = await gameApi.parseMealVoice(uri, slot);
      if (isDraftEmpty(parsed)) {
        setErrorMsg('무슨 음식이나 느낌이었는지 잘 못 들었어요. 한 번만 더 들려줄래요?');
        setPhase('error');
        return;
      }
      setDraft(parsed);
      setPhase('confirm');
    } catch {
      restoreAudio();
      setErrorMsg('이야기를 정리하는 데 잠시 문제가 생겼어요. 인터넷을 확인하고 다시 말해 줄래요?');
      setPhase('error');
    }
  }, [recorder, restoreAudio, slot]);

  // Auto-stop at MAX_RECORD_SECONDS so recordings stay short and fast.
  const elapsedSeconds = Math.floor((recorderState.durationMillis ?? 0) / 1000);
  useEffect(() => {
    if (phase === 'recording' && elapsedSeconds >= MAX_RECORD_SECONDS) {
      finishRecording();
    }
  }, [elapsedSeconds, finishRecording, phase]);

  const openManualForm = (prefill?: VoiceMealDraft | null) => {
    openMealWithDraft({
      slot: prefill?.slot ?? slot,
      status: prefill?.status ?? null,
      menu: prefill?.menu ?? '',
      feeling: prefill?.feeling ?? '',
      memo: prefill?.memo ?? '',
    });
    router.back();
  };

  const handleAgreeConsent = async () => {
    if (consentSaving) return;
    setConsentSaving(true);
    const { error } = await recordVoiceConsent();
    setConsentSaving(false);
    if (error) {
      Alert.alert('저장하지 못했어요', '인터넷 연결을 확인하고 다시 눌러 주세요.');
      return;
    }
    await ensureMicAndStart();
  };

  const handleSaveDraft = async () => {
    if (!draft || !draft.status || saving) return;
    setSaving(true);
    const { saved } = await saveMeal({
      slot: draft.slot,
      status: draft.status,
      menu: draft.menu,
      feeling: draft.feeling,
      memo: draft.memo,
    });
    setSaving(false);
    if (!saved) {
      Alert.alert('저장하지 못했어요', '인터넷 연결을 확인하고 다시 눌러 주세요.');
      return;
    }
    router.back();
    toast({
      tone: 'success',
      title: '감각 나누기',
      message: EATEN.includes(draft.status)
        ? '목소리로 들려줘서 고마워! 푸디몬이 냠냠 먹었어.'
        : '알려 줘서 고마워. 어떤 끼니든 소중한 기록이야.',
    });
  };

  const statusLabel = draft?.status
    ? mealStatuses.find((s) => s.id === draft.status)?.label ?? ''
    : '';

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>목소리로 식사 기록</Text>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.closeBtn}
          accessibilityLabel="닫기"
          hitSlop={8}>
          <Ionicons name="close" size={24} color={color.muted} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {phase === 'blocked' && (
          <View style={styles.card}>
            <View style={styles.iconBadge}>
              <Ionicons name="shield-checkmark-outline" size={30} color={color.accent} />
            </View>
            <Text style={styles.cardTitle}>보호자 동의 확인이 필요해요</Text>
            <Text style={styles.cardBody}>
              만 14세 미만은 보호자 동의가 확인된 경우에만 음성 AI 기록을 쓸 수 있어요. 아래 버튼으로 직접 식사를 남길 수 있어요.
            </Text>
            <TouchableOpacity style={styles.primaryBtn} onPress={() => openManualForm()}>
              <Text style={styles.primaryBtnText}>직접 입력하기</Text>
            </TouchableOpacity>
          </View>
        )}

        {phase === 'consent' && (
          <View style={styles.card}>
            <View style={styles.iconBadge}>
              <Ionicons name="mic" size={30} color={color.accent} />
            </View>
            <Text style={styles.cardTitle}>말로 편하게 남길까요?</Text>
            <Text style={styles.cardBody}>
              들려주신 목소리는 메뉴·상태·느낌을 정리하기 위해 AI(Google Gemini)로 한 번 변환한 뒤 바로 지워요. 녹음 파일은 저장하지 않고, 칼로리나 점수도 매기지 않아요.
            </Text>
            <TouchableOpacity
              style={[styles.primaryBtn, consentSaving && styles.btnOff]}
              disabled={consentSaving}
              onPress={handleAgreeConsent}>
              {consentSaving ? (
                <ActivityIndicator color={color.surface} />
              ) : (
                <Text style={styles.primaryBtnText}>동의하고 말하기</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryBtn} onPress={() => openManualForm()}>
              <Text style={styles.secondaryBtnText}>직접 입력할래요</Text>
            </TouchableOpacity>
          </View>
        )}

        {phase === 'permission_needed' && (
          <View style={styles.card}>
            <View style={styles.iconBadge}>
              <Ionicons name="mic-off-outline" size={30} color={CATEGORY_COLORS.meal.ink} />
            </View>
            <Text style={styles.cardTitle}>마이크 권한이 필요해요</Text>
            <Text style={styles.cardBody}>
              휴대폰 설정에서 푸디몬의 마이크 접근을 허용하면, 알림을 눌렀을 때 바로 말로 남길 수 있어요.
            </Text>
            <TouchableOpacity style={styles.primaryBtn} onPress={ensureMicAndStart}>
              <Text style={styles.primaryBtnText}>권한 다시 확인하기</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryBtn} onPress={() => openManualForm()}>
              <Text style={styles.secondaryBtnText}>직접 입력할래요</Text>
            </TouchableOpacity>
          </View>
        )}

        {phase === 'recording' && (
          <View style={styles.card}>
            <View style={styles.slotRow}>
              {MEAL_SLOTS.map((name, i) => (
                <TouchableOpacity
                  key={name}
                  style={[styles.slotChip, slot === i && styles.slotChipActive]}
                  onPress={() => setSlot(i)}>
                  <Text style={[styles.slotChipText, slot === i && styles.slotChipTextActive]}>{name}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.micStage}>
              <View style={styles.micPulseOuter}>
                <View style={styles.micCircle}>
                  <Ionicons name="mic" size={38} color={color.surface} />
                </View>
              </View>
              <Text style={styles.timer}>{formatTimer(elapsedSeconds)} / 0:{MAX_RECORD_SECONDS}</Text>
              <Text style={styles.promptTitle}>편하게 들려줘</Text>
              <Text style={styles.promptBody}>
                예: "점심에 김밥 먹었는데 고소하고 배가 적당히 찼어"
              </Text>
            </View>

            <TouchableOpacity style={styles.primaryBtn} onPress={finishRecording}>
              <View style={styles.btnRow}>
                <Ionicons name="stop" size={18} color={color.surface} />
                <Text style={styles.primaryBtnText}>다 말했어</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryBtn} onPress={() => openManualForm()}>
              <Text style={styles.secondaryBtnText}>직접 입력할래</Text>
            </TouchableOpacity>
          </View>
        )}

        {phase === 'analyzing' && (
          <View style={styles.card}>
            <ActivityIndicator size="large" color={color.accent} style={styles.loader} />
            <Text style={styles.cardTitle}>푸디몬이 이야기를 정리하고 있어요</Text>
            <Text style={styles.cardBody}>녹음은 남기지 않고 텍스트만 옮겨 적는 중이에요.</Text>
          </View>
        )}

        {phase === 'error' && (
          <View style={styles.card}>
            <View style={styles.iconBadgeWarn}>
              <Ionicons name="alert-circle-outline" size={30} color={CATEGORY_COLORS.meal.ink} />
            </View>
            <Text style={styles.cardTitle}>잠깐만요</Text>
            <Text style={styles.cardBody}>{errorMsg}</Text>
            <TouchableOpacity style={styles.primaryBtn} onPress={startRecording}>
              <View style={styles.btnRow}>
                <Ionicons name="refresh" size={18} color={color.surface} />
                <Text style={styles.primaryBtnText}>다시 말하기</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryBtn} onPress={() => openManualForm()}>
              <Text style={styles.secondaryBtnText}>직접 입력하기</Text>
            </TouchableOpacity>
          </View>
        )}

        {phase === 'confirm' && draft && (
          <View style={styles.card}>
            <View style={styles.confirmBadge}>
              <Ionicons name="checkmark-circle" size={20} color={color.accent} />
              <Text style={styles.confirmBadgeText}>이렇게 들렸어요</Text>
            </View>

            <Text style={styles.sectionLabel}>언제 먹었어?</Text>
            <View style={styles.slotRow}>
              {MEAL_SLOTS.map((name, i) => (
                <TouchableOpacity
                  key={name}
                  style={[styles.slotChip, draft.slot === i && styles.slotChipActive]}
                  onPress={() => setDraft({ ...draft, slot: i })}>
                  <Text style={[styles.slotChipText, draft.slot === i && styles.slotChipTextActive]}>{name}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.sectionLabel}>어땠어?</Text>
            {draft.status ? (
              <View style={styles.summaryBox}>
                <Text style={styles.summaryValue}>{statusLabel}</Text>
              </View>
            ) : (
              <View style={styles.slotRow}>
                {mealStatuses.map((s) => (
                  <TouchableOpacity
                    key={s.id}
                    style={[styles.slotChip, draft.status === s.id && styles.slotChipActive]}
                    onPress={() => setDraft({ ...draft, status: s.id })}>
                    <Text style={[styles.slotChipText, draft.status === s.id && styles.slotChipTextActive]}>
                      {s.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <View style={styles.summaryRow}>
              <Text style={styles.sectionLabel}>먹은 것</Text>
              <View style={styles.summaryBox}>
                <Text style={draft.menu ? styles.summaryValue : styles.summaryEmpty}>
                  {draft.menu || '따로 적지 않았어요'}
                </Text>
              </View>
            </View>

            <View style={styles.summaryRow}>
              <Text style={styles.sectionLabel}>느낌·감각</Text>
              <View style={styles.summaryBox}>
                <Text style={draft.feeling ? styles.summaryValue : styles.summaryEmpty}>
                  {draft.feeling || '따로 적지 않았어요'}
                </Text>
              </View>
            </View>

            {!!draft.memo && (
              <View style={styles.summaryRow}>
                <Text style={styles.sectionLabel}>메모</Text>
                <View style={styles.summaryBox}>
                  <Text style={styles.summaryValue}>{draft.memo}</Text>
                </View>
              </View>
            )}

            <TouchableOpacity
              style={[styles.primaryBtn, (!draft.status || saving) && styles.btnOff]}
              disabled={!draft.status || saving}
              onPress={handleSaveDraft}>
              {saving ? (
                <ActivityIndicator color={color.surface} />
              ) : (
                <Text style={styles.primaryBtnText}>{MEAL_SLOTS[draft.slot]} 저장하기</Text>
              )}
            </TouchableOpacity>

            <View style={styles.actionRow}>
              <TouchableOpacity style={styles.ghostBtn} onPress={startRecording}>
                <Ionicons name="refresh" size={16} color={color.inkMuted} />
                <Text style={styles.ghostBtnText}>다시 말하기</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.ghostBtn} onPress={() => openManualForm(draft)}>
                <Ionicons name="create-outline" size={16} color={color.accent} />
                <Text style={[styles.ghostBtnText, styles.ghostBtnAccent]}>자세히 고치기</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: color.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8,
  },
  headerTitle: {
    fontSize: font.title3,
    fontWeight: '900',
    color: color.ink,
  },
  closeBtn: {
    padding: 6,
  },
  body: {
    padding: 16,
    paddingBottom: 32,
  },
  card: {
    backgroundColor: color.surface,
    borderRadius: radius.xl,
    borderCurve: 'continuous',
    borderWidth: 2,
    borderBottomWidth: 4,
    borderColor: color.lineSoft,
    padding: 20,
    gap: 12,
    boxShadow: shadow.card,
  },
  iconBadge: {
    width: 58,
    height: 58,
    borderRadius: radius.full,
    backgroundColor: color.accentTint,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  iconBadgeWarn: {
    width: 58,
    height: 58,
    borderRadius: radius.full,
    backgroundColor: CATEGORY_COLORS.meal.bg,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  cardTitle: {
    fontSize: font.title3,
    fontWeight: '900',
    color: color.ink,
    textAlign: 'center',
  },
  cardBody: {
    fontSize: font.subhead,
    color: color.inkMuted,
    fontWeight: '600',
    lineHeight: 22,
    textAlign: 'center',
  },
  slotRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  slotChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.full,
    borderWidth: 1.5,
    borderColor: color.lineSoft,
    backgroundColor: color.fillSoft,
  },
  slotChipActive: {
    borderColor: color.accent,
    backgroundColor: color.accentTint,
  },
  slotChipText: {
    fontSize: font.footnote,
    color: color.inkMuted,
    fontWeight: '800',
  },
  slotChipTextActive: {
    color: color.accent,
  },
  micStage: {
    alignItems: 'center',
    paddingVertical: 18,
    gap: 8,
  },
  micPulseOuter: {
    width: 108,
    height: 108,
    borderRadius: radius.full,
    backgroundColor: color.accentTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micCircle: {
    width: 82,
    height: 82,
    borderRadius: radius.full,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timer: {
    marginTop: 6,
    fontSize: font.body,
    fontWeight: '900',
    color: color.accent,
  },
  promptTitle: {
    fontSize: font.title3,
    fontWeight: '900',
    color: color.ink,
  },
  promptBody: {
    fontSize: font.footnote,
    color: color.muted,
    fontWeight: '600',
    textAlign: 'center',
  },
  loader: {
    marginVertical: 14,
  },
  confirmBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: color.accentTint,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.full,
  },
  confirmBadgeText: {
    fontSize: font.footnote,
    fontWeight: '900',
    color: color.accent,
  },
  sectionLabel: {
    fontSize: font.footnote,
    fontWeight: '800',
    color: color.inkMuted,
  },
  summaryRow: {
    gap: 6,
  },
  summaryBox: {
    backgroundColor: color.fillSoft,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: color.lineSoft,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  summaryValue: {
    fontSize: font.subhead,
    fontWeight: '700',
    color: color.ink,
  },
  summaryEmpty: {
    fontSize: font.subhead,
    fontWeight: '600',
    color: color.muted,
  },
  primaryBtn: {
    marginTop: 6,
    backgroundColor: color.accent,
    borderRadius: radius.lg,
    borderCurve: 'continuous',
    paddingVertical: 15,
    alignItems: 'center',
    borderBottomWidth: 4,
    borderBottomColor: color.accentEdge,
  },
  btnOff: {
    opacity: 0.5,
  },
  btnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  primaryBtnText: {
    color: color.surface,
    fontSize: font.body,
    fontWeight: '900',
  },
  secondaryBtn: {
    paddingVertical: 10,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontSize: font.subhead,
    color: color.muted,
    fontWeight: '800',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  ghostBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: radius.md,
    backgroundColor: color.fill,
  },
  ghostBtnText: {
    fontSize: font.footnote,
    fontWeight: '800',
    color: color.inkMuted,
  },
  ghostBtnAccent: {
    color: color.accent,
  },
});
