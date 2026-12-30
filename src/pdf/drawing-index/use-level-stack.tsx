/**
 * The level stack as the PDF app runs it: the dialog (`./level-stack-dialog.tsx`) with the drawing
 * index read while it is open or an area is being drawn (its own `useDrawingIndex`, so the app's
 * other readers are not kept on), the page tiles its cells draw from (`useBoardSources`, the
 * session's readers lent, the project's sheet files from its sheet storage), Draw on a plan (the
 * Clip tool's polygon on the open page, the region mapped into the grid through the fit of the view
 * holding it, the page named by its real document), Save as board (a level-stack board saved, added
 * to the project shown and opened) and the boards that follow an area's edits (LG14: every board of
 * the library with a clip naming the area gets its new regions, one step each).
 */
import { type ComponentProps, type ReactNode, useMemo, useRef, useState } from 'react'
import type { BoardDocument } from '../../board/document'
import type { Point2 } from '../../geometry/vec2'
import type { DocumentFileHost } from '../../platform/platform'
import { type usePlatform, useProjectSheetStorage } from '../../platform/platform-context'
import type { ProjectArea } from '../../persistence/project-levels'
import { boardSettingsOfProject } from '../../persistence/new-board'
import { toast } from '../../ui/components/sonner'
import { createFileInSaveInFolder } from '../../ui/save-in-row'
import { pdfBoardClipTool } from '../board/board-clip'
import type { BoardRecipe } from '../board/board-recipes'
import { openBoardStore } from '../board/board-store'
import type { ClipReaderHandle } from '../board/clip-tiles'
import { boardShowsArea, withAreaRegions } from '../board/level-stack-board'
import { createBoardFromRecipe } from '../board/new-board'
import { useBoardSources } from '../board/use-board-sources'
import type { PdfDocument } from '../model/document'
import type { PdfSetState } from '../project/session'
import type { PdfHostedTool } from '../tools/common'
import type { PdfSnapshotRegion } from '../tools/snapshot/snapshot-pdf'
import { areaFromPagePoints, newAreaId, withArea } from './areas'
import { LevelStackDialog } from './level-stack-dialog'
import { type PageFileDeps, pageFileOf } from './page-file'
import { createSheetFileSource } from '../project/sheet-file-source'
import { type DrawingIndexHost, type IndexLibrary, useDrawingIndex } from './use-drawing-index'
import { readViewFits, type ViewFitIndex, type ViewRef } from './view-fits'

export const PDF_LEVEL_AREA_TOOL_ID = 'pdf-level-area'

type Library = ReturnType<typeof usePlatform>['library']

export interface LevelStackHost {
  library: Library & IndexLibrary
  assets: ReturnType<typeof usePlatform>['assets']
  /** The followed PDF (the drawing index's), or null. */
  activeDocumentId: string | null
  /** A project's sheets tab (`useDrawingIndex`'s `projectTab`); absent: none. */
  projectTab?: DrawingIndexHost['projectTab']
  /**
   * The real document of the active tab's page (`pageDocumentOf`): a sheet file's on a project's
   * sheets tab; null: not its page. Absent: `activeDocumentId`.
   */
  pageDocument?(pageId: string): string | null
  liveDocument(documentId: string): PdfDocument | null
  liveVersion: number
  sharedReader?(document: PdfDocument, holder: string): ClipReaderHandle | null
  setState: PdfSetState | null
  /** Starts a tool of the app's own on the active page (the Clip tool's polygon). */
  startTool(tool: PdfHostedTool<unknown>): void
  /** Pick fit… of a view. */
  pickFit(view: ViewRef): void
  /** Adds a board to the project shown; the refusal, or null. */
  addToSet(
    setId: string,
    document: { id: string; name: string; kind: 'board' },
  ): Promise<string | null>
  openBoard(id: string): void
  /** Desktop: a new board's file is made in the Save in folder. */
  documentFiles?: DocumentFileHost
  /** Shows a page of a PDF at a point, page mm (`LG-7`'s timeline steps). */
  goTo?(place: { documentId: string; pageId: string; pageMm: Point2 }): void
  /**
   * The file a page is drawn from, for the visual diff: its store's `pageFileOf`; null: none here.
   */
  storeFile?: PageFileDeps['storeFile']
}

