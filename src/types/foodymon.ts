import type { DayPoints, DayRecords, MealStatus } from '../lib/growth';

export interface MealDraft {
  slot: number;
  status: MealStatus | null;
  menu: string;
  feeling: string;
  memo: string;
}

export interface CostumeItem {
  id: string;
  name: string;
  price: number;
}

export interface BackgroundItem {
  id: string;
  name: string;
  price: number;
  type: 'carpet' | 'bookshelf' | 'plant' | 'plushie';
  image: any;
}

export interface QuizQuestion {
  type: 'text' | 'words3' | 'yesno';
  q: string;
}

export interface LogItem {
  id: string;
  time: string;
  type: 'meal' | 'sleep' | 'emotion' | 'skip';
  content: string;
  /** Storage path of a meal photo (private bucket meal-photos). */
  photoPath?: string | null;
}

export interface LevelInfo {
  level: number;
  maxScore: number;
  name: string;
  image: any;
}

export interface UserState {
  masterName: string;
  onboarded: boolean;
  targetSleep: number;
  targetMeals: number;
  usualMealSize: number;
  /** Used only to pick the age band for recommended sleep; null until asked. */
  birthYear: number | null;
  /** True when a guardian consent record is stored on the profile. */
  guardianConsented?: boolean;
  /** Day 1 of the current 100 days ('YYYY-MM-DD'); null until hatched. */
  journeyStart: string | null;

  streak: number;
  shields: number;
  currency: number; // 젤리 (Jelly)
  ownedCostumes: string[];
  ownedBackgrounds: string[];
  equippedCostume: string | null;
  equippedBackgrounds: string[];

  isFrozen: boolean;
  historyScores: number[];

  today: {
    sleepDiff: number | null;
    sleepHours: number | null;
    mealCount: number;
    badMealCount: number;
    emotion: number | null;
  };

  /** Today's sleep, meal and mind records (재형 피드백 기록 개편). */
  records: DayRecords;
  /** Today's growth points; `currentDailyScore` is their total. */
  todayPoints: DayPoints;
  /** Cumulative growth points; the stage is in `level` (server: evolution_stage). */
  growthTotal: number;

  currentDailyScore: number;
  averageScore: number;
  level: number;
  logs: LogItem[];
  /** Local date (YYYY-MM-DD) of the day `today` belongs to. */
  lastActiveDate: string | null;
  /** Yesterday was closed without check-ins and can still be filled in (S25). */
  backfill: { date: string; prevStreak: number } | null;
}
