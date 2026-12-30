/**
 * The PDF app's **Split by discipline**: listens for requests (`openVolumeSplit`,
 * `src/shell/volume-split-request.ts`), reads the volume (its open tab's document, else the
 * library's), its stored drawing index, its file's bookmarks (from its reader when it is open) and
 * its home project, shows the review (`VolumeSplitDialog`) and runs the split (`runVolumeSplit`),
 * then tells it in a toast with Undo (`undoVolumeSplitRun`). While the volume's pages are still
 * being indexed the review reads again on each write of the index. Mounted once by the PDF app.
 */
import { useEffect, useRef, useState } from 'react'
import type { PdfReader } from '../../integrations/pdf'
import { usePlatform } from '../../platform/platform-context'
import { pdfLibraryImporter } from '../../platform/pdf-library-importer'
import { sharedSetEditor } from '../../persistence/set-editor'
import { onVolumeSplitRequest, requestVolumeSplit } from '../../shell/volume-split-request'
import { toast } from '../../ui/components/sonner'
import { readDocumentIndex } from '../drawing-index/index-view'
import { useDrawingIndexStore } from '../drawing-index/use-drawing-index'
import type { PdfDocument } from '../model/document'
import { storedPdfDocuments } from '../project/stored-documents'
import { importPdfIntoLibrary } from '../session/library-import'
import { volumeSplitRefusal } from './apply'
import { volumeSplitOf } from './detect'
import { volumeSplitPages } from './review-model'
import {
  runVolumeSplit,
  undoVolumeSplitRun,
  type VolumeSplitDeps,
  volumeNameOf,
  volumeSplitSizeRefusal,
} from './run'
import { VolumeSplitDialog, type VolumeSplitReview } from './split-dialog'
import { VOLUME_SPLIT_ENCRYPTED_REASON } from './write'

/**
 * Opens Split by discipline on PDF `documentId` (of project `projectId`, else its home project)
 * in the PDF app; true when the app's host took it, false when it waits for the PDF app to mount
 * (the caller shows the document in the PDF app then). Auto-setup's row, the intake toast and
 * the member menus call this.
 */
export const openVolumeSplit = (documentId: string, projectId?: string): boolean =>
  requestVolumeSplit({ documentId, ...(projectId ? { projectId } : {}) })

/** Why a split's source opens read only (Open source, the Inspector's Split from row). */
export const VOLUME_SPLIT_SOURCE_READ_ONLY =
  'This PDF was split into files and is kept as their source. Work on the split files.'

export interface VolumeSplitHostProps {
  /** The document of an open tab (its live edits), or null. */
  documentOf(documentId: string): PdfDocument | null
  /** The reader of an open document (bookmarks, thumbnails), or null. */
  readerOf(documentId: string): PdfReader | null
  /** A PDF file's bytes by asset id (the session's: a tab's own copy, else the asset store). */
  assetBytes(assetId: string): Promise<Uint8Array | null>
  /**
   * Whether the volume's file is encrypted (the form field cache), asked when the volume is open;
   * otherwise the writer refuses an encrypted file when Split runs.
   */
  isEncrypted?(document: PdfDocument): Promise<boolean>
}

interface Shown {
  documentId: string
  projectId: string | null
  review: VolumeSplitReview | null
}

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

