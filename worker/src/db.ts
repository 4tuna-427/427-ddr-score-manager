import {
  applyCorrections,
  bestTitleMatch,
  chartId as makeChartId,
  choosePlayer,
  correctOkValue,
  evaluateScore,
  expandMaster,
  extractDdrBpm,
  findRedundantCorrections,
  DUPLICATE_WINDOW_MS,
  groupDuplicateClusters,
  type DuplicateKeyRow,
  judgeSumDeficitToLearn,
  mergeScoreRows,
  normalizeTitle,
  planSync,
  prepareTitleIndex,
  rankTitleCandidatesIndexed,
  songCategory,
  computeReviewReasons,
  type ChartCorrection,
  type ChartRow,
  type Extraction,
  type PlayerExtraction,
  type SongRow,
} from "./lib";

export interface Env {
  DB: D1Database;
  /** Jacket images (Workers KV). Optional: unset until the namespace is bound. */
  JACKETS?: KVNamespace;
  API_TOKEN: string;
  GEMINI_API_KEY: string;
  GEMINI_MODEL?: string;
  GEMINI_MODELS?: string;
  MASTER_URL?: string;
  MY_DANCER_NAME?: string;
}

export const DEFAULT_MASTER_URL = "https://4tuna-427.github.io/ddr-song-data/songs.json";
export const D1_IN_CHUNK = 90;
export const REVIEW_IMG_PREFIX = "review_img:";
export const REVIEW_IMG_TTL_SEC = 30 * 86400;

