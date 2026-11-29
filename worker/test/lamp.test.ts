import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  chartId,
  computeReviewReasons,
  deriveFcLamp,
  evaluateScore,
  expandMaster,
  normalizeTitle,
  type Extraction,
} from "../src/lib";

// Chart: notes 500, freeze 10, shock 0 -> max combo 500, max EX 1530.
const chart = { notes: 500, freeze: 10, shock: 0, max_ex: 1530, level: 16 };
// GFC play: judge sum 430+60+10+0+0 = 500 = 500+10-10 (ok), EX = (430+10)*3+120+10 = 1450.
const gfc = {
  marvelous: 430, perfect: 60, great: 10, good: 0, ok: 10, miss: 0,
  ex_score: 1450, max_combo: 500, score: 990000, level: 16,
};
const lampReasons = (p: Record<string, any>, c: any = chart, lamp: string | null = "GFC") =>
  computeReviewReasons({ ...p, clear_lamp: lamp } as any, c, {
    songLinked: true,
    chartLinked: true,
  }).filter((r) => r.code === "lamp_mismatch");

test("deriveFcLamp: kind ladder FC < GFC < PFC < MFC", () => {
  const base = { marvelous: 400, perfect: 60, great: 10, good: 0, miss: 0, max_combo: 500 };
  assert.equal(deriveFcLamp({ ...base, good: 1 }, chart)?.kind, "FC");
  assert.equal(deriveFcLamp(base, chart)?.kind, "GFC");
  assert.equal(deriveFcLamp({ ...base, great: 0 }, chart)?.kind, "PFC");
  assert.equal(deriveFcLamp({ ...base, great: 0, perfect: 0, marvelous: 470 }, chart)?.kind, "MFC");
});

test("deriveFcLamp: miss > 0 is not an FC; incomplete judgments return null", () => {
  const base = { marvelous: 400, perfect: 60, great: 10, good: 0, miss: 0, max_combo: 500 };
  // A play with a Miss has a broken combo too (max_combo below the max).
  assert.equal(deriveFcLamp({ ...base, miss: 1, max_combo: 499 }, chart)?.fc, false);
  assert.equal(deriveFcLamp({ ...base, great: null }, chart), null);
  // Without a chart the combo cannot be checked; miss = 0 still derives.
  assert.equal(deriveFcLamp(base, null)?.kind, "GFC");
  // Shock charts: max combo is notes + shock.
  const shockChart = { notes: 400, freeze: 0, shock: 8 };
  assert.equal(deriveFcLamp({ ...base, max_combo: 408 }, shockChart)?.fc, true);
  assert.equal(deriveFcLamp({ ...base, max_combo: 407 }, shockChart)?.conflict, true);
});

test("lamp check: matching lamp produces no reason", () => {
  assert.deepEqual(lampReasons(gfc, chart, "GFC"), []);
  assert.deepEqual(lampReasons({ ...gfc, marvelous: 500, perfect: 0, great: 0, ex_score: 1530 }, chart, "MFC"), []);
});

test("lamp check: wrong FC kind is flagged with the derived kind", () => {
  const r = lampReasons(gfc, chart, "PFC");
  assert.equal(r.length, 1);
  assert.equal(r[0].detail?.reason, "kind_mismatch");
  assert.equal(r[0].detail?.derived_lamp, "GFC");
  const r2 = lampReasons({ ...gfc, good: 5, marvelous: 425 }, chart, "GFC");
  assert.equal(r2[0]?.detail?.derived_lamp, "FC");
});

test("lamp check: FC lamp but the play is not a full combo", () => {
  // Miss 1 with the combo broken accordingly (judge sum kept at 500
  // by one fewer Marvelous).
  const byMiss = lampReasons({ ...gfc, marvelous: 429, miss: 1, max_combo: 499 }, chart, "PFC");
  assert.equal(byMiss[0]?.detail?.reason, "not_fc");
  // Judgments say FC (Miss 0) but the combo stops one short of the
  // chart maximum: the two reads contradict each other (a combo can
  // only break on a Miss in DDR), so this is a conflict, not not_fc.
  const byCombo = lampReasons({ ...gfc, max_combo: 499 }, chart, "GFC");
  assert.equal(byCombo[0]?.detail?.reason, "miss_combo_conflict");
});

test("lamp check: judgments say FC but the lamp read does not", () => {
  const r = lampReasons(gfc, chart, "CLEAR");
  assert.equal(r[0]?.detail?.reason, "fc_not_read");
  assert.equal(r[0]?.detail?.derived_lamp, "GFC");
  // LIFE4 is flagged the same way (an FC outranks the gauge lamp).
  assert.equal(lampReasons(gfc, chart, "LIFE4")[0]?.detail?.reason, "fc_not_read");
  // FAILED is not second-guessed: the song ended early.
  assert.deepEqual(lampReasons(gfc, chart, "FAILED"), []);
});

test("lamp check: Miss and MAX COMBO contradicting each other is flagged", () => {
  const r = lampReasons({ ...gfc, marvelous: 429, miss: 1, max_combo: 500 }, chart, "CLEAR");
  assert.equal(r[0]?.detail?.reason, "miss_combo_conflict");
});

test("lamp check: missing lamp read or incomplete judgments are not flagged", () => {
  assert.deepEqual(lampReasons(gfc, chart, null), []);
  assert.deepEqual(lampReasons({ ...gfc, great: null }, chart, "PFC"), []);
});

test("ground truth: no real play gains a lamp_mismatch reason", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const gtDir = join(here, "fixtures", "ground_truth");
  const groundTruths: Extraction[] = readdirSync(gtDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(gtDir, f), "utf-8")) as Extraction);
  const masterV2 = JSON.parse(
    readFileSync(join(here, "fixtures", "master_v2_fixture.json"), "utf-8"),
  ) as Array<Record<string, any>>;
  const { songs, charts } = expandMaster(masterV2);
  const chartById = new Map(charts.map((c) => [c.chart_id, c]));
  for (const gt of groundTruths) {
    const song = songs.find((s) => s.title_normalized === normalizeTitle(gt.song_title));
    assert.ok(song, gt.song_title ?? "");
    for (const p of [gt.player_1, gt.player_2]) {
      if (!p) continue;
      const chartRow = chartById.get(chartId(song.song_id, gt.play_style ?? "SP", p.difficulty ?? ""));
      assert.ok(chartRow);
      const ev = evaluateScore(p, chartRow, { songLinked: true, chartLinked: true });
      assert.deepEqual(
        ev.reasons.filter((r) => r.code === "lamp_mismatch"),
        [],
        `${gt.song_title} lamp=${p.clear_lamp}`,
      );
    }
  }
});
