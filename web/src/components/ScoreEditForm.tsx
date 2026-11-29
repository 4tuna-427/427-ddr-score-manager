import { useMemo, useState } from 'react'
import type { ReviewReason, Score } from '../lib/api'
import {
  CLEAR_LAMP_OPTIONS,
  FLARE_RANK_OPTIONS,
  LEVEL_OPTIONS,
  RANK_OPTIONS,
  difficultiesForStyle,
  withCurrentOption,
} from '../lib/ddrOptions'
import { ReviewImage } from './ReviewImage'

export interface EditFormState {
  score: string
  ex_score: string
  rank: string
  clear_lamp: string
  flare_rank: string
  difficulty: string
  level: string
  marvelous: string
  perfect: string
  great: string
  good: string
  ok: string
  miss: string
  max_combo: string
  fast_count: string
  slow_count: string
  played_at: string
}

function toDatetimeLocal(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return ''
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function parseDatetimeLocal(v: string): number | null {
  const t = v.trim()
  if (!t) return null
  const ms = new Date(t).getTime()
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null
}

function toEditForm(s: Score): EditFormState {
  const str = (v: unknown) => (v == null ? '' : String(v))
  return {
    score: str(s.score),
    ex_score: str(s.ex_score),
    rank: str(s.rank),
    clear_lamp: str(s.clear_lamp),
    flare_rank: str(s.flare_rank),
    difficulty: str(s.difficulty),
    level: str(s.level),
    marvelous: str(s.marvelous),
    perfect: str(s.perfect),
    great: str(s.great),
    good: str(s.good),
    ok: str(s.ok),
    miss: str(s.miss),
    max_combo: str(s.max_combo),
    fast_count: str(s.fast_count),
    slow_count: str(s.slow_count),
    played_at: toDatetimeLocal(s.played_at),
  }
}

function numOrNull(v: string): number | null {
  const t = v.trim()
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? Math.trunc(n) : null
}

function strOrNull(v: string): string | null {
  const t = v.trim()
  return t === '' ? null : t
}

function highlightedFieldsForReasons(reasons?: ReviewReason[]): Set<keyof EditFormState> {
  const set = new Set<keyof EditFormState>()
  for (const r of reasons ?? []) {
    switch (r.code) {
      case 'ex_mismatch':
      case 'ex_invalid':
        set.add('ex_score')
        set.add('marvelous')
        set.add('perfect')
        set.add('great')
        set.add('ok')
        break
      case 'judge_sum_mismatch':
        set.add('marvelous')
        set.add('perfect')
        set.add('great')
        set.add('good')
        set.add('ok')
        set.add('miss')
        break
      case 'ok_exceeds_max':
        set.add('ok')
        break
      case 'max_combo_exceeds_notes':
        set.add('max_combo')
        break
      case 'lamp_mismatch':
        set.add('clear_lamp')
        set.add('miss')
        set.add('max_combo')
        break
      case 'level_mismatch':
        set.add('level')
        break
      case 'difficulty_mismatch':
        set.add('difficulty')
        break
    }
  }
  return set
}

export interface ScoreEditFormProps {
  score: Score
  busy?: boolean
  submitLabel?: string
  showInlineImage?: boolean
  onSubmit: (payload: Record<string, unknown>) => Promise<void> | void
  onCancel: () => void
}

export function ScoreEditForm({
  score,
  busy = false,
  submitLabel = '保存して再検算',
  showInlineImage = false,
  onSubmit,
  onCancel,
}: ScoreEditFormProps) {
  const [initialPlayedAt] = useState(() => toDatetimeLocal(score.played_at))
  const [form, setForm] = useState<EditFormState>(() => toEditForm(score))

  const highlighted = useMemo(
    () => highlightedFieldsForReasons(score.review_reasons),
    [score.review_reasons],
  )

  const live = useMemo(() => {
    const m = numOrNull(form.marvelous)
    const p = numOrNull(form.perfect)
    const gr = numOrNull(form.great)
    const gd = numOrNull(form.good)
    const ok = numOrNull(form.ok)
    const miss = numOrNull(form.miss)
    const ex = numOrNull(form.ex_score)
    const maxCombo = numOrNull(form.max_combo)

    const calcEx =
      m != null && p != null && gr != null && ok != null
        ? (m + ok) * 3 + p * 2 + gr
        : null
    const exDiff = calcEx != null && ex != null ? ex - calcEx : null
    const exMatch = calcEx != null && ex != null && ex === calcEx

    const hasAnyJudge = m != null || p != null || gr != null || gd != null || miss != null
    const judgeSum = hasAnyJudge
      ? (m ?? 0) + (p ?? 0) + (gr ?? 0) + (gd ?? 0) + (miss ?? 0)
      : null
    const expectedSum =
      score.chart_notes != null && score.chart_freeze != null && ok != null
        ? score.chart_notes + score.chart_freeze + (score.chart_shock ?? 0) - ok - (score.chart_judge_sum_deficit ?? 0)
        : score.chart_notes != null
          ? score.chart_notes
          : null
    const judgeDiff = judgeSum != null && expectedSum != null ? judgeSum - expectedSum : null
    const judgeMatch = judgeSum != null && expectedSum != null && judgeSum === expectedSum

    const maxAllowedCombo =
      score.chart_notes != null ? score.chart_notes + (score.chart_shock ?? 0) : null
    const comboOver = maxCombo != null && maxAllowedCombo != null && maxCombo > maxAllowedCombo

    const maxAllowedOk =
      score.chart_freeze != null ? score.chart_freeze + (score.chart_shock ?? 0) : null
    const okOver = ok != null && maxAllowedOk != null && ok > maxAllowedOk

    let derivedLamp: string | null = null
    let comboConflict = false
    if (m != null && p != null && gr != null && gd != null && miss != null) {
      const missZero = miss === 0
      const comboFull =
        maxAllowedCombo != null && maxCombo != null ? maxCombo === maxAllowedCombo : null
      if (comboFull != null && comboFull !== missZero) {
        comboConflict = true
      } else if (missZero && comboFull !== false) {
        derivedLamp = gd > 0 ? 'FC' : gr > 0 ? 'GFC' : p > 0 ? 'PFC' : 'MFC'
      }
    }

    return {
      calcEx,
      exDiff,
      exMatch,
      judgeSum,
      expectedSum,
      judgeDiff,
      judgeMatch,
      maxAllowedCombo,
      comboOver,
      maxAllowedOk,
      okOver,
      derivedLamp,
      comboConflict,
    }
  }, [form, score.chart_notes, score.chart_freeze, score.chart_shock, score.chart_judge_sum_deficit])

  const fieldClass = (k: keyof EditFormState) =>
    highlighted.has(k) ? 'edit-field-highlight' : undefined

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const payload: Record<string, unknown> = {
      score: numOrNull(form.score) ?? 0,
      ex_score: numOrNull(form.ex_score),
      rank: strOrNull(form.rank),
      clear_lamp: strOrNull(form.clear_lamp),
      flare_rank: strOrNull(form.flare_rank),
      difficulty: strOrNull(form.difficulty) ?? score.difficulty,
      level: numOrNull(form.level),
      marvelous: numOrNull(form.marvelous),
      perfect: numOrNull(form.perfect),
      great: numOrNull(form.great),
      good: numOrNull(form.good),
      ok: numOrNull(form.ok),
      miss: numOrNull(form.miss),
      max_combo: numOrNull(form.max_combo),
      fast_count: numOrNull(form.fast_count),
      slow_count: numOrNull(form.slow_count),
    }
    if (form.played_at !== initialPlayedAt) {
      const parsed = parseDatetimeLocal(form.played_at)
      if (parsed != null) payload.played_at = parsed
    }
    await onSubmit(payload)
  }

  const hasInlineImg = Boolean(showInlineImage && score.has_review_image)
  const hasLiveItems =
    live.calcEx != null ||
    live.judgeSum != null ||
    live.comboOver ||
    live.okOver ||
    live.comboConflict ||
    (live.derivedLamp != null && form.clear_lamp !== live.derivedLamp && form.clear_lamp !== 'FAILED')

  return (
    <form className={`score-edit-layout ${hasInlineImg ? 'has-image' : ''}`} onSubmit={handleSubmit}>
      {hasInlineImg && (
        <div className="score-edit-image-col">
          <ReviewImage scoreId={score.id} hasImage={score.has_review_image} mode="inline" />
        </div>
      )}

      <div className="score-edit-fields-col">
        {hasLiveItems && (
          <div className="live-check-bar" aria-live="polite">
            {live.calcEx != null && (
              <div className={`live-check-chip ${live.exMatch ? 'ok' : 'warn'}`}>
                <span>
                  計算EX <strong>{live.calcEx.toLocaleString()}</strong>
                  {live.exMatch
                    ? ' ✓一致'
                    : live.exDiff != null
                      ? `（差 ${live.exDiff > 0 ? `+${live.exDiff}` : live.exDiff}）`
                      : '（未入力）'}
                </span>
                {!live.exMatch && (
                  <button
                    type="button"
                    className="live-apply-btn"
                    onClick={() => setForm((f) => ({ ...f, ex_score: String(live.calcEx) }))}
                  >
                    EXに反映
                  </button>
                )}
              </div>
            )}

            {live.judgeSum != null && live.expectedSum != null && (
              <div className={`live-check-chip ${live.judgeMatch ? 'ok' : 'warn'}`}>
                <span>
                  判定合計 <strong>{live.judgeSum.toLocaleString()}</strong> / {live.expectedSum.toLocaleString()}
                  {live.judgeMatch
                    ? ' ✓一致'
                    : live.judgeDiff != null
                      ? `（差 ${live.judgeDiff > 0 ? `+${live.judgeDiff}` : live.judgeDiff}）`
                      : ''}
                </span>
              </div>
            )}

            {live.comboOver && live.maxAllowedCombo != null && (
              <div className="live-check-chip warn">
                <span>MAX COMBO 上限超過（最大 {live.maxAllowedCombo.toLocaleString()}）</span>
              </div>
            )}

            {live.okOver && live.maxAllowedOk != null && (
              <div className="live-check-chip warn">
                <span>O.K. 上限超過（最大 {live.maxAllowedOk.toLocaleString()}）</span>
              </div>
            )}

            {live.comboConflict && (
              <div className="live-check-chip warn">
                <span>Miss数とMAX COMBOが矛盾しています</span>
              </div>
            )}

            {live.derivedLamp && form.clear_lamp !== live.derivedLamp && form.clear_lamp !== 'FAILED' && (
              <div className="live-check-chip warn">
                <span>判定からは <strong>{live.derivedLamp}</strong></span>
                <button
                  type="button"
                  className="live-apply-btn"
                  onClick={() => setForm((f) => ({ ...f, clear_lamp: live.derivedLamp! }))}
                >
                  {live.derivedLamp} に反映
                </button>
              </div>
            )}
          </div>
        )}

        <div className="edit-section">
          <div className="edit-section-title">スコア・ランプ</div>
          <div className="review-edit-grid">
            <label className={fieldClass('score')}>
              スコア
              <input
                inputMode="numeric"
                value={form.score}
                onChange={(e) => setForm((f) => ({ ...f, score: e.target.value }))}
              />
            </label>
            <label className={fieldClass('ex_score')}>
              EXスコア
              <input
                inputMode="numeric"
                value={form.ex_score}
                onChange={(e) => setForm((f) => ({ ...f, ex_score: e.target.value }))}
              />
            </label>
            <label className={fieldClass('rank')}>
              ランク
              <select
                value={form.rank}
                onChange={(e) => setForm((f) => ({ ...f, rank: e.target.value }))}
              >
                <option value="">未設定</option>
                {withCurrentOption(RANK_OPTIONS, form.rank).map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </label>
            <label className={fieldClass('clear_lamp')}>
              クリアランプ
              <select
                value={form.clear_lamp}
                onChange={(e) => setForm((f) => ({ ...f, clear_lamp: e.target.value }))}
              >
                <option value="">未設定</option>
                {withCurrentOption(CLEAR_LAMP_OPTIONS, form.clear_lamp).map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
            </label>
            <label className={fieldClass('flare_rank')}>
              フレアランク
              <select
                value={form.flare_rank}
                onChange={(e) => setForm((f) => ({ ...f, flare_rank: e.target.value }))}
              >
                <option value="">なし</option>
                {withCurrentOption(FLARE_RANK_OPTIONS, form.flare_rank).map((fl) => (
                  <option key={fl} value={fl}>{fl}</option>
                ))}
              </select>
            </label>
            <label className={fieldClass('difficulty')}>
              難易度
              <select
                value={form.difficulty}
                onChange={(e) => setForm((f) => ({ ...f, difficulty: e.target.value }))}
              >
                {withCurrentOption(difficultiesForStyle(score.play_style), form.difficulty).map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </label>
            <label className={fieldClass('level')}>
              レベル
              <select
                value={form.level}
                onChange={(e) => setForm((f) => ({ ...f, level: e.target.value }))}
              >
                <option value="">未設定</option>
                {withCurrentOption(LEVEL_OPTIONS.map(String), form.level).map((lv) => (
                  <option key={lv} value={lv}>Lv.{lv}</option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="edit-section">
          <div className="edit-section-title">判定・コンボ</div>
          <div className="review-edit-grid">
            <label className={fieldClass('max_combo')}>
              MAX COMBO{live.maxAllowedCombo != null ? ` (最大 ${live.maxAllowedCombo})` : ''}
              <input
                inputMode="numeric"
                value={form.max_combo}
                onChange={(e) => setForm((f) => ({ ...f, max_combo: e.target.value }))}
              />
            </label>
            <label className={fieldClass('marvelous')}>
              Marvelous
              <input
                inputMode="numeric"
                value={form.marvelous}
                onChange={(e) => setForm((f) => ({ ...f, marvelous: e.target.value }))}
              />
            </label>
            <label className={fieldClass('perfect')}>
              Perfect
              <input
                inputMode="numeric"
                value={form.perfect}
                onChange={(e) => setForm((f) => ({ ...f, perfect: e.target.value }))}
              />
            </label>
            <label className={fieldClass('great')}>
              Great
              <input
                inputMode="numeric"
                value={form.great}
                onChange={(e) => setForm((f) => ({ ...f, great: e.target.value }))}
              />
            </label>
            <label className={fieldClass('good')}>
              Good
              <input
                inputMode="numeric"
                value={form.good}
                onChange={(e) => setForm((f) => ({ ...f, good: e.target.value }))}
              />
            </label>
            <label className={fieldClass('ok')}>
              O.K.{live.maxAllowedOk != null ? ` (最大 ${live.maxAllowedOk})` : ''}
              <input
                inputMode="numeric"
                value={form.ok}
                onChange={(e) => setForm((f) => ({ ...f, ok: e.target.value }))}
              />
            </label>
            <label className={fieldClass('miss')}>
              Miss
              <input
                inputMode="numeric"
                value={form.miss}
                onChange={(e) => setForm((f) => ({ ...f, miss: e.target.value }))}
              />
            </label>
          </div>
        </div>

        <div className="edit-section">
          <div className="edit-section-title">その他（FAST/SLOW・プレイ日時）</div>
          <div className="review-edit-grid">
            <label className={fieldClass('fast_count')}>
              FAST
              <input
                inputMode="numeric"
                value={form.fast_count}
                onChange={(e) => setForm((f) => ({ ...f, fast_count: e.target.value }))}
              />
            </label>
            <label className={fieldClass('slow_count')}>
              SLOW
              <input
                inputMode="numeric"
                value={form.slow_count}
                onChange={(e) => setForm((f) => ({ ...f, slow_count: e.target.value }))}
              />
            </label>
            <label className="edit-field-span2">
              プレイ日時
              <input
                type="datetime-local"
                value={form.played_at}
                onChange={(e) => setForm((f) => ({ ...f, played_at: e.target.value }))}
              />
            </label>
          </div>
        </div>

        <div className="row" style={{ marginTop: 12 }}>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? '保存中…' : submitLabel}
          </button>
          <button type="button" disabled={busy} onClick={onCancel}>
            キャンセル
          </button>
        </div>
      </div>
    </form>
  )
}
