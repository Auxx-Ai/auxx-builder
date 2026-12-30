/**
 * Suggested scales of the active PDF (PDF-3 plan): the page's scale text (through the page text
 * cache the text tools share) and the `/VP` scale data of the page's own file (read once per file
 * with pdf-lib, `readFileViewports`, through the sheet store's `pageFileOf`). Both load only when
 * asked: while Calibrate runs, while the Calibrate dialog is open, while the current page has no
 * scale, or by Detect scales.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createScaleViewportCache, scheduleScaleViewportRead } from './scale-viewport-cache'
import { PDF_PAGE_VIEW } from '../../config/pdf-policy'
import { pdfLiveCameras } from '../workspace/camera-store'
import { readFileViewports } from '../store/page-viewports'
import { type PdfScaleSuggestion, scaleSuggestions } from '../measure/scale-list'
import { scaleTextMatches } from '../measure/scale-text'
import type { PdfDocument } from '../model/document'
import type { SheetStore } from '../store/types'
import type { PdfPageTextPort } from '../tools/text'

export interface ScaleSuggestionsOptions {
  document: PdfDocument | null
  /**
   * The active tab's sheet store: each page's `/VP` is read from its own file (`pageFileOf`),
   * cached by that file, never by the view's document.
   */
  store: Pick<SheetStore, 'pageFileOf'> | null
  /** The page whose file's `/VP` is read when wanted (the current page). */
  pageId: string | null
  pageText: PdfPageTextPort | null
  /** Bumped when a page's text arrives. */
  textVersion: number
  /** Read the file's `/VP` now. */
  wanted: boolean
  /** Passive uncalibrated-page checks wait for scrolling to rest. Explicit scale UI reads now. */
  passivePresentationId?: string | null
}

/** The Suggested rows of a page of the active document: `suggestionsFor(pageId)`. */
export function useScaleSuggestions(options: ScaleSuggestionsOptions) {
  const { document, store, pageText, textVersion, wanted } = options
  const documentId = document?.documentId ?? null
  const fileOf = useCallback(
    (pageId: string) => (store && documentId ? store.pageFileOf({ documentId, pageId }) : null),
    [store, documentId],
  )
  const [viewports] = useState(createScaleViewportCache)
  const [viewportVersion, setViewportVersion] = useState(0)
  const asked = useRef(new Set<string>())
  // The current page's file, read when wanted (once per file).
  const current = options.pageId ? fileOf(options.pageId) : null
  const currentFile = useRef(current)
  currentFile.current = current
  const currentAssetId = current?.assetId ?? null
  viewports.setCurrent(currentAssetId, wanted)
  useEffect(() => {
    const file = currentFile.current
    if (!wanted || !file || asked.current.has(file.assetId)) return
    const read = () => {
      if (asked.current.has(file.assetId)) return
      asked.current.add(file.assetId)
      void readFileViewports(file.assetId, () => file.bytes()).then((result) => {
        if (viewports.complete(file.assetId, result)) setViewportVersion((version) => version + 1)
      })
    }
    const presentationId = options.passivePresentationId
    if (!presentationId) {
      read()
      return
    }
    return scheduleScaleViewportRead(
      read,
      (listener) => pdfLiveCameras.subscribe(presentationId, listener),
      PDF_PAGE_VIEW.viewRestMs,
    )
  }, [wanted, currentAssetId, options.passivePresentationId, viewports])
  const pages = document?.pages
  // `textVersion`: a page's text arrived, so the rows are read again.
  const cache = useMemo(
    () => new Map<string, PdfScaleSuggestion[]>(),
    [pages, pageText, currentAssetId, viewportVersion, fileOf, textVersion],
  )
  return useCallback(
    (pageId: string): PdfScaleSuggestion[] => {
      const kept = cache.get(pageId)
      if (kept) return kept
      if (!pages?.some((candidate) => candidate.id === pageId)) return []
      const file = fileOf(pageId)
      const runs = pageText?.runs(pageId)
      const found = scaleSuggestions(
        scaleTextMatches(runs ?? []),
        (file && viewports.get(file.assetId)?.[file.sourceIndex]) ?? [],
      )
      // A page whose text is still loading is asked again when it arrives.
      if (runs) cache.set(pageId, found)
      return found
    },
    [cache, pages, pageText, viewports, fileOf],
  )
}