/** Region points of a drawn region, page mm: its polygon, else its box's corners. */
const regionPoints = (region: PdfSnapshotRegion) =>
  region.outline && region.outline.length >= 3
    ? region.outline
    : [
        { x: region.x, y: region.y },
        { x: region.x + region.widthMm, y: region.y },
        { x: region.x + region.widthMm, y: region.y + region.heightMm },
        { x: region.x, y: region.y + region.heightMm },
      ]

/**
 * Every board of `library` showing `area` (a clip naming it) with its clips' regions made again
 * from the area's polygon (`withAreaRegions`), each one step saved; how many changed.
 */
export async function updateAreaBoards(
  library: Library,
  area: ProjectArea,
  fits: ViewFitIndex,
): Promise<number> {
  const entries = (await library.listLibrary()).filter(
    (entry) => entry.kind === 'board' && !entry.trashed,
  )
  let changed = 0
  for (const entry of entries) {
    const held = openBoardStore(library, entry.id)
    try {
      const store = await held.store
      if (!boardShowsArea(store.document, area.id)) continue
      const edit = withAreaRegions(store.document, area, fits)
      if (!edit) continue
      const result = store.run(edit, 'Area changed')
      if (!result.ok) continue
      await store.flush()
      changed += 1
    } catch {
      // A board that cannot be read keeps its clips.
    } finally {
      held.release()
    }
  }
  return changed
}

/**
 * The dialog with the page tiles its cells draw from (`useBoardSources`), held only while it is
 * open: the readers are let go and the library's changes no longer redraw anything once closed.
 */
function LevelStackDialogHost({
  host,
  ...props
}: { host: LevelStackHost } & Omit<
  ComponentProps<typeof LevelStackDialog>,
  'tiles' | 'drawVersion' | 'rotationOf'
>) {
  const latest = useRef(host)
  latest.current = host
  // A clip of a register sheet's revision names a sheet file (`sf-…`), drawn from the sheet storage.
  const projectSheets = useProjectSheetStorage()
  const sources = useBoardSources({
    presentationId: 'level-stack',
    library: host.library,
    assets: host.assets,
    projectSheets,
    liveDocument: (id) => latest.current.liveDocument(id),
    liveVersion: host.liveVersion,
    sharedReader: (document, holder) => latest.current.sharedReader?.(document, holder) ?? null,
  })
  return (
    <LevelStackDialog
      {...props}
      tiles={sources.tiles}
      drawVersion={sources.drawVersion}
      rotationOf={sources.rotationOf}
    />
  )
}

