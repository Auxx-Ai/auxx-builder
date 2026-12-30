/**
 * The overlay of another revision on a project tab in the PDF app (`./revision-overlay.ts`): the
 * store's state over the tab's project as the pane's live overlay (`LiveSheetOverlayProps`, drawn
 * by `LiveSheetOverlay`) with the Overlay menu's look (opacity, compare and its swipe, tint,
 * placement: `LiveOverlaySettings`), the overlaid revision's page read as a board clip's or a live
 * overlay's source is (the background document reader with the project's sheet files,
 * `ClipSourceResolver`, `LiveOverlaySources`: tiles from the one page tile cache), held while the
 * overlay is shown. Escape exits (not while typing, and not when something else took it first).
 */
import { listenAppWindows } from '../../app-windows/listen'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectDocument } from '../../persistence/project-document'
import { usePlatform } from '../../platform/platform-context'
import { createPdfDocumentReader } from '../agent/document-reader'
import type { PageAsStored } from '../compare/alignment'
import { ClipSourceResolver } from '../board/clip-sources'
import type { ClipReaderHandle } from '../board/clip-tiles'
import type { PdfDocument, PdfPage } from '../model/document'
import { createSheetFileSource } from '../project/sheet-file-source'
import {
  type LiveOverlaySettings,
  type OverlayColorPair,
  colorOverlayPages,
  overlayColorsOf,
} from './live-overlay'
import type { LiveSheetOverlayProps } from './live-overlay-layer'
import { LiveOverlaySources } from './live-overlay-sources'
import {
  type RevisionOverlayModel,
  type RevisionOverlayState,
  type RevisionOverlayStore,
  revisionOverlayModel,
  revisionOverlayPlacement,
  revisionOverlayStore,
} from './revision-overlay'

export interface RevisionOverlayHost {
  /** The overlay shown (`useRevisionOverlayState`), or null. */
  state: RevisionOverlayState | null
  /** The Overlay menu's look (the live overlay store's settings, OV4). */
  settings: LiveOverlaySettings
  /** The overlays' color pair (`pdfMarkup.overlayColors`). */
  pair: OverlayColorPair
  /** A drag of the swipe's edge (the live overlay store's `set`). */
  onSwipe?: LiveSheetOverlayProps['onSwipe']
  /** The project of the overlay's tab now, or null. */
  project(documentId: string): ProjectDocument | null
  /** A page of the tab's view (its size), or null. */
  page(documentId: string, pageId: string): PdfPage | null
  /** A revision of a sheet of the tab as a page (its size and rotation), or null. */
  revisionPage(documentId: string, pageId: string): PageAsStored | null
  /** Reads the sizes of the sheet's revisions, for a revision outside the tab's view. */
  readRevisionSizes(documentId: string, pageId: string): Promise<void>
  /** A PDF open in this app as it is now, or null. */
  liveDocument(documentId: string): PdfDocument | null
  /** The PDF session's shared reader of a PDF's pages, if lent. */
  sharedReader?(document: PdfDocument, holder: string): ClipReaderHandle | null
  store?: RevisionOverlayStore
}

export interface RevisionOverlayData {
  /** The overlay as the tab's pane draws it, or null. */
  pane: (LiveSheetOverlayProps & { documentId: string }) | null
  /** The overlay's words and alignment, or null. */
  model: RevisionOverlayModel | null
}

export function useRevisionOverlay(host: RevisionOverlayHost): RevisionOverlayData {
  const { library, assets, projectSheets } = usePlatform()
  const { state, settings, onSwipe, pair } = host
  const store = host.store ?? revisionOverlayStore()
  const project = state ? host.project(state.documentId) : null
  const page = state ? host.page(state.documentId, state.pageId) : null
  const overlaidPage = state ? host.revisionPage(state.documentId, state.overlaidPageId) : null
  const model = useMemo(
    () => (state ? revisionOverlayModel(state, project, page, overlaidPage) : null),
    [state, project, page, overlaidPage],
  )
  const on = !!model
  const latest = useRef(host)
  latest.current = host
  // The overlaid revision may be outside the tab's view: its size and rotation place it.
  const [, sizesRead] = useState(0)
  const documentId = state?.documentId
  const overlaidPageId = state?.overlaidPageId
  useEffect(() => {
    if (!on || !documentId || !overlaidPageId) return
    let live = true
    latest.current
      .readRevisionSizes(documentId, overlaidPageId)
      .catch(() => {})
      .then(() => {
        if (live) sizesRead((reads) => reads + 1)
      })
    return () => {
      live = false
    }
  }, [on, documentId, overlaidPageId])
  const [sources, setSources] = useState<LiveOverlaySources | null>(null)
  useEffect(() => {
    if (!on) return
    const reader = createPdfDocumentReader({
      library: {
        entries: () => library.listLibrary(),
        readPdf: (id) => library.readPdf(id),
        async bytes(assetId) {
          const blob = await assets.get(assetId).catch(() => null)
          return blob ? new Uint8Array(await blob.arrayBuffer()) : null
        },
      },
      sheetFiles: createSheetFileSource({ library, storage: projectSheets ?? null }),
      maxKept: 2,
    })
    let made: LiveOverlaySources | null = null
    const resolver = new ClipSourceResolver(
      reader,
      (id) => latest.current.liveDocument(id),
      () => made?.changed(),
    )
    made = new LiveOverlaySources({
      source: (id) => resolver.get(id),
      readerOf: (document, source) =>
        latest.current.sharedReader?.(document, 'revision-overlay') ?? {
          reader: source.reader(),
          release() {},
        },
    })
    setSources(made)
    return () => {
      made?.dispose()
      reader.dispose()
      setSources(null)
    }
  }, [on, library, assets, projectSheets])
  // Escape exits, unless typing or another handler took it.
  useEffect(() => {
    if (!on) return
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      if (target?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"]'))
        return
      store.set(null)
    }
    return listenAppWindows('window', 'keydown', key)
  }, [on, store])
  const pane = useMemo(() => {
    if (!model || !sources || !state) return null
    // A revision draws Two colors by default.
    const colors = overlayColorsOf(settings, { kind: 'revision', sources: 1, pair })
    return {
      documentId: state.documentId,
      views: colorOverlayPages(model.views, colors),
      settings,
      colors,
      placement: revisionOverlayPlacement(settings),
      sources,
      ...(onSwipe && { onSwipe }),
    }
  }, [model, sources, state, settings, onSwipe, pair])
  return { pane, model }
}
