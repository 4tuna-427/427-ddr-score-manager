import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  deleteScore, getScore, linkChart, patchScore, selectPlayer,
  type Score,
} from '../lib/api'
import { getDataVersion, getPageCache, setPageCache } from '../lib/dataCache'
import { fcLabel, flareBadgeClass } from '../lib/badges'
import { fmtDate } from '../components/ScoreList'
import { DiffBadge, diffLabel } from '../components/DiffBadge'
import JacketThumb from '../components/JacketThumb'
import { JudgeBar } from '../components/JudgeBar'
import { ReviewImage } from '../components/ReviewImage'
import { ReviewReasonBadges } from '../components/ReviewReasonBadges'
import { SongSearchPanel } from '../components/SongSearchPanel'
import {
  exRatePercent,
  judgeSlices,
  marvelousRatePercent,
  nextRankTarget,
  pfcRatePercent,
} from '../lib/stats'
import { useIsDark } from '../lib/theme'

interface RawPlayer {
  dancer_name?: string | null
  score?: number | null
  ex_score?: number | null
  rank?: string | null
  difficulty?: string | null
  level?: number | null
}

interface RawExtraction {
  player_1?: RawPlayer | null
  player_2?: RawPlayer | null
  _selected_player?: 1 | 2
}

interface EditFormState {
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
  }
}

