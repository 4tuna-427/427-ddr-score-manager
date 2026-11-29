import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQueue } from '../lib/queue'
import { ResultCard } from '../components/ResultCard'
import { DiffBadge } from '../components/DiffBadge'
import {
  getApiToken,
  getLatestDaySummary,
  getRecommendations,
  type DailyReco,
  type LatestDaySummary,
  type Recommendations,
} from '../lib/api'
import { fcLabel, flareBadgeClass, highlightFlareRank } from '../lib/badges'
import { useDataVersion } from '../lib/dataCache'
import { exRatePercent } from '../lib/stats'

function gapText(kind: 'aaa' | 'lamp' | null, gap: number | null, nextLamp: string | null): string {
  if (gap == null) return ''
  if (kind === 'aaa') return `AAAまであと${gap.toLocaleString()}`
  return `あと${gap}件で${nextLamp ?? ''}`
}

function dailyReasonText(d: DailyReco): string {
  if (d.reason === 'close_call') return gapText(d.kind, d.gap, d.next_lamp)
  if (d.reason === 'unplayed') return '未プレイ'
  return d.stale_days != null ? `${d.stale_days}日ぶり` : '久しぶり'
}

function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true
  return /\.(png|jpe?g|webp|gif|bmp|heic|heif|avif)$/i.test(file.name)
}

