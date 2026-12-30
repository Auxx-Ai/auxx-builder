/**
 * Count items' hooks:
 * - `useCountItemCommands` (where `turnSelection` stood): creates `countItemsFeature`, whose
 *   commands read the picks computed further down through getters;
 * - `useCountItemPicks` (where `pickedCount` stood): the picks drop when the count's items change
 *   under them, the derived picks and item mode, and item mode ends once it no longer fits. The
 *   effects keep the root's dependency arrays.
 */
import { useEffect, useRef } from 'react'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { Point2 } from '../../../../../geometry/vec2'
import { countPicksStand, type PdfCountItemMode } from '../../../../interaction/count-items'
import type { PdfDocument } from '../../../../model/document'
import type { PdfAppRuntime } from '../../core'
import {
  type CountItemsDeps,
  countItemsFeature,
  countItemsOpenOf,
  type PdfCountPicks,
  selectedCountPointsOf,
} from './count-items'

export function useCountItemCommands(runtime: PdfAppRuntime, deps: CountItemsDeps) {
  return useRuntimeFeature(runtime, countItemsFeature, deps)
}

export function useCountItemPicks({
  countPoints,
  setCountPoints,
  countItemMode,
  setCountItemMode,
  activeDocument,
  activePresentationId,
  selectedIds,
  selectTool,
}: {
  countPoints: PdfCountPicks | null
  setCountPoints: (points: null) => void
  countItemMode: PdfCountItemMode | null
  setCountItemMode: (mode: null) => void
  activeDocument: PdfDocument | null | undefined
  activePresentationId: string | null | undefined
  selectedIds: readonly string[]
  /** P12: `tool === 'select' && !toolHost.toolId && !modifyState.session`. */
  selectTool: boolean
}) {
  // Picks are positions: when the count's items change under them they would name others (undo).
  const pickedCount = countPoints
    ? activeDocument?.records.markups.find((markup) => markup.id === countPoints.markupId)
    : undefined
  const pickedPoints = pickedCount?.kind === 'measure-count' ? pickedCount.geometry.points : null
  const pickedOn = useRef<{ markupId: string; points: readonly Point2[] } | null>(null)
  useEffect(() => {
    if (!countPoints) pickedOn.current = null
    if (!countPoints || !pickedPoints) return
    const { markupId, indexes } = countPoints
    const held = pickedOn.current?.markupId === markupId ? pickedOn.current.points : pickedPoints
    pickedOn.current = { markupId, points: pickedPoints }
    if (!countPicksStand(held, pickedPoints, indexes)) setCountPoints(null)
  }, [countPoints, pickedPoints])
  const selectedCountPoints = selectedCountPointsOf(countPoints, selectedIds)
  const countItemsOpen = countItemsOpenOf(countItemMode, {
    presentationId: activePresentationId ?? null,
    selectedIds,
    activeDocument,
    selectTool,
  })
  useEffect(() => {
    if (countItemMode && !countItemsOpen) setCountItemMode(null)
  }, [countItemMode, countItemsOpen])
  return { selectedCountPoints, countItemsOpen }
}
