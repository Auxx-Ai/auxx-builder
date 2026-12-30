/**
 * Set, boards, units and the frame panels (pdf-app-split.md wave 2), out of `pdf-app.tsx`: the
 * derivations and commands around the Set panel (`usePdfAppSet`), detail boards (`useBoardWiring`),
 * Go to sheet, issues and the level stack, whose React hooks stay in `use-project-set.ts`.
 * React-free.
 */
import {
  type ProjectDocument,
  reviseProjectDocument,
} from '../../../../../persistence/project-document'
import { projectOfSheetsTab, isFirstSheetsTab } from '../../../../../shell/project-sheets-route'
import { moveNewBoardToProject } from '../../../../../ui/project-home/new-in-project'
import { sharedSetEditor } from '../../../../project/set-editor'
import { projectRegister } from '../../../../store/project-pages'
import { type PdfWorkspaceState, takeoffTileTarget } from '../../../../workspace/contracts'
import type { PdfAppProps } from '../../../pdf-app-support/props'
import type { PdfDisplayUnits } from '../../../format'
import type { PdfAppFramePreferences } from '../../../preferences'
import type { SheetStores } from '../../../use-sheet-stores'
import { toast } from '../../../../../ui/components/sonner'
import type { FeatureInstance } from '../../../../../runtime/feature'
import { definePdfAppFeature, type PdfAppFeatureContext } from '../feature'

type SetMembers = { id: string; members: ReadonlySet<string> }
type ShownSet = Pick<ProjectDocument, 'documentId' | 'name' | 'members'>

/**
 * The project the Set panel shows, with its members, for the tab lifecycle's "close the members
 * of a project left": `known` while it still names `shownSet` with as many members, else a new
 * record; `known` when no set is shown.
 */
export function shownSetMembersOf(
  known: SetMembers | null,
  shownSet: Pick<ProjectDocument, 'documentId' | 'members'> | null,
): SetMembers | null {
  if (
    shownSet &&
    (known?.id !== shownSet.documentId || known.members.size !== shownSet.members.length)
  )
    return {
      id: shownSet.documentId,
      members: new Set(shownSet.members.map((member) => member.documentId)),
    }
  return known
}

/** New boards join the project on screen, which the Set panel may not have read yet. */
export function boardActiveSetOf(
  set: ShownSet | null,
  shownProjectId: string | null,
): { id: string; name: string; memberIds: string[] } | null {
  return set && (!shownProjectId || set.documentId === shownProjectId)
    ? {
        id: set.documentId,
        name: set.name,
        memberIds: set.members.map((member) => member.documentId),
      }
    : shownProjectId
      ? { id: shownProjectId, name: 'the project', memberIds: [] }
      : null
}

/** The workbook tile in use (WB68), or null: any open tile will do for showing its Inspector. */
export function workbookTileOf(workspace: PdfWorkspaceState | null | undefined) {
  return workspace?.activePresentationId && workspace.presentations[workspace.activePresentationId]
    ? takeoffTileTarget(workspace.presentations[workspace.activePresentationId]!)
    : null
}

/**
 * The sheet a further Sheets tab is named after: its page → the register's sheet; null for a
 * project's first Sheets tab, a closed tab or any other tab.
 */
export function furtherSheetsTabSheetOf(
  sheetStores: Pick<SheetStores, 'projectTab' | 'projectTabs'>,
  documentId: string,
  pageId: string | null | undefined,
) {
  if (!pageId || !projectOfSheetsTab(documentId) || isFirstSheetsTab(documentId)) return null
  if (!sheetStores.projectTabs.openIds().includes(documentId)) return null
  const project = sheetStores.projectTab(documentId)?.project()
  return project ? (projectRegister(project).page(pageId)?.sheet ?? null) : null
}

type CloudMoveHost = Parameters<typeof moveNewBoardToProject>[0]
type Library = Parameters<typeof sharedSetEditor>[0]

export interface ProjectSetDeps {
  library: Library
  updateFrame: (patch: Partial<PdfAppFramePreferences>) => void
  /** The project whose units the frame reads (BA11), or null. */
  unitsProject: Pick<ProjectDocument, 'documentId'> | null
  unitsOfProject: PdfDisplayUnits | null
  cloudDocuments: CloudMoveHost
  addToSet: (
    setId: string,
    board: { id: string; name: string; kind: 'board' },
  ) => Promise<string | null>
  onOpenEstimatorDocument: PdfAppProps['onOpenEstimatorDocument']
  /** Declared later in the root: read at call time. */
  leaveForEstimator: (go: () => void) => Promise<unknown>
}

function createProjectSet({ deps }: PdfAppFeatureContext<ProjectSetDeps>) {
  /** The frame's units switch: inside a project it sets the project's (one project edit). */
  const setFrameUnits = (units: PdfDisplayUnits) => {
    const { unitsProject, unitsOfProject, updateFrame, library } = deps()
    if (!unitsProject) {
      updateFrame({ units })
      return
    }
    if (units === unitsOfProject) return
    void sharedSetEditor(library)
      .edit(unitsProject.documentId, 'Set units', (current) =>
        reviseProjectDocument(current, (draft) => {
          draft.units = units
        }),
      )
      .then((done) => {
        if (!done.ok) toast.error(done.reason)
      })
  }
  // A new board joins the project shown, in that project's workspace first.
  const addNewBoardToSet = async (
    setId: string,
    board: { id: string; name: string; kind: 'board' },
  ) =>
    (await moveNewBoardToProject(deps().cloudDocuments, setId, board.id)) ??
    deps().addToSet(setId, board)
  /** Opens an estimate in the estimator, leaving the PDF app first. */
  const openEstimate = (id: string) => {
    const { onOpenEstimatorDocument, leaveForEstimator } = deps()
    if (onOpenEstimatorDocument)
      void leaveForEstimator(() => onOpenEstimatorDocument('estimate', id))
  }
  return { setFrameUnits, addNewBoardToSet, openEstimate }
}

export interface ProjectSetApi extends FeatureInstance, ReturnType<typeof createProjectSet> {}

export const projectSetFeature = definePdfAppFeature<ProjectSetDeps, ProjectSetApi>(
  'project-set',
  createProjectSet,
)
