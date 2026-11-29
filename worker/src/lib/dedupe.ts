/**
 * Duplicate-score merging.
 *
 * The same play can be registered twice: the result screen is
 * photographed again (different bytes, so the image_hash check in
 * /api/analyze misses it), an export is imported into an install that
 * already holds the play under another id, or a bulk-upload retry
 * lands after the original request actually succeeded.
 *
 * Two registrations of one play do NOT share an exact played_at:
 * played_at is the photo's EXIF capture time, so two different
 * photos of the same play (e.g. the versus screen and a detail tab,
 * shot seconds apart) drift apart. The duplicate identity is
 * therefore: same score, same song (song_id, else chart_id, else
 * normalized title), and played_at within DUPLICATE_WINDOW_MS of
 * the cluster's earliest row. A play itself lasts about two
 * minutes, so two genuinely different plays of the same song with
 * the exact same score cannot land inside that window.
 *
 * Duplicates are MERGED, not just dropped: the most complete row is
 * the keeper and every field it is missing is filled in from the
 * others, so no read data is lost. Check fields (ex_check,
 * judge_sum_check, needs_review) are not merged — the caller
 * recomputes them against the merged row.
 */

import { normalizeTitle } from "./title";

/** Max played_at spread inside one duplicate cluster (3 minutes). */
export const DUPLICATE_WINDOW_MS = 180_000;

export interface DuplicateKeyRow {
  id: string;
  played_at: number;
  score: number | null;
  song_id?: string | null;
  chart_id?: string | null;
  raw_title?: string | null;
}

/**
 * The song identity a row carries, strongest first: the linked
 * song, else the linked chart (which implies its song), else the
 * normalized raw title. Null when a row carries none of them —
 * such rows can never be window-matched.
 */
export function duplicateIdentityKey(row: DuplicateKeyRow): string | null {
  if (row.song_id) return `song:${row.song_id}`;
  if (row.chart_id) return `chart:${row.chart_id}`;
  if (row.raw_title) {
    const t = normalizeTitle(row.raw_title);
    if (t) return `title:${t}`;
  }
  return null;
}

/**
 * Whether two rows can be the same song's play: when both rows link
 * a song the ids must agree; when both link a chart the ids must
 * agree; otherwise (one side unlinked) the normalized read titles
 * must agree. This lets a linked row match its unlinked twin.
 */
export function duplicateRowsCompatible(a: DuplicateKeyRow, b: DuplicateKeyRow): boolean {
  if (a.song_id && b.song_id) return a.song_id === b.song_id;
  if (a.chart_id && b.chart_id) return a.chart_id === b.chart_id;
  const ta = a.raw_title ? normalizeTitle(a.raw_title) : "";
  const tb = b.raw_title ? normalizeTitle(b.raw_title) : "";
  return ta !== "" && ta === tb;
}

/**
 * Group rows into duplicate clusters: same score, pairwise
 * compatible song identity (checked against each cluster's anchor
 * row), and played_at within DUPLICATE_WINDOW_MS of the cluster's
 * earliest row (anchored, so a cluster's total span is bounded).
 * Only clusters of 2+ rows are returned.
 */
export function groupDuplicateClusters<T extends DuplicateKeyRow>(rows: T[]): T[][] {
  const byScore = new Map<number, T[]>();
  for (const row of rows) {
    if (row.score == null || row.played_at == null) continue;
    if (!duplicateIdentityKey(row)) continue;
    const group = byScore.get(row.score);
    if (group) group.push(row);
    else byScore.set(row.score, [row]);
  }
  const clusters: T[][] = [];
  for (const group of byScore.values()) {
    const sorted = [...group].sort(
      (a, b) => a.played_at - b.played_at || String(a.id).localeCompare(String(b.id)),
    );
    const open: { anchor: T; rows: T[] }[] = [];
    for (const row of sorted) {
      // Rows are time-sorted: once a cluster's window has passed it
      // can never accept another row, so close it out.
      for (let i = open.length - 1; i >= 0; i--) {
        if (row.played_at - open[i].anchor.played_at > DUPLICATE_WINDOW_MS) {
          if (open[i].rows.length >= 2) clusters.push(open[i].rows);
          open.splice(i, 1);
        }
      }
      const target = open.find((c) => duplicateRowsCompatible(c.anchor, row));
      if (target) target.rows.push(row);
      else open.push({ anchor: row, rows: [row] });
    }
    for (const c of open) if (c.rows.length >= 2) clusters.push(c.rows);
  }
  return clusters;
}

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
