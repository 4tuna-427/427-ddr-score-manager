import { useState } from 'react'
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
import { LEVEL_OPTIONS, difficultiesForStyle, withCurrentOption } from '../lib/ddrOptions'
import { DiffBadge, diffLabel } from './DiffBadge'
import { fmtDate } from './ScoreList'
import { ReviewImage } from './ReviewImage'
import { ReviewReasonBadges } from './ReviewReasonBadges'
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
  onReload: () => Promise<void>
  onError: (msg: string) => void
}

export function ReviewCard({ score, onReload, onError }: ReviewCardProps) {
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<'none' | 'search' | 'custom' | 'edit'>('none')

  // Custom song registration state
  const initialCustomStyle: 'SP' | 'DP' = score.play_style === 'DP' ? 'DP' : 'SP'
  const [customTitle, setCustomTitle] = useState(score.raw_title || '')
  const [customArtist, setCustomArtist] = useState('')
  const [customStyle, setCustomStyle] = useState<'SP' | 'DP'>(initialCustomStyle)
  const [customDiff, setCustomDiff] = useState<string>(
    difficultiesForStyle(initialCustomStyle).includes(score.difficulty) ? score.difficulty : 'EXPERT',
  )
  const [customLevel, setCustomLevel] = useState(score.level != null ? String(score.level) : '')

  // Inline manual edit state
  const [editForm, setEditForm] = useState(() => ({
    score: score.score != null ? String(score.score) : '',
    ex_score: score.ex_score != null ? String(score.ex_score) : '',
    marvelous: score.marvelous != null ? String(score.marvelous) : '',
    perfect: score.perfect != null ? String(score.perfect) : '',
    great: score.great != null ? String(score.great) : '',
    good: score.good != null ? String(score.good) : '',
    ok: score.ok != null ? String(score.ok) : '',
    miss: score.miss != null ? String(score.miss) : '',
    level: score.level != null ? String(score.level) : '',
    difficulty: score.difficulty || '',
  }))

  let rawExt: { player_1?: { dancer_name?: string | null }; player_2?: { dancer_name?: string | null } } | null = null
  try {
    rawExt = score.raw_extraction ? JSON.parse(score.raw_extraction) : null
  } catch { /* ignore */ }

  const reasons = score.review_reasons ?? []
  const exMismatch = reasons.find((r) => r.code === 'ex_mismatch')
  const calcEx = typeof exMismatch?.detail?.calc_ex === 'number' ? exMismatch.detail.calc_ex : null
  const levelMismatch = reasons.find((r) => r.code === 'level_mismatch')
  const masterLevel = typeof levelMismatch?.detail?.master_level === 'number' ? levelMismatch.detail.master_level : null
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

  const runAction = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    onError('')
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
    window.open(buildMasterIssueUrl(score), '_blank', 'noopener,noreferrer')
    if (!isWaiting) {
      void runAction(() => patchScore(score.id, { review_status: 'waiting_master' }))
    }
  }

  const submitCustomSong = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!customTitle.trim()) return
    const lvNum = customLevel.trim() === '' ? null : parseInt(customLevel, 10)
    await runAction(() =>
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

  const submitManualEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s))
    const payload: Record<string, unknown> = {
      score: Number(editForm.score) || 0,
      ex_score: numOrNull(editForm.ex_score),
      marvelous: numOrNull(editForm.marvelous),
      perfect: numOrNull(editForm.perfect),
      great: numOrNull(editForm.great),
      good: numOrNull(editForm.good),
      ok: numOrNull(editForm.ok),
      miss: numOrNull(editForm.miss),
      level: numOrNull(editForm.level),
      difficulty: editForm.difficulty.trim() || score.difficulty,
    }
    await runAction(async () => {
      await patchScore(score.id, payload)
      setPanel('none')
    })
  }

  const onDelete = async () => {
    const label = score.raw_title || score.song_title || '(曲名不明)'
    if (!window.confirm(`「${label}」の記録を削除しますか？元に戻せません。`)) return
    await runAction(() => deleteScore(score.id))
  }

  return (
    <article className="card review-card">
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
        </div>
        <div className="review-card-right">
          <div className="review-card-score">{score.score.toLocaleString()}</div>
          {score.ex_score != null && <div className="muted">EX {score.ex_score.toLocaleString()}</div>}
          <ReviewImage scoreId={score.id} hasImage={score.has_review_image} />
        </div>
      </div>

      <ReviewReasonBadges reasons={reasons} reviewStatus={score.review_status} />

      <div className="review-quick-bar">
        {calcEx != null && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => runAction(() => patchScore(score.id, { ex_score: calcEx }))}
          >
            計算値 ({calcEx.toLocaleString()}) でEX修正
          </button>
        )}

        {masterLevel != null && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => runAction(() => patchScore(score.id, { level: masterLevel }))}
          >
            マスタLv (Lv{masterLevel}) に合わせる
          </button>
        )}

        {isPlayerUnresolved && rawExt?.player_1 && rawExt?.player_2 && (
          <>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => runAction(() => selectPlayer(score.id, 1))}
            >
              1Pを採用 ({rawExt.player_1.dancer_name || '1P'})
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => runAction(() => selectPlayer(score.id, 2))}
            >
              2Pを採用 ({rawExt.player_2.dancer_name || '2P'})
            </button>
          </>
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
                  onClick={() => runAction(() => linkChart(score.id, ch.chart_id))}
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
            onClick={() => runAction(() => linkChart(score.id, cand.chart_id))}
          >
            候補: {cand.title}（{Math.round(cand.score * 100)}%）
          </button>
        ))}

        <button
          type="button"
          disabled={busy}
          onClick={() => setPanel((p) => (p === 'search' ? 'none' : 'search'))}
        >
          {panel === 'search' ? '検索を閉じる' : score.chart_id ? '別の曲・譜面に変更' : '曲名で検索して紐付け'}
        </button>

        {(isUnlinkedSong || isDiffMismatch) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => setPanel((p) => (p === 'custom' ? 'none' : 'custom'))}
          >
            {panel === 'custom' ? '仮登録を閉じる' : '仮の楽曲を登録'}
          </button>
        )}

        {masterRelated && (
          <>
            {impliedNotes != null && (
              <button
                type="button"
                disabled={busy}
                onClick={() => runAction(() => correctMasterNotes(score.id))}
              >
                マスタ notes を {impliedNotes} に修正
              </button>
            )}
            <button type="button" disabled={busy} onClick={openMasterIssue}>
              マスタ修正を報告 (GitHub)
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                runAction(() =>
                  patchScore(score.id, { review_status: isWaiting ? null : 'waiting_master' }),
                )
              }
            >
              {isWaiting ? '更新待ちを解除' : 'マスタ更新待ちにする'}
            </button>
          </>
        )}

        {score.chart_id && (
          <button
            type="button"
            disabled={busy}
            onClick={() => runAction(() => resolveReview(score.id))}
          >
            このまま確定
          </button>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={() => setPanel((p) => (p === 'edit' ? 'none' : 'edit'))}
        >
          {panel === 'edit' ? '修正フォームを閉じる' : '数値を手動修正'}
        </button>
      </div>

      {panel === 'search' && (
        <div className="review-panel">
          <SongSearchPanel
            initialQuery={score.raw_title || score.song_title || ''}
            busy={busy}
            onError={onError}
            emptyMessage="該当する曲が見つかりません。「仮の楽曲を登録」または「マスタ更新待ち」を使えます。"
            onSelectChart={(chartId) =>
              void runAction(async () => {
                await linkChart(score.id, chartId)
                setPanel('none')
              })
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
        <form className="review-panel" onSubmit={submitManualEdit}>
          <div className="review-edit-grid">
            <label>
              スコア
              <input
                inputMode="numeric"
                value={editForm.score}
                onChange={(e) => setEditForm((f) => ({ ...f, score: e.target.value }))}
              />
            </label>
            <label>
              EXスコア
              <input
                inputMode="numeric"
                value={editForm.ex_score}
                onChange={(e) => setEditForm((f) => ({ ...f, ex_score: e.target.value }))}
              />
            </label>
            <label>
              レベル
              <select
                value={editForm.level}
                onChange={(e) => setEditForm((f) => ({ ...f, level: e.target.value }))}
              >
                <option value="">未設定</option>
                {withCurrentOption(LEVEL_OPTIONS.map(String), editForm.level).map((lv) => (
                  <option key={lv} value={lv}>Lv.{lv}</option>
                ))}
              </select>
            </label>
            <label>
              難易度
              <select
                value={editForm.difficulty}
                onChange={(e) => setEditForm((f) => ({ ...f, difficulty: e.target.value }))}
              >
                {withCurrentOption(difficultiesForStyle(score.play_style), editForm.difficulty).map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </label>
            <label>
              Marvelous
              <input
                inputMode="numeric"
                value={editForm.marvelous}
                onChange={(e) => setEditForm((f) => ({ ...f, marvelous: e.target.value }))}
              />
            </label>
            <label>
              Perfect
              <input
                inputMode="numeric"
                value={editForm.perfect}
                onChange={(e) => setEditForm((f) => ({ ...f, perfect: e.target.value }))}
              />
            </label>
            <label>
              Great
              <input
                inputMode="numeric"
                value={editForm.great}
                onChange={(e) => setEditForm((f) => ({ ...f, great: e.target.value }))}
              />
            </label>
            <label>
              Good
              <input
                inputMode="numeric"
                value={editForm.good}
                onChange={(e) => setEditForm((f) => ({ ...f, good: e.target.value }))}
              />
            </label>
            <label>
              O.K.
              <input
                inputMode="numeric"
                value={editForm.ok}
                onChange={(e) => setEditForm((f) => ({ ...f, ok: e.target.value }))}
              />
            </label>
            <label>
              Miss
              <input
                inputMode="numeric"
                value={editForm.miss}
                onChange={(e) => setEditForm((f) => ({ ...f, miss: e.target.value }))}
              />
            </label>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button type="submit" className="primary" disabled={busy}>保存して再検算</button>
            <button type="button" onClick={() => setPanel('none')}>キャンセル</button>
          </div>
        </form>
      )}

      <div className="review-card-foot">
        <Link to={`/scores/${score.id}`} className="muted">すべての項目を編集 →</Link>
        <button type="button" className="danger-link" disabled={busy} onClick={onDelete}>
          削除
        </button>
      </div>
    </article>
  )
}
