/**
 * A search section's current hit and its stepping, shared by the tab's search
 * (`StoreSearchSection`) and the set's (`PdfSetSearchSection`): the model is `find-stepping.ts`,
 * the reach from the keys, the field's ▲ ▼ and the status bar chip is `registerPdfFindTarget`
 * (`search-mode.ts`). The section's own Previous and Next buttons step the same current hit.
 *
 * Typing never moves the view (FN12): a new list has no current hit until a step; the first step
 * starts at the current page (`position`). A row click makes its hit the current one.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { notePdfFindWrap, registerPdfFindTarget } from '../app/search-mode'
import { type FindHit, type FindStep, findCount, findStep } from '../../ui/find-stepping'

export interface FindTargetInput {
  hits: readonly FindHit[]
  /** A new key (a new query, another store): the current hit is dropped. */
  resetKey: string
  /** The text is still being read (`47+`). */
  partial: boolean
  includeEarlier: boolean
  /** The current page's place in reading order, read at the first step; null: the start. */
  position(): number | null
  /** Shows the hit at `index` (centered, its sheet loaded) and scrolls its row into view. */
  show(index: number): void
  /** 1: the tab's own search; 0: the set's. */
  priority: number
}

export interface FindTarget {
  /** The current hit's index in `hits`, or -1. */
  current: number
  /** Steps as Find next (`1`) and Find previous (`-1`) do. */
  step(step: 1 | -1): void
  /** Makes `index` the current hit and shows it (a row click, First and Last hit). */
  showAt(index: number): void
}

export function useFindTarget(input: FindTargetInput): FindTarget {
  const [current, setCurrent] = useState<{ resetKey: string; key: string } | null>(null)
  const currentKey = current?.resetKey === input.resetKey ? current.key : null
  const latest = useRef({ input, currentKey })
  latest.current = { input, currentKey }

  const showAt = (index: number) => {
    const { input: now } = latest.current
    const hit = now.hits[index]
    if (!hit) return
    latest.current.currentKey = hit.key
    setCurrent({ resetKey: now.resetKey, key: hit.key })
    now.show(index)
  }
  // Read at the press: the latest hits and current hit.
  const stepRef = useRef<(step: 1 | -1) => FindStep | null>(() => null)
  stepRef.current = (step) => {
    const { input: now, currentKey: key } = latest.current
    const result = findStep(now.hits, key, step, {
      position: key === null ? now.position() : null,
      includeEarlier: now.includeEarlier,
    })
    if (!result) return null
    notePdfFindWrap(result.wrapped)
    showAt(result.index)
    return result
  }

  // Registered while the section is mounted: Find next reaches the last one of the highest priority.
  const registration = useRef<ReturnType<typeof registerPdfFindTarget> | null>(null)
  useEffect(() => {
    const entry = registerPdfFindTarget({ step: (step) => stepRef.current(step) }, input.priority)
    registration.current = entry
    return () => {
      entry.unregister()
      registration.current = null
    }
  }, [input.priority])
  const count = useMemo(
    () =>
      findCount(input.hits, currentKey, {
        includeEarlier: input.includeEarlier,
        partial: input.partial,
      }),
    [input.hits, currentKey, input.includeEarlier, input.partial],
  )
  useEffect(() => {
    registration.current?.publish(count)
  }, [count])

  const index = currentKey === null ? -1 : input.hits.findIndex((hit) => hit.key === currentKey)
  return {
    current: index,
    step: (step) => {
      stepRef.current(step)
    },
    showAt,
  }
}
