import { Link } from 'react-router-dom'
import type { Score } from '../lib/api'
import { fcLabel, flareBadgeClass, highlightFlareRank } from '../lib/badges'
import { exRatePercent, judgeSum } from '../lib/stats'
import { DiffBadge } from './DiffBadge'

/**
 * One play as a row link to its score detail.
 *
 * variant "history" (History page's day cards): difficulty badge +
 * song title, with the time of day on the right — the caller groups
 * by day and passes the time as `timeLabel`.
 *
 * variant "chart" (Chart page's history section): the song and
 * difficulty are already in the page header, so the row leads with
 * the full datetime (`timeLabel`) and shows the judge total instead
 * — for one chart it is nearly constant across plays, so a play
 * linked from another difficulty stands out at a glance.
 */
export function ScoreRowLink({
  score: s,
  timeLabel,
  variant = 'history',
  showJudge = false,
}: {
  score: Score
  timeLabel: string
  variant?: 'history' | 'chart'
  showJudge?: boolean
}) {
  const fc = fcLabel(s.clear_lamp)
  const flare = highlightFlareRank(s.flare_rank, s.clear_lamp)
  const ex = exRatePercent(s)
  const badges = (
    <>
      {fc && <span className={`badge fc-badge fc-${fc.toLowerCase()}`}>{fc}</span>}
      {flare && <span className={`badge flare-badge ${flareBadgeClass(flare)}`}>{flare}</span>}
      {s.needs_review === 1 && <span className="badge">要確認</span>}
    </>
  )
  if (variant === 'chart') {
    const sum = judgeSum(s)
    return (
      <Link to={`/scores/${s.id}`} className="update-row">
        <span className="update-title">{timeLabel}</span>
        {badges}
        <span className="history-row-right">
          <span className="update-score-val">{s.score.toLocaleString()}</span>
          {ex != null && <span className="muted update-score-ex">{ex}%</span>}
          {showJudge && sum != null && (
            <span className="muted history-row-judge" title="判定合計（MARVELOUS+PERFECT+GREAT+GOOD+MISS）">
              判定 {sum.toLocaleString()}
            </span>
          )}
        </span>
      </Link>
    )
  }
  return (
    <Link to={`/scores/${s.id}`} className="update-row">
      <DiffBadge style={s.play_style} difficulty={s.difficulty} level={s.level} />
      <span className="update-title">{s.song_title || s.raw_title || '(曲名不明)'}</span>
      {badges}
      <span className="history-row-right">
        <span className="update-score-val">{s.score.toLocaleString()}</span>
        {ex != null && <span className="muted update-score-ex">{ex}%</span>}
        <span className="muted history-row-time">{timeLabel}</span>
      </span>
    </Link>
  )
}