export function genId(): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${Date.now().toString(36)}${rand}`;
}

export function chunkArray<T>(arr: T[], size = D1_IN_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export async function saveReviewImage(
  env: Env,
  scoreId: string,
  bytes: ArrayBuffer,
  contentType: string,
): Promise<boolean> {
  if (!env.JACKETS) return false;
  await env.JACKETS.put(`${REVIEW_IMG_PREFIX}${scoreId}`, bytes, {
    expirationTtl: REVIEW_IMG_TTL_SEC,
    metadata: { content_type: contentType || "image/webp" },
  });
  return true;
}

export async function deleteReviewImage(env: Env, scoreId: string): Promise<void> {
  if (!env.JACKETS) return;
  await env.JACKETS.delete(`${REVIEW_IMG_PREFIX}${scoreId}`).catch(() => {});
}

export interface ChartDbRow {
  chart_id: string;
  song_id: string;
  play_style: string;
  difficulty: string;
  level: number | null;
  notes: number | null;
  freeze: number | null;
  shock: number | null;
  max_ex: number | null;
  /** Learned simultaneous-freeze deficit P (migration 0009); null = not learned yet. */
  judge_sum_deficit?: number | null;
}

export interface ScoreFields {
  chart_id: string | null;
  song_id: string | null;
  raw_title: string | null;
  play_style: string;
  difficulty: string;
  level: number | null;
  score: number;
  ex_score: number | null;
  rank: string | null;
  clear_lamp: string | null;
  flare_rank: string | null;
  marvelous: number | null;
  perfect: number | null;
  great: number | null;
  good: number | null;
  ok: number | null;
  miss: number | null;
  fast_count: number | null;
  slow_count: number | null;
  max_combo: number | null;
  ex_check: string;
  judge_sum_check: string;
  needs_review: number;
}

export const SCORE_COLUMNS = [
  "chart_id", "song_id", "raw_title", "play_style", "difficulty", "level",
  "score", "ex_score", "rank", "clear_lamp", "flare_rank",
  "marvelous", "perfect", "great", "good", "ok", "miss",
  "fast_count", "slow_count", "max_combo",
  "ex_check", "judge_sum_check", "needs_review",
] as const;

export function fieldsToValues(f: ScoreFields): unknown[] {
  return SCORE_COLUMNS.map((col) => f[col]);
}

export async function findChartByTitle(
  db: D1Database,
  rawTitle: string | null,
  playStyle: string,
  difficulty: string,
): Promise<{ song: SongRow | null; chart: ChartDbRow | null }> {
  const norm = normalizeTitle(rawTitle);
  if (!norm) return { song: null, chart: null };
  const { results } = await db
    .prepare("SELECT * FROM songs WHERE title_normalized = ?")
    .bind(norm)
    .all<SongRow>();
  let song: SongRow | null = null;
  if (results.length === 1) {
    song = results[0];
  } else if (results.length === 0) {
    const { results: allSongs } = await db
      .prepare("SELECT song_id, title, title_normalized FROM songs")
      .all<{ song_id: string; title: string; title_normalized: string }>();
    const match = bestTitleMatch(rawTitle, allSongs);
    if (match) {
      song = await db
        .prepare("SELECT * FROM songs WHERE song_id = ?")
        .bind(match.song_id)
        .first<SongRow>();
    }
  }
  if (!song) return { song: null, chart: null };
  const chart = await db
    .prepare("SELECT * FROM charts WHERE chart_id = ?")
    .bind(makeChartId(song.song_id, playStyle, difficulty))
    .first<ChartDbRow>();
  return { song, chart: chart ?? null };
}

export async function attachCandidates<T extends Record<string, any>>(db: D1Database, rows: T[]): Promise<T[]> {
  const unlinked = rows.filter((r) => !r.chart_id && r.raw_title);
  if (unlinked.length === 0) return rows;
  const { results: allSongs } = await db
    .prepare("SELECT song_id, title, title_normalized, artist FROM songs")
    .all<{ song_id: string; title: string; title_normalized: string; artist: string | null }>();
  const artistById = new Map(allSongs.map((s) => [s.song_id, s.artist]));
  const titleIndex = prepareTitleIndex(allSongs);
  const byTitle = new Map<string, ReturnType<typeof rankTitleCandidatesIndexed>>();
  const MAX_CANDIDATE_TITLES = 20;
  const deadline = Date.now() + 40;
  for (const r of unlinked) {
    if (byTitle.has(r.raw_title)) continue;
    if (byTitle.size >= MAX_CANDIDATE_TITLES) break;
    if (byTitle.size > 0 && Date.now() > deadline) break;
    byTitle.set(r.raw_title, rankTitleCandidatesIndexed(r.raw_title, titleIndex, 3));
  }
  const songIds = [...new Set([...byTitle.values()].flat().map((cand) => cand.song_id))];
  const chartByKey = new Map<string, string>();
  for (const chunk of chunkArray(songIds)) {
    const placeholders = chunk.map(() => "?").join(", ");
    const { results: charts } = await db
      .prepare(`SELECT chart_id, song_id, play_style, difficulty FROM charts WHERE song_id IN (${placeholders})`)
      .bind(...chunk)
      .all<{ chart_id: string; song_id: string; play_style: string; difficulty: string }>();
    for (const ch of charts) chartByKey.set(`${ch.song_id}|${ch.play_style}|${ch.difficulty}`, ch.chart_id);
  }
  for (const r of unlinked) {
    const cands = (byTitle.get(r.raw_title) ?? [])
      .map((cand) => {
        const chart_id = chartByKey.get(`${cand.song_id}|${r.play_style}|${r.difficulty}`);
        return chart_id
          ? { chart_id, song_id: cand.song_id, title: cand.title, artist: artistById.get(cand.song_id) ?? null, score: cand.score }
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    (r as Record<string, unknown>).candidates = cands;
  }
  return rows;
}

export function isPlayerUnresolved(row: Record<string, any>, myDancerName?: string): boolean {
  if (!row.raw_extraction) return false;
  try {
    const ext = JSON.parse(String(row.raw_extraction)) as Extraction & { _selected_player?: number };
    if (ext._selected_player) return false;
    const chosen = choosePlayer(ext, myDancerName);
    return !!chosen?.unresolved;
  } catch {
    return false;
  }
}

export async function fetchChartsBySongIds(
  db: D1Database,
  songIds: string[],
): Promise<Map<string, { chart_id: string; play_style: string; difficulty: string; level: number | null }[]>> {
  const bySong = new Map<string, { chart_id: string; play_style: string; difficulty: string; level: number | null }[]>();
  const uniqueIds = [...new Set(songIds)];
  for (const chunk of chunkArray(uniqueIds)) {
    const placeholders = chunk.map(() => "?").join(", ");
    const { results } = await db
      .prepare(`SELECT chart_id, song_id, play_style, difficulty, level FROM charts WHERE song_id IN (${placeholders}) ORDER BY play_style, difficulty`)
      .bind(...chunk)
      .all<{ chart_id: string; song_id: string; play_style: string; difficulty: string; level: number | null }>();
    for (const ch of results) {
      const list = bySong.get(ch.song_id) ?? [];
      list.push({ chart_id: ch.chart_id, play_style: ch.play_style, difficulty: ch.difficulty, level: ch.level });
      bySong.set(ch.song_id, list);
    }
  }
  return bySong;
}

export async function attachReviewDetails<T extends Record<string, any>>(
  db: D1Database,
  rows: T[],
  myDancerName?: string,
): Promise<T[]> {
  await attachCandidates(db, rows);

  const songOnlyIds = rows.filter((r) => r.song_id && !r.chart_id).map((r) => String(r.song_id));
  const chartsBySong = await fetchChartsBySongIds(db, songOnlyIds);

  for (const r of rows) {
    if (r.song_id && !r.chart_id) {
      (r as Record<string, unknown>).song_charts = chartsBySong.get(String(r.song_id)) ?? [];
    }
    const chartLike = r.chart_id
      ? {
          notes: r.chart_notes ?? null,
          freeze: r.chart_freeze ?? null,
          shock: r.chart_shock ?? null,
          level: r.chart_level ?? null,
          max_ex: r.chart_max_ex ?? null,
          judge_sum_deficit: r.chart_judge_sum_deficit ?? null,
        }
      : null;
    const playerUnresolved = r.needs_review === 1 ? isPlayerUnresolved(r, myDancerName) : false;
    (r as Record<string, unknown>).review_reasons = computeReviewReasons(r as any, chartLike, {
      songLinked: !!r.song_id,
      chartLinked: !!r.chart_id,
      playerUnresolved,
    });
  }
  return rows;
}

export function buildFields(
  ext: Extraction,
  player: PlayerExtraction,
  song: SongRow | null,
  chart: ChartDbRow | null,
  playerUnresolved: boolean,
): ScoreFields {
  const playStyle = ext.play_style ?? "SP";
  const okFix = correctOkValue(player, chart);
  const effective = okFix.corrected ? { ...player, ok: okFix.ok } : player;
  const ev = evaluateScore(effective, chart, {
    songLinked: !!song,
    chartLinked: !!chart,
    playerUnresolved,
  });
  return {
    chart_id: chart ? chart.chart_id : null,
    song_id: song ? song.song_id : chart ? chart.song_id : null,
    raw_title: ext.song_title,
    play_style: playStyle,
    difficulty: player.difficulty ?? "UNKNOWN",
    level: player.level,
    score: player.score ?? 0,
    ex_score: player.ex_score,
    rank: player.rank,
    clear_lamp: player.clear_lamp,
    flare_rank: player.flare_rank,
    marvelous: player.marvelous,
    perfect: player.perfect,
    great: player.great,
    good: player.good,
    ok: effective.ok,
    miss: player.miss,
    fast_count: player.fast_count,
    slow_count: player.slow_count,
    max_combo: player.max_combo,
    ex_check: ev.ex_check,
    judge_sum_check: ev.judge_sum_check,
    needs_review: ev.needs_review ? 1 : 0,
  };
}

export async function getScore(db: D1Database, id: string): Promise<Record<string, unknown> | null> {
  const row = await db
    .prepare(
      `SELECT s.*, songs.title AS song_title, songs.artist AS artist,
              songs.version AS song_version, songs.bpm AS song_bpm,
              songs.has_jacket AS has_jacket,
              charts.level AS chart_level, charts.notes AS chart_notes,
              charts.freeze AS chart_freeze, charts.shock AS chart_shock,
              charts.max_ex AS chart_max_ex,
              charts.judge_sum_deficit AS chart_judge_sum_deficit
       FROM scores s
       LEFT JOIN songs ON songs.song_id = s.song_id
       LEFT JOIN charts ON charts.chart_id = s.chart_id
       WHERE s.id = ?`,
    )
    .bind(id)
    .first<Record<string, unknown>>();
  if (!row) return null;
  row.category = songCategory(row.song_version as string | null | undefined);
  row.bpm = extractDdrBpm(
    row.song_bpm as string | null | undefined,
    row.difficulty as string | null | undefined,
    row.play_style as string | null | undefined,
  );
  return row;
}

export async function attachPbInfo(db: D1Database, score: Record<string, unknown>): Promise<void> {
  const chartId = typeof score.chart_id === "string" ? score.chart_id : null;
  if (!chartId) {
    score.pb = null;
    return;
  }
  const id = String(score.id);
  const playedAt = Number(score.played_at ?? 0);
  const createdAt = Number(score.created_at ?? 0);
  const myScore = Number(score.score ?? 0);
  const agg = await db
    .prepare(
      `SELECT
         MAX(score) AS current_pb,
         MAX(ex_score) AS current_pb_ex,
         COUNT(*) AS play_count,
         MAX(CASE WHEN id != ? AND (played_at < ? OR (played_at = ? AND created_at < ?)) THEN score END) AS prev_pb
       FROM scores
       WHERE chart_id = ?`,
    )
    .bind(id, playedAt, playedAt, createdAt, chartId)
    .first<{
      current_pb: number | null;
      current_pb_ex: number | null;
      play_count: number;
      prev_pb: number | null;
    }>();
  if (!agg || agg.current_pb == null) {
    score.pb = null;
    return;
  }
  const currentPb = agg.current_pb;
  const prevPb = agg.prev_pb;
  score.pb = {
    current_pb: currentPb,
    current_pb_ex: agg.current_pb_ex,
    prev_pb: prevPb,
    play_count: agg.play_count,
    is_current_pb: myScore >= currentPb,
    is_pb_update: prevPb == null || myScore > prevPb,
    pb_diff: myScore - currentPb,
    prev_pb_diff: prevPb != null ? myScore - prevPb : null,
  };
}

export async function getChart(db: D1Database, id: string): Promise<ChartDbRow | null> {
  const row = await db.prepare("SELECT * FROM charts WHERE chart_id = ?").bind(id).first<ChartDbRow>();
  return row ?? null;
}

export function recomputeChecks(
  row: Record<string, any>,
  chart: ChartDbRow | null,
  opts?: { playerUnresolved?: boolean },
): { ex_check: string; judge_sum_check: string; needs_review: number } {
  const ev = evaluateScore(row as any, chart, {
    songLinked: !!row.song_id,
    chartLinked: !!chart,
    playerUnresolved: opts?.playerUnresolved,
  });
  return { ex_check: ev.ex_check, judge_sum_check: ev.judge_sum_check, needs_review: ev.needs_review ? 1 : 0 };
}

export async function applyChartLinkToScore(
  env: Env,
  row: Record<string, any>,
  chart: ChartDbRow,
  levelOverride?: number | null,
): Promise<void> {
  const level = levelOverride !== undefined ? levelOverride : chart.level;
  const merged: Record<string, any> = {
    ...row,
    chart_id: chart.chart_id,
    song_id: chart.song_id,
    play_style: chart.play_style,
    difficulty: chart.difficulty,
    level,
  };
  const playerUnresolved = row.needs_review === 1 ? isPlayerUnresolved(merged, env.MY_DANCER_NAME) : false;
  const checks = recomputeChecks(merged, chart, { playerUnresolved });
  await env.DB
    .prepare(
      `UPDATE scores SET chart_id = ?, song_id = ?, play_style = ?, difficulty = ?, level = ?,
       ex_check = ?, judge_sum_check = ?, needs_review = ?,
       review_status = NULL${checks.needs_review === 0 ? ", has_review_image = 0" : ""} WHERE id = ?`,
    )
    .bind(
      chart.chart_id,
      chart.song_id,
      chart.play_style,
      chart.difficulty,
      level,
      checks.ex_check,
      checks.judge_sum_check,
      checks.needs_review,
      row.id,
    )
    .run();
  if (checks.needs_review === 0) {
    await deleteReviewImage(env, String(row.id));
  }
}

export async function learnJudgeSumDeficit(
  db: D1Database,
  player: PlayerExtraction,
  chart: ChartDbRow,
  opts: { songLinked: boolean; playerUnresolved?: boolean },
): Promise<ChartDbRow | null> {
  const okFix = correctOkValue(player, chart);
  const effective = okFix.corrected ? { ...player, ok: okFix.ok } : player;
  const ev = evaluateScore(effective, chart, {
    songLinked: opts.songLinked,
    chartLinked: true,
    playerUnresolved: opts.playerUnresolved,
  });
  const deficit = judgeSumDeficitToLearn(effective, chart, ev);
  if (deficit == null) return null;
  await db
    .prepare("UPDATE charts SET judge_sum_deficit = ? WHERE chart_id = ? AND judge_sum_deficit IS NULL")
    .bind(deficit, chart.chart_id)
    .run();
  return { ...chart, judge_sum_deficit: deficit };
}

export async function syncMaster(
  db: D1Database,
  url: string,
): Promise<{ songs: number; charts: number; songWrites: number; chartWrites: number; redundantCorrections: string[] }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`master fetch failed: ${res.status}`);
  const raw = (await res.json()) as Array<Record<string, any>>;
  if (!Array.isArray(raw)) throw new Error("master is not an array");
  const { songs, charts } = expandMaster(raw);
  let effectiveCharts = charts;
  let redundantCorrections: string[] = [];
  try {
    const { results: corrections } = await db
      .prepare("SELECT chart_id, notes, freeze, shock FROM chart_corrections")
      .all<ChartCorrection>();
    if (corrections.length > 0) {
      effectiveCharts = applyCorrections(charts, corrections);
      redundantCorrections = findRedundantCorrections(charts, corrections);
    }
  } catch {
    // chart_corrections not migrated yet
  }
  const now = Date.now();
  const { results: existingSongs } = await db
    .prepare(
      "SELECT song_id, title, title_normalized, artist, version, bpm, phash_8, phash_16, availability, deleted_at, has_jacket FROM songs",
    )
    .all<SongRow>();
  const { results: existingCharts } = await db
    .prepare("SELECT chart_id, song_id, play_style, difficulty, level, notes, freeze, shock, max_ex, judge_sum_deficit FROM charts")
    .all<ChartRow>();
  const { songUpserts, chartUpserts } = planSync(existingSongs, existingCharts, songs, effectiveCharts);

  const songStmt = db.prepare(
    `INSERT INTO songs (song_id, title, title_normalized, artist, version, bpm, phash_8, phash_16, availability, deleted_at, has_jacket, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(song_id) DO UPDATE SET
       title = excluded.title, title_normalized = excluded.title_normalized,
       artist = excluded.artist, version = excluded.version, bpm = excluded.bpm,
       phash_8 = COALESCE(excluded.phash_8, songs.phash_8),
       phash_16 = COALESCE(excluded.phash_16, songs.phash_16),
       availability = excluded.availability, deleted_at = excluded.deleted_at,
       has_jacket = COALESCE(excluded.has_jacket, songs.has_jacket),
       updated_at = excluded.updated_at`,
  );
  const chartStmt = db.prepare(
    `INSERT INTO charts (chart_id, song_id, play_style, difficulty, level, notes, freeze, shock, max_ex)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(chart_id) DO UPDATE SET
       level = excluded.level,
       notes = COALESCE(excluded.notes, charts.notes),
       freeze = COALESCE(excluded.freeze, charts.freeze),
       shock = COALESCE(excluded.shock, charts.shock),
       max_ex = COALESCE(excluded.max_ex, charts.max_ex)`,
  );

  const stmts: D1PreparedStatement[] = [];
  for (const s of songUpserts) {
    stmts.push(songStmt.bind(s.song_id, s.title, s.title_normalized, s.artist, s.version, s.bpm,
      s.phash_8, s.phash_16, s.availability, s.deleted_at, s.has_jacket, now));
  }
  for (const ch of chartUpserts) {
    stmts.push(chartStmt.bind(ch.chart_id, ch.song_id, ch.play_style, ch.difficulty, ch.level,
      ch.notes, ch.freeze, ch.shock, ch.max_ex));
  }
  const BATCH = 100;
  for (let i = 0; i < stmts.length; i += BATCH) {
    await db.batch(stmts.slice(i, i + BATCH));
  }
  return { songs: songs.length, charts: effectiveCharts.length, songWrites: songUpserts.length, chartWrites: chartUpserts.length, redundantCorrections };
}

export async function relinkUnlinkedScores(
  env: Env,
): Promise<{ checked: number; linked: number; remaining: number }> {
  const { results: rows } = await env.DB
    .prepare("SELECT * FROM scores WHERE chart_id IS NULL")
    .all<Record<string, any>>();
  let linked = 0;
  for (const row of rows) {
    const { song, chart } = await findChartByTitle(
      env.DB, row.raw_title, row.play_style, row.difficulty,
    );
    if (!song || !chart) continue;
    await applyChartLinkToScore(env, row, chart);
    linked += 1;
  }
  return { checked: rows.length, linked, remaining: rows.length - linked };
}

export async function recheckScoreRow(
  env: Env,
  row: Record<string, any>,
  chart: ChartDbRow,
  opts: { learnDeficit: boolean },
): Promise<boolean> {
  const playerUnresolved = isPlayerUnresolved(row, env.MY_DANCER_NAME);
  let effectiveChart = chart;
  if (opts.learnDeficit) {
    const learned = await learnJudgeSumDeficit(env.DB, row as any, chart, {
      songLinked: !!row.song_id,
      playerUnresolved,
    });
    if (learned) effectiveChart = learned;
  }
  const checks = recomputeChecks(row, effectiveChart, { playerUnresolved });
  if (checks.needs_review === 0) {
    await env.DB
      .prepare(
        `UPDATE scores SET ex_check = ?, judge_sum_check = ?, needs_review = 0,
         review_status = NULL, has_review_image = 0 WHERE id = ?`,
      )
      .bind(checks.ex_check, checks.judge_sum_check, row.id)
      .run();
    await deleteReviewImage(env, String(row.id));
    return true;
  }
  if (checks.ex_check !== row.ex_check || checks.judge_sum_check !== row.judge_sum_check) {
    await env.DB
      .prepare("UPDATE scores SET ex_check = ?, judge_sum_check = ? WHERE id = ?")
      .bind(checks.ex_check, checks.judge_sum_check, row.id)
      .run();
  }
  return false;
}

export async function recheckLinkedNeedsReviewScores(
  env: Env,
): Promise<{ rechecked: number; resolved: number }> {
  const { results: rows } = await env.DB
    .prepare("SELECT * FROM scores WHERE chart_id IS NOT NULL AND needs_review = 1")
    .all<Record<string, any>>();
  let resolved = 0;
  for (const row of rows) {
    const chart = await getChart(env.DB, String(row.chart_id));
    if (!chart) continue;
    if (await recheckScoreRow(env, row, chart, { learnDeficit: true })) {
      resolved += 1;
    }
  }
  return { rechecked: rows.length, resolved };
}

export async function recheckChartScores(env: Env, chartId: string): Promise<number> {
  const chart = await getChart(env.DB, chartId);
  if (!chart) return 0;
  const { results: rows } = await env.DB
    .prepare("SELECT * FROM scores WHERE chart_id = ? AND needs_review = 1")
    .bind(chartId)
    .all<Record<string, any>>();
  let resolved = 0;
  for (const row of rows) {
    if (await recheckScoreRow(env, row, chart, { learnDeficit: false })) {
      resolved += 1;
    }
  }
  return resolved;
}

export interface RecheckAllResult {
  checked: number;
  updated: number;
  newly_flagged: number;
  cleared: number;
  flagged_reasons: Record<string, number>;
  done: boolean;
  next_cursor: string | null;
}

/**
 * Re-run the current checks over score rows (not just flagged ones)
 * and persist the outcome in both directions: rows that newly fail
 * (e.g. after a new check was added) become needs_review, rows that
 * no longer fail are cleared. The summary carries a reason histogram
 * for the newly flagged rows.
 *
 * Chunked on purpose: the Workers free plan allows only 50 D1
 * queries per invocation, so charts are preloaded with one query,
 * rows are paged by id cursor, and each call stops after a bounded
 * number of row updates. The caller repeats with `next_cursor`
 * until `done` is true.
 */
export async function recheckAllScores(
  env: Env,
  opts?: { cursor?: string | null; limit?: number },
): Promise<RecheckAllResult> {
  const limit = Math.min(Math.max(opts?.limit ?? 100, 1), 200);
  const cursor = opts?.cursor ?? "";
  const UPDATE_BUDGET = 25;
  const { results: chartRows } = await env.DB
    .prepare("SELECT * FROM charts")
    .all<ChartDbRow>();
  const chartById = new Map(chartRows.map((ch) => [ch.chart_id, ch]));
  const { results: rows } = await env.DB
    .prepare("SELECT * FROM scores WHERE id > ? ORDER BY id ASC LIMIT ?")
    .bind(cursor, limit)
    .all<Record<string, any>>();
  let checked = 0;
  let updated = 0;
  let newlyFlagged = 0;
  let cleared = 0;
  // D1 write queries spent by this call: score updates AND the
  // judge-sum-deficit learning updates inside learnJudgeSumDeficit
  // both count toward the per-invocation limit, so both are budgeted.
  let writes = 0;
  const flaggedReasons: Record<string, number> = {};
  let lastProcessedId: string | null = null;
  let processedAll = true;
  for (const row of rows) {
    if (writes >= UPDATE_BUDGET) {
      processedAll = false;
      break;
    }
    const playerUnresolved = isPlayerUnresolved(row, env.MY_DANCER_NAME);
    let chart: ChartDbRow | null = null;
    if (row.chart_id) {
      chart = chartById.get(String(row.chart_id)) ?? null;
      if (chart) {
        const learned = await learnJudgeSumDeficit(env.DB, row as any, chart, {
          songLinked: !!row.song_id,
          playerUnresolved,
        });
        if (learned) {
          chart = learned;
          chartById.set(learned.chart_id, learned);
          writes += 1;
        }
      }
    }
    const ev = evaluateScore(row as any, chart, {
      songLinked: !!row.song_id,
      chartLinked: !!chart,
      playerUnresolved,
    });
    const needsReview = ev.needs_review ? 1 : 0;
    checked += 1;
    lastProcessedId = String(row.id);
    if (
      needsReview === row.needs_review &&
      ev.ex_check === row.ex_check &&
      ev.judge_sum_check === row.judge_sum_check
    ) {
      continue;
    }
    updated += 1;
    writes += 1;
    if (needsReview === 0 && row.needs_review === 1) {
      cleared += 1;
      await env.DB
        .prepare(
          `UPDATE scores SET ex_check = ?, judge_sum_check = ?, needs_review = 0,
           review_status = NULL, has_review_image = 0 WHERE id = ?`,
        )
        .bind(ev.ex_check, ev.judge_sum_check, row.id)
        .run();
      await deleteReviewImage(env, String(row.id));
    } else if (needsReview === 1 && row.needs_review === 0) {
      newlyFlagged += 1;
      for (const r of ev.reasons) {
        flaggedReasons[r.code] = (flaggedReasons[r.code] ?? 0) + 1;
      }
      await env.DB
        .prepare("UPDATE scores SET ex_check = ?, judge_sum_check = ?, needs_review = 1 WHERE id = ?")
        .bind(ev.ex_check, ev.judge_sum_check, row.id)
        .run();
    } else {
      await env.DB
        .prepare("UPDATE scores SET ex_check = ?, judge_sum_check = ? WHERE id = ?")
        .bind(ev.ex_check, ev.judge_sum_check, row.id)
        .run();
    }
  }
  // Done only when every fetched row was processed and the page was
  // not full (a full page may have more rows behind it; the next call
  // then returns an empty page and finishes).
  const done = processedAll && rows.length < limit;
  return {
    checked,
    updated,
    newly_flagged: newlyFlagged,
    cleared,
    flagged_reasons: flaggedReasons,
    done,
    next_cursor: done ? null : (lastProcessedId ?? (cursor === "" ? null : cursor)),
  };
}

// ---- duplicate scores (same played_at + score) ----

async function copyReviewImage(env: Env, fromId: string, toId: string): Promise<boolean> {
  if (!env.JACKETS) return false;
  const got = await env.JACKETS.getWithMetadata<{ content_type?: string }>(
    `${REVIEW_IMG_PREFIX}${fromId}`,
    "arrayBuffer",
  ).catch(() => null);
  if (!got?.value) return false;
  await env.JACKETS.put(`${REVIEW_IMG_PREFIX}${toId}`, got.value, {
    expirationTtl: REVIEW_IMG_TTL_SEC,
    metadata: got.metadata ?? { content_type: "image/webp" },
  });
  return true;
}

export async function findScoresAt(
  db: D1Database,
  playedAt: number,
  score: number,
): Promise<Record<string, any>[]> {
  const { results } = await db
    .prepare("SELECT * FROM scores WHERE played_at = ? AND score = ? ORDER BY created_at ASC")
    .bind(playedAt, score)
    .all<Record<string, any>>();
  return results;
}

/**
 * Merge one duplicate group (rows sharing played_at + score) into a
 * single row: the most complete row survives with its missing fields
 * filled from the others, checks are recomputed, review images are
 * preserved under the surviving id, and the donor rows are deleted.
 */
export async function mergeScoreGroup(
  env: Env,
  rows: Record<string, any>[],
): Promise<{ keptId: string; removedIds: string[] } | null> {
  const res = mergeScoreRows(rows);
  if (!res) return null;
  const merged: Record<string, any> = { ...res.keeper };
  const chart = merged.chart_id ? await getChart(env.DB, String(merged.chart_id)) : null;
  if (chart) {
    merged.play_style = chart.play_style;
    merged.difficulty = chart.difficulty;
    if (merged.level == null) merged.level = chart.level;
  }
  const playerUnresolved = isPlayerUnresolved(merged, env.MY_DANCER_NAME);
  const checks = recomputeChecks(merged, chart, { playerUnresolved });
  merged.ex_check = checks.ex_check;
  merged.judge_sum_check = checks.judge_sum_check;
  merged.needs_review = checks.needs_review;
  if (checks.needs_review === 0) {
    merged.review_status = null;
    merged.has_review_image = 0;
  }

  // Keep a review image under the surviving id: the keeper's own if
  // it has one, otherwise copy a donor's before the donor is deleted.
  if (merged.has_review_image === 1) {
    const keeperHad = rows.find((r) => String(r.id) === String(merged.id))?.has_review_image === 1;
    if (!keeperHad) {
      const donor = rows.find((r) => res.donorIds.includes(String(r.id)) && r.has_review_image === 1);
      if (donor) await copyReviewImage(env, String(donor.id), String(merged.id));
    }
  }

  const extraCols = ["image_hash", "raw_extraction", "has_review_image", "review_status", "created_at"] as const;
  await env.DB
    .prepare(
      `UPDATE scores SET ${[...SCORE_COLUMNS, ...extraCols].map((col) => `${col} = ?`).join(", ")} WHERE id = ?`,
    )
    .bind(
      ...fieldsToValues(merged as ScoreFields),
      ...extraCols.map((col) => merged[col] ?? null),
      merged.id,
    )
    .run();
  for (const donorId of res.donorIds) {
    await env.DB.prepare("DELETE FROM scores WHERE id = ?").bind(donorId).run();
    await deleteReviewImage(env, donorId);
  }
  if (checks.needs_review === 0) {
    await deleteReviewImage(env, String(merged.id));
  }
  return { keptId: String(merged.id), removedIds: res.donorIds };
}

/** Merge the duplicate group at one (played_at, score), if any. */
export async function dedupeScoresAt(
  env: Env,
  playedAt: number,
  score: number,
): Promise<{ keptId: string | null; removedIds: string[] }> {
  const rows = await findScoresAt(env.DB, playedAt, score);
  if (rows.length === 0) return { keptId: null, removedIds: [] };
  if (rows.length === 1) return { keptId: String(rows[0].id), removedIds: [] };
  const res = await mergeScoreGroup(env, rows);
  return { keptId: res?.keptId ?? String(rows[0].id), removedIds: res?.removedIds ?? [] };
}

/**
 * Merge the duplicate cluster containing one anchor row, if any:
 * rows with the same score and song identity whose played_at falls
 * within the duplicate window of the anchor's cluster. Used right
 * after a registration (analyze / import), where the twin may have
 * been photographed seconds earlier or later.
 */
export async function dedupeAroundScore(
  env: Env,
  anchor: {
    id: string;
    played_at: number;
    score: number;
    song_id?: string | null;
    chart_id?: string | null;
    raw_title?: string | null;
  },
): Promise<{ keptId: string | null; removedIds: string[] }> {
  const { results: rows } = await env.DB
    .prepare(
      "SELECT * FROM scores WHERE score = ? AND played_at BETWEEN ? AND ? ORDER BY played_at ASC",
    )
    .bind(anchor.score, anchor.played_at - DUPLICATE_WINDOW_MS, anchor.played_at + DUPLICATE_WINDOW_MS)
    .all<Record<string, any>>();
  const cluster = groupDuplicateClusters(
    rows as Array<DuplicateKeyRow & Record<string, any>>,
  ).find((c) => c.some((r) => String(r.id) === anchor.id));
  if (!cluster) {
    const self = rows.find((r) => String(r.id) === anchor.id);
    return { keptId: self ? anchor.id : null, removedIds: [] };
  }
  const res = await mergeScoreGroup(env, cluster);
  return { keptId: res?.keptId ?? anchor.id, removedIds: res?.removedIds ?? [] };
}

/** Merge every duplicate cluster in the database. */
export async function dedupeAllScores(
  env: Env,
): Promise<{ groups: number; removed: number; keptIds: string[] }> {
  const { results: stubs } = await env.DB
    .prepare("SELECT id, played_at, score, song_id, chart_id, raw_title FROM scores WHERE score IS NOT NULL")
    .all<{ id: string; played_at: number; score: number; song_id: string | null; chart_id: string | null; raw_title: string | null }>();
  const clusters = groupDuplicateClusters(stubs);
  let removed = 0;
  const keptIds: string[] = [];
  for (const cluster of clusters) {
    const placeholders = cluster.map(() => "?").join(", ");
    const { results: rows } = await env.DB
      .prepare(`SELECT * FROM scores WHERE id IN (${placeholders})`)
      .bind(...cluster.map((r) => r.id))
      .all<Record<string, any>>();
    const res = await mergeScoreGroup(env, rows);
    if (res) {
      removed += res.removedIds.length;
      keptIds.push(res.keptId);
    }
  }
  return { groups: clusters.length, removed, keptIds };
}
