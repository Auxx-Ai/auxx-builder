/**
 * What a board tab reads of its clips' PDFs: the background reader (open PDFs live from the
 * session, others from the library, read again when the library changes), the clips' page tiles
 * (shared with the PDF tabs' when the session lends its reader), the drawing index's callouts
 * (`BoardReferenceCache`), and `drawVersion`, which changes whenever any of them has something new
 * to draw.
 *
 * In a project the reader also opens the sheet files of the register's revisions (`sf-<sha256>`
 * documents, `createSheetFileSource`), so a clip of a sheet's revision draws, and the resolver
 * reads the register each clip's PDF belongs to (`ClipSourceResolver.registerOf`): Pin and Follow
 * compare a sheet's clip with the sheet's current revision.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { usePlatform } from '../../platform/platform-context'
import { createPdfDocumentReader, type PdfDocumentReader } from '../agent/document-reader'
import { appBatchLinkIndex } from '../batch-link/index-source'
import type { PdfDocument } from '../model/document'
import { findPdfPage } from '../model/page-versions'
import { isSheetFileDocumentId } from '../../persistence/sheet-file-ref'
import { createSheetFileSource, type PdfSheetFileSource } from '../project/sheet-file-source'
import { BoardReferenceCache } from './board-references'
import {
  CLIP_SOURCE_MISSING,
  CLIP_SOURCE_NOT_IN_CLOUD,
  type ClipSourceMissing,
  ClipSourceResolver,
} from './clip-sources'
import { type ClipReaderHandle, ClipTileLayer } from './clip-tiles'
import {
  type ClipSnapSource,
  createClipSnapSource,
  snapperOf,
  type StripSnapper,
} from './strip-snap'

export interface BoardSourcesInput {
  presentationId: string
  library: ReturnType<typeof usePlatform>['library']
  assets: ReturnType<typeof usePlatform>['assets']
  /** The platform's project sheet storage (sheet files of a register's revisions); absent: none. */
  projectSheets?: ReturnType<typeof usePlatform>['projectSheets'] | null
  /** A PDF open in this app as it is now, or null; `liveVersion` changes with every edit. */
  liveDocument(documentId: string): PdfDocument | null
  liveVersion: number
  /** The PDF session's shared reader of a PDF's pages (drawn in workers), if lent. */
  sharedReader?(document: PdfDocument, holder: string): ClipReaderHandle | null
}

export interface BoardSources {
  reader: PdfDocumentReader
  /** Project-owned sheet files: their bytes (export) and the register a PDF belongs to. */
  sheetFiles: PdfSheetFileSource
  sources: ClipSourceResolver
  tiles: ClipTileLayer
  references: BoardReferenceCache
  /** Where the Perimeter strip tool snaps on a clip's page (the PDF snap engine). */
  stripSnap: StripSnapper
  /** A clip's PDF and its linework to snap to (Edit sketch on a clip). */
  snapSource: ClipSnapSource
  /** A PDF by id: live when open here, else read. */
  readDocument(id: string): Promise<PdfDocument | null>
  /** A page's rotation (its /Rotate) as read now: clips show pages as displayed. */
  rotationOf(documentId: string, pageId: string): number
  /** Changes when a source arrived or changed (draw again). */
  drawVersion: number
}

export function useBoardSources(input: BoardSourcesInput): BoardSources {
  const { library, assets, presentationId } = input
  const projectSheets = input.projectSheets ?? null
  const latest = useRef(input)
  latest.current = input
  const [drawVersion, setDrawVersion] = useState(0)
  const redraw = useCallback(() => setDrawVersion((version) => version + 1), [])

  const sheetFiles = useMemo(
    () => createSheetFileSource({ library, storage: projectSheets }),
    [library, projectSheets],
  )
  const reader = useMemo(
    () =>
      createPdfDocumentReader({
        library: {
          entries: () => library.listLibrary(),
          readPdf: (id) => library.readPdf(id),
          async bytes(assetId) {
            const blob = await assets.get(assetId).catch(() => null)
            return blob ? new Uint8Array(await blob.arrayBuffer()) : null
          },
        },
        maxKept: 4,
        sheetFiles,
      }),
    [library, assets, sheetFiles],
  )
  useEffect(() => () => reader.dispose(), [reader])
  // BA14: a clip whose PDF the library lacks, on a board that is a cloud document, shows
  // "Source PDF not in the cloud"; on a board of this device, that the library lacks it.
  const missing = useCallback<ClipSourceMissing>(
    async (documentId) => {
      // A sheet file is no library entry: the reader's reason stands (not on this device).
      if (isSheetFileDocumentId(documentId)) return null
      const entries = await library.listLibrary()
      if (entries.some((entry) => entry.id === documentId)) return null
      const board = entries.find((entry) => entry.id === presentationId)
      return board?.cloud ? CLIP_SOURCE_NOT_IN_CLOUD : CLIP_SOURCE_MISSING
    },
    [library, presentationId],
  )
  const sources = useMemo(
    () =>
      new ClipSourceResolver(
        reader,
        (id) => latest.current.liveDocument(id),
        redraw,
        missing,
        async (id) => (await sheetFiles.registerOfDocument(id))?.sheets ?? null,
      ),
    [reader, redraw, missing, sheetFiles],
  )
  const tiles = useMemo(
    () =>
      new ClipTileLayer({
        source: (id) => sources.get(id),
        readerOf: (document, source) =>
          latest.current.sharedReader?.(document, `board:${presentationId}`) ?? {
            reader: source.reader(),
            release() {},
          },
      }),
    [sources, presentationId],
  )
  const snapSource = useMemo(() => createClipSnapSource((id) => sources.get(id)), [sources])
  const stripSnap = useMemo(() => snapperOf(snapSource), [snapSource])
  // Resumed on mount: StrictMode's cleanup of a kept instance disposed it (`resume`).
  useEffect(() => {
    tiles.resume()
    return () => tiles.dispose()
  }, [tiles])
  // The drawing index's callouts of the clips' PDFs (DB8, DB9: anchors and automatic connectors).
  const readDocument = useCallback(
    async (id: string) => {
      const live = latest.current.liveDocument(id)
      if (live) return live
      const target = await reader.target(null, id)
      return 'refusal' in target ? null : target.document
    },
    [reader],
  )
  const references = useMemo(
    () => new BoardReferenceCache(readDocument, appBatchLinkIndex, redraw),
    [readDocument, redraw],
  )
  useEffect(() => () => references.dispose(), [references])
  useEffect(() => {
    const again = () => {
      sources.invalidate()
      redraw()
    }
    const other = library.subscribe(again)
    const own = library.subscribeOwnWrites(again)
    return () => {
      other()
      own()
    }
  }, [library, sources, redraw])
  // A PDF open here changed: its clips draw its markups as they are now.
  useEffect(redraw, [input.liveVersion, redraw])

  const rotationOf = useCallback(
    (documentId: string, pageId: string) => {
      const document = sources.document(documentId)
      return document ? (findPdfPage(document, pageId)?.rotation ?? 0) : 0
    },
    [sources],
  )
  return {
    reader,
    sheetFiles,
    sources,
    tiles,
    references,
    stripSnap,
    snapSource,
    readDocument,
    rotationOf,
    drawVersion,
  }
}
