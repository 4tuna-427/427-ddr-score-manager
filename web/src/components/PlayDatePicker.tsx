import { useEffect, useMemo, useRef, useState } from 'react'
import type { PlayDateSummary } from '../lib/api'

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatDateButtonLabel(date: string, plays: number | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return date
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const dow = WEEKDAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]
  const count = plays != null ? ` · ${plays}プレイ` : ''
  return `${y}/${pad2(mo)}/${pad2(d)} (${dow})${count}`
}

function heatLevel(plays: number): 0 | 1 | 2 | 3 {
  if (plays <= 0) return 0
  if (plays <= 2) return 1
  if (plays <= 5) return 2
  return 3
}

interface MonthOption {
  ym: string
  year: number
  month: number
  days: number
  plays: number
}

export interface PlayDatePickerProps {
  /** Played dates in JST ("YYYY-MM-DD"), sorted descending (newest first). */
  dates: PlayDateSummary[]
  loading?: boolean
  selectedDate: string
  onChange: (nextDate: string) => void
}

export function PlayDatePicker({ dates, loading = false, selectedDate, onChange }: PlayDatePickerProps) {
  const [open, setOpen] = useState(false)
  const [viewMonth, setViewMonth] = useState('')
  const wrapRef = useRef<HTMLDivElement | null>(null)

  const playsByDate = useMemo(() => new Map(dates.map((d) => [d.date, d.plays])), [dates])

  const months = useMemo<MonthOption[]>(() => {
    const map = new Map<string, MonthOption>()
    for (const d of dates) {
      const ym = d.date.slice(0, 7)
      let entry = map.get(ym)
      if (!entry) {
        entry = {
          ym,
          year: Number(ym.slice(0, 4)),
          month: Number(ym.slice(5, 7)),
          days: 0,
          plays: 0,
        }
        map.set(ym, entry)
      }
      entry.days += 1
      entry.plays += d.plays
    }
    return [...map.values()].sort((a, b) => (a.ym < b.ym ? 1 : -1))
  }, [dates])

  const { prevDate, nextDate } = useMemo(() => {
    if (dates.length === 0) return { prevDate: null as string | null, nextDate: null as string | null }
    if (!selectedDate) {
      return { prevDate: dates[0].date, nextDate: null as string | null }
    }
    const idx = dates.findIndex((d) => d.date === selectedDate)
    if (idx >= 0) {
      return {
        prevDate: dates[idx + 1]?.date ?? null,
        nextDate: dates[idx - 1]?.date ?? null,
      }
    }
    // Selected date is not in played dates (e.g. direct URL with 0 plays): find neighbors.
    const older = dates.find((d) => d.date < selectedDate)?.date ?? null
    let newer: string | null = null
    for (let i = dates.length - 1; i >= 0; i--) {
      if (dates[i].date > selectedDate) {
        newer = dates[i].date
        break
      }
    }
    return { prevDate: older, nextDate: newer }
  }, [dates, selectedDate])

  // Close on outside click or Escape key.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const activeMonth = useMemo(() => {
    if (viewMonth && months.some((m) => m.ym === viewMonth)) return viewMonth
    if (selectedDate) {
      const selYm = selectedDate.slice(0, 7)
      if (months.some((m) => m.ym === selYm)) return selYm
    }
    return months[0]?.ym ?? ''
  }, [viewMonth, months, selectedDate])

  const activeMonthIdx = useMemo(
    () => months.findIndex((m) => m.ym === activeMonth),
    [months, activeMonth],
  )

  const handleToggle = () => {
    if (!open) {
      if (selectedDate && months.some((m) => m.ym === selectedDate.slice(0, 7))) {
        setViewMonth(selectedDate.slice(0, 7))
      } else if (months.length > 0) {
        setViewMonth(months[0].ym)
      }
    }
    setOpen((v) => !v)
  }

  const handleSelectDate = (date: string) => {
    setOpen(false)
    onChange(date)
  }

  const calendarCells = useMemo(() => {
    if (!activeMonth) return []
    const year = Number(activeMonth.slice(0, 4))
    const month = Number(activeMonth.slice(5, 7))
    const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const cells: ({ day: number; date: string; plays: number } | null)[] = []
    for (let i = 0; i < firstDow; i++) cells.push(null)
    for (let day = 1; day <= daysInMonth; day++) {
      const date = `${year}-${pad2(month)}-${pad2(day)}`
      cells.push({ day, date, plays: playsByDate.get(date) ?? 0 })
    }
    return cells
  }, [activeMonth, playsByDate])

  const hasOlderMonth = activeMonthIdx >= 0 && activeMonthIdx < months.length - 1
  const hasNewerMonth = activeMonthIdx > 0
  const selectedPlays = selectedDate ? playsByDate.get(selectedDate) : undefined

  return (
    <div className="pdp-wrap" ref={wrapRef}>
      <div className="pdp-bar">
        <button
          type="button"
          className="pdp-step"
          disabled={!prevDate}
          onClick={() => prevDate && handleSelectDate(prevDate)}
          aria-label="前のプレイ日"
          title={prevDate ? `前のプレイ日（${prevDate}）` : 'これより前のプレイ日はありません'}
        >
          ‹
        </button>
        <button
          type="button"
          className={`pdp-trigger${selectedDate ? ' active' : ''}`}
          onClick={handleToggle}
          disabled={!loading && dates.length === 0 && !selectedDate}
          aria-expanded={open}
          aria-haspopup="dialog"
        >
          <svg className="pdp-icon" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
            <rect x="2.5" y="4" width="15" height="13.5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.7" />
            <line x1="2.5" y1="8.5" x2="17.5" y2="8.5" stroke="currentColor" strokeWidth="1.7" />
            <line x1="6.5" y1="2" x2="6.5" y2="5.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            <line x1="13.5" y1="2" x2="13.5" y2="5.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
          <span className="pdp-trigger-text">
            {selectedDate
              ? formatDateButtonLabel(selectedDate, selectedPlays)
              : loading && dates.length === 0
                ? 'プレイ日を読み込み中…'
                : 'すべての日'}
          </span>
          <span className="pdp-caret" aria-hidden="true">{open ? '▴' : '▾'}</span>
        </button>
        <button
          type="button"
          className="pdp-step"
          disabled={!nextDate}
          onClick={() => nextDate && handleSelectDate(nextDate)}
          aria-label="次のプレイ日"
          title={nextDate ? `次のプレイ日（${nextDate}）` : 'これより後のプレイ日はありません'}
        >
          ›
        </button>
        {selectedDate && (
          <button
            type="button"
            className="pdp-clear"
            onClick={() => handleSelectDate('')}
          >
            クリア
          </button>
        )}
      </div>

      {open && (
        <div className="pdp-popover" role="dialog" aria-label="プレイ日を選択">
          {months.length === 0 ? (
            <p className="muted pdp-empty-msg">
              {loading ? '読み込み中…' : 'プレイ記録がありません。'}
            </p>
          ) : (
            <>
              <div className="pdp-head">
                <button
                  type="button"
                  className="pdp-month-nav"
                  disabled={!hasOlderMonth}
                  onClick={() => hasOlderMonth && setViewMonth(months[activeMonthIdx + 1].ym)}
                  aria-label="前のプレイ月"
                >
                  ◀
                </button>
                <select
                  className="pdp-month-select"
                  value={activeMonth}
                  onChange={(e) => setViewMonth(e.target.value)}
                  aria-label="年月を選択"
                >
                  {months.map((m) => (
                    <option key={m.ym} value={m.ym}>
                      {m.year}年{m.month}月（{m.days}日）
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="pdp-month-nav"
                  disabled={!hasNewerMonth}
                  onClick={() => hasNewerMonth && setViewMonth(months[activeMonthIdx - 1].ym)}
                  aria-label="次のプレイ月"
                >
                  ▶
                </button>
              </div>

              <div className="pdp-weekdays" aria-hidden="true">
                {WEEKDAYS.map((w, i) => (
                  <span key={w} className={i === 0 ? 'sun' : i === 6 ? 'sat' : undefined}>
                    {w}
                  </span>
                ))}
              </div>

              <div className="pdp-days">
                {calendarCells.map((cell, i) =>
                  cell === null ? (
                    <span key={`pad-${i}`} className="pdp-pad" />
                  ) : cell.plays > 0 ? (
                    <button
                      key={cell.date}
                      type="button"
                      className={`pdp-day played cal-${heatLevel(cell.plays)}${selectedDate === cell.date ? ' selected' : ''}`}
                      onClick={() => handleSelectDate(cell.date)}
                      title={`${cell.date}：${cell.plays}プレイ`}
                      aria-label={`${cell.date}（${cell.plays}プレイ）`}
                      aria-pressed={selectedDate === cell.date}
                    >
                      <span className="pdp-day-num">{cell.day}</span>
                      <span className="pdp-day-count">{cell.plays}</span>
                    </button>
                  ) : (
                    <button
                      key={cell.date}
                      type="button"
                      className="pdp-day unplayed"
                      disabled
                      aria-disabled="true"
                    >
                      <span className="pdp-day-num">{cell.day}</span>
                    </button>
                  ),
                )}
              </div>

              <div className="pdp-foot">
                <span className="pdp-legend muted" aria-hidden="true">
                  少
                  <span className="pdp-legend-dot cal-1" />
                  <span className="pdp-legend-dot cal-2" />
                  <span className="pdp-legend-dot cal-3" />
                  多
                </span>
                {selectedDate ? (
                  <button
                    type="button"
                    className="pdp-all-btn"
                    onClick={() => handleSelectDate('')}
                  >
                    すべての日を表示
                  </button>
                ) : (
                  <span className="muted">全 {dates.length} プレイ日</span>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
