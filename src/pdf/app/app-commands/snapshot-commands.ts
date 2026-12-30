/**
 * Snapshot's copy (PSA-2/3), out of `pdf-app.tsx`. The root builds it once per render with that
 * render's values, as the closure it replaces read them.
 */
import { toast } from '../../../ui/components/sonner'
import { isTouchPointer } from '../../../ui/lib/pointer-kind'
import { browserFontSource } from '../../../integrations/pdf/fonts'
import {
  markupClipboard,
  readMarkupClipboard,
  writeMarkupClipboard,
} from '../../clipboard/clipboard'
import { COPY_IMAGE_REASONS, copyableImageAsset } from '../../clipboard/copy-image'
import { writeSnapshotCopy } from '../../clipboard/system-clipboard'
import { browserExportImageEditor, runPdfExport } from '../../export'
import {
  appMarkupTypeMemory,
  SNAPSHOT_TYPE_MEMORY_KEY,
  toolMarkupTypeId,
  typedMarkupStyles,
} from '../../markup-types/tool-type'
import { pdfCanvas } from '../../markups/render/markup-pictures'
import { newPdfId, type PdfDocument } from '../../model/document'
import { markupTypeById } from '../../model/markup-type'
import { PDF_MISSING_FILE_MESSAGE, type PdfSession } from '../../session/pdf-session'
import {
  appMarkupAuthor,
  appMarkupStyleDefaults,
  draftRefusal,
  markupFromDraft,
  resolveMarkupAuthor,
} from '../../tools/common'
import { type PdfSnapshotRegion, snapshotStampDraft } from '../../tools/snapshot'
import { snapshotPageDocument } from '../store-reads'
import type { SheetStores } from '../use-sheet-stores'
import type { HiddenDrawing } from '../use-hidden-drawing'

/** How the copy is pasted: with a finger there is no key for it. */
const pasteHint = () =>
  isTouchPointer() ? 'Paste it from the Modify tab.' : 'Paste it with ⌘/Ctrl V.'

export interface SnapshotCommandsDeps {
  session: PdfSession | null
  sheetStores: Pick<SheetStores, 'storeFor'>
  activeId: string | null
  activeDocument: PdfDocument | null
  hiddenLayerIds: ReadonlySet<string>
  hiddenDrawing: Pick<HiddenDrawing, 'noteSnapshot'>
  /** Read when the export runs (the root's `latestFormLinkContext.current`). */
  formLinkContext: () => Parameters<typeof runPdfExport>[2]['formLinkContext']
  setClipboardVersion: (update: (version: number) => number) => void
}

