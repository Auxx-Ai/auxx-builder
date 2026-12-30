/**
 * Saved Visual Searches re-run in the background: for the PDF in front, each saved search's stale
 * pages (new pages, revisions from a slip sheet, a newer matcher; `staleVisualSearchPages`) are
 * searched at most every `PDF_VISUAL_SEARCH.saved.recomputeMs`, one run at a time, and their hits
 * kept for the session, so what changed (`visualSearchChangesOf`) is read again against the counts
 * at every edit without searching again. With it whether the footer badge glows (changes not yet
 * seen) and moves.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PdfDocument } from '../model/document'
import type { VisualHit } from './model'
import {
  type VisualSearchRunner,
  runVisualSearch,
  searchVisualPages,
  visualSearchChangesOf,
} from './rerun'
import {
  type VisualSearchChanges,
  staleVisualSearchPages,
  visualSearchChangesText,
  visualSearchChangesTotals,
} from './revisions'
import type { PdfVisualSearch } from './saved'
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'

export interface VisualSearchRevisionsLive {
  /** Per search with at least one page searched again; Apply writes them. */
  changes: VisualSearchChanges[]
  totals: { added: number; missing: number; sheets: number }
  /** "+6 −2 on 3 sheets"; '' with no change. */
  text: string
  /** A search is running. */
  running: boolean
  /** The last run's refusal (the matcher missing, a read failed); null when none. */
  error: string | null
  /** Changes the user has not seen: the badge glows. */
  glow: boolean
  /** The glow's hue still moves. */
  animate: boolean
  /** The user opened the review: the glow goes. */
  markSeen(): void
}

/** A saved search's hits stay the same while its options do (its template never changes). */
const resultKey = (documentId: string, search: PdfVisualSearch) =>
  `${documentId}:${search.id}:${JSON.stringify(search.options)}`

export function useVisualSearchRevisions({
  document,
  run = runVisualSearch,
}: {
  document: PdfDocument | null
  /** The matcher job; tests lend their own. */
  run?: VisualSearchRunner
}): VisualSearchRevisionsLive {
  /** Hits per search key, per page id, for the session. */
  const hits = useRef(new Map<string, Map<string, readonly VisualHit[]>>())
  /** Page sets that failed, so a refusal is not retried until the stale pages change. */
  const failed = useRef(new Set<string>())
  const [tick, setTick] = useState(0)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef({ document, run })
  latest.current = { document, run }

  // The stale pages not yet searched this session, read again when the PDF changes.
  const wanted = useMemo(() => {
    if (!document?.records.visualSearches) return []
    return document.records.visualSearches.flatMap((search) => {
      const key = resultKey(document.documentId, search)
      const known = hits.current.get(key)
      const pageIds = staleVisualSearchPages(document, search)
        .map((page) => page.pageId)
        .filter((pageId) => !known?.has(pageId))
      const attempt = `${key}:${pageIds.join(',')}`
      return pageIds.length && !failed.current.has(attempt)
        ? [{ search, key, pageIds, attempt }]
        : []
    })
    // `tick`: a run ended.
  }, [document, tick])
  const wantedKey = wanted.map((item) => item.attempt).join('|')

  useEffect(() => {
    if (!wanted.length) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      const current = latest.current.document
      if (!current) return
      setRunning(true)
      for (const item of wanted) {
        if (controller.signal.aborted) break
        try {
          const found = await searchVisualPages(current, item.search, item.pageIds, {
            run: latest.current.run,
            signal: controller.signal,
          })
          const known = hits.current.get(item.key) ?? new Map<string, readonly VisualHit[]>()
          for (const [pageId, pageHits] of found) known.set(pageId, pageHits)
          hits.current.set(item.key, known)
          setError(null)
        } catch (reason) {
          if (controller.signal.aborted) break
          failed.current.add(item.attempt)
          setError(reason instanceof Error ? reason.message : String(reason))
        }
      }
      if (!controller.signal.aborted) {
        setRunning(false)
        setTick((value) => value + 1)
      }
    }, PDF_VISUAL_SEARCH.saved.recomputeMs)
    return () => {
      clearTimeout(timer)
      controller.abort()
      setRunning(false)
    }
    // `wantedKey` stands for `wanted`.
  }, [wantedKey])

  const changes = useMemo(() => {
    if (!document?.records.visualSearches) return []
    return document.records.visualSearches.flatMap((search) => {
      const known = hits.current.get(resultKey(document.documentId, search))
      if (!known) return []
      const stale = new Set(staleVisualSearchPages(document, search).map((page) => page.pageId))
      const results = new Map([...known].filter(([pageId]) => stale.has(pageId)))
      if (!results.size) return []
      return [visualSearchChangesOf(document, search, results)]
    })
  }, [document, tick])
  const totals = useMemo(() => visualSearchChangesTotals(changes), [changes])
  const text = visualSearchChangesText(totals)

  // New changes glow until seen; the hue moves for `glowAnimateMs` after they appear.
  const signature = text ? `${document?.documentId}:${text}` : ''
  const [seen, setSeen] = useState('')
  const [animate, setAnimate] = useState(false)
  useEffect(() => {
    if (!signature) return
    setAnimate(true)
    const timer = setTimeout(() => setAnimate(false), PDF_VISUAL_SEARCH.saved.glowAnimateMs)
    return () => clearTimeout(timer)
  }, [signature])

  return {
    changes,
    totals,
    text,
    running,
    error,
    glow: !!signature && signature !== seen,
    animate,
    markSeen: () => setSeen(signature),
  }
}
