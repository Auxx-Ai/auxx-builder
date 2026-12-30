/**
 * The Drawing index's level list, fits and level checks from the shared worker
 * (`./level-results-client.ts`): the Levels tab, the Sheets tab's fit column and the level
 * navigation read one result.
 *
 * `undefined`: a worker cannot reach this store (`levelResultsInWorker`), and they work it out on
 * this thread as before. `null`: not read yet. The last result stands while the next is worked out.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import type { ProjectDocument } from '../../persistence/project-document'
import type { SetFinding } from '../../persistence/set-findings'
import type { PdfDocument } from '../model/document'
import type { DocumentIndex } from './index-view'
import {
  type LevelResults,
  type LevelResultsSession,
  levelResultsInWorker,
  openLevelResults,
  withLiveViews,
} from './level-results-client'
import type { LevelAspects } from './level-results'

export function useLevelResults(host: {
  enabled: boolean
  store: DrawingIndexStore | null
  /** What is being read: a new one starts over. */
  sessionKey: string | null
  /** A project's sheets tab: the register's sheets; else `pdfs`. */
  sheets: boolean
  project: ProjectDocument | null
  aspects: LevelAspects
  findings: readonly SetFinding[]
  /** Null: not read yet on this thread either, so nothing to ask. */
  pdfs: readonly PdfDocument[] | null
  indexes: readonly DocumentIndex[]
  /** Changes when a run ended, which may have written from another view of the store. */
  refreshKey: string
}): LevelResults | null | undefined {
  const { enabled, store, sessionKey, sheets, project, aspects, findings, pdfs, indexes } = host
  const inWorker = !!store && levelResultsInWorker(store)
  const [results, setResults] = useState<{ key: string; results: LevelResults } | null>(null)
  const session = useRef<LevelResultsSession | null>(null)
  const active = enabled && inWorker && !!sessionKey
  useEffect(() => {
    if (!active || !store || !sessionKey) return
    const opened = openLevelResults({
      store,
      wants: 'index',
      sheets,
      onResults: (next) => setResults({ key: sessionKey, results: next }),
    })
    session.current = opened
    return () => {
      opened.close()
      if (session.current === opened) session.current = null
    }
  }, [active, store, sessionKey, sheets])
  useEffect(() => {
    if (!active || !pdfs) return
    session.current?.update({ project, aspects, findings, pdfs })
  }, [active, store, sessionKey, sheets, project, aspects, findings, pdfs])
  useEffect(() => {
    if (host.refreshKey) session.current?.refresh()
  }, [host.refreshKey])
  const shown = results && results.key === sessionKey ? results.results : null
  const live = useMemo(() => shown && withLiveViews(shown, indexes), [shown, indexes])
  return inWorker ? live : undefined
}
