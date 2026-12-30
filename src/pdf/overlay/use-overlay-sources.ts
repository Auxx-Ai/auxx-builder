/**
 * The readers of the pages a layer draws from other PDFs (`LiveOverlaySources`): made while `on`,
 * let go when it turns off. The live overlays and the stitched neighbours each hold their own; the
 * tiles are the tabs' own either way.
 */
import { useEffect, useRef, useState } from 'react'
import { usePlatform } from '../../platform/platform-context'
import { createPdfDocumentReader } from '../agent/document-reader'
import { ClipSourceResolver } from '../board/clip-sources'
import type { ClipReaderHandle } from '../board/clip-tiles'
import type { PdfDocument } from '../model/document'
import { createSheetFileSource } from '../project/sheet-file-source'
import { LiveOverlaySources } from './live-overlay-sources'

export interface OverlaySourcesHost {
  library: ReturnType<typeof usePlatform>['library']
  assets: ReturnType<typeof usePlatform>['assets']
  /** A PDF open in this app as it is now, or null. */
  liveDocument(documentId: string): PdfDocument | null
  /** The PDF session's shared reader of a PDF's pages (drawn in workers), if lent. */
  sharedReader?(document: PdfDocument, holder: string): ClipReaderHandle | null
  /** Names this layer's hold on a shared reader. */
  holder: string
}

export function useOverlaySources(on: boolean, host: OverlaySourcesHost) {
  const { library, assets } = host
  // A clip of a register sheet's revision names a sheet file, drawn from the sheet storage.
  const { projectSheets } = usePlatform()
  const [sources, setSources] = useState<LiveOverlaySources | null>(null)
  const latest = useRef(host)
  latest.current = host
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
      maxKept: 4,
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
        latest.current.sharedReader?.(document, latest.current.holder) ?? {
          reader: source.reader(),
          release() {},
        },
    })
    setSources(made)
    const unsubscribe = library.subscribe(() => {
      resolver.invalidate()
      made?.changed()
    })
    return () => {
      unsubscribe()
      made?.dispose()
      reader.dispose()
      setSources(null)
    }
  }, [on, library, assets, projectSheets])
  return sources
}
