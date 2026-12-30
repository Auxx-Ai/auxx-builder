/**
 * New board with a type as the PDF app runs it: the dialog (`NewBoardDialog`), what it reads (PDFs
 * live when open, else from the library; their stored drawing index; the elements of their set),
 * the recipes (`board-recipes.ts`) and the boards made: saved in the library, added to the set
 * shown in the app (New boards from zone set and from elements make several), the first opened as a
 * tab.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { BoardDocument } from '../../board/document'
import type { BoardRegion, BoardSettings } from '../../board/model'
import type { usePlatform } from '../../platform/platform-context'
import { toast } from '../../ui/components/sonner'
import { createPdfDocumentReader } from '../agent/document-reader'
import { drawingIndexStore } from '../drawing-index/cache'
import type { PdfDocument } from '../model/document'
import type { SheetStore } from '../store/types'
import type { PdfDisplayUnits } from '../app/format'
import { type BoardElements, elementLabel, readBoardElements } from './board-elements'
import { boardIndexSheets, type NewBoardRequest, recipesOfRequest } from './board-recipe-request'
import { type BoardRecipe, levelNameOfSheet, regionElementRecipe } from './board-recipes'
import { clipPlanZones } from './clip-plan'
import { NewBoardDialog, type NewBoardPage } from './new-board-dialog'
import { createBoardFromRecipe } from './new-board'
import { createSheetFileSource } from '../project/sheet-file-source'
import { withRegisterSources } from './register-sources'

type Library = ReturnType<typeof usePlatform>['library']
type Assets = ReturnType<typeof usePlatform>['assets']
type ProjectSheets = ReturnType<typeof usePlatform>['projectSheets']

export interface NewBoardFlowOptions {
  library: Library
  assets: Assets
  /**
   * The platform's project sheet storage: sheet files of a register's revisions read as PDFs, and
   * clips of a revision page made with the sheet's id. Absent: none.
   */
  projectSheets?: ProjectSheets | null
  /** A PDF open in the app now, or null. */
  liveDocument(documentId: string): PdfDocument | null
  activeDocumentId: string | null
  /** The set the app shows, or null: new boards are added to it. */
  activeSet: { id: string; name: string; memberIds: readonly string[] } | null
  addToSet(
    setId: string,
    document: { id: string; name: string; kind: 'board' },
  ): Promise<string | null>
  openBoard(id: string): void
  /** After a board is saved (desktop: its file in the Save in folder). */
  onCreated?(board: BoardDocument): void
  /**
   * The settings new boards start with (BA11: the shown project's board defaults,
   * `boardSettingsOfProject`); absent: the boards' own defaults.
   */
  boardSettings?(): BoardSettings
  /** The display units (BA10, the project's): the dialog's margin; absent: mm. */
  units?: PdfDisplayUnits
  /**
   * Element by region: the PDF opened with the Clip tool, each region drawn handed to `onRegion`
   * (once; the tool ends after it), with the page's real document (a project's sheet file, never
   * its Sheets tab).
   */
  drawRegion(
    documentId: string,
    onRegion: (region: { documentId: string; pageId: string; region: BoardRegion }) => void,
  ): void /**
   * The sheet store of an open document: a project's Sheets tab, whose Floor pages and
   * elements are read from each sheet file's index. Absent or null: the PDF's own index.
   */
  sheetStoreOf?(documentId: string): Pick<SheetStore, 'indexOf' | 'refOf'> | null
}

/** A sheet's page as a line of the Floor type's list, plans first. */
function floorPages(
  document: PdfDocument,
  sheets: readonly {
    pageId: string
    sheetNumber: string | null
    title: string | null
    views: { kind: string; level: string | null }[] | null
  }[],
): NewBoardPage[] {
  const bySheet = new Map(sheets.map((sheet) => [sheet.pageId, sheet]))
  const pages = document.pages.map((page) => {
    const sheet = bySheet.get(page.id) ?? null
    const title = sheet?.title?.trim()
    const label = [sheet?.sheetNumber ?? page.label, title].filter(Boolean).join(' · ')
    const plan =
      !!sheet?.views?.some((view) => view.kind === 'plan') || /\bPLAN\b/i.test(title ?? '')
    return {
      page: {
        id: page.id,
        label: label || page.label,
        level: levelNameOfSheet(sheet) || page.label,
      },
      plan,
    }
  })
  return [...pages.filter((item) => item.plan), ...pages.filter((item) => !item.plan)].map(
    (item) => item.page,
  )
}

