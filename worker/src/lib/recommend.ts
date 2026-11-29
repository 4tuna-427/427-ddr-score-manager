// Pure recommendation logic: daily picks, flare rank-up candidates
// and score-threshold candidates, all computed from per-chart
// aggregates over clean (needs_review = 0) plays. The route fetches
// the aggregates; the selection rules live here so they are
// unit-testable.

/** Per-chart aggregate over clean plays (plays = 0 when unplayed). */
export interface ChartAggregate {
  chart_id: string;
  song_id: string;
  title: string;
  artist: string | null;
  play_style: string;
  difficulty: string;
  level: number | null;
  has_jacket: boolean;
  plays: number;
  best_score: number | null;
  best_ex: number | null;
  max_ex: number | null;
  last_played_at: number | null;
}

export type DailyReason = "close_call" | "unplayed" | "stale";

export interface DailyPick extends ChartAggregate {
  reason: DailyReason;
  stale_days: number | null;
}

/** FNV-1a 32-bit: tiny deterministic hash for the daily rotation. */
export function dailyHash(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export const DAILY_LEVEL_MIN = 15;
export const DAILY_LEVEL_MAX = 18;
export const STALE_DAYS = 30;

/**
 * Today's picks: deterministic for the JST date, different tomorrow.
 * Pools by priority — close calls first, then unplayed charts, then
 * charts not played for STALE_DAYS+ — one pick per pool first (so
 * the three slots show variety), then filled in hash order.
 */
export function pickDaily(
  charts: ChartAggregate[],
  closeCallChartIds: ReadonlySet<string>,
  dateStr: string,
  now: number,
  count = 3,
): DailyPick[] {
  const eligible = charts.filter(
    (ch) => ch.level != null && ch.level >= DAILY_LEVEL_MIN && ch.level <= DAILY_LEVEL_MAX,
  );
  const byHash = (a: ChartAggregate, b: ChartAggregate) =>
    dailyHash(`${dateStr}:${a.chart_id}`) - dailyHash(`${dateStr}:${b.chart_id}`) ||
    a.chart_id.localeCompare(b.chart_id);
  const staleMs = STALE_DAYS * 86400000;
  const pools: { reason: DailyReason; items: ChartAggregate[] }[] = [
    { reason: "close_call", items: eligible.filter((ch) => closeCallChartIds.has(ch.chart_id)) },
    { reason: "unplayed", items: eligible.filter((ch) => ch.plays === 0) },
    {
      reason: "stale",
      items: eligible.filter(
        (ch) => ch.plays > 0 && ch.last_played_at != null && now - ch.last_played_at >= staleMs,
      ),
    },
  ];
  for (const pool of pools) pool.items.sort(byHash);
  const picked: DailyPick[] = [];
  const used = new Set<string>();
  const take = (ch: ChartAggregate, reason: DailyReason) => {
    if (used.has(ch.chart_id) || picked.length >= count) return;
    used.add(ch.chart_id);
    picked.push({
      ...ch,
      reason,
      stale_days:
        reason === "stale" && ch.last_played_at != null
          ? Math.floor((now - ch.last_played_at) / 86400000)
          : null,
    });
  };
  for (const pool of pools) if (pool.items.length > 0) take(pool.items[0], pool.reason);
  for (const pool of pools) for (const ch of pool.items) take(ch, pool.reason);
  return picked;
}

/** Flare goal rank per level: 16 and 17 aim for EX, 18 for IX. */
export const FLARE_GOAL_BY_LEVEL: Record<number, string> = { 16: "EX", 17: "EX", 18: "IX" };

export interface FlareCandidate extends ChartAggregate {
  best_flare: string;
  goal_rank: string;
  distance: number;
}

/**
 * Flare rank-up candidates in the main battlefield (Lv16-18): charts
 * whose best flare rank is 1-2 ranks below the level's goal rank.
 * Ordered by distance, then higher level first (a rank is worth more
 * skill at higher levels). Charts already at the goal are excluded.
 */
export function pickFlareCandidates(
  charts: ChartAggregate[],
  bestFlareByChart: ReadonlyMap<string, string>,
  flareOrder: Record<string, number>,
  count = 5,
): FlareCandidate[] {
  const out: FlareCandidate[] = [];
  for (const ch of charts) {
    if (ch.level == null) continue;
    const goal = FLARE_GOAL_BY_LEVEL[ch.level];
    if (!goal) continue;
    const best = bestFlareByChart.get(ch.chart_id);
    if (!best) continue;
    const distance = (flareOrder[goal] ?? 0) - (flareOrder[best] ?? 0);
    if (distance < 1 || distance > 2) continue;
    out.push({ ...ch, best_flare: best, goal_rank: goal, distance });
  }
  return out
    .sort(
      (a, b) =>
        a.distance - b.distance ||
        (b.level ?? 0) - (a.level ?? 0) ||
        a.chart_id.localeCompare(b.chart_id),
    )
    .slice(0, count);
}

/** Score thresholds: AA+ then AAA. */
export const SCORE_THRESHOLDS = [950000, 990000] as const;
export const THRESHOLD_MAX_GAP = 50000;

export interface ThresholdCandidate extends ChartAggregate {
  threshold: number;
  gap: number;
}

/**
 * Charts whose best score is close to the next rating threshold
 * (AA+ 950,000 / AAA 990,000). Charts already listed as AAA close
 * calls are excluded — that section owns the under-10,000 range.
 */
export function pickThresholdCandidates(
  charts: ChartAggregate[],
  aaaCloseCallChartIds: ReadonlySet<string>,
  count = 3,
): ThresholdCandidate[] {
  const out: ThresholdCandidate[] = [];
  for (const ch of charts) {
    if (ch.best_score == null || aaaCloseCallChartIds.has(ch.chart_id)) continue;
    const threshold = SCORE_THRESHOLDS.find((t) => ch.best_score! < t);
    if (threshold == null) continue;
    const gap = threshold - ch.best_score;
    if (gap > THRESHOLD_MAX_GAP) continue;
    out.push({ ...ch, threshold, gap });
  }
  return out.sort((a, b) => a.gap - b.gap || a.chart_id.localeCompare(b.chart_id)).slice(0, count);
}
