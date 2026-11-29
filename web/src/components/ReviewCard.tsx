import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  correctMasterNotes,
  createCustomSong,
  deleteScore,
  linkChart,
  patchScore,
  resolveReview,
  selectPlayer,
  type Score,
} from '../lib/api'
import { fcLabel, flareBadgeClass } from '../lib/badges'
import { LEVEL_OPTIONS, difficultiesForStyle, withCurrentOption } from '../lib/ddrOptions'
import { DiffBadge, diffLabel } from './DiffBadge'
import { fmtDate } from './ScoreList'
import { ReviewImage } from './ReviewImage'
import { ReviewReasonBadges } from './ReviewReasonBadges'
import { ScoreEditForm } from './ScoreEditForm'
import { SongSearchPanel } from './SongSearchPanel'

const MASTER_REPO_URL = 'https://github.com/4tuna-427/ddr-song-data'

function isMasterRelated(score: Score): boolean {
  return (score.review_reasons ?? []).some((r) => {
    if (
      r.code === 'unlinked_song' ||
      r.code === 'difficulty_mismatch' ||
      r.code === 'level_mismatch' ||
      r.code === 'judge_sum_mismatch' ||
      r.code === 'ok_exceeds_max' ||
      r.code === 'max_combo_exceeds_notes'
    ) {
      return true
    }
    if (r.code === 'ex_invalid' && r.detail?.reason === 'exceeds_max_ex') {
      return true
    }
    return false
  })
}

function buildMasterIssueUrl(score: Score): string {
  const titleName = score.song_title || score.raw_title || '(曲名不明)'
  const issueTitle = `[マスタ修正] ${titleName} (${score.play_style} ${score.difficulty})`

  const reasonsLines = (score.review_reasons ?? []).map((r) => {
    const detail = r.detail ? ` (${JSON.stringify(r.detail)})` : ''
    return `- \`${r.code}\`${detail}`
  })

  const lines = [
    '## マスタ修正依頼',
    '',
    'スコア登録時の検算でマスタデータとの不一致が発生しました。',
    '',
    '### 楽曲・譜面情報',
    `- 曲名 (マスタ): ${score.song_title ?? '未紐付け'}`,
    `- 曲名 (読取): ${score.raw_title ?? '—'}`,
    `- song_id: \`${score.song_id ?? 'null'}\``,
    `- chart_id: \`${score.chart_id ?? 'null'}\``,
    `- スタイル / 難易度: ${score.play_style} ${score.difficulty}`,
    `- レベル (読取 vs マスタ): Lv${score.level ?? '?'} vs Lv${score.chart_level ?? '?'}`,
    '',
    '### 要確認理由',
    ...(reasonsLines.length > 0 ? reasonsLines : ['- (なし)']),
    '',
    '### 参考スコア・判定内訳',
    `- Score: ${score.score.toLocaleString()} / EX: ${score.ex_score ?? '—'} (マスタ max_ex: ${score.chart_max_ex ?? '—'})`,
    `- Marvelous: ${score.marvelous ?? '—'} / Perfect: ${score.perfect ?? '—'} / Great: ${score.great ?? '—'} / Good: ${score.good ?? '—'} / O.K.: ${score.ok ?? '—'} / Miss: ${score.miss ?? '—'}`,
    `- Max Combo: ${score.max_combo ?? '—'} (マスタ notes: ${score.chart_notes ?? '—'}, freeze: ${score.chart_freeze ?? '—'}, shock: ${score.chart_shock ?? '—'})`,
  ]

  const params = new URLSearchParams({
    title: issueTitle,
    body: lines.join('\n'),
  })
  return `${MASTER_REPO_URL}/issues/new?${params.toString()}`
}

export interface ReviewCardProps {
  score: Score
  removing?: boolean
  onUpdated: (score: Score) => void
  onDeleted: (scoreId: string) => void
  onReload: () => Promise<void>
  onError: (msg: string) => void
}

