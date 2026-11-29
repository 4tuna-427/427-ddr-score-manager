import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { getChartHistory, type ChartHistory } from '../lib/api'
import { getDataVersion, getPageCache, setPageCache, useScrollRestore } from '../lib/dataCache'
import { useIsDark } from '../lib/theme'
import { exRatePercent, FLARE_ORDER, LAMP_ORDER } from '../lib/stats'
import { fcLabel, flareBadgeClass, highlightFlareRank } from '../lib/badges'
import { fmtDate } from '../components/ScoreList'
import { ScoreRowLink } from '../components/ScoreRow'
import { DiffBadge } from '../components/DiffBadge'
import JacketThumb from '../components/JacketThumb'

export function ChartPage() {
  const dark = useIsDark()
  const { chartId } = useParams<{ chartId: string }>()
  const decodedId = chartId ? decodeURIComponent(chartId) : ''
  const cacheKey = decodedId ? `chart:${decodedId}` : ''
  const [initialCache] = useState(() => (cacheKey ? getPageCache<ChartHistory>(cacheKey) : undefined))
  const [data, setData] = useState<ChartHistory | null>(() => initialCache?.data ?? null)
  const [error, setError] = useState('')
  const [bestOnly, setBestOnly] = useState(true)
  const [showJudge, setShowJudge] = useState(false)

  useScrollRestore(cacheKey || 'chart', data != null)

  useEffect(() => {
    if (!decodedId) return
    const c = getPageCache<ChartHistory>(cacheKey)
    if (c) setData(c.data)
    if (c && c.version === getDataVersion()) return
    let alive = true
    getChartHistory(decodedId)
      .then((h) => {
        if (alive) {
          setData(h)
          setPageCache<ChartHistory>(cacheKey, h)
        }
      })
      .catch((e) => {
        if (alive && !c) setError(e.message)
      })
    return () => { alive = false }
  }, [decodedId, cacheKey])

  if (error) return <p className="warn">{error}</p>
  if (!data) return <p className="muted">読み込み中…</p>

  const chart = data.chart
  const title = chart.song_title || chart.title || '(曲名不明)'
  const items = data.items.map((s) => ({ ...s, chart_max_ex: s.chart_max_ex ?? chart.max_ex ?? null }))
  const points = data.items.map((s) => ({
    t: s.played_at,
    date: fmtDate(s.played_at),
    score: s.score,
    ex: s.ex_score,
  }))
  const chartPoints = bestOnly
    ? points.filter((() => {
        let maxSoFar = -1
        return (p: (typeof points)[number]) => {
          if (p.score > maxSoFar) {
            maxSoFar = p.score
            return true
          }
          return false
        }
      })())
    : points

  const bestScoreItem = items.reduce<(typeof items)[number] | null>(
    (best, s) => (best == null || s.score > best.score ? s : best),
    null,
  )
  const bestScore = bestScoreItem?.score ?? null
  const bestRank = bestScoreItem?.rank ?? null
  const bestExScore = items.reduce<number | null>(
    (best, s) => (s.ex_score != null && (best == null || s.ex_score > best) ? s.ex_score : best),
    null,
  )
  const bestExRate =
    bestExScore != null ? exRatePercent({ ex_score: bestExScore, chart_max_ex: chart.max_ex ?? null }) : null
  const bestLamp = items.reduce<string | null>((best, s) => {
    if (!s.clear_lamp) return best
    if (best == null || (LAMP_ORDER[s.clear_lamp] ?? -1) > (LAMP_ORDER[best] ?? -1)) return s.clear_lamp
    return best
  }, null)
  const bestFlare = items.reduce<string | null>((best, s) => {
    if (!s.flare_rank) return best
    if (s.clear_lamp === 'FAILED') return best
    if (best == null || (FLARE_ORDER[s.flare_rank] ?? -1) > (FLARE_ORDER[best] ?? -1)) return s.flare_rank
    return best
  }, null)
  const fc = fcLabel(bestLamp)
  const flare = highlightFlareRank(bestFlare, null)
  const lastPlayed = items.length > 0 ? items[items.length - 1].played_at : null
  const hasMeta = chart.notes != null || Boolean(chart.bpm) || (items.length > 0 && lastPlayed != null)

  return (
    <div>
      <div className="chart-head">
        <JacketThumb songId={chart.song_id} hasJacket={chart.has_jacket} size={52} placeholder />
        <div className="browse-card-body">
          <div className="browse-card-head">
            <h1 className="browse-card-title" title={title}>{title}</h1>
            <span className="browse-card-score-group">
              {bestScore != null ? (
                <>
                  {bestRank && <span className="browse-card-rank">{bestRank}</span>}
                  <span className="browse-card-score">{bestScore.toLocaleString()}</span>
                  {bestExRate != null && <span className="browse-card-ex muted">{bestExRate}%</span>}
                </>
              ) : (
                <span className="browse-unplayed">未プレイ</span>
              )}
            </span>
          </div>
          <div className="browse-card-badges">
            <DiffBadge style={chart.play_style} difficulty={chart.difficulty} level={chart.level} />
            {chart.category && <span className={`badge cat-${chart.category.toLowerCase()}`}>{chart.category}</span>}
            {(fc || flare) && (
              <span className="browse-card-status">
                {fc && <span className={`badge fc-badge fc-${fc.toLowerCase()}`}>{fc}</span>}
                {flare && <span className={`badge flare-badge ${flareBadgeClass(flare)}`}>{flare}</span>}
              </span>
            )}
          </div>
          {hasMeta && (
            <div className="browse-card-meta muted">
              {chart.notes != null && <span>{chart.notes.toLocaleString()}ノーツ</span>}
              {chart.bpm && <span>BPM {chart.bpm}</span>}
              {items.length > 0 && lastPlayed != null && (
                <span>{items.length}プレイ ・ 最終 {fmtDate(lastPlayed)}</span>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="card">
        <div className="chart-trend-head">
          <h2>スコア遷移</h2>
          <div className="segmented" role="group" aria-label="表示対象">
            <button
              type="button"
              className={bestOnly ? 'active' : ''}
              aria-pressed={bestOnly}
              onClick={() => setBestOnly(true)}
            >
              自己ベストのみ
            </button>
            <button
              type="button"
              className={!bestOnly ? 'active' : ''}
              aria-pressed={!bestOnly}
              onClick={() => setBestOnly(false)}
            >
              全プレイ
            </button>
          </div>
        </div>
        {chartPoints.length === 0 ? (
          <p className="muted">記録がありません。</p>
        ) : (
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={chartPoints} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={dark ? '#2b3a30' : '#d7e2da'} />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
              <YAxis
                domain={[(dataMin: number) => Math.max(0, dataMin - 5000), 1000000]}
                tickFormatter={(v: number) => v.toLocaleString()}
                tick={{ fontSize: 11 }}
                width={64}
              />
              <Tooltip contentStyle={dark ? { background: '#171f1a', border: '1px solid #2b3a30', color: '#e8f1ea' } : undefined} />
              <Line type="monotone" dataKey="score" name="スコア" stroke={dark ? '#6ddc99' : '#0b7a43'} strokeWidth={2} dot />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
      <div className="chart-history-head">
        <h2>履歴</h2>
        <label className="toggle-switch">
          <span>確認用</span>
          <input
            type="checkbox"
            role="switch"
            checked={showJudge}
            onChange={(e) => setShowJudge(e.target.checked)}
          />
          <span className="toggle-track" aria-hidden="true" />
        </label>
      </div>
      {items.length === 0 ? (
        <p className="muted">記録がありません。</p>
      ) : (
        <div className="card">
          <ul className="update-list">
            {[...items].reverse().map((s) => (
              <li key={s.id}>
                <ScoreRowLink score={s} timeLabel={fmtDate(s.played_at)} variant="chart" showJudge={showJudge} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
