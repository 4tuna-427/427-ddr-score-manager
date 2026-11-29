/**
 * Duplicate-score merging.
 *
 * The same play can be registered twice: the result screen is
 * photographed again (different bytes, so the image_hash check in
 * /api/analyze misses it), an export is imported into an install that
 * already holds the play under another id, or a bulk-upload retry
 * lands after the original request actually succeeded. Such rows
 * share the play's identity: the same played_at and the same score.
 * (One player cannot produce two different plays in the same
 * millisecond, so the pair is a safe duplicate key for this app.)
 *
 * Duplicates are MERGED, not just dropped: the most complete row is
 * the keeper and every field it is missing is filled in from the
 * others, so no read data is lost. Check fields (ex_check,
 * judge_sum_check, needs_review) are not merged — the caller
 * recomputes them against the merged row.
 */

/** Fields copied from a donor row when the keeper's value is empty. */
export const SCORE_FILL_FIELDS = [
  "chart_id",
  "song_id",
  "raw_title",
  "level",
  "ex_score",
  "rank",
  "clear_lamp",
  "flare_rank",
  "marvelous",
  "perfect",
  "great",
  "good",
  "ok",
  "miss",
  "fast_count",
  "slow_count",
  "max_combo",
  "raw_extraction",
  "image_hash",
  "has_review_image",
  "review_status",
] as const;

/** Fields counted toward "how much data does this row carry". */
const COMPLETENESS_FIELDS = [
  "ex_score",
  "rank",
  "clear_lamp",
  "flare_rank",
  "marvelous",
  "perfect",
  "great",
  "good",
  "ok",
  "miss",
  "fast_count",
  "slow_count",
  "max_combo",
  "raw_extraction",
] as const;

function isFilled(v: unknown): boolean {
  return v != null && v !== "";
}

/**
 * How much verified data a row carries. A chart link is worth the
 * most (it unlocks every cross-check), a clean (non-review) row is
 * worth more than a flagged one, and a stored review image counts.
 */
export function scoreCompleteness(row: Record<string, any>): number {
  let n = 0;
  for (const f of COMPLETENESS_FIELDS) if (isFilled(row[f])) n += 1;
  if (row.chart_id) n += 5;
  if (row.needs_review === 0) n += 2;
  if (row.has_review_image === 1) n += 1;
  return n;
}

export interface MergedScore<T extends Record<string, any>> {
  keeper: T;
  donorIds: string[];
}

/**
 * Merge rows that all share (played_at, score) into one. Returns null
 * for fewer than 2 rows. The keeper is the most complete row (ties:
 * earliest registered, then lowest id for determinism); its empty
 * fields are filled from the donors in the same order. created_at
 * becomes the group's earliest. The returned keeper is a new object;
 * the inputs are not mutated.
 */
export function mergeScoreRows<T extends Record<string, any>>(rows: T[]): MergedScore<T> | null {
  if (rows.length < 2) return null;
  const sorted = [...rows].sort((a, b) => {
    const byCompleteness = scoreCompleteness(b) - scoreCompleteness(a);
    if (byCompleteness !== 0) return byCompleteness;
    const byCreated = (a.created_at ?? 0) - (b.created_at ?? 0);
    if (byCreated !== 0) return byCreated;
    return String(a.id) < String(b.id) ? -1 : 1;
  });
  const keeper: Record<string, any> = { ...sorted[0] };
  for (const donor of sorted.slice(1)) {
    for (const f of SCORE_FILL_FIELDS) {
      // has_review_image is a 0/1 flag: 0 means "no image", so the
      // generic null/"" fill would never adopt a donor's image.
      if (f === "has_review_image") continue;
      if (!isFilled(keeper[f]) && isFilled(donor[f])) keeper[f] = donor[f];
    }
  }
  if (rows.some((r) => r.has_review_image === 1)) keeper.has_review_image = 1;
  let earliest = keeper.created_at ?? null;
  for (const r of rows) {
    if (r.created_at != null && (earliest == null || r.created_at < earliest)) {
      earliest = r.created_at;
    }
  }
  if (earliest != null) keeper.created_at = earliest;
  return {
    keeper: keeper as T,
    donorIds: sorted.slice(1).map((r) => String(r.id)),
  };
}