export function useNewBoardFlow(options: NewBoardFlowOptions) {
  const [open, setOpen] = useState(false)
  const latest = useRef(options)
  latest.current = options
  const { library, assets } = options
  const projectSheets = options.projectSheets ?? null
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
  const readDocument = async (id: string): Promise<PdfDocument | null> => {
    const live = latest.current.liveDocument(id)
    if (live) return live
    const target = await reader.target(null, id)
    return 'refusal' in target ? null : target.document
  }
  const elementsRead = useRef(new Map<string, Promise<BoardElements | string>>())
  const elementsOf = (documentId: string) => {
    let read = elementsRead.current.get(documentId)
    if (!read) {
      read = readBoardElements(
        {
          library,
          readDocument,
          store: drawingIndexStore(),
          sheets: latest.current.sheetStoreOf?.(documentId) ?? null,
        },
        documentId,
      )
      elementsRead.current.set(documentId, read)
    }
    return read
  }

  /** Saves the boards of `recipes`, adds them to the set, opens the first; a refusal as text. */
  const make = async (recipes: readonly BoardRecipe[]): Promise<string | null> => {
    if (!recipes.length) return 'Nothing to make a board of.'
    const entries = await library.listLibrary()
    const made: BoardDocument[] = []
    const settings = latest.current.boardSettings?.()
    for (const recipe of recipes) {
      try {
        made.push(
          await createBoardFromRecipe(library, recipe, entries, settings, async (id) => {
            const register = await sheetFiles.registerOfDocument(id)
            return register?.sheets ?? null
          }),
        )
      } catch (error) {
        if (!made.length)
          return error instanceof Error ? error.message : 'The board could not be made.'
        break
      }
    }
    const { activeSet, addToSet, openBoard, onCreated } = latest.current
    for (const board of made) onCreated?.(board)
    let refusal: string | null = null
    if (activeSet)
      for (const board of made)
        refusal ??= await addToSet(activeSet.id, {
          id: board.documentId,
          name: board.name,
          kind: 'board',
        })
    if (refusal) toast.warning(`Not added to ${activeSet?.name ?? 'the project'}: ${refusal}`)
    openBoard(made[0].documentId)
    if (made.length > 1)
      toast.success(
        `${made.length} boards made${activeSet && !refusal ? ` in ${activeSet.name}` : ''}.`,
      )
    setOpen(false)
    return null
  }

  const create = async (request: NewBoardRequest): Promise<string | null> => {
    const read = await recipesOfRequest(request, {
      readDocument,
      store: drawingIndexStore(),
      elements: elementsOf,
      // A request naming an earlier revision's sheet file reads the current one.
      readRegister: async (id) => (await sheetFiles.registerOfDocument(id))?.sheets ?? null,
      ...('documentId' in request && {
        sheets: latest.current.sheetStoreOf?.(request.documentId) ?? null,
      }),
    })
    if (typeof read === 'string') return read
    const { recipes, skipped } = read
    if (skipped.length)
      toast.warning(
        request.type === 'pour-set'
          ? `${skipped.length} zone${skipped.length === 1 ? '' : 's'} skipped: ${skipped[0]}`
          : `${skipped.length} skipped: ${skipped[0]}`,
      )
    return make(recipes)
  }

  const dialog = (
    <NewBoardDialog
      open={open}
      setName={options.activeSet?.name ?? null}
      {...(options.units && { units: options.units })}
      listPdfs={async () => {
        const { activeSet, activeDocumentId } = latest.current
        const [all, register] = await Promise.all([
          library.listLibrary(),
          // The project's register sheets first (their sheet files).
          activeSet ? sheetFiles.registerOfDocument(activeSet.id).catch(() => null) : null,
        ])
        const entries = all.filter((entry) => entry.kind === 'pdf' && !entry.trashed)
        const rank = (id: string) =>
          id === activeDocumentId ? 0 : activeSet?.memberIds.includes(id) ? 1 : 2
        return withRegisterSources(
          register?.sheets,
          entries
            .map((entry) => ({ id: entry.id, name: entry.name }))
            .sort((a, b) => rank(a.id) - rank(b.id)),
        )
      }}
      pagesOf={async (documentId) => {
        const document = await readDocument(documentId)
        if (!document) return 'This PDF cannot be read.'
        // A project tab's pages from their own sheet files' index.
        const sheets = await boardIndexSheets(document, {
          store: drawingIndexStore(),
          sheets: latest.current.sheetStoreOf?.(documentId) ?? null,
        })
        return floorPages(document, sheets)
      }}
      zonesOf={async (documentId) => {
        const document = await readDocument(documentId)
        return document ? clipPlanZones(document) : 'This PDF cannot be read.'
      }}
      elementsOf={async (documentId) => {
        const read = await elementsOf(documentId)
        if (typeof read === 'string') return read
        return {
          elements: read.elements.map((element) => ({
            key: element.key,
            mark: element.mark,
            label: elementLabel(element),
          })),
          note: read.notIndexed.length
            ? `Not indexed yet: ${read.notIndexed.slice(0, 3).join(', ')}${read.notIndexed.length > 3 ? '…' : ''}. Run the drawing index for its elements.`
            : read.setName
              ? `Elements of the project ${read.setName}.`
              : null,
        }
      }}
      onCreate={create}
      onDrawRegion={(documentId, name) => {
        setOpen(false)
        latest.current.drawRegion(documentId, (drawn) => {
          void make([regionElementRecipe({ ...drawn, name })]).then(
            (refusal) => refusal && toast.error(refusal),
          )
        })
      }}
      onCancel={() => setOpen(false)}
    />
  )
  return {
    /** Opens the dialog (the library's New › Detail board). */
    open: () => {
      elementsRead.current.clear()
      setOpen(true)
    },
    dialog,
  }
}
