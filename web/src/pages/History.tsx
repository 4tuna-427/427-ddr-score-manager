import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { listPlayDates, listScores, type PlayDateSummary, type Score } from '../lib/api'
import { fetchUpToCount, getDataVersion, getPageCache, setPageCache, useScrollRestore } from '../lib/dataCache'
import { PlayDatePicker } from '../components/PlayDatePicker'
import { ScoreRowLink } from '../components/ScoreRow'

const PAGE = 50
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

interface HistoryCache {
  date: string
  items: Score[]
  total: number
}

interface PlayDatesCache {
  dates: PlayDateSummary[]
}

interface DayGroup {
  dateKey: string
  dateLabel: string
  items: Score[]
}

function toJstParts(ms: number): { dateKey: string; dateLabel: string; timeLabel: string } {
  const jst = new Date(ms + 9 * 3600 * 1000)
  const y = jst.getUTCFullYear()
  const m = jst.getUTCMonth() + 1
  const d = jst.getUTCDate()
  const hh = String(jst.getUTCHours()).padStart(2, '0')
  const mm = String(jst.getUTCMinutes()).padStart(2, '0')
  const dateKey = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const dateLabel = `${y}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`
  return { dateKey, dateLabel, timeLabel: `${hh}:${mm}` }
}

function groupByJstDate(items: Score[]): DayGroup[] {
  const groups: DayGroup[] = []
  let current: DayGroup | null = null
  for (const s of items) {
    const { dateKey, dateLabel } = toJstParts(s.played_at)
    if (!current || current.dateKey !== dateKey) {
      current = { dateKey, dateLabel, items: [] }
      groups.push(current)
    }
    current.items.push(s)
  }
  return groups
}

function parseDateParam(raw: string | null): string {
  return raw && DATE_RE.test(raw) ? raw : ''
}

export function HistoryPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const selectedDate = parseDateParam(searchParams.get('date'))

  const initialCache = useMemo(() => {
    const c = getPageCache<HistoryCache>('history')
    return c && c.data.date === selectedDate ? c : null
    // Only read initial cache snapshot once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const initialDatesCache = useMemo(() => getPageCache<PlayDatesCache>('history-dates'), [])

  const [items, setItems] = useState<Score[]>(() => initialCache?.data.items ?? [])
  const [total, setTotal] = useState(() => initialCache?.data.total ?? 0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(!initialCache)

  const [playDates, setPlayDates] = useState<PlayDateSummary[]>(() => initialDatesCache?.data.dates ?? [])
  const [datesLoading, setDatesLoading] = useState(!initialDatesCache)

  const reqSeqRef = useRef(0)
  const mountedDateRef = useRef<string | null>(null)

  useScrollRestore('history', items.length > 0)

  const fetchPage = useCallback((offset: number, append: boolean, date: string) => {
    const seq = ++reqSeqRef.current
    setLoading(true)
    setError('')
    listScores({ limit: PAGE, offset, date: date || undefined })
      .then((r) => {
        if (seq !== reqSeqRef.current) return
        setItems((prev) => {
          const next = append ? [...prev, ...r.items] : r.items
          setPageCache<HistoryCache>('history', { date, items: next, total: r.total })
          return next
        })
        setTotal(r.total)
      })
      .catch((e) => {
        if (seq !== reqSeqRef.current) return
        setError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => {
        if (seq === reqSeqRef.current) setLoading(false)
      })
  }, [])

  // Fetch all played dates for the calendar picker.
  useEffect(() => {
    if (initialDatesCache && initialDatesCache.version === getDataVersion()) return
    let alive = true
    setDatesLoading(true)
    listPlayDates()
      .then((r) => {
        if (!alive) return
        setPlayDates(r.dates)
        setPageCache<PlayDatesCache>('history-dates', { dates: r.dates })
      })
      .catch(() => {
        // Non-fatal: history list itself still works even if play-dates lookup fails.
      })
      .finally(() => {
        if (alive) setDatesLoading(false)
      })
    return () => { alive = false }
  }, [initialDatesCache])

  // Fetch history items on mount and whenever selectedDate (URL query) changes.
  useEffect(() => {
    const isInitialMount = mountedDateRef.current === null
    mountedDateRef.current = selectedDate

    if (isInitialMount && initialCache) {
      if (initialCache.version === getDataVersion()) return
      let alive = true
      const seq = ++reqSeqRef.current
      const date = initialCache.data.date
      const targetCount = Math.max(PAGE, initialCache.data.items.length)
      fetchUpToCount((offset, limit) => listScores({ limit, offset, date: date || undefined }), targetCount, PAGE)
        .then((r) => {
          if (!alive || seq !== reqSeqRef.current) return
          setItems(r.items)
          setTotal(r.total)
          setPageCache<HistoryCache>('history', { date, items: r.items, total: r.total })
        })
        .catch((e) => {
          if (alive && seq === reqSeqRef.current) setError(e instanceof Error ? e.message : String(e))
        })
      return () => { alive = false }
    }

    if (!isInitialMount) {
      setItems([])
      setTotal(0)
    }
    fetchPage(0, false, selectedDate)
  }, [selectedDate, initialCache, fetchPage])

  const handleDateChange = (nextDate: string) => {
    if (nextDate === selectedDate) return
    if (nextDate) {
      setSearchParams({ date: nextDate })
    } else {
      setSearchParams({})
    }
  }

  const dayGroups = useMemo(() => groupByJstDate(items), [items])

  return (
    <div>
      <h1>履歴（{total}件）</h1>
      <div className="history-filter-bar">
        <PlayDatePicker
          dates={playDates}
          loading={datesLoading}
          selectedDate={selectedDate}
          onChange={handleDateChange}
        />
      </div>
      {loading && items.length === 0 && <p className="muted">読み込み中…</p>}
      {error && <p className="warn">{error}</p>}
      {!loading && !error && items.length === 0 && (
        <p className="muted">記録がありません。</p>
      )}
      {dayGroups.map((group) => (
        <div key={group.dateKey} className="card history-day-card">
          <div className="history-day-head">
            <h2>{group.dateLabel}</h2>
            <span className="muted history-day-count">{group.items.length}プレイ</span>
          </div>
          <ul className="update-list">
            {group.items.map((s) => (
              <li key={s.id}>
                <ScoreRowLink score={s} timeLabel={toJstParts(s.played_at).timeLabel} />
              </li>
            ))}
          </ul>
        </div>
      ))}
      {items.length < total && (
        <button type="button" onClick={() => fetchPage(items.length, true, selectedDate)} disabled={loading}>
          {loading ? '読み込み中…' : `もっと見る（残り ${(total - items.length).toLocaleString()} 件）`}
        </button>
      )}
    </div>
  )
}
