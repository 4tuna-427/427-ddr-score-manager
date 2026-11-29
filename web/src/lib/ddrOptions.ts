export const SP_DIFFICULTIES = ['BEGINNER', 'BASIC', 'DIFFICULT', 'EXPERT', 'CHALLENGE'] as const
export const DP_DIFFICULTIES = ['BASIC', 'DIFFICULT', 'EXPERT', 'CHALLENGE'] as const

/** Available difficulties for a play style (DP has no BEGINNER). */
export function difficultiesForStyle(style?: string | null): readonly string[] {
  return style?.toUpperCase() === 'DP' ? DP_DIFFICULTIES : SP_DIFFICULTIES
}

/** DDR score ranks, highest first. */
export const RANK_OPTIONS = [
  'AAA', 'AA+', 'AA', 'AA-',
  'A+', 'A', 'A-',
  'B+', 'B', 'B-',
  'C+', 'C', 'C-',
  'D+', 'D', 'E',
] as const

/** Clear lamps, highest first. */
export const CLEAR_LAMP_OPTIONS = [
  'MFC', 'PFC', 'GFC', 'FC', 'LIFE4', 'CLEAR', 'FAILED',
] as const

/** Flare ranks, highest first. */
export const FLARE_RANK_OPTIONS = [
  'EX', 'IX', 'VIII', 'VII', 'VI', 'V', 'IV', 'III', 'II', 'I',
] as const

/** Chart levels (1..19). */
export const LEVEL_OPTIONS: readonly number[] = Array.from({ length: 19 }, (_, i) => i + 1)

/**
 * Ensures an existing non-empty value not present in `options` (e.g. from OCR)
 * stays selectable until the user explicitly changes it.
 */
export function withCurrentOption(options: readonly string[], current: string): string[] {
  const trimmed = current.trim()
  if (!trimmed || options.includes(trimmed)) return [...options]
  return [trimmed, ...options]
}
