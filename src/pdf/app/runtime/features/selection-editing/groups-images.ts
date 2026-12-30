/**
 * Groups and images (pdf-app-split.md wave 2, the Colors… dialog of pdf-snapshot-appearance.md
 * PSA-3): the group command reasons, images in (the picker, a drop and a paste), Copy as image and
 * Image pages, Stamp from file, the placed images' commands and the Colors… and Recent images
 * dialogs' state.
 *
 * Every command reads `deps()` once when it is called (the latest render's values, as the root's
 * closures did for the render they were made in). The Colors… dialog and Recent images open state
 * are the feature's cells; the image commands of `app-commands/image-commands.ts` are built at
 * call time from `deps()`.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import { cellSetter, type Setter } from '../../../../../runtime/core/cell-setter'
import type { StoreCell } from '../../../../../runtime/core/store'
import type { PdfImageCodec } from '../../../../../images/import-image'
import { openDroppedByPath } from '../../../../../platform/dropped-files'
import type { Platform } from '../../../../../platform/platform'
import { fileDropKind } from '../../../../../shell/file-drop/rules'
import type { FileDropPoint, FileDropTarget } from '../../../../../shell/ui/file-drop/targets'
import { toast } from '../../../../../ui/components/sonner'
import { requestPdfOpen } from '../../../../../ui/pdf-open/pdf-open'
import { selectedGroupId } from '../../../../commands/group-rules'
import {
  imageCommandEdits,
  imageCommandReason,
  type PdfDocumentImage,
  type PdfImageCommand,
  replaceImageEdit,
  selectedImages,
} from '../../../../commands/image'
import { setMarkupGeometriesMutation } from '../../../../commands/markups'
import { groupCommandReason } from '../../../../edit'
import type { PdfSelectionContent, PdfSelectionStore } from '../../../../interaction/selection'
import { pdfCommandRefusal } from '../../../../inspector/run-command'
import type { PdfDocument } from '../../../../model/document'
import type { PdfMarkup } from '../../../../model/markup'
import { openPickedFile, type PdfFileCommandHost } from '../../../../session/file-commands'
import { type PdfPageAddition, pdfPageCount } from '../../../../session/page-files'
import type { PdfSession } from '../../../../session/pdf-session'
import { colorableSnapshots } from '../../../../snapshot-colors/commands'
import {
  appMarkupAuthor,
  appMarkupStyleDefaults,
  commitMarkupDrafts,
} from '../../../../tools/common'
import {
  IMAGE_FILE_ACCEPT,
  type PdfImageInput,
  pdfImageCropTool,
  pdfImageTool,
  placedImageDrafts,
  storedImageSizeMm,
  storeImageFile,
} from '../../../../tools/image'
import { pdfStampTool, storeStampFile } from '../../../../tools/stamp'
import { refuseOr, toastError } from '../../../app-helpers'
import { createImageCommands } from '../../../app-commands/image-commands'
import type { DialogRequests, DialogRequestSetter } from '../../../dialog-requests'
import { photoFromCamera } from '../../../pdf-app-support/files'
import type { PdfOneOffRun } from '../../../pdf-app-support/one-off-run'
import type { PdfPanePointer } from '../../../pdf-pane'
import type { SheetStores } from '../../../use-sheet-stores'
import { definePdfAppFeature } from '../feature'

/** A page point of a tab (the root's `pointer.current`). */
export type TabPointer = (PdfPanePointer & { presentationId: string }) | null

/** The snapshots the Colors… dialog edits, with what it opened with; null: closed. */
export type ColorsDialogRequest = { documentId: string; markups: PdfMarkup[] } | null

/** What the groups and images read from the root's render. */
export interface GroupsImagesDeps {
  session: PdfSession | null
  sheetStores: Pick<SheetStores, 'viewOf' | 'run'> & Partial<Pick<SheetStores, 'storeFor'>>
  runFor: SheetStores['runFor']
  activeId: string | null
  activePresentationId: string | null
  activeDocument: PdfDocument | null
  selection: PdfSelectionStore | null
  selected: Pick<PdfSelectionContent, 'ids'>
  files: Platform['files']
  documentFiles: Platform['documentFiles']
  imageCodec: PdfImageCodec
  imagePages: DialogRequests['imagePages']
  setImagePages: DialogRequestSetter<DialogRequests['imagePages']>
  noTemplateOnce: boolean
  host: () => PdfFileCommandHost | null
  selectedMarkupList: () => PdfMarkup[]
  currentPageNow: () => string | null
  startHostedTool: (tool: { id: string }, run?: Omit<PdfOneOffRun, 'tool'>) => void
  endTool: () => void
  /** The page point under the pointer (the root's ref). */
  pointer: { readonly current: TabPointer }
  /** The image a crop session edits, selected again when it ends (the root's ref). */
  cropped: { current: string | null }
}