export function createSnapshotCommands(deps: SnapshotCommandsDeps) {
  const {
    session,
    sheetStores,
    activeId,
    activeDocument,
    hiddenLayerIds,
    hiddenDrawing,
    formLinkContext,
    setClipboardVersion,
  } = deps
  /**
   * Snapshot: the region is cut from its page with the shown markups flattened into it (as Export
   * PDF flattened draws them) and copied to the markup clipboard as a stamp, not placed: ⌘/Ctrl V,
   * Edit › Paste or Paste Special places it (Bluebeam's Snapshot copies too). A loading toast runs
   * until the system clipboard holds the picture too.
   */
  const copySnapshot = async (region: PdfSnapshotRegion) => {
    const progress = toast.loading('Copying snapshot…')
    // HS5: a snapshot cuts the whole page, so hidden drawing items in its area come back.
    hiddenDrawing.noteSnapshot(region.pageId, {
      minX: region.x,
      minY: region.y,
      maxX: region.x + region.widthMm,
      maxY: region.y + region.heightMm,
    })
    // The system clipboard is written first, while the release still counts as the user's action;
    // its picture follows when drawn (a promise the browser waits for).
    const copyId = newPdfId()
    let picture!: {
      resolve: (png: Blob) => void
      reject: (error: unknown) => void
    }
    const png = new Promise<Blob>((resolve, reject) => {
      picture = { resolve, reject }
    })
    png.catch(() => undefined)
    const written = writeSnapshotCopy(png, copyId)
    const id = activeId
    const store = sheetStores.storeFor(id)
    // The page as a document of its own file with its markups (a project's sheet file), else
    // refused in the store's wording; the copy names the tab's view.
    const source =
      id && store
        ? await snapshotPageDocument(store, { documentId: id, pageId: region.pageId })
        : { refusal: PDF_MISSING_FILE_MESSAGE }
    if ('refusal' in source || !session || !store) {
      const message = 'refusal' in source ? source.refusal : PDF_MISSING_FILE_MESSAGE
      picture.reject(new Error(message))
      return void toast.error(message, { id: progress })
    }
    const { document, bytes: sourceBytes } = source
    try {
      const shown = document.records.markups.some(
        (markup) => markup.pageId === region.pageId && !hiddenLayerIds.has(markup.layerId),
      )
      const flattened = shown
        ? await runPdfExport(document, sourceBytes, {
            mode: 'flattened',
            pageIds: [region.pageId],
            layerIds: document.layers
              .filter((layer) => !hiddenLayerIds.has(layer.id))
              .map((layer) => layer.id),
            fonts: browserFontSource(),
            assetBytes: (assetId) => session.assetBytes(assetId),
            imageEditor: browserExportImageEditor(),
            formLinkContext: formLinkContext(),
            fileName: '',
          })
        : null
      if (flattened?.status === 'failed') throw new Error(flattened.message)
      // The stamp Type picked in the Snapshot tool's bar styles the snapshot and travels with it on
      // the clipboard; None: the system default.
      const remembered = activeDocument
        ? toolMarkupTypeId(activeDocument, 'stamp', appMarkupTypeMemory, SNAPSHOT_TYPE_MEMORY_KEY)
        : null
      const markupType = remembered ? markupTypeById(document.records, remembered, 'stamp') : null
      const markupTypeId = markupType ? markupType.id : null
      const draft = await snapshotStampDraft({
        document,
        sourceBytes,
        ...(flattened?.status === 'done' ? { pageBytes: flattened.bytes } : {}),
        region,
        port: session,
        styles: typedMarkupStyles(appMarkupStyleDefaults, document, () => markupTypeId),
        markupTypeId,
        // The Type's color mode (a "Red overlay"), else white transparent; once pasted the funnel
        // keeps it in step with the Type.
        ...(markupType?.pictureColors ? { colors: markupType.pictureColors } : {}),
      })
      const refusal = draftRefusal(draft)
      if (refusal) throw new Error(refusal)
      const author = await resolveMarkupAuthor(appMarkupAuthor())
      const stamp = markupFromDraft(draft, {
        id: newPdfId(),
        author,
        now: new Date().toISOString(),
      })
      const clipboard = markupClipboard(store.viewOf(), [stamp])
      if (!clipboard) throw new Error('Nothing to copy.')
      writeMarkupClipboard({ ...clipboard, copyId })
      setClipboardVersion((version) => version + 1)
      const asset = copyableImageAsset(stamp)
      const bytes = asset ? await session.assetBytes(asset.assetId) : null
      if (!bytes) throw new Error(COPY_IMAGE_REASONS.missing)
      const canvas = await pdfCanvas(bytes, '#ffffff')
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('The snapshot could not be drawn.')
      picture.resolve(blob)
    } catch (error) {
      picture.reject(error)
      if (readMarkupClipboard()?.copyId !== copyId)
        return void toast.error(error instanceof Error ? error.message : String(error), {
          id: progress,
        })
    }
    // The app's copy is made: only the picture for other programs can fail, and the copy pastes.
    const refusal = await written
    if (refusal)
      toast.warning(
        `Snapshot copied. ${pasteHint()} Its picture could not be put on the system clipboard, so other programs cannot paste it (${refusal}).`,
        { id: progress },
      )
    else toast.success(`Snapshot copied. ${pasteHint()}`, { id: progress })
  }
  return { copySnapshot }
}
