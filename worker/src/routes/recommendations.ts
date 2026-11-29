import { Hono } from "hono";
import {
  computeCloseCalls,
  FLARE_ORDER,
  jstDateString,
  pickDaily,
  pickFlareCandidates,
  pickThresholdCandidates,
  type ChartAggregate,
  type CloseCallPlay,
} from "../lib";
import type { Env } from "../db";

export const recommendationsRoutes = new Hono<{ Bindings: Env }>();

interface AggRow {
  chart_id: string;
  song_id: string;
  title: string;
  artist: string | null;
  play_style: string;
  difficulty: string;
  level: number | null;
  has_jacket: number;
  max_ex: number | null;
  plays: number;
  best_score: number | null;
  best_ex: number | null;
  last_played_at: number | null;
}

const chartFields = (ch: ChartAggregate) => ({
  chart_id: ch.chart_id,
  song_id: ch.song_id,
  title: ch.title,
  artist: ch.artist,
  play_style: ch.play_style,
  difficulty: ch.difficulty,
  level: ch.level,
  has_jacket: ch.has_jacket,
});

// ---- GET /api/recommendations?style=SP|DP ----
// Daily picks + close calls + flare rank-up candidates + score
// threshold candidates, all computed from
// clean plays only (needs_review = 0), consistent with Browse. SP and
// DP are computed separately (default SP): the two styles have
// different charts and very different play volumes, so mixing them
// would distort the level-band diagnosis and fill the daily pools
// with charts of the style not being played.
recommendationsRoutes.get("/api/recommendations", async (c) => {
  const db = c.env.DB;
  const now = Date.now();
  const date = jstDateString(now);
  const style = c.req.query("style") === "DP" ? "DP" : "SP";

  const { results: aggRows } = await db
    .prepare(
      `SELECT c.chart_id, c.song_id, c.play_style, c.difficulty, c.level, c.max_ex,
              s.title, s.artist, s.has_jacket,
              COUNT(p.id) AS plays, MAX(p.score) AS best_score,
              MAX(p.ex_score) AS best_ex, MAX(p.played_at) AS last_played_at
       FROM charts c
       JOIN songs s ON s.song_id = c.song_id
       LEFT JOIN scores p ON p.chart_id = c.chart_id AND p.needs_review = 0
       WHERE s.deleted_at IS NULL AND c.play_style = ?
       GROUP BY c.chart_id`,
    )
    .bind(style)
    .all<AggRow>();
  const charts: ChartAggregate[] = aggRows.map((r) => ({
    chart_id: r.chart_id,
    song_id: r.song_id,
    title: r.title,
    artist: r.artist,
    play_style: r.play_style,
    difficulty: r.difficulty,
    level: r.level,
    has_jacket: r.has_jacket === 1,
    plays: r.plays,
    best_score: r.best_score,
    best_ex: r.best_ex,
    max_ex: r.max_ex,
    last_played_at: r.last_played_at,
  }));
  const chartById = new Map(charts.map((ch) => [ch.chart_id, ch]));

  // Best clean play per chart -> close calls (same gap logic as Stats).
  const { results: bestRows } = await db
    .prepare(
      `SELECT s.chart_id AS chart_id, s.score AS score, s.rank AS rank,
              s.clear_lamp AS clear_lamp, s.marvelous AS marvelous, s.perfect AS perfect,
              s.great AS great, s.good AS good, s.miss AS miss
       FROM scores s
       WHERE s.chart_id IS NOT NULL AND s.needs_review = 0 AND s.play_style = ?
         AND s.score = (SELECT MAX(score) FROM scores b
                        WHERE b.chart_id = s.chart_id AND b.needs_review = 0)
       ORDER BY s.played_at DESC`,
    )
    .bind(style)
    .all<CloseCallPlay & { chart_id: string }>();
  const seen = new Set<string>();
  const best: (CloseCallPlay & { chart_id: string })[] = [];
  for (const r of bestRows) {
    if (seen.has(r.chart_id)) continue;
    seen.add(r.chart_id);
    best.push(r);
  }
  const allCloseCalls = computeCloseCalls(best);
  // computeCloseCalls sorts lamp entries before aaa ones; keep the
  // first entry per chart so a daily pick cites the lamp gap.
  const closeCallByChart = new Map<string, (typeof allCloseCalls)[number]>();
  for (const cc of allCloseCalls) {
    if (!closeCallByChart.has(cc.chart_id)) closeCallByChart.set(cc.chart_id, cc);
  }
  const closeCalls = allCloseCalls.slice(0, 5).map((cc) => {
    const ch = chartById.get(cc.chart_id);
    return {
      ...(ch ? chartFields(ch) : { chart_id: cc.chart_id }),
      kind: cc.kind,
      gap: cc.gap,
      next_lamp: cc.next_lamp ?? null,
      score: cc.score,
      clear_lamp: cc.clear_lamp,
    };
  });

  // Best flare rank per chart over clean plays (same reduction as Browse).
  const { results: flareRows } = await db
    .prepare(
      `SELECT chart_id, flare_rank FROM scores
       WHERE needs_review = 0 AND flare_rank IS NOT NULL AND play_style = ?`,
    )
    .bind(style)
    .all<{ chart_id: string; flare_rank: string }>();
  const bestFlareByChart = new Map<string, string>();
  for (const fr of flareRows) {
    const cur = bestFlareByChart.get(fr.chart_id);
    if (!cur || (FLARE_ORDER[fr.flare_rank] ?? 0) > (FLARE_ORDER[cur] ?? 0)) {
      bestFlareByChart.set(fr.chart_id, fr.flare_rank);
    }
  }
  const flareCandidates = pickFlareCandidates(charts, bestFlareByChart, FLARE_ORDER).map((fc) => ({
    ...chartFields(fc),
    best_flare: fc.best_flare,
    goal_rank: fc.goal_rank,
    distance: fc.distance,
  }));

  const aaaCloseIds = new Set(
    allCloseCalls.filter((cc) => cc.kind === "aaa").map((cc) => cc.chart_id),
  );
  const thresholdCandidates = pickThresholdCandidates(charts, aaaCloseIds).map((tc) => ({
    ...chartFields(tc),
    best_score: tc.best_score,
    threshold: tc.threshold,
    gap: tc.gap,
  }));

  const daily = pickDaily(charts, new Set(allCloseCalls.map((cc) => cc.chart_id)), date, now).map(
    (pick) => {
      const cc = pick.reason === "close_call" ? closeCallByChart.get(pick.chart_id) : undefined;
      return {
        ...chartFields(pick),
        reason: pick.reason,
        stale_days: pick.stale_days,
        plays: pick.plays,
        last_played_at: pick.last_played_at,
        gap: cc?.gap ?? null,
        next_lamp: cc?.next_lamp ?? null,
        kind: cc?.kind ?? null,
      };
    },
  );

  return c.json({
    date,
    style,
    daily,
    close_calls: closeCalls,
    flare_candidates: flareCandidates,
    threshold_candidates: thresholdCandidates,
  });
});