export interface GroupsImagesApi extends FeatureInstance {
  readonly colorsDialog: StoreCell<ColorsDialogRequest>
  readonly setColorsDialog: Setter<ColorsDialogRequest>
  readonly recentImagesOpen: StoreCell<boolean>
  readonly setRecentImagesOpen: Setter<boolean>
  /** Image files read and stored, in order; a refusal or a reduction is said in a toast. */
  storeImages: (picked: readonly File[]) => Promise<PdfImageInput[]>
  pickImages: (camera?: boolean) => Promise<void>
  openSnapshotColors: () => void
  placeDocumentImage: (image: PdfDocumentImage) => Promise<void>
  copySelectionAsImage: () => Promise<void>
  confirmImagePages: ReturnType<typeof createImageCommands>['confirmImagePages']
  pickStampFile: () => Promise<void>
  placeImageFiles: (picked: readonly File[], at: TabPointer, pasted?: boolean) => Promise<void>
  runImageCommand: (command: PdfImageCommand, ids?: readonly string[]) => Promise<void>
  /** Images dropped on the pages land on the page under the pointer; PDFs ask at the drop point. */
  dropOnPage: (files: File[], at?: FileDropPoint) => void
  cancelImagePages: () => void
}

/** The group commands' reasons and the edited group's name, from the render's selection. */
export function groupReasonsOf(
  activeDocument: PdfDocument | null,
  selected: Pick<PdfSelectionContent, 'ids' | 'editGroupId'>,
) {
  const editGroupState = selected.editGroupId ?? null
  const groupReason = activeDocument
    ? groupCommandReason(activeDocument, selected.ids, 'group')
    : null
  const ungroupReason = activeDocument
    ? groupCommandReason(activeDocument, selected.ids, 'ungroup')
    : null
  const editGroupReason =
    activeDocument && selectedGroupId(activeDocument.records, selected.ids)
      ? null
      : 'Select a group to edit'
  const editedGroupName = editGroupState
    ? (activeDocument?.records.groups.find((group) => group.id === editGroupState)?.name ?? '')
    : null
  return { editGroupState, groupReason, ungroupReason, editGroupReason, editedGroupName }
}

/**
 * The page drop target of the active tab; null with no tab. Standalone PDF tabs (`canInsertPages`)
 * also accept `.pdf` drops so the drop menu can offer inserting pages.
 */
export function pageFileDropOf(
  activeId: string | null,
  dropOnPage: (files: File[], at: FileDropPoint) => void,
  canInsertPages = true,
): FileDropTarget | null {
  if (!activeId) return null
  if (!canInsertPages) return { accepts: ['image'], label: 'Place on the page', onDrop: dropOnPage }
  return {
    accepts: ['image', 'pdf'],
    label: (guess) =>
      guess.length > 0 && guess.every((item) => item === 'pdf')
        ? 'Drop for options'
        : 'Place on the page',
    onDrop: dropOnPage,
  }
}

