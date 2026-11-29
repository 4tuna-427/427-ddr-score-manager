import type { Score } from './api'

export const LAMP_ORDER: Record<string, number> = {
  FAILED: 0, CLEAR: 1, LIFE4: 2, FC: 3, GFC: 4, PFC: 5, MFC: 6,
}

export const FLARE_ORDER: Record<string, number> = {
  I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, EX: 10,
}

/** EX score rate (% of the chart's maximum EX), 1 decimal. Null when unknown. */
export function exRatePercent(s: Pick<Score, 'ex_score' | 'chart_max_ex'>): number | null {
  if (s.ex_score == null || !s.chart_max_ex) return null
  return Math.round((s.ex_score / s.chart_max_ex) * 1000) / 10
}

/**
 * Judge total (MARVELOUS+PERFECT+GREAT+GOOD+MISS). For plays of the
 * same chart this is nearly constant (notes + freeze + shock − OK),
 * so a play linked from another difficulty stands out immediately.
 * Null when any judgment is missing.
 */
export function judgeSum(s: Pick<Score, 'marvelous' | 'perfect' | 'great' | 'good' | 'miss'>): number | null {
  const parts = [s.marvelous, s.perfect, s.great, s.good, s.miss]
  if (parts.some((v) => v == null)) return null
  return parts.reduce<number>((acc, v) => acc + (v as number), 0)
}

export type JudgeKey = 'marvelous' | 'perfect' | 'great' | 'good' | 'miss'

export interface JudgeSeriesItem {
  key: JudgeKey
  label: string
  color: string
  border?: string
  exLossPerNote: number
}

export interface JudgeSlice extends JudgeSeriesItem {
  count: number
  pct: number
}

/**
 * Shared judgment color palette used across JudgeBar, ScoreDetail, and StatGraphs.
 * Marvelous uses a theme-aware pearl tone with a subtle border for light-mode contrast;
 * Perfect is yellow; Great/Good/Miss remain unchanged.
 */
export function getJudgePalette(dark: boolean): JudgeSeriesItem[] {
  return [
    {
      key: 'marvelous',
      label: 'Marvelous',
      color: dark ? '#f2f6fa' : '#e6ecf2',
      border: dark ? '#cbd5e1' : '#9fb0c0',
      exLossPerNote: 0,
    },
    { key: 'perfect', label: 'Perfect', color: '#f2b705', exLossPerNote: 1 },
    { key: 'great', label: 'Great', color: '#2fbf71', exLossPerNote: 2 },
    { key: 'good', label: 'Good', color: '#3f8cff', exLossPerNote: 3 },
    { key: 'miss', label: 'Miss', color: '#b9c0c7', exLossPerNote: 3 },
  ]
}

/**
 * Judgment breakdown as percentages of all judged notes
 * (marvelous+perfect+great+good+miss; OK/freeze is counted separately in DDR,
 * so it is not part of the denominator). Null when no judgments recorded.
 */
export function judgeSlices(s: Score, dark = false): JudgeSlice[] | null {
  const palette = getJudgePalette(dark)
  const counts = palette.map((j) => ({ ...j, count: (s[j.key] as number | null) ?? 0 }))
  const total = counts.reduce((a, b) => a + b.count, 0)
  if (total === 0) return null
  return counts.map((c) => ({ ...c, pct: Math.round((c.count / total) * 1000) / 10 }))
}

/** Marvelous rate (%): the share of judged notes that are Marvelous. */
export function marvelousRatePercent(s: Score): number | null {
  const slices = judgeSlices(s)
  if (!slices) return null
  const m = slices.find((x) => x.key === 'marvelous')?.count ?? 0
  const total = slices.reduce((a, b) => a + b.count, 0)
  return Math.round((m / total) * 1000) / 10
}

/** Marvelous+Perfect rate (%): the share of notes judged Perfect or better. */
export function pfcRatePercent(s: Score): number | null {
  const slices = judgeSlices(s)
  if (!slices) return null
  const mp = slices.filter((x) => x.key === 'marvelous' || x.key === 'perfect').reduce((a, b) => a + b.count, 0)
  const total = slices.reduce((a, b) => a + b.count, 0)
  return Math.round((mp / total) * 1000) / 10
}

const RANK_THRESHOLDS: { label: string; threshold: number }[] = [
  { label: 'D+', threshold: 550000 },
  { label: 'C-', threshold: 590000 },
  { label: 'C', threshold: 600000 },
  { label: 'C+', threshold: 650000 },
  { label: 'B-', threshold: 690000 },
  { label: 'B', threshold: 700000 },
  { label: 'B+', threshold: 750000 },
  { label: 'A-', threshold: 790000 },
  { label: 'A', threshold: 800000 },
  { label: 'A+', threshold: 850000 },
  { label: 'AA-', threshold: 890000 },
  { label: 'AA', threshold: 900000 },
  { label: 'AA+', threshold: 950000 },
  { label: 'AAA', threshold: 990000 },
  { label: '理論値', threshold: 1000000 },
]

/** Next DDR rank milestone strictly above the given score. Null at 1,000,000. */
export function nextRankTarget(score: number): { label: string; threshold: number; gap: number } | null {
  for (const r of RANK_THRESHOLDS) {
    if (score < r.threshold) {
      return { label: r.label, threshold: r.threshold, gap: r.threshold - score }
    }
  }
  return null
}