export function ReviewCard({
  score,
  removing = false,
  onUpdated,
  onDeleted,
  onReload,
  onError,
}: ReviewCardProps) {
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<'none' | 'search' | 'custom' | 'edit'>('none')
  const moreRef = useRef<HTMLDetailsElement>(null)

  // Custom song registration state
  const initialCustomStyle: 'SP' | 'DP' = score.play_style === 'DP' ? 'DP' : 'SP'
  const [customTitle, setCustomTitle] = useState(score.raw_title || '')
  const [customArtist, setCustomArtist] = useState('')
  const [customStyle, setCustomStyle] = useState<'SP' | 'DP'>(initialCustomStyle)
  const [customDiff, setCustomDiff] = useState<string>(
    difficultiesForStyle(initialCustomStyle).includes(score.difficulty) ? score.difficulty : 'EXPERT',
  )
  const [customLevel, setCustomLevel] = useState(score.level != null ? String(score.level) : '')

  let rawExt: { player_1?: { dancer_name?: string | null }; player_2?: { dancer_name?: string | null } } | null = null
  try {
    rawExt = score.raw_extraction ? JSON.parse(score.raw_extraction) : null
  } catch { /* ignore */ }

  const reasons = score.review_reasons ?? []
  const exMismatch = reasons.find((r) => r.code === 'ex_mismatch')
  const exMissing = reasons.find((r) => r.code === 'ex_invalid' && r.detail?.reason === 'missing_or_zero')
  const computedExFromJudges =
    score.marvelous != null && score.perfect != null && score.great != null && score.ok != null
      ? (score.marvelous + score.ok) * 3 + score.perfect * 2 + score.great
      : null
  const calcEx =
    typeof exMismatch?.detail?.calc_ex === 'number'
      ? exMismatch.detail.calc_ex
      : exMissing && computedExFromJudges != null && computedExFromJudges > 0
        ? computedExFromJudges
        : null
  const calcExLabel = exMismatch ? 'でEX修正' : 'でEX入力'

  const levelMismatch = reasons.find((r) => r.code === 'level_mismatch')
  const masterLevel = typeof levelMismatch?.detail?.master_level === 'number' ? levelMismatch.detail.master_level : null

  const lampMismatch = reasons.find((r) => r.code === 'lamp_mismatch')
  const lampReason = typeof lampMismatch?.detail?.reason === 'string' ? lampMismatch.detail.reason : null
  const derivedLamp = typeof lampMismatch?.detail?.derived_lamp === 'string' ? lampMismatch.detail.derived_lamp : null
  const quickLampFix: { lamp: string; label: string } | null =
    (lampReason === 'kind_mismatch' || lampReason === 'fc_not_read') && derivedLamp
      ? { lamp: derivedLamp, label: `判定に合わせて ${derivedLamp} に修正` }
      : lampReason === 'not_fc'
        ? { lamp: 'CLEAR', label: 'Missありのため CLEAR に修正' }
        : null

  const judgeMismatch = reasons.find((r) => r.code === 'judge_sum_mismatch')
  const impliedNotes =
    score.ex_check === 'match' && typeof judgeMismatch?.detail?.implied_notes === 'number'
      ? judgeMismatch.detail.implied_notes
      : null
  const isUnlinkedSong = reasons.some((r) => r.code === 'unlinked_song')
  const isDiffMismatch = reasons.some((r) => r.code === 'difficulty_mismatch')
  const isPlayerUnresolved = reasons.some((r) => r.code === 'player_unresolved')
  const isWaiting = score.review_status === 'waiting_master'
  const masterRelated = isMasterRelated(score)

  const closeMore = () => {
    if (moreRef.current) moreRef.current.open = false
  }

  const runScoreUpdate = async (fn: () => Promise<{ score: Score }>, closePanel = false) => {
    setBusy(true)
    onError('')
    closeMore()
    try {
      const r = await fn()
      if (closePanel) setPanel('none')
      onUpdated(r.score)
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const runReloadAction = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    onError('')
    closeMore()
    try {
      await fn()
      await onReload()
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const openMasterIssue = () => {
    closeMore()
    window.open(buildMasterIssueUrl(score), '_blank', 'noopener,noreferrer')
    if (!isWaiting) {
      void runScoreUpdate(() => patchScore(score.id, { review_status: 'waiting_master' }))
    }
  }

  const submitCustomSong = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!customTitle.trim()) return
    const lvNum = customLevel.trim() === '' ? null : parseInt(customLevel, 10)
    await runReloadAction(() =>
      createCustomSong({
        title: customTitle.trim(),
        artist: customArtist.trim() || undefined,
        play_style: customStyle,
        difficulty: customDiff,
        level: lvNum != null && Number.isFinite(lvNum) ? lvNum : null,
        score_id: score.id,
      }),
    )
  }

  const onDelete = async () => {
    closeMore()
    const label = score.raw_title || score.song_title || '(曲名不明)'
    if (!window.confirm(`「${label}」の記録を削除しますか？元に戻せません。`)) return
    setBusy(true)
    onError('')
    try {
      await deleteScore(score.id)
      onDeleted(score.id)
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const hasPrimaryFixes =
    calcEx != null ||
    masterLevel != null ||
    quickLampFix != null ||
    Boolean(isPlayerUnresolved && rawExt?.player_1 && rawExt?.player_2) ||
    Boolean(isDiffMismatch && (score.song_charts ?? []).length > 0) ||
    (score.candidates ?? []).length > 0 ||
    impliedNotes != null

  const fc = fcLabel(score.clear_lamp)
  const isFailed = score.clear_lamp?.toUpperCase() === 'FAILED'
  const showFlare = Boolean(score.flare_rank && !isFailed)
  const maxAllowedCombo =
    score.chart_notes != null ? score.chart_notes + (score.chart_shock ?? 0) : null
  const hasSummaryChips = Boolean(score.rank || score.clear_lamp || showFlare || score.max_combo != null)

  return (
    <article className={`card review-card ${removing ? 'review-card-removing' : ''}`}>
      <div className="review-card-head">
        <div className="review-card-title-block">
          <Link to={`/scores/${score.id}`} className="review-card-title">
            {score.song_title || score.raw_title || '(曲名不明)'}
          </Link>
          {score.raw_title && score.song_title && score.raw_title !== score.song_title && (
            <div className="muted">読取曲名: {score.raw_title}</div>
          )}
          <div className="review-card-meta">
            <DiffBadge style={score.play_style} difficulty={score.difficulty} level={score.level} />
            <span className="muted">{fmtDate(score.played_at)}</span>
          </div>
          {hasSummaryChips && (
            <div className="review-summary-chips">
              {score.rank && <span className="review-chip">{score.rank}</span>}
              {score.clear_lamp && (
                <span
                  className={
                    fc
                      ? `fc-badge fc-${fc.toLowerCase()}`
                      : isFailed
                        ? 'review-chip review-chip-failed'
                        : 'review-chip'
                  }
                >
                  {fc ?? score.clear_lamp}
                </span>
              )}
              {showFlare && score.flare_rank && (
                <span className={`flare-badge ${flareBadgeClass(score.flare_rank)}`}>
                  FLARE {score.flare_rank}
                </span>
              )}
              {score.max_combo != null && (
                <span className="review-chip">
                  COMBO {score.max_combo.toLocaleString()}
                  {maxAllowedCombo != null ? ` / ${maxAllowedCombo.toLocaleString()}` : ''}
                </span>
              )}
            </div>
          )}
        </div>
        <div className="review-card-right">
          <div className="review-card-score">{score.score.toLocaleString()}</div>
          {score.ex_score != null && <div className="muted">EX {score.ex_score.toLocaleString()}</div>}
          {panel !== 'edit' && <ReviewImage scoreId={score.id} hasImage={score.has_review_image} />}
        </div>
      </div>

      <ReviewReasonBadges reasons={reasons} reviewStatus={score.review_status} />

      {/* Tier 1: Recommended one-tap fixes */}
      {hasPrimaryFixes && (
        <div className="review-primary-actions">
          <span className="review-actions-label">おすすめ修正</span>
          <div className="review-actions-row">
            {calcEx != null && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => runScoreUpdate(() => patchScore(score.id, { ex_score: calcEx }))}
              >
                計算値 ({calcEx.toLocaleString()}) {calcExLabel}
              </button>
            )}

            {masterLevel != null && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => runScoreUpdate(() => patchScore(score.id, { level: masterLevel }))}
              >
                マスタLv (Lv{masterLevel}) に合わせる
              </button>
            )}

            {quickLampFix && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => runScoreUpdate(() => patchScore(score.id, { clear_lamp: quickLampFix.lamp }))}
              >
                {quickLampFix.label}
              </button>
            )}

            {isPlayerUnresolved && rawExt?.player_1 && rawExt?.player_2 && (
              <>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => runScoreUpdate(() => selectPlayer(score.id, 1))}
                >
                  1Pを採用 ({rawExt.player_1.dancer_name || '1P'})
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => runScoreUpdate(() => selectPlayer(score.id, 2))}
                >
                  2Pを採用 ({rawExt.player_2.dancer_name || '2P'})
                </button>
              </>
            )}

            {impliedNotes != null && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => runReloadAction(() => correctMasterNotes(score.id))}
              >
                マスタ notes を {impliedNotes} に修正
              </button>
            )}

            {isDiffMismatch && (score.song_charts ?? []).length > 0 && (
              <div className="review-subblock">
                <span className="muted">一致した曲の譜面から選択：</span>
                <div className="review-actions">
                  {(score.song_charts ?? []).map((ch) => (
                    <button
                      key={ch.chart_id}
                      type="button"
                      disabled={busy}
                      onClick={() => runScoreUpdate(() => linkChart(score.id, ch.chart_id))}
                    >
                      {diffLabel(ch.play_style, ch.difficulty, ch.level)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(score.candidates ?? []).map((cand) => (
              <button
                key={cand.chart_id}
                type="button"
                disabled={busy}
                onClick={() => runScoreUpdate(() => linkChart(score.id, cand.chart_id))}
              >
                候補: {cand.title}（{Math.round(cand.score * 100)}%）
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Tier 2: Standard actions + Tier 3: Overflow menu */}
      <div className="review-secondary-bar">
        <div className="review-secondary-actions">
          <button
            type="button"
            className={panel === 'edit' ? 'active-toggle' : ''}
            disabled={busy}
            onClick={() => setPanel((p) => (p === 'edit' ? 'none' : 'edit'))}
          >
            {panel === 'edit' ? '手動修正を閉じる' : '手動修正'}
          </button>

          <button
            type="button"
            className={panel === 'search' ? 'active-toggle' : ''}
            disabled={busy}
            onClick={() => setPanel((p) => (p === 'search' ? 'none' : 'search'))}
          >
            {panel === 'search' ? '検索を閉じる' : score.chart_id ? '別の曲・譜面に変更' : '曲名で検索'}
          </button>

          {(isUnlinkedSong || isDiffMismatch) && (
            <button
              type="button"
              className={panel === 'custom' ? 'active-toggle' : ''}
              disabled={busy}
              onClick={() => setPanel((p) => (p === 'custom' ? 'none' : 'custom'))}
            >
              {panel === 'custom' ? '仮登録を閉じる' : '仮の楽曲を登録'}
            </button>
          )}
        </div>

        <details ref={moreRef} className="review-more-menu">
          <summary>その他 ▾</summary>
          <div className="review-more-popover">
            <Link to={`/scores/${score.id}`} className="review-more-item" onClick={closeMore}>
              詳細画面を開く →
            </Link>
            {score.chart_id && (
              <button
                type="button"
                className="review-more-item"
                disabled={busy}
                onClick={() => runScoreUpdate(() => resolveReview(score.id))}
              >
                このまま確定
              </button>
            )}
            {masterRelated && (
              <>
                <button type="button" className="review-more-item" disabled={busy} onClick={openMasterIssue}>
                  マスタ修正を報告 (GitHub)
                </button>
                <button
                  type="button"
                  className="review-more-item"
                  disabled={busy}
                  onClick={() =>
                    runScoreUpdate(() =>
                      patchScore(score.id, { review_status: isWaiting ? null : 'waiting_master' }),
                    )
                  }
                >
                  {isWaiting ? 'マスタ更新待ちを解除' : 'マスタ更新待ちにする'}
                </button>
              </>
            )}
            <button
              type="button"
              className="review-more-item review-more-danger"
              disabled={busy}
              onClick={onDelete}
            >
              この記録を削除
            </button>
          </div>
        </details>
      </div>

      {panel === 'search' && (
        <div className="review-panel">
          <SongSearchPanel
            initialQuery={score.raw_title || score.song_title || ''}
            busy={busy}
            onError={onError}
            emptyMessage="該当する曲が見つかりません。「仮の楽曲を登録」または「マスタ更新待ち」を使えます。"
            onSelectChart={(chartId) =>
              void runScoreUpdate(() => linkChart(score.id, chartId), true)
            }
            footer={
              <div style={{ marginTop: 8 }}>
                <button type="button" onClick={() => setPanel('custom')}>
                  見つからない場合は「仮の楽曲を登録」
                </button>
              </div>
            }
          />
        </div>
      )}

      {panel === 'custom' && (
        <form className="review-panel form" onSubmit={submitCustomSong}>
          <p className="muted">マスタ未収録の新曲などを仮登録して、この記録と紐付けます。</p>
          <label>
            曲名（必須）
            <input value={customTitle} onChange={(e) => setCustomTitle(e.target.value)} required />
          </label>
          <label>
            アーティスト（任意）
            <input value={customArtist} onChange={(e) => setCustomArtist(e.target.value)} />
          </label>
          <div className="review-edit-grid">
            <div className="review-edit-field">
              <span>プレイスタイル</span>
              <div className="segmented" role="group" aria-label="プレイスタイル">
                {(['SP', 'DP'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={customStyle === s ? 'active' : ''}
                    aria-pressed={customStyle === s}
                    onClick={() => {
                      setCustomStyle(s)
                      if (s === 'DP' && customDiff === 'BEGINNER') setCustomDiff('BASIC')
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <label>
              難易度
              <select value={customDiff} onChange={(e) => setCustomDiff(e.target.value)}>
                {difficultiesForStyle(customStyle).map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
            <label>
              レベル
              <select value={customLevel} onChange={(e) => setCustomLevel(e.target.value)}>
                <option value="">未設定</option>
                {withCurrentOption(LEVEL_OPTIONS.map(String), customLevel).map((lv) => (
                  <option key={lv} value={lv}>Lv.{lv}</option>
                ))}
              </select>
            </label>
          </div>
          <button type="submit" className="primary" disabled={busy}>登録してリンク</button>
        </form>
      )}

      {panel === 'edit' && (
        <div className="review-panel">
          <ScoreEditForm
            score={score}
            busy={busy}
            showInlineImage
            submitLabel="保存して再検算"
            onSubmit={(payload) => runScoreUpdate(() => patchScore(score.id, payload), true)}
            onCancel={() => setPanel('none')}
          />
        </div>
      )}
    </article>
  )
}
