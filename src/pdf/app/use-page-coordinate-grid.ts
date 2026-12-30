/**
 * Reads the grid of the page in view when it holds a dimension, and draws again when a grid
 * arrives. The reading is the snapping linework's.
 */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { lineworkGridMm } from '../measure/coordinate-grid'
import {
  pageGridKnown,
  pageGridsVersion,
  recordPageCoordinateGrid,
  subscribePageGrids,
} from '../measure/page-grids'
import type { PdfDocument } from '../model/document'
import { PDF_DIMENSION_MEASUREMENT_KINDS } from '../model/measurement'
import type { PageContentOf } from '../store/types'
import { contentLinework } from './measure-wiring'

const DIMENSION_KINDS: ReadonlySet<string> = new Set(PDF_DIMENSION_MEASUREMENT_KINDS)

export function usePageCoordinateGrid(
  document: PdfDocument,
  pageId: string | null | undefined,
  contentOf: PageContentOf,
): void {
  useSyncExternalStore(subscribePageGrids, pageGridsVersion)
  const markups = document.records.markups
  const wanted = useMemo(
    () => !!pageId && markups.some((m) => m.pageId === pageId && DIMENSION_KINDS.has(m.kind)),
    [markups, pageId],
  )
  const asked = useRef<string | null>(null)
  // Every render: a project sheet's content arrives after the page is current.
  useEffect(() => {
    if (!wanted || !pageId || asked.current === pageId || pageGridKnown(pageId)) return
    const read = contentLinework(contentOf)(pageId)
    if (!read) return
    asked.current = pageId
    read.cache.load(read.pageIndex).then(
      (index) => recordPageCoordinateGrid(pageId, index ? lineworkGridMm(index.linework) : null),
      () => undefined,
    )
  })
}