function numOrNull(v: string): number | null {
  const t = v.trim()
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

function strOrNull(v: string): string | null {
  const t = v.trim()
  return t === '' ? null : t
}

export function ScoreDetailPage() {
  const dark = useIsDark()
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const cacheKey = id ? `score:${id}` : ''
  const [score, setScore] = useState<Score | null>(() => (cacheKey ? getPageCache<Score>(cacheKey)?.data ?? null : null))
  const [error, setError] = useState('')
  const [showEdit, setShowEdit] = useState(false)
  const [editForm, setEditForm] = useState<EditFormState | null>(null)
  const [showRelink, setShowRelink] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!id) return
    const c = getPageCache<Score>(cacheKey)
    if (c) setScore(c.data)
    if (c && c.version === getDataVersion()) return
    let alive = true
    getScore(id)
      .then((r) => {
        if (!alive) return
        setScore(r.score)
        setPageCache(cacheKey, r.score)
      })
      .catch((e) => {
        if (alive && !c) setError(e.message)
      })
    return () => { alive = false }
  }, [id, cacheKey])

  if (error) return <p className="warn">{error}</p>
  if (!score) return <p className="muted">読み込み中…</p>

  const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))

  let raw: RawExtraction | null = null
  try {
    raw = score.raw_extraction ? (JSON.parse(score.raw_extraction) as RawExtraction) : null
  } catch { /* ignore */ }
  const hasVersus = Boolean(raw?.player_1 && raw?.player_2)

  // Determine which player is "me" vs opponent in versus extractions
  let mySlot: 1 | 2 = 1
  if (hasVersus && raw) {
    if (raw._selected_player === 1 || raw._selected_player === 2) {
      mySlot = raw._selected_player
    } else if (raw.player_2?.score === score.score && raw.player_1?.score !== score.score) {
      mySlot = 2
    }
  }
  const myPlayer = hasVersus && raw ? (mySlot === 1 ? raw.player_1 : raw.player_2) : null
  const oppPlayer = hasVersus && raw ? (mySlot === 1 ? raw.player_2 : raw.player_1) : null
  const vsDiff =
    oppPlayer?.score != null ? score.score - oppPlayer.score : null
  const vsResult: 'win' | 'lose' | 'draw' | null =
    vsDiff == null ? null : vsDiff > 0 ? 'win' : vsDiff < 0 ? 'lose' : 'draw'

  const openEdit = () => {
    setEditForm(toEditForm(score))
    setShowEdit(true)
  }

  const saveEditForm = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!id || !editForm) return
    setBusy(true)
    setError('')
    try {
      const payload: Record<string, unknown> = {
        score: numOrNull(editForm.score),
        ex_score: numOrNull(editForm.ex_score),
        rank: strOrNull(editForm.rank),
        clear_lamp: strOrNull(editForm.clear_lamp),
        flare_rank: strOrNull(editForm.flare_rank),
        difficulty: strOrNull(editForm.difficulty) ?? score.difficulty,
        level: numOrNull(editForm.level),
        marvelous: numOrNull(editForm.marvelous),
        perfect: numOrNull(editForm.perfect),
        great: numOrNull(editForm.great),
        good: numOrNull(editForm.good),
        ok: numOrNull(editForm.ok),
        miss: numOrNull(editForm.miss),
        max_combo: numOrNull(editForm.max_combo),
        fast_count: numOrNull(editForm.fast_count),
        slow_count: numOrNull(editForm.slow_count),
      }
      const r = await patchScore(id, payload)
      setScore(r.score)
      setPageCache(cacheKey, r.score)
      setShowEdit(false)
    } catch (err: unknown) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  const onSelectPlayer = async (player: 1 | 2) => {
    if (!id) return
    setBusy(true)
    try {
      const r = await selectPlayer(id, player)
      setScore(r.score)
      setPageCache(cacheKey, r.score)
    } catch (e: unknown) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const onLink = async (chartId: string) => {
    if (!id) return
    setBusy(true)
    try {
      const r = await linkChart(id, chartId)
      setScore(r.score)
      setPageCache(cacheKey, r.score)
      setShowRelink(false)
    } catch (e: unknown) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const title = score.song_title || score.raw_title || '(曲名不明)'
  const displayLevel = score.level ?? score.chart_level ?? null
  const exRate = exRatePercent(score)
  const exRemaining =
    score.ex_score != null && score.chart_max_ex != null
      ? Math.max(0, score.chart_max_ex - score.ex_score)
      : null
  const fc = fcLabel(score.clear_lamp)
  const isFailed = score.clear_lamp?.toUpperCase() === 'FAILED'
  const showFlare = Boolean(score.flare_rank && !isFailed)
  const nextRank = nextRankTarget(score.score)
  const slices = judgeSlices(score, dark)
  const mRate = marvelousRatePercent(score)
  const pfcRate = pfcRatePercent(score)
  const stepExLoss = slices
    ? slices.reduce((sum, s) => sum + s.count * s.exLossPerNote, 0)
    : null
  const maxOk =
    score.chart_freeze != null || score.chart_shock != null
      ? (score.chart_freeze ?? 0) + (score.chart_shock ?? 0)
      : null
  const okPct =
    score.ok != null && maxOk != null && maxOk > 0
      ? Math.min(100, Math.round((score.ok / maxOk) * 1000) / 10)
      : null
  const okExLoss =
    score.ok != null && maxOk != null && maxOk > score.ok
      ? (maxOk - score.ok) * 3
      : null

  const comboTotal = score.chart_notes ?? null
  const comboPct =
    score.max_combo != null && comboTotal != null && comboTotal > 0
      ? Math.min(100, Math.round((score.max_combo / comboTotal) * 1000) / 10)
      : null
  const isFullCombo = Boolean(fc) || (score.miss === 0 && score.max_combo != null && score.max_combo > 0)

  const hasFastSlow = score.fast_count != null || score.slow_count != null
  const fastCount = score.fast_count ?? 0
  const slowCount = score.slow_count ?? 0
  const fsTotal = fastCount + slowCount
  const fastPct = fsTotal > 0 ? Math.round((fastCount / fsTotal) * 1000) / 10 : 50
  const slowPct = fsTotal > 0 ? Math.round((slowCount / fsTotal) * 1000) / 10 : 50

  const pb = score.pb ?? null

  return (
    <div className="score-detail">
      {/* Top Song & Chart Card (same visual language as ChartPage) */}
      <div className="chart-head">
        <JacketThumb songId={score.song_id ?? ''} hasJacket={score.song_id ? score.has_jacket : 0} size={52} placeholder />
        <div className="browse-card-body">
          <div className="browse-card-head">
            <h1 className="browse-card-title" title={title}>{title}</h1>
            <span className="browse-card-score-group">
              {score.rank && <span className="browse-card-rank">{score.rank}</span>}
              <span className="browse-card-score">{score.score.toLocaleString()}</span>
              {exRate != null && <span className="browse-card-ex muted">{exRate}%</span>}
            </span>
          </div>
          <div className="browse-card-badges">
            <DiffBadge style={score.play_style} difficulty={score.difficulty} level={displayLevel} />
            {score.category && <span className={`badge cat-${score.category.toLowerCase()}`}>{score.category}</span>}
            <span className="browse-card-status">
              {fc && <span className={`badge fc-badge fc-${fc.toLowerCase()}`}>{fc}</span>}
              {!fc && isFailed && <span className="badge sd-failed-badge">FAILED</span>}
              {!fc && score.clear_lamp?.toUpperCase() === 'LIFE4' && <span className="badge">LIFE4</span>}
              {showFlare && score.flare_rank && (
                <span className={`badge flare-badge ${flareBadgeClass(score.flare_rank)}`}>
                  {score.flare_rank}
                </span>
              )}
            </span>
          </div>
          <div className="browse-card-meta muted">
            {score.artist && <span>{score.artist}</span>}
            {score.chart_notes != null && <span>{score.chart_notes.toLocaleString()}ノーツ</span>}
            {score.bpm && <span>BPM {score.bpm}</span>}
            <span>{fmtDate(score.played_at)}</span>
          </div>
        </div>
      </div>

      {/* Quick Action Bar */}
      <div className="sd-actions">
        {score.chart_id && (
          <Link className="sd-chart-link" to={`/charts/${encodeURIComponent(score.chart_id)}`}>
            譜面詳細・遷移グラフ →
          </Link>
        )}
        <div className="sd-action-btns">
          <button
            type="button"
            className={showEdit ? 'primary' : ''}
            onClick={() => (showEdit ? setShowEdit(false) : openEdit())}
          >
            {showEdit ? '編集を閉じる' : '編集'}
          </button>
          {score.chart_id && !showRelink && (
            <button type="button" onClick={() => setShowRelink(true)}>
              曲・譜面を変更
            </button>
          )}
        </div>
      </div>

      {/* Needs Review Banner */}
      {score.needs_review === 1 && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <strong>⚠ 要確認</strong>
            <ReviewImage scoreId={score.id} hasImage={score.has_review_image} />
          </div>
          <ReviewReasonBadges reasons={score.review_reasons} reviewStatus={score.review_status} />
        </div>
      )}

      {/* Batch Edit Form (toggleable) */}
      {showEdit && editForm && (
        <form className="card sd-edit-form" onSubmit={saveEditForm}>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <h2>記録を編集</h2>
            <span className="muted" style={{ fontSize: 12 }}>保存すると検算が再実行されます</span>
          </div>
          <div className="sd-edit-grid">
            <label>
              スコア
              <input
                inputMode="numeric"
                value={editForm.score}
                onChange={(e) => setEditForm({ ...editForm, score: e.target.value })}
              />
            </label>
            <label>
              EXスコア
              <input
                inputMode="numeric"
                value={editForm.ex_score}
                onChange={(e) => setEditForm({ ...editForm, ex_score: e.target.value })}
              />
            </label>
            <label>
              ランク
              <input
                value={editForm.rank}
                onChange={(e) => setEditForm({ ...editForm, rank: e.target.value })}
              />
            </label>
            <label>
              クリアランプ
              <input
                value={editForm.clear_lamp}
                onChange={(e) => setEditForm({ ...editForm, clear_lamp: e.target.value })}
              />
            </label>
            <label>
              フレアランク
              <input
                value={editForm.flare_rank}
                onChange={(e) => setEditForm({ ...editForm, flare_rank: e.target.value })}
              />
            </label>
            <label>
              難易度
              <input
                value={editForm.difficulty}
                onChange={(e) => setEditForm({ ...editForm, difficulty: e.target.value })}
              />
            </label>
            <label>
              レベル
              <input
                inputMode="numeric"
                value={editForm.level}
                onChange={(e) => setEditForm({ ...editForm, level: e.target.value })}
              />
            </label>
            <label>
              MAX COMBO
              <input
                inputMode="numeric"
                value={editForm.max_combo}
                onChange={(e) => setEditForm({ ...editForm, max_combo: e.target.value })}
              />
            </label>
            <label>
              Marvelous
              <input
                inputMode="numeric"
                value={editForm.marvelous}
                onChange={(e) => setEditForm({ ...editForm, marvelous: e.target.value })}
              />
            </label>
            <label>
              Perfect
              <input
                inputMode="numeric"
                value={editForm.perfect}
                onChange={(e) => setEditForm({ ...editForm, perfect: e.target.value })}
              />
            </label>
            <label>
              Great
              <input
                inputMode="numeric"
                value={editForm.great}
                onChange={(e) => setEditForm({ ...editForm, great: e.target.value })}
              />
            </label>
            <label>
              Good
              <input
                inputMode="numeric"
                value={editForm.good}
                onChange={(e) => setEditForm({ ...editForm, good: e.target.value })}
              />
            </label>
            <label>
              O.K.
              <input
                inputMode="numeric"
                value={editForm.ok}
                onChange={(e) => setEditForm({ ...editForm, ok: e.target.value })}
              />
            </label>
            <label>
              Miss
              <input
                inputMode="numeric"
                value={editForm.miss}
                onChange={(e) => setEditForm({ ...editForm, miss: e.target.value })}
              />
            </label>
            <label>
              FAST
              <input
                inputMode="numeric"
                value={editForm.fast_count}
                onChange={(e) => setEditForm({ ...editForm, fast_count: e.target.value })}
              />
            </label>
            <label>
              SLOW
              <input
                inputMode="numeric"
                value={editForm.slow_count}
                onChange={(e) => setEditForm({ ...editForm, slow_count: e.target.value })}
              />
            </label>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? '保存中…' : '変更を保存'}
            </button>
            <button type="button" disabled={busy} onClick={() => setShowEdit(false)}>
              キャンセル
            </button>
          </div>
        </form>
      )}

      {/* Useful Highlights Grid */}
      <div className="sd-kpi-grid">
        {/* PB Comparison */}
        {pb && (
          <div className="sd-kpi">
            <div className="sd-kpi-label">自己ベスト比較</div>
            <div className="sd-kpi-value-row">
              {pb.is_current_pb && <span className="sd-pill sd-pill-best">自己ベスト</span>}
              {pb.is_pb_update && pb.prev_pb_diff != null && (
                <span className="sd-pill sd-pill-up">PB更新 +{pb.prev_pb_diff.toLocaleString()}</span>
              )}
              {pb.is_pb_update && pb.prev_pb == null && (
                <span className="sd-pill sd-pill-new">初プレイ</span>
              )}
              {!pb.is_current_pb && (
                <span className="sd-kpi-num sd-down">{pb.pb_diff.toLocaleString()}</span>
              )}
            </div>
            <div className="sd-kpi-sub muted">
              {pb.is_current_pb
                ? `全${pb.play_count}プレイ中 1位`
                : `PB ${pb.current_pb.toLocaleString()}（全${pb.play_count}プレイ）`}
            </div>
          </div>
        )}

        {/* EX Score & Remaining */}
        <div className="sd-kpi">
          <div className="sd-kpi-label">EXスコア</div>
          <div className="sd-kpi-value-row">
            <span className="sd-kpi-num">
              {score.ex_score != null ? score.ex_score.toLocaleString() : '—'}
            </span>
            {exRate != null && <span className="sd-kpi-accent">{exRate}%</span>}
          </div>
          <div className="sd-kpi-sub muted">
            {score.chart_max_ex != null && exRemaining != null
              ? `最大 ${score.chart_max_ex.toLocaleString()}（残 -${exRemaining.toLocaleString()}）`
              : score.chart_max_ex != null
                ? `最大 ${score.chart_max_ex.toLocaleString()}`
                : '最大EX情報なし'}
          </div>
        </div>

        {/* Next Rank Gap */}
        <div className="sd-kpi">
          <div className="sd-kpi-label">次のランクまで</div>
          {nextRank ? (
            <>
              <div className="sd-kpi-value-row">
                <span className="sd-kpi-rank">{nextRank.label}</span>
                <span className="sd-kpi-num">-{nextRank.gap.toLocaleString()}</span>
              </div>
              <div className="sd-kpi-sub muted">目標 {nextRank.threshold.toLocaleString()}</div>
            </>
          ) : (
            <>
              <div className="sd-kpi-value-row">
                <span className="sd-pill sd-pill-best">理論値達成</span>
              </div>
              <div className="sd-kpi-sub muted">1,000,000</div>
            </>
          )}
        </div>

        {/* Accuracy Summary */}
        {(mRate != null || pfcRate != null) && (
          <div className="sd-kpi">
            <div className="sd-kpi-label">判定精度</div>
            <div className="sd-kpi-value-row">
              {mRate != null && <span className="sd-kpi-num">M {mRate}%</span>}
              {pfcRate != null && <span className="sd-kpi-sub-strong">PFC {pfcRate}%</span>}
            </div>
            <div className="sd-kpi-sub muted">
              {stepExLoss != null
                ? `ステップEXロス -${stepExLoss.toLocaleString()}${okExLoss ? ` / フリーズ -${okExLoss}` : ''}`
                : '—'}
            </div>
          </div>
        )}
      </div>

      {/* Graphical Judgments, MAX COMBO, FAST/SLOW */}
      <div className="card">
        <h2>判定・コンボ詳細</h2>
        {slices ? (
          <>
            <JudgeBar score={score} />
            <div className="sd-judge-list">
              {slices.map((s) => {
                const loss = s.count * s.exLossPerNote
                return (
                  <div className="sd-judge-row" key={s.key}>
                    <span className="sd-judge-name">
                      <i
                        className="sd-judge-dot"
                        style={{
                          background: s.color,
                          boxShadow: s.border ? `inset 0 0 0 1px ${s.border}` : undefined,
                        }}
                      />
                      {s.label}
                    </span>
                    <div className="sd-judge-track">
                      {s.count > 0 && (
                        <div
                          className="sd-judge-fill"
                          style={{
                            width: `${s.pct}%`,
                            background: s.color,
                            boxShadow: s.border ? `inset 0 0 0 1px ${s.border}` : undefined,
                          }}
                        />
                      )}
                    </div>
                    <span className="sd-judge-count">{s.count.toLocaleString()}</span>
                    <span className="sd-judge-pct muted">{s.pct.toFixed(1)}%</span>
                    <span className="sd-judge-loss muted">{loss > 0 ? `-${loss}` : ''}</span>
                  </div>
                )
              })}
              {score.ok != null && (
                <div className="sd-judge-row sd-judge-row-ok">
                  <span className="sd-judge-name">
                    <i className="sd-judge-dot sd-ok-dot" />
                    O.K.
                  </span>
                  <div className="sd-judge-track">
                    {okPct != null && okPct > 0 && (
                      <div className="sd-judge-fill sd-ok-fill" style={{ width: `${okPct}%` }} />
                    )}
                  </div>
                  <span className="sd-judge-count">
                    {score.ok.toLocaleString()}
                    {maxOk != null && maxOk > 0 ? `/${maxOk}` : ''}
                  </span>
                  <span className="sd-judge-pct muted">{okPct != null ? `${okPct.toFixed(1)}%` : ''}</span>
                  <span className="sd-judge-loss muted">{okExLoss ? `-${okExLoss}` : ''}</span>
                </div>
              )}
            </div>
          </>
        ) : (
          <p className="muted">判定データがありません。</p>
        )}

        {/* MAX COMBO Progress Bar */}
        {score.max_combo != null && (
          <div className="sd-metric-section">
            <div className="sd-metric-head">
              <span className="sd-metric-title">
                MAX COMBO
                {isFullCombo && <span className="sd-pill sd-pill-up">FULL COMBO</span>}
              </span>
              <span className="sd-metric-val">
                <strong>{score.max_combo.toLocaleString()}</strong>
                {comboTotal != null && (
                  <span className="muted">
                    {' '}/ {comboTotal.toLocaleString()}
                    {comboPct != null ? ` (${comboPct}%)` : ''}
                  </span>
                )}
              </span>
            </div>
            {comboPct != null && (
              <div className="sd-combo-track" role="img" aria-label={`MAX COMBO ${comboPct}%`}>
                <div
                  className={`sd-combo-fill${isFullCombo ? ' is-fc' : ''}`}
                  style={{ width: `${comboPct}%` }}
                />
              </div>
            )}
          </div>
        )}

        {/* FAST / SLOW Balance Bar */}
        {hasFastSlow && (
          <div className="sd-metric-section">
            <div className="sd-metric-head">
              <span className="sd-fs-label sd-fast-text">
                FAST <strong>{fastCount.toLocaleString()}</strong>
                {fsTotal > 0 && <span className="muted"> ({fastPct}%)</span>}
              </span>
              <span className="sd-fs-label sd-slow-text">
                {fsTotal > 0 && <span className="muted">({slowPct}%) </span>}
                <strong>{slowCount.toLocaleString()}</strong> SLOW
              </span>
            </div>
            <div className="sd-fs-track" role="img" aria-label={`FAST ${fastCount}, SLOW ${slowCount}`}>
              {fsTotal > 0 ? (
                <>
                  <div className="sd-fs-fast" style={{ width: `${fastPct}%` }} />
                  <div className="sd-fs-slow" style={{ width: `${slowPct}%` }} />
                </>
              ) : (
                <div className="sd-fs-zero" />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Versus Summary & Player Switch */}
      {hasVersus && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <h2>バーサス結果</h2>
            {vsResult && (
              <span className={`sd-vs-badge sd-vs-${vsResult}`}>
                {vsResult === 'win' ? 'WIN' : vsResult === 'lose' ? 'LOSE' : 'DRAW'}
                {vsDiff != null && vsDiff !== 0
                  ? ` ${vsDiff > 0 ? '+' : ''}${vsDiff.toLocaleString()}`
                  : ''}
              </span>
            )}
          </div>
          <div className="sd-vs-grid">
            <div className="sd-vs-side">
              <span className="muted">{mySlot}P（自分）</span>
              <strong>{myPlayer?.dancer_name || '?'}</strong>
              <span className="sd-vs-score">{score.score.toLocaleString()}</span>
            </div>
            <div className="sd-vs-side">
              <span className="muted">{mySlot === 1 ? 2 : 1}P（相手）</span>
              <strong>{oppPlayer?.dancer_name || '?'}</strong>
              <span className="sd-vs-score">
                {oppPlayer?.score != null ? oppPlayer.score.toLocaleString() : '—'}
              </span>
            </div>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button
              type="button"
              className={mySlot === 1 ? 'primary' : ''}
              disabled={busy}
              onClick={() => onSelectPlayer(1)}
            >
              1Pを採用
            </button>
            <button
              type="button"
              className={mySlot === 2 ? 'primary' : ''}
              disabled={busy}
              onClick={() => onSelectPlayer(2)}
            >
              2Pを採用
            </button>
          </div>
        </div>
      )}

      {/* Relink Song/Chart Card */}
      {(!score.chart_id || showRelink) && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2>{score.chart_id ? '曲・譜面を変更する' : '曲を紐付ける'}</h2>
            {score.chart_id && (
              <button type="button" onClick={() => setShowRelink(false)}>閉じる</button>
            )}
          </div>
          {(score.song_charts ?? []).length > 0 && (
            <>
              <p className="muted">一致した曲の譜面から選択：</p>
              <div className="review-actions" style={{ marginBottom: 8 }}>
                {(score.song_charts ?? []).map((ch) => (
                  <button key={ch.chart_id} type="button" disabled={busy} onClick={() => onLink(ch.chart_id)}>
                    {diffLabel(ch.play_style, ch.difficulty, ch.level)}
                  </button>
                ))}
              </div>
            </>
          )}
          {(score.candidates ?? []).length > 0 && (
            <>
              <p className="muted">読み取り曲名に近い候補：</p>
              <div className="review-actions">
                {(score.candidates ?? []).map((cand) => (
                  <button key={cand.chart_id} type="button" disabled={busy} onClick={() => onLink(cand.chart_id)}>
                    {cand.title}（一致度 {Math.round(cand.score * 100)}%）でリンク
                  </button>
                ))}
              </div>
            </>
          )}
          <SongSearchPanel
            initialQuery={score.raw_title || score.song_title || ''}
            busy={busy}
            onSelectChart={(chartId) => void onLink(chartId)}
            onError={setError}
          />
        </div>
      )}

      {/* Delete Card */}
      <div className="card">
        <h2>記録の削除</h2>
        <p className="muted">曲として存在しない記録（誤読など）を消す場合に使います。元に戻せません。</p>
        <button
          type="button"
          className="danger"
          disabled={busy}
          onClick={async () => {
            if (!id) return
            if (!window.confirm('この記録を削除しますか？元に戻せません。')) return
            setBusy(true)
            try {
              await deleteScore(id)
              if (window.history.length > 1) navigate(-1)
              else navigate('/history')
            } catch (e: unknown) {
              setError(errMsg(e))
              setBusy(false)
            }
          }}
        >
          この記録を削除
        </button>
      </div>
    </div>
  )
}