export function useLevelStack(host: LevelStackHost): {
  /** Opens the dialog (on `areaId` when given). */
  open(areaId?: string | null): void
  dialog: ReactNode
} {
  const latest = useRef(host)
  latest.current = host
  const [open, setOpen] = useState(false)
  const [areaId, setAreaId] = useState<string | null>(null)
  // Draw on a plan: the area's name and tags while the polygon is drawn.
  const [drawing, setDrawing] = useState<{ name: string; tags: string[] } | null>(null)
  const drawingRef = useRef(drawing)
  drawingRef.current = drawing
  const [data, controls] = useDrawingIndex({
    enabled: open || !!drawing,
    documentId: host.activeDocumentId,
    openDocument: (id) => latest.current.liveDocument(id),
    library: host.library,
    setState: host.setState,
    ...(host.projectTab && { projectTab: host.projectTab }),
  })
  const dataRef = useRef(data)
  dataRef.current = data
  const controlsRef = useRef(controls)
  controlsRef.current = controls
  // The visual diff reads each page's file through its content: an open PDF's from the session, a
  // sheet file's from the project's sheet storage.
  const sheetStorage = useProjectSheetStorage()
  const hasFiles = !!host.storeFile
  const pageFile = useMemo(
    () =>
      pageFileOf({
        ...(hasFiles && {
          storeFile: (id: string, pageId: string) => latest.current.storeFile?.(id, pageId) ?? null,
        }),
        sheetFiles: sheetStorage
          ? createSheetFileSource({ library: host.library, storage: sheetStorage })
          : null,
      }),
    [hasFiles, sheetStorage, host.library],
  )

  const areaTool = useMemo(() => {
    const tool = pdfBoardClipTool(
      (region) => {
        const pending = drawingRef.current
        const { activeDocumentId, pageDocument } = latest.current
        // The page's real document (a sheet file on a project's sheets tab), as fits name it.
        const documentId = pageDocument ? pageDocument(region.pageId) : activeDocumentId
        setDrawing(null)
        if (!pending || !documentId) return
        const current = dataRef.current
        const fits = readViewFits(current.documents, {
          findings: current.findings,
          grid: current.set?.grid,
          register: current.set?.sheets,
        })
        const made = areaFromPagePoints(
          fits,
          { documentId, pageId: region.pageId },
          regionPoints(region),
        )
        if ('refusal' in made) {
          toast.error(made.refusal)
          setOpen(true)
          return
        }
        let id = ''
        void controlsRef.current
          .editAreas('New area', (project) => {
            id = newAreaId(project.areas)
            return withArea(project.areas, {
              id,
              name: pending.name,
              ...(pending.tags.length ? { tags: pending.tags } : {}),
              polygon: made.polygon,
            })
          })
          .then((outcome) => {
            if (!outcome.ok) {
              toast.error(
                'reason' in outcome
                  ? outcome.reason
                  : 'Areas are kept in a project: add the PDF to one first.',
              )
              return
            }
            toast.success(`${pending.name} ${made.source}, saved in the project.`)
            setAreaId(id)
            setOpen(true)
          })
      },
      { polygon: true },
    )
    const row = tool.statusRow
    return {
      ...tool,
      id: PDF_LEVEL_AREA_TOOL_ID,
      label: 'Draw area',
      ...(row && {
        statusRow: (...args: Parameters<typeof row>) => ({
          ...row(...args),
          title: 'Draw area',
          label: 'Draw area',
          prompt:
            'Draw the area on a plan fitted to the project grid, corner by corner; Enter closes it. Escape ends.',
        }),
      }),
    } as PdfHostedTool<unknown>
  }, [])

  const saveBoard = async (recipe: BoardRecipe): Promise<string | null> => {
    const { library, setState, addToSet, openBoard, documentFiles } = latest.current
    const set = dataRef.current.set ?? setState?.set ?? null
    let board: BoardDocument
    try {
      // BA11: the board starts with the project's board defaults.
      board = await createBoardFromRecipe(library, recipe, undefined, boardSettingsOfProject(set))
    } catch (error) {
      return error instanceof Error ? error.message : 'The board could not be made.'
    }
    if (documentFiles)
      void createFileInSaveInFolder(documentFiles, board.documentId, 'board', board.name).catch(
        () => {},
      )
    if (set) {
      const refusal = await addToSet(set.documentId, {
        id: board.documentId,
        name: board.name,
        kind: 'board',
      })
      if (refusal) toast.warning(`Not added to ${set.name}: ${refusal}`)
    }
    setOpen(false)
    openBoard(board.documentId)
    toast.success(`${board.name} made: its clips follow the area.`)
    return null
  }

  const dialog = open ? (
    <LevelStackDialogHost
      host={host}
      data={data}
      controls={controls}
      areaId={areaId}
      onAreaId={setAreaId}
      onClose={() => setOpen(false)}
      onDrawArea={(name, tags) => {
        if (!latest.current.activeDocumentId) {
          toast.error('Open a plan fitted to the project grid to draw the area on.')
          return
        }
        setOpen(false)
        setDrawing({ name, tags })
        latest.current.startTool(areaTool)
      }}
      onPickFit={(view) => {
        setOpen(false)
        latest.current.pickFit(view)
      }}
      onAreaChanged={(area, fits) =>
        void updateAreaBoards(latest.current.library, area, fits).then((count) => {
          if (count)
            toast.success(`${count} board${count === 1 ? '' : 's'} showing ${area.name} updated.`)
        })
      }
      onSaveBoard={saveBoard}
      {...(host.goTo && {
        onGoTo: (goTo) => {
          setOpen(false)
          latest.current.goTo?.(goTo)
        },
      })}
      pageFile={pageFile}
      onMessage={(message) => toast.error(message)}
      onNotice={(message) => toast.success(message)}
    />
  ) : null

  return {
    open: (id) => {
      if (id !== undefined) setAreaId(id)
      setOpen(true)
    },
    dialog,
  }
}
