import { useCallback, useEffect, useMemo, useState } from 'react'
import { listScores, relinkScores, type Score } from '../lib/api'
import { fetchUpToCount, getDataVersion, getPageCache, setPageCache, useScrollRestore } from '../lib/dataCache'
import { ReviewCard } from '../components/ReviewCard'

type FilterTab = 'all' | 'song' | 'score' | 'waiting'

interface ReviewCache {
  items: Score[]
  total: number
  tab: FilterTab
}

function hasReason(score: Score, codes: string[]): boolean {
  return (score.review_reasons ?? []).some((r) => codes.includes(r.code))
}

function matchesTab(score: Score, tab: FilterTab): boolean {
  if (tab === 'all') return true
  if (tab === 'waiting') return score.review_status === 'waiting_master'
  if (tab === 'song') {
    return (
      score.review_status !== 'waiting_master' &&
      hasReason(score, ['unlinked_song', 'difficulty_mismatch', 'level_mismatch'])
    )
  }
  return (
    score.review_status !== 'waiting_master' &&
    hasReason(score, [
      'ex_mismatch',
      'ex_invalid',
      'judge_sum_mismatch',
      'ok_exceeds_max',
      'max_combo_exceeds_notes',
      'lamp_mismatch',
      'player_unresolved',
    ])
  )
}

export function ReviewPage() {
  const [cached] = useState(() => getPageCache<ReviewCache>('review'))
  const [items, setItems] = useState<Score[]>(() => cached?.data.items ?? [])
  const [total, setTotal] = useState(() => cached?.data.total ?? 0)
  const [tab, setTab] = useState<FilterTab>(() => cached?.data.tab ?? 'all')
  const [removingIds, setRemovingIds] = useState<Set<string>>(() => new Set())
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(!cached)
  const [relinkMsg, setRelinkMsg] = useState('')
  const [relinking, setRelinking] = useState(false)

  useScrollRestore('review', items.length > 0)

  const load = useCallback(async (offset = 0, append = false) => {
    setLoading(true)
    try {
      const r = await listScores({ limit: 100, offset, needsReview: true })
      setItems((prev) => {
        const next = append ? [...prev, ...r.items] : r.items
        setPageCache<ReviewCache>('review', { items: next, total: r.total, tab })
        return next
      })
      setTotal(r.total)
      window.dispatchEvent(new CustomEvent('ddr:review-changed', { detail: r.total }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [tab])

  useEffect(() => {
    if (!cached) {
      load(0, false)
      return
    }
    if (cached.version === getDataVersion()) return
    let alive = true
    const targetCount = Math.max(100, cached.data.items.length)
    fetchUpToCount((offset, limit) => listScores({ limit, offset, needsReview: true }), targetCount, 100)
      .then((r) => {
        if (!alive) return
        setItems(r.items)
        setTotal(r.total)
        setPageCache<ReviewCache>('review', { items: r.items, total: r.total, tab })
        window.dispatchEvent(new CustomEvent('ddr:review-changed', { detail: r.total }))
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      })
    return () => { alive = false }
  }, [cached, load, tab])

  const changeTab = (nextTab: FilterTab) => {
    setTab(nextTab)
    const c = getPageCache<ReviewCache>('review')
    if (c) setPageCache<ReviewCache>('review', { ...c.data, tab: nextTab }, c.version)
  }

  const removeItemSmoothly = useCallback((scoreId: string) => {
    setRemovingIds((prev) => {
      const next = new Set(prev)
      next.add(scoreId)
      return next
    })
    window.setTimeout(() => {
      setItems((prev) => {
        const next = prev.filter((item) => item.id !== scoreId)
        setTotal((prevTotal) => {
          const nextTotal = Math.max(0, prevTotal - 1)
          setPageCache<ReviewCache>('review', { items: next, total: nextTotal, tab })
          window.dispatchEvent(new CustomEvent('ddr:review-changed', { detail: nextTotal }))
          return nextTotal
        })
        return next
      })
      setRemovingIds((prev) => {
        if (!prev.has(scoreId)) return prev
        const next = new Set(prev)
        next.delete(scoreId)
        return next
      })
    }, 260)
  }, [tab])

  const handleCardUpdated = useCallback((updated: Score) => {
    if (updated.needs_review === 0) {
      removeItemSmoothly(updated.id)
      return
    }
    setItems((prev) => {
      const next = prev.map((item) => (item.id === updated.id ? updated : item))
      setPageCache<ReviewCache>('review', { items: next, total, tab })
      return next
    })
  }, [removeItemSmoothly, tab, total])

  const counts = useMemo(
    () => ({
      all: items.length,
      song: items.filter((i) => matchesTab(i, 'song')).length,
      score: items.filter((i) => matchesTab(i, 'score')).length,
      waiting: items.filter((i) => matchesTab(i, 'waiting')).length,
    }),
    [items],
  )

  const filtered = useMemo(() => items.filter((i) => matchesTab(i, tab)), [items, tab])

  const doRelink = async () => {
    setRelinking(true)
    setRelinkMsg('')
    try {
      const r = await relinkScores()
      setRelinkMsg(
        `再マッチング：${r.checked}件中 ${r.linked}件リンク（残り${r.remaining}件）／再検算：${r.rechecked ?? 0}件中 ${r.resolved ?? 0}件解決`,
      )
      await load(0, false)
    } catch (e) {
      setRelinkMsg(`再マッチング・再検算に失敗しました: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setRelinking(false)
    }
  }

  return (
    <div>
      <div className="review-header">
        <h1>要確認 {total > 0 && <span className="badge">{total}件</span>}</h1>
        <button type="button" className="primary" onClick={doRelink} disabled={relinking}>
          {relinking ? '再マッチング・再検算中…' : '再マッチング・再検算'}
        </button>
      </div>
      <p className="muted">
        読み取りエラーや検算不一致の記録です。おすすめ修正または手動修正で処理できます。
      </p>
      {relinkMsg && <p className="notice">{relinkMsg}</p>}
      {error && <p className="warn">{error}</p>}

      <div className="review-tabs" role="tablist" aria-label="要確認フィルタ">
        {([
          ['all', 'すべて', counts.all],
          ['song', '曲・難易度', counts.song],
          ['score', 'EX・判定・ランプ', counts.score],
          ['waiting', 'マスタ更新待ち', counts.waiting],
        ] as const).map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`review-tab ${tab === key ? 'active' : ''}`}
            onClick={() => changeTab(key)}
          >
            {label} <span className="review-tab-count">{count}</span>
          </button>
        ))}
      </div>

      {loading && items.length === 0 && <p className="muted">読み込み中…</p>}
      {!loading && filtered.length === 0 && (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>
            {items.length === 0
              ? '要確認の記録はありません。'
              : 'このカテゴリの要確認記録はありません。'}
          </p>
        </div>
      )}

      {filtered.map((item) => (
        <ReviewCard
          key={item.id}
          score={item}
          removing={removingIds.has(item.id)}
          onUpdated={handleCardUpdated}
          onDeleted={removeItemSmoothly}
          onReload={() => load(0, false)}
          onError={setError}
        />
      ))}
      {items.length < total && (
        <button type="button" onClick={() => load(items.length, true)} disabled={loading}>
          {loading ? '読み込み中…' : `もっと見る（残り ${(total - items.length).toLocaleString()} 件）`}
        </button>
      )}
    </div>
  )
}
