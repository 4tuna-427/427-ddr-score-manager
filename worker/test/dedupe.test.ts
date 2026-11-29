import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DUPLICATE_WINDOW_MS,
  groupDuplicateClusters,
  mergeScoreRows,
  scoreCompleteness,
} from "../src/lib/dedupe";

const base = {
  played_at: 1761292800000,
  score: 923710,
  play_style: "SP",
  difficulty: "CHALLENGE",
  chart_id: null as string | null,
  song_id: null as string | null,
  raw_title: "Blew My Mind",
  level: 18,
  ex_score: null as number | null,
  rank: null as string | null,
  clear_lamp: null as string | null,
  flare_rank: null as string | null,
  marvelous: null as number | null,
  perfect: null as number | null,
  great: null as number | null,
  good: null as number | null,
  ok: null as number | null,
  miss: null as number | null,
  fast_count: null as number | null,
  slow_count: null as number | null,
  max_combo: null as number | null,
  raw_extraction: null as string | null,
  image_hash: null as string | null,
  has_review_image: 0,
  review_status: null as string | null,
  needs_review: 1,
  created_at: 1000,
};

const T0 = 1761292800000;
function keyRow(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    played_at: T0,
    score: 923710,
    song_id: "song1" as string | null,
    chart_id: null as string | null,
    raw_title: "Blew My Mind",
    ...over,
  };
}

test("groupDuplicateClusters: same score + song within the window cluster together", () => {
  const clusters = groupDuplicateClusters([
    keyRow("a"),
    keyRow("b", { played_at: T0 + 40_000 }), // twin photo 40s later
    keyRow("c", { played_at: T0 + DUPLICATE_WINDOW_MS }), // exactly at the edge: in
  ]);
  assert.equal(clusters.length, 1);
  assert.deepEqual(clusters[0].map((r) => r.id), ["a", "b", "c"]);
});

test("groupDuplicateClusters: outside the window or different song/score stays separate", () => {
  const clusters = groupDuplicateClusters([
    keyRow("a"),
    keyRow("b", { played_at: T0 + DUPLICATE_WINDOW_MS + 1 }), // past the window
    keyRow("c", { played_at: T0 + 10_000, song_id: "song2" }), // different song
    keyRow("d", { played_at: T0 + 10_000, score: 111111 }), // different score
    keyRow("e", { played_at: T0 + 3 * 3600_000 }), // a later real play, same score+song
  ]);
  assert.equal(clusters.length, 0);
});

test("groupDuplicateClusters: the window is anchored at the cluster's earliest row", () => {
  const clusters = groupDuplicateClusters([
    keyRow("a"),
    keyRow("b", { played_at: T0 + 170_000 }),
    keyRow("c", { played_at: T0 + 190_000 }), // 20s after b but 190s after the anchor
  ]);
  assert.equal(clusters.length, 1);
  assert.deepEqual(clusters[0].map((r) => r.id), ["a", "b"]);
});

test("groupDuplicateClusters: interleaved songs with the same score still cluster by song", () => {
  const clusters = groupDuplicateClusters([
    keyRow("a"),
    keyRow("x", { song_id: "song2", played_at: T0 + 10_000 }),
    keyRow("b", { played_at: T0 + 20_000 }),
    keyRow("y", { song_id: "song2", played_at: T0 + 30_000 }),
  ]);
  assert.equal(clusters.length, 2);
  assert.deepEqual(
    clusters.map((c) => c.map((r) => r.id).join("")).sort(),
    ["ab", "xy"],
  );
});

test("groupDuplicateClusters: a linked row matches its unlinked twin by title", () => {
  const clusters = groupDuplicateClusters([
    keyRow("a"), // song_id song1
    keyRow("b", { song_id: null, chart_id: null, played_at: T0 + 5_000 }), // title only
    keyRow("c", { song_id: "song2", raw_title: "Another Song", played_at: T0 + 6_000 }),
  ]);
  assert.equal(clusters.length, 1);
  assert.deepEqual(clusters[0].map((r) => r.id), ["a", "b"]);
});