export function HomePage() {
  const { lastResults, lastSkips, enqueue, clearResults } = useQueue()
  const dataVersion = useDataVersion()
  const [params] = useSearchParams()
  const shared = params.get('shared') === '1'
  const [summary, setSummary] = useState<LatestDaySummary | null>(null)
  const [reco, setReco] = useState<Recommendations | null>(null)
  const [recoStyle, setRecoStyle] = useState<'SP' | 'DP'>(() => {
    try {
      return localStorage.getItem('ddr.recoStyle') === 'DP' ? 'DP' : 'SP'
    } catch {
      return 'SP'
    }
  })
  const [dragging, setDragging] = useState(false)
  const dragDepthRef = useRef(0)

  useEffect(() => {
    if (!getApiToken()) {
      setSummary(null)
      setReco(null)
      return
    }
    getLatestDaySummary().then(setSummary).catch(() => setSummary(null))
  }, [dataVersion])

  useEffect(() => {
    if (!getApiToken()) {
      setReco(null)
      return
    }
    getRecommendations(recoStyle).then(setReco).catch(() => setReco(null))
  }, [dataVersion, recoStyle])

  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files')

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepthRef.current += 1
      setDragging(true)
    }

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }

    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
      if (dragDepthRef.current === 0) setDragging(false)
    }

    const onDrop = async (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepthRef.current = 0
      setDragging(false)
      const files = Array.from(e.dataTransfer?.files ?? []).filter(isImageFile)
      for (const f of files) {
        await enqueue(f, f.name, 'upload')
      }
    }

    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [enqueue])

  return (
    <div className="home-page">
      <h1>DDR Score Manager</h1>
      {shared && <p className="notice">共有された画像を受け付けました。送信キューに入っています。</p>}
      {!getApiToken() && (
        <p className="warn">APIトークンが未設定です。先に「設定」画面でトークンを保存してください。</p>
      )}

      {lastSkips.length > 0 && (
        <div className="card">
          <p>詳細リザルトではない画像 {lastSkips.length} 件をスキップしました（登録していません）。</p>
          <p className="muted">{lastSkips.join('、')}</p>
          <button type="button" onClick={clearResults}>閉じる</button>
        </div>
      )}

      {lastResults.length > 0 && (
        <div>
          <h2>登録結果</h2>
          <div className="cap-list-lg">
            {lastResults.map((r) => (
              <ResultCard key={r.score.id} result={r} />
            ))}
          </div>
          <button type="button" onClick={clearResults}>結果カードを閉じる</button>
        </div>
      )}

      {reco && (
        <div className="card">
          <div className="reco-head">
            <h2>おすすめ</h2>
            <div className="segmented reco-seg" role="group" aria-label="スタイル">
              {(['SP', 'DP'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={recoStyle === s ? 'active' : ''}
                  aria-pressed={recoStyle === s}
                  onClick={() => {
                    setRecoStyle(s)
                    try {
                      localStorage.setItem('ddr.recoStyle', s)
                    } catch {
                      // storage unavailable: the toggle still works for this session
                    }
                  }}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
          {reco.style === recoStyle && reco.daily.length === 0 && reco.close_calls.length === 0 && reco.flare_candidates.length === 0 && reco.threshold_candidates.length === 0 && (
            <p className="muted">この条件のおすすめはまだありません。</p>
          )}
          {reco.style === recoStyle && reco.daily.length > 0 && (
            <>
              <h3 className="reco-sub">今日のおすすめ</h3>
              <ul className="update-list">
                {reco.daily.map((d) => (
                  <li key={d.chart_id}>
                    <Link to={`/charts/${encodeURIComponent(d.chart_id)}`} className="update-row">
                      <DiffBadge style={d.play_style} difficulty={d.difficulty} level={d.level} />
                      <span className="update-title">{d.title}</span>
                      <span className="muted reco-reason">{dailyReasonText(d)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          {reco.style === recoStyle && reco.close_calls.length > 0 && (
            <>
              <h3 className="reco-sub">あと少しで格上げ</h3>
              <ul className="update-list">
                {reco.close_calls.map((cc) => (
                  <li key={cc.chart_id}>
                    <Link to={`/charts/${encodeURIComponent(cc.chart_id)}`} className="update-row">
                      <DiffBadge style={cc.play_style} difficulty={cc.difficulty} level={cc.level} />
                      <span className="update-title">{cc.title}</span>
                      <span className="muted reco-reason">{gapText(cc.kind, cc.gap, cc.next_lamp)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          {reco.style === recoStyle && reco.flare_candidates.length > 0 && (
            <>
              <h3 className="reco-sub">フレアランクアップ候補</h3>
              <ul className="update-list">
                {reco.flare_candidates.map((fc) => (
                  <li key={fc.chart_id}>
                    <Link to={`/charts/${encodeURIComponent(fc.chart_id)}`} className="update-row">
                      <DiffBadge style={fc.play_style} difficulty={fc.difficulty} level={fc.level} />
                      <span className="update-title">{fc.title}</span>
                      <span className="muted reco-reason">
                        現在 {fc.best_flare} ・ あと{fc.distance}ランクで {fc.goal_rank}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          {reco.style === recoStyle && reco.threshold_candidates.length > 0 && (
            <>
              <h3 className="reco-sub">節目まであと少し</h3>
              <ul className="update-list">
                {reco.threshold_candidates.map((tc) => (
                  <li key={tc.chart_id}>
                    <Link to={`/charts/${encodeURIComponent(tc.chart_id)}`} className="update-row">
                      <DiffBadge style={tc.play_style} difficulty={tc.difficulty} level={tc.level} />
                      <span className="update-title">{tc.title}</span>
                      <span className="muted reco-reason">
                        {tc.threshold >= 990000 ? 'AAA' : 'AA+'}まであと{tc.gap.toLocaleString()}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {summary && summary.date && (
        <div className="card">
          <h2>直近のプレイ日：{summary.date}</h2>
          <p className="muted">
            {summary.total_plays}プレイ / {summary.unique_charts}譜面 / 自己ベスト更新 {summary.updates.length}件
          </p>
          {summary.updates.length > 0 ? (
            <ul className="update-list">
              {summary.updates.map((u) => {
                const fc = fcLabel(u.clear_lamp)
                const flare = highlightFlareRank(u.flare_rank, u.clear_lamp)
                const ex = exRatePercent(u)
                return (
                  <li key={u.id}>
                    <Link to={`/charts/${encodeURIComponent(u.chart_id || '')}`} className="update-row">
                      <DiffBadge style={u.play_style} difficulty={u.difficulty} level={u.level} />
                      <span className="update-title">{u.song_title || u.raw_title || '(曲名不明)'}</span>
                      {fc && <span className={`badge fc-badge fc-${fc.toLowerCase()}`}>{fc}</span>}
                      {flare && <span className={`badge flare-badge ${flareBadgeClass(flare)}`}>{flare}</span>}
                      <span className="update-score">
                        <span className="update-score-val">{u.score.toLocaleString()}</span>
                        {ex != null && <span className="muted update-score-ex">{ex}%</span>}
                        <span className="update-score-diff">
                          {u.is_new ? (
                            <span className="badge new">新規</span>
                          ) : (
                            <span className="diff up">+{u.diff?.toLocaleString()}</span>
                          )}
                        </span>
                      </span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="muted">この日の自己ベスト更新はありませんでした。</p>
          )}
        </div>
      )}

      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-overlay-box">
            <strong>ここにリザルト画像をドロップしてアップロード</strong>
            <span className="muted">複数の画像ファイルをまとめて追加できます</span>
          </div>
        </div>
      )}
    </div>
  )
}