export const groupsImagesFeature = definePdfAppFeature<GroupsImagesDeps, GroupsImagesApi>(
  'selection-editing.groups-images',
  ({ runtime, deps }) => {
    const colorsDialog = runtime.store.cell<ColorsDialogRequest>(
      null,
      'selection-editing.colorsDialog',
    )
    const recentImagesOpen = runtime.store.cell(false, 'selection-editing.recentImagesOpen')

    const imageCommands = () => {
      const {
        session,
        selectedMarkupList,
        imagePages,
        setImagePages,
        imageCodec,
        noTemplateOnce,
        host,
        documentFiles,
      } = deps()
      return createImageCommands({
        session,
        selectedMarkupList,
        imagePages,
        setImagePages,
        imageCodec,
        noTemplateOnce,
        host,
        documentFiles,
      })
    }

    const storeImages = async (picked: readonly File[]): Promise<PdfImageInput[]> => {
      const { session, imageCodec } = deps()
      const stored: PdfImageInput[] = []
      if (!session) return stored
      for (const file of picked) {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer())
          const result = await storeImageFile(session, bytes, file.name, imageCodec)
          if (result.status === 'refused') toast.error(result.message)
          else {
            if (result.notice) toast.info(result.notice)
            stored.push(result.image)
          }
        } catch (error) {
          toastError(error)
        }
      }
      return stored
    }

    /**
     * Markup › Image › Image: the picker takes several files, the Image tool then places one per
     * click. `camera`: Image from camera on a phone or tablet, a photo taken now.
     */
    const pickImages = async (camera = false) => {
      const { files } = deps()
      const picked = camera
        ? await photoFromCamera()
        : await files.pickFiles(IMAGE_FILE_ACCEPT, true)
      const images = await storeImages(picked)
      if (images.length) deps().startHostedTool(pdfImageTool(images))
    }

    const openSnapshotColors = () => {
      const { activeId, selectedMarkupList } = deps()
      if (!activeId) return
      const snapshots = colorableSnapshots(selectedMarkupList()).filter((markup) => !markup.locked)
      if (snapshots.length) colorsDialog.set({ documentId: activeId, markups: snapshots })
    }

    /** Image from this PDF: the chosen image again, at the paper size its stored file states. */
    const placeDocumentImage = async (image: PdfDocumentImage) => {
      const bytes = await deps().session?.assetBytes(image.assetId)
      deps().startHostedTool(
        pdfImageTool({
          assetId: image.assetId,
          mediaType: image.mediaType,
          pixelWidth: image.pixelWidth,
          pixelHeight: image.pixelHeight,
          ...(bytes ? { sizeMm: storedImageSizeMm(bytes, image) } : {}),
        }),
      )
    }

    /** Markup › Stamp › Stamp from file: a PDF or an image, read as an image markup's file is. */
    const pickStampFile = async () => {
      const { session, files, imageCodec, startHostedTool } = deps()
      if (!session) return
      const [file] = await files.pickFiles(`application/pdf,.pdf,${IMAGE_FILE_ACCEPT}`)
      if (!file) return
      const bytes = new Uint8Array(await file.arrayBuffer())
      const stored = await storeStampFile(session, bytes, file.name, imageCodec)
      if (stored.status === 'refused') return void toast.error(stored.message)
      if (stored.notice) toast.info(stored.notice)
      startHostedTool(pdfStampTool(stored.run))
    }

    /**
     * Dropped or pasted images become markups at once, in one undo step, and are selected: at `at`
     * when it is a page point of the active tab, else at the center of the current page; several
     * in a cascade from there (Q10).
     */
    const placeImageFiles = async (
      picked: readonly File[],
      at: TabPointer,
      /** A paste: the clipboard's file name is not the image's, so none is saved. */
      pasted = false,
    ) => {
      const {
        session,
        activeId: id,
        selection: store,
        activePresentationId,
        currentPageNow,
      } = deps()
      if (!session || !id) return
      const target = at && at.presentationId === activePresentationId ? at : null
      const pageId = target?.pageId ?? currentPageNow()
      const stored = await storeImages(picked)
      const images = pasted ? stored.map(({ fileName: _name, ...image }) => image) : stored
      const { sheetStores } = deps()
      const page = sheetStores.viewOf(id)?.pages.find((candidate) => candidate.id === pageId)
      if (!images.length || !page) return
      const result = await commitMarkupDrafts(
        {
          history: () => session.get(id)?.history ?? null,
          run: (mutate) => sheetStores.run(id, mutate),
          author: appMarkupAuthor(),
          styles: appMarkupStyleDefaults,
        },
        placedImageDrafts(
          images,
          page,
          target?.point ?? null,
          appMarkupStyleDefaults.read('image'),
        ),
        { rememberStyles: false },
      )
      if (result.status === 'refused') return void toast.error(result.message)
      store?.select(result.ids)
    }

    /** Runs an image command on the selection; what it cannot do is said in a toast. */
    const runImageCommand = async (command: PdfImageCommand, ids?: readonly string[]) => {
      const { session, activeId: id, sheetStores, selected, files, runFor, cropped } = deps()
      const commandIds = ids ?? selected.ids
      const now = () => (id ? sheetStores.viewOf(id) : undefined)
      const document = now()
      if (!session || !id || !document) return
      const reason = imageCommandReason(document, commandIds, command)
      if (reason) return void toast.error(reason)
      const [image] = selectedImages(document, commandIds)
      if (command === 'crop') {
        cropped.current = image.id
        return deps().startHostedTool(pdfImageCropTool(image))
      }
      if (command === 'save-as') {
        const bytes = await session.assetBytes(image.geometry.assetId)
        if (!bytes) return void toast.error('The image’s file is missing.')
        const { mediaType } = image.geometry
        const name = `${image.subject.trim() || 'Image'}.${mediaType === 'image/png' ? 'png' : 'jpg'}`
        return void (await files.saveFile(bytes, name, mediaType))
      }
      if (command === 'replace') {
        const [file] = await files.pickFiles(IMAGE_FILE_ACCEPT)
        const [stored] = file ? await storeImages([file]) : []
        const current = now()
        const edit = stored && current ? replaceImageEdit(current, image.id, stored) : null
        if (edit) refuseOr(runFor(id)(setMarkupGeometriesMutation([edit])))
        return
      }
      const sizes = new Map<string, { widthMm: number; heightMm: number }>()
      if (command === 'reset-size')
        for (const { geometry } of selectedImages(document, commandIds)) {
          const bytes = await session.assetBytes(geometry.assetId)
          if (bytes) sizes.set(geometry.assetId, storedImageSizeMm(bytes, geometry))
        }
      const current = now()
      const edits = current ? imageCommandEdits(current, commandIds, command, sizes) : []
      if (edits.length) refuseOr(runFor(id)(setMarkupGeometriesMutation(edits)))
    }

    const insertPdfPages = async (chosen: readonly File[]) => {
      const { session, activeId, sheetStores, currentPageNow } = deps()
      if (!session || !activeId) return
      if (sheetStores.storeFor?.(activeId)?.capabilities.insertPages === false) return
      const additions: PdfPageAddition[] = []
      const labels: (string | null)[] = []
      for (const file of chosen) {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer())
          const count = await pdfPageCount(bytes)
          for (let sourceIndex = 0; sourceIndex < count; sourceIndex++) {
            additions.push({ kind: 'copy', from: bytes, sourceIndex })
            labels.push(null)
          }
        } catch (error) {
          toastError(error)
        }
      }
      if (!additions.length) return
      const pages = sheetStores.viewOf(activeId)?.pages ?? []
      const currentId = currentPageNow()
      const currentIndex = currentId ? pages.findIndex((page) => page.id === currentId) : -1
      const index = currentIndex >= 0 ? currentIndex + 1 : pages.length
      const result = await session.addPages(activeId, { additions, labels, index })
      const refusal = pdfCommandRefusal(result)
      if (refusal) toastError(refusal)
    }

    const openPdfDocuments = (chosen: readonly File[]) => {
      const { documentFiles, host } = deps()
      void openDroppedByPath(documentFiles, chosen).then(async (left) => {
        const fileHost = host()
        if (!fileHost) return
        for (const file of left) await openPickedFile(fileHost, file)
      })
    }

    const dropOnPage = (files: File[], at?: FileDropPoint) => {
      const images = files.filter((file) => fileDropKind(file) === 'image')
      const pdfs = files.filter((file) => fileDropKind(file) === 'pdf')
      if (images.length) {
        const { endTool, pointer } = deps()
        endTool()
        void placeImageFiles(images, pointer.current)
      }
      if (pdfs.length) {
        const { endTool } = deps()
        endTool()
        requestPdfOpen({
          files: pdfs,
          ...(at ? { at: { x: at.clientX, y: at.clientY } } : {}),
          place: 'pdf-canvas',
          onInsertPages: (chosen) => void insertPdfPages(chosen),
          onOpenPdf: openPdfDocuments,
        })
      }
    }

    const cancelImagePages = () => {
      const { imagePages, setImagePages } = deps()
      if (imagePages?.target.kind === 'insert') imagePages.target.done(null)
      setImagePages(null)
    }

    return {
      colorsDialog,
      setColorsDialog: cellSetter(colorsDialog),
      recentImagesOpen,
      setRecentImagesOpen: cellSetter(recentImagesOpen),
      storeImages,
      pickImages,
      openSnapshotColors,
      placeDocumentImage,
      copySelectionAsImage: () => imageCommands().copySelectionAsImage(),
      confirmImagePages: (...args) => imageCommands().confirmImagePages(...args),
      pickStampFile,
      placeImageFiles,
      runImageCommand,
      dropOnPage,
      cancelImagePages,
    }
  },
)
