import { Link } from 'react-router-dom'
import { flareBadgeClass } from '../lib/badges'
import { DiffBadge } from './DiffBadge'
import JacketThumb from './JacketThumb'

export interface ChartCardProps {
  /** When provided, renders as a `<Link className="browse-card">`; otherwise `<div className="chart-head">`. */
  to?: string
  /** Renders the title as `<h1>` (for page headers) instead of `<span>` (for list cards). */
  asHeading?: boolean
  songId: string
  hasJacket?: number | null
  title: string
  playStyle: string
  difficulty: string
  level: number | null
  category?: string | null
  score?: number | null
  rank?: string | null
  exRate?: number | null
  showUnplayed?: boolean
  fc?: string | null
  clearLamp?: string | null
  /** Show FAILED / LIFE4 badges when no FC lamp is present (used for single-play view). */
  showNonFcLamp?: boolean
  flareRank?: string | null
  notes?: number | null
  bpm?: string | null
  /** Trailing text in the meta row (e.g. play date or play count summary). */
  metaTail?: string | null
}

export function ChartCard({
  to,
  asHeading = false,
  songId,
  hasJacket,
  title,
  playStyle,
  difficulty,
  level,
  category,
  score,
  rank,
  exRate,
  showUnplayed = false,
  fc,
  clearLamp,
  showNonFcLamp = false,
  flareRank,
  notes,
  bpm,
  metaTail,
}: ChartCardProps) {
  const upperLamp = clearLamp?.toUpperCase() ?? null
  const showFailed = Boolean(showNonFcLamp && !fc && upperLamp === 'FAILED')
  const showLife4 = Boolean(showNonFcLamp && !fc && upperLamp === 'LIFE4')
  const hasStatus = Boolean(fc || showFailed || showLife4 || flareRank)
  const hasMeta = notes != null || Boolean(bpm) || Boolean(metaTail)

  const content = (
    <>
      <JacketThumb songId={songId} hasJacket={hasJacket} size={52} placeholder />
      <div className="browse-card-body">
        <div className="browse-card-head">
          {asHeading ? (
            <h1 className="browse-card-title" title={title}>{title}</h1>
          ) : (
            <span className="browse-card-title" title={title}>{title}</span>
          )}
          <span className="browse-card-score-group">
            {score != null ? (
              <>
                {rank && <span className="browse-card-rank">{rank}</span>}
                <span className="browse-card-score">{score.toLocaleString()}</span>
                {exRate != null && <span className="browse-card-ex muted">{exRate}%</span>}
              </>
            ) : showUnplayed ? (
              <span className="browse-unplayed">未プレイ</span>
            ) : null}
          </span>
        </div>
        <div className="browse-card-badges">
          <DiffBadge style={playStyle} difficulty={difficulty} level={level} />
          {category && <span className={`badge cat-${category.toLowerCase()}`}>{category}</span>}
          {hasStatus && (
            <span className="browse-card-status">
              {fc && <span className={`badge fc-badge fc-${fc.toLowerCase()}`}>{fc}</span>}
              {showFailed && <span className="badge sd-failed-badge">FAILED</span>}
              {showLife4 && <span className="badge">LIFE4</span>}
              {flareRank && (
                <span className={`badge flare-badge ${flareBadgeClass(flareRank)}`}>
                  {flareRank}
                </span>
              )}
            </span>
          )}
        </div>
        {hasMeta && (
          <div className="browse-card-meta muted">
            {notes != null && <span>{notes.toLocaleString()}ノーツ</span>}
            {bpm && <span>BPM {bpm}</span>}
            {metaTail && <span>{metaTail}</span>}
          </div>
        )}
      </div>
    </>
  )

  if (to) {
    return (
      <Link to={to} className="browse-card">
        {content}
      </Link>
    )
  }

  return <div className="chart-head">{content}</div>
}