export function VolumeSplitHost(props: VolumeSplitHostProps) {
  const { library, assets, capabilities } = usePlatform()
  const store = useDrawingIndexStore()
  const [shown, setShown] = useState<Shown | null>(null)
  const latest = useRef(props)
  latest.current = props
  const [tick, setTick] = useState(0)

  useEffect(
    () =>
      onVolumeSplitRequest((request) =>
        setShown({
          documentId: request.documentId,
          projectId: request.projectId ?? null,
          review: null,
        }),
      ),
    [],
  )

  // Read the volume, its index and its project; again on each index write while it indexes.
  const documentId = shown?.documentId ?? null
  const requestedProject = shown?.projectId ?? null
  useEffect(() => {
    if (!documentId) return
    let live = true
    void (async () => {
      const { documentOf, readerOf, isEncrypted } = latest.current
      const document =
        documentOf(documentId) ??
        (await storedPdfDocuments(library, [documentId]).catch(() => null))?.get(documentId) ??
        null
      if (!live) return
      if (!document) {
        toast.error('This PDF could not be read.')
        setShown(null)
        return
      }
      let projectId = requestedProject
      if (!projectId) {
        const projects = await library.projectsContaining(documentId).catch(() => [])
        projectId = projects.find((project) => !project.reference)?.id ?? null
      }
      const project = projectId
        ? await sharedSetEditor(library)
            .read(projectId)
            .catch(() => null)
        : null
      const reader = readerOf(documentId)
      const [index, bookmarks, encrypted] = await Promise.all([
        readDocumentIndex(document, store),
        reader ? reader.bookmarks().catch(() => []) : Promise.resolve([]),
        // Asked of an open volume only: its fields are read already, or cheaply.
        isEncrypted && reader ? isEncrypted(document).catch(() => false) : Promise.resolve(false),
      ])
      if (!live) return
      const split = volumeSplitOf(document, index, { project, bookmarks })
      const refusal =
        (!project ? 'This PDF is not in a project of its own, so it cannot be split.' : null) ??
        (project ? volumeSplitRefusal(project, documentId) : null) ??
        volumeSplitSizeRefusal(document, capabilities.userFiles) ??
        (encrypted ? VOLUME_SPLIT_ENCRYPTED_REASON : null)
      setShown((current) =>
        current?.documentId === documentId
          ? {
              ...current,
              projectId,
              review: { document, split, pages: volumeSplitPages(document, index), refusal },
            }
          : current,
      )
    })()
    return () => {
      live = false
    }
  }, [documentId, requestedProject, library, store, capabilities.userFiles, tick])

  const indexing = shown?.review?.split?.state === 'indexing'
  const assetId = shown?.review?.document.source.assetId ?? null
  useEffect(() => {
    if (!store || !indexing || !assetId) return
    return store.subscribe((change) => {
      if (!change.assetId || change.assetId === assetId) setTick((n) => n + 1)
    })
  }, [store, indexing, assetId])

  const deps = (): VolumeSplitDeps => ({
    editor: sharedSetEditor(library),
    library,
    fileBytes: (document) => latest.current.assetBytes(document.source.assetId),
    importPdf: async (fileName, bytes) => {
      const lent = pdfLibraryImporter()
      const load = lent
        ? await lent()
        : (name: string, data: Uint8Array) => importPdfIntoLibrary({ library, assets }, name, data)
      return load(fileName, bytes)
    },
    desktop: capabilities.userFiles,
  })

  return (
    <VolumeSplitDialog
      open={!!shown}
      onOpenChange={(open) => {
        if (!open) setShown(null)
      }}
      review={shown?.review ?? null}
      reader={documentId ? props.readerOf(documentId) : null}
      onSplit={async (files, { signal, onProgress }) => {
        const review = shown?.review
        const projectId = shown?.projectId
        if (!review || !projectId) return { ok: false, reason: 'This PDF is not in a project.' }
        const volume = review.document
        const run = deps()
        const done = await runVolumeSplit(run, {
          setId: projectId,
          volume,
          files,
          signal,
          onProgress,
        }).catch((error: unknown) => ({
          ok: false as const,
          reason: messageOf(error, 'The PDF could not be split.'),
        }))
        if (done.ok) {
          const name = volumeNameOf(volume)
          toast.success(`${done.label}.`, {
            action: {
              label: 'Undo',
              onClick: () =>
                void undoVolumeSplitRun(run, projectId, volume.documentId, name).then((refusal) => {
                  if (refusal) toast.error(refusal)
                }),
            },
          })
        }
        return done
      }}
    />
  )
}
