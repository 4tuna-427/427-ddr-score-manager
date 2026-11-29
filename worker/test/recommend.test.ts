import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dailyHash,
  FLARE_ORDER,
  pickDaily,
  pickFlareCandidates,
  pickThresholdCandidates,
  type ChartAggregate,
} from "../src/lib";

const NOW = 1764331200000; // 2025-11-29T12:00:00Z
const DAY = 86400000;
let seq = 0;
function chart(over: Partial<ChartAggregate> = {}): ChartAggregate {
  seq += 1;
  return {
    chart_id: `ch${seq}`,
    song_id: `song${seq}`,
    title: `Song ${seq}`,
    artist: null,
    play_style: "SP",
    difficulty: "EXPERT",
    level: 16,
    has_jacket: false,
    plays: 0,
    best_score: null,
    best_ex: null,
    max_ex: 1500,
    last_played_at: null,
    ...over,
  };
}

test("dailyHash is deterministic and spreads nearby keys", () => {
  assert.equal(dailyHash("2026-11-29:ch1"), dailyHash("2026-11-29:ch1"));
  assert.notEqual(dailyHash("2026-11-29:ch1"), dailyHash("2026-11-29:ch2"));
  assert.notEqual(dailyHash("2026-11-29:ch1"), dailyHash("2026-11-30:ch1"));
});

test("pickDaily: one per pool first, stable within the day", () => {
  const close = chart({ plays: 3, last_played_at: NOW - DAY });
  const unplayed = [chart(), chart(), chart()];
  const stale = chart({ plays: 2, last_played_at: NOW - 45 * DAY });
  const all = [close, ...unplayed, stale];
  const picks = pickDaily(all, new Set([close.chart_id]), "2026-11-29", NOW);
  assert.equal(picks.length, 3);
  assert.deepEqual(
    picks.map((p) => p.reason).sort(),
    ["close_call", "stale", "unplayed"],
  );
  assert.equal(picks.find((p) => p.reason === "stale")?.stale_days, 45);
  const again = pickDaily(all, new Set([close.chart_id]), "2026-11-29", NOW);
  assert.deepEqual(again.map((p) => p.chart_id), picks.map((p) => p.chart_id));
});

test("pickDaily: eligibility is Lv15-18 and the stale threshold is 30 days", () => {
  const tooLow = chart({ level: 14 });
  const tooHigh = chart({ level: 19 });
  const fresh29 = chart({ plays: 1, last_played_at: NOW - 29 * DAY });
  const ok = chart({ level: 18 });
  const picks = pickDaily([tooLow, tooHigh, fresh29, ok], new Set(), "2026-11-29", NOW);
  assert.deepEqual(picks.map((p) => p.chart_id), [ok.chart_id]);
  const stale30 = chart({ plays: 1, last_played_at: NOW - 30 * DAY });
  const picks2 = pickDaily([stale30], new Set(), "2026-11-29", NOW);
  assert.equal(picks2[0]?.reason, "stale");
});

test("pickDaily: fills remaining slots from the pools in hash order", () => {
  const unplayed = [chart(), chart(), chart(), chart(), chart()];
  const picks = pickDaily(unplayed, new Set(), "2026-11-29", NOW);
  assert.equal(picks.length, 3);
  assert.ok(picks.every((p) => p.reason === "unplayed"));
});

test("pickFlareCandidates: distance to the level goal (16/17 EX, 18 IX)", () => {
  const c16ix = chart({ level: 16 });
  const c17ix = chart({ level: 17 });
  const c18viii = chart({ level: 18 });
  const c17viii = chart({ level: 17 });
  const c16ex = chart({ level: 16 }); // already at goal: excluded
  const c15 = chart({ level: 15 }); // outside the battlefield: excluded
  const cNoFlare = chart({ level: 17 }); // no flare rank yet: excluded
  const best = new Map([
    [c16ix.chart_id, "IX"],
    [c17ix.chart_id, "IX"],
    [c18viii.chart_id, "VIII"],
    [c17viii.chart_id, "VIII"],
    [c16ex.chart_id, "EX"],
    [c15.chart_id, "IX"],
  ]);
  const picks = pickFlareCandidates(
    [c16ix, c17ix, c18viii, c17viii, c16ex, c15, cNoFlare],
    best,
    FLARE_ORDER,
  );
  // Distance 1 first (higher level first), then distance 2.
  assert.deepEqual(
    picks.map((p) => [p.chart_id, p.goal_rank, p.distance]),
    [
      [c18viii.chart_id, "IX", 1],
      [c17ix.chart_id, "EX", 1],
      [c16ix.chart_id, "EX", 1],
      [c17viii.chart_id, "EX", 2],
    ],
  );
});

test("pickThresholdCandidates: next threshold, gap order, AAA close calls excluded", () => {
  const aaPlus = chart({ best_score: 940000 }); // AA+ gap 10,000
  const aaa = chart({ best_score: 960000 }); // AAA gap 30,000
  const edge = chart({ best_score: 900000 }); // AA+ gap exactly 50,000: included
  const far = chart({ best_score: 899999 }); // gap 50,001: excluded
  const done = chart({ best_score: 995000 }); // above AAA: excluded
  const closeAaa = chart({ best_score: 985000 }); // AAA close call: excluded here
  const unplayed = chart({ best_score: null });
  const picks = pickThresholdCandidates(
    [aaa, aaPlus, edge, far, done, closeAaa, unplayed],
    new Set([closeAaa.chart_id]),
  );
  assert.deepEqual(
    picks.map((p) => [p.chart_id, p.threshold, p.gap]),
    [
      [aaPlus.chart_id, 950000, 10000],
      [aaa.chart_id, 990000, 30000],
      [edge.chart_id, 950000, 50000],
    ],
  );
});
