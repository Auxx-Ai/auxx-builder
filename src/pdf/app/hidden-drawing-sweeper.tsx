import { useEffect, useRef, useState } from 'react'
import type { DrawingPreset } from '../drawing/similar-types'
import type { HiddenDrawingRule, HideIsolateState } from '../view/hide-isolate'
import { nextRuleSheet, ruleSheetDone, type HiddenDrawingEntry } from '../view/hidden-drawing'
import { usePdfCurrentPage, type PdfPageStore } from '../workspace/page-store'
import { createHiddenDrawingSweepRunner } from './hidden-drawing-sweep-runner'

/** Background work for rules follows the current page without rendering the PDF app shell. */
export function HiddenDrawingSweeper({
  pageStore,
  presentationId,
  pageIds,
  rules,
  sweepSheet,
  update,
}: {
  pageStore: PdfPageStore
  presentationId: string | null
  pageIds: readonly string[]
  rules: readonly HiddenDrawingRule[]
  sweepSheet: (
    pageId: string,
    preset: DrawingPreset,
  ) => Promise<HiddenDrawingEntry | null | undefined>
  update: (id: string, change: (state: HideIsolateState) => HideIsolateState) => void
}) {
  const currentPageId = usePdfCurrentPage(pageStore, presentationId)
  const [turn, setTurn] = useState(0)
  const runner = useRef(createHiddenDrawingSweepRunner())
  const shown = useRef(presentationId)
  shown.current = presentationId
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const unread = useRef(new Set<string>())
  const latest = useRef({ sweepSheet, update })
  latest.current = { sweepSheet, update }
  useEffect(() => {
    unread.current.clear()
  }, [currentPageId, presentationId])
  useEffect(() => {
    if (runner.current.running || !presentationId) return
    const next = nextRuleSheet(rules, pageIds, currentPageId, unread.current)
    if (!next) return
    const { rule, pageId } = next
    void runner.current.run(
      () => latest.current.sweepSheet(pageId, rule.preset),
      (entry) => {
        if (!mounted.current || shown.current !== presentationId) return
        if (entry === undefined) unread.current.add(pageId)
        else
          latest.current.update(presentationId, (current) =>
            ruleSheetDone(current, rule.id, pageId, entry),
          )
      },
      () => {
        if (mounted.current) setTurn((value) => value + 1)
      },
    )
  }, [rules, pageIds, currentPageId, presentationId, turn])
  return null
}