test("groupDuplicateClusters: identity falls back to chart_id, then normalized title", () => {
  const byChart = groupDuplicateClusters([
    keyRow("a", { song_id: null, chart_id: "ch1" }),
    keyRow("b", { song_id: null, chart_id: "ch1", played_at: T0 + 5_000 }),
    keyRow("c", { song_id: null, chart_id: "ch2", played_at: T0 + 5_000 }),
  ]);
  assert.equal(byChart.length, 1);
  assert.deepEqual(byChart[0].map((r) => r.id), ["a", "b"]);
  const byTitle = groupDuplicateClusters([
    keyRow("a", { song_id: null, chart_id: null, raw_title: "Blew My Mind" }),
    keyRow("b", { song_id: null, chart_id: null, raw_title: "BlewMyMind", played_at: T0 + 5_000 }),
  ]);
  assert.equal(byTitle.length, 1);
});

test("mergeScoreRows: fewer than 2 rows returns null", () => {
  assert.equal(mergeScoreRows([]), null);
  assert.equal(mergeScoreRows([{ ...base, id: "a" }]), null);
});

test("mergeScoreRows: the linked, complete row is the keeper and gaps are filled", () => {
  const sparse = {
    ...base, id: "sparse", created_at: 1000, needs_review: 1,
    score: 923710, ex_score: 1720, image_hash: "hash-sparse",
  };
  const rich = {
    ...base, id: "rich", created_at: 2000, needs_review: 0,
    chart_id: "song1|SP|CHALLENGE", song_id: "song1",
    ex_score: 1720, rank: "AA+", clear_lamp: "CLEAR", flare_rank: "IX",
    marvelous: 500, perfect: 100, great: 40, good: 5, ok: 46, miss: 3,
    max_combo: 640, raw_extraction: "{}", image_hash: "hash-rich",
    fast_count: null, slow_count: null,
  };
  const res = mergeScoreRows([sparse, rich]);
  assert.ok(res);
  assert.equal(res.keeper.id, "rich");
  assert.deepEqual(res.donorIds, ["sparse"]);
  // Keeper's own values win where present.
  assert.equal(res.keeper.image_hash, "hash-rich");
  assert.equal(res.keeper.marvelous, 500);
  // created_at becomes the group's earliest.
  assert.equal(res.keeper.created_at, 1000);
});

test("mergeScoreRows: fields missing on the keeper are filled from donors", () => {
  const keeperCandidate = {
    ...base, id: "k", created_at: 1000, needs_review: 0,
    chart_id: "song1|SP|CHALLENGE", song_id: "song1",
    ex_score: 1720, rank: "AA+", clear_lamp: "CLEAR",
    marvelous: 500, perfect: 100, great: 40, good: 5, ok: 46, miss: 3,
    max_combo: 640, raw_extraction: "{}",
    flare_rank: null, fast_count: null, slow_count: null, has_review_image: 0,
  };
  const donor = {
    ...base, id: "d", created_at: 2000, needs_review: 1,
    flare_rank: "IX", fast_count: 12, slow_count: 34, has_review_image: 1,
    review_status: "waiting_master",
  };
  const res = mergeScoreRows([keeperCandidate, donor]);
  assert.ok(res);
  assert.equal(res.keeper.id, "k");
  assert.equal(res.keeper.flare_rank, "IX");
  assert.equal(res.keeper.fast_count, 12);
  assert.equal(res.keeper.slow_count, 34);
  assert.equal(res.keeper.has_review_image, 1);
  assert.equal(res.keeper.review_status, "waiting_master");
  // Conflicting non-empty values are NOT overwritten.
  assert.equal(res.keeper.marvelous, 500);
});

test("mergeScoreRows: ties in completeness keep the earliest registration", () => {
  const a = { ...base, id: "a", created_at: 1000, ex_score: 100 };
  const b = { ...base, id: "b", created_at: 500, ex_score: 100 };
  const res = mergeScoreRows([a, b]);
  assert.ok(res);
  assert.equal(res.keeper.id, "b");
  assert.deepEqual(res.donorIds, ["a"]);
});

test("scoreCompleteness: a chart link outweighs a few extra fields", () => {
  const linked = { ...base, chart_id: "x|SP|EXPERT", needs_review: 1 };
  const unlinkedRich = {
    ...base, needs_review: 1, ex_score: 1, rank: "A", clear_lamp: "CLEAR", marvelous: 1,
  };
  assert.ok(scoreCompleteness(linked) > scoreCompleteness(unlinkedRich));
});
