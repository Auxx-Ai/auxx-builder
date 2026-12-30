/**
 * The Conditions panel: the Takeoff section of the left panel, after Markups and before the Tool
 * Chest. Families and conditions as a tree, each condition with its color, kind icon, name and
 * Quantity 1/2/3 (`SheetQuery.totals`), a Show switch and a row menu (Edit…, Rename, Duplicate,
 * Select all objects, Hide others / Show all, Move to… with the top level and the families in a
 * submenu, Delete). A double-click renames a condition or family in place. Hover checkboxes select
 * conditions (a family's checks its conditions, the header's all of them) for Show selected and
 * Hide selected in the Takeoff menu; the selection is the panel's own.
 *
 * - **One word, one tree**: in the code a family is a takeoff folder, and the saved shape is as it
 *   was. Every folder reads Family, and `family-rows.ts` draws the tree: a tab and its family of
 *   one name are one row (`outerRow` says which the commands move), and a bracket on a saved name
 *   is left unread. A family carries no pricing, so nothing on its row says what prices it.
 * - A click on a condition makes it **active** (`onActivate`): the app starts the tool of its kind
 *   with that type, kept running after each object; a second click ends it.
 * - Objects selected on the page highlight their rows; objects dragged onto a condition on the drag
 *   session (`useDropRows`, tree list drag plan `TLD-3`: the selection chip, Markups List rows,
 *   the selection bar's handle) are reassigned to it, one undo step; a row that refuses them says
 *   why under the ghost. Folders refuse them.
 * - Rows and folders drag to reorder and into folders on the shared list drag (`useListDrag` with
 *   `tree`, tree list drag plan `TLD-2`): the checked rows together when the pressed row is
 *   checked; a collapsed folder held under the pointer opens. One undo step per drop.
 * - With the tree focused, ↑/↓ move, Alt ↑/↓ move the row among its siblings, Enter makes the
 *   condition active, F2 renames.
 *
 * Folders are `TreeRow`s with their rows nested (`TreeRowList`), so they open and close animated;
 * `takeoffTreeRows` stays the order of the drag, the keys and the checkbox selection. A long list of
 * conditions alone, at the top level or in a folder, renders only its rows in view; a list holding a
 * folder renders all, since a folder's height follows its rows.
 *
 * A Default condition no markup uses is not listed (`idleDefaultConditions`) unless it is active;
 * it appears once objects fall to it.
 *
 * - The toolbar's search narrows the tree to conditions matching by name or by a folder holding
 *   them (`narrowedTakeoffRows`); folders with matches open on their own, without touching what the
 *   user collapsed. Its Filter button (`conditions-filters.tsx`) holds This page / All pages, the
 *   Category (one zone of a set, by name, on every page, the totals being the parts of the objects
 *   inside it) and Only used here, which leaves out conditions those totals find empty. While
 *   narrowed, the rows do not reorder, and the checkboxes and eyes of the header and of folders act
 *   on the rows shown. The active condition and an open locate popover stay listed.
 * - The panel shows no money: the Estimator does. It still calls `useEstimateCosts`, which
 *   auto-binds the PDF's conditions as they are drawn; see the call.
 * - Docked, the list follows the selection and the active condition to the condition's row, opening
 *   its folders; a row filtered away stays so, and it can be off.
 *
 * The Show switches (the tab's hidden set), the filters and the active condition are the tab's view
 * state (the caller keeps them per tab); the search is the panel's own; the panel-wide hidden
 * quantity columns are a browser preference.
 */
import { ownerWindow } from '../../app-windows/owner'
import { familyGivesValues, isProjectOnlyFamily } from '../model/condition-family'
import {
  ArrowDownToDot,
  Eye,
  EyeOff,
  Folder,
  FolderCog,
  FolderPlus,
  ListPlus,
  GripVertical,
  MousePointerClick,
  Pencil,
  Plus,
  StickyNote,
  BookPlus,
  CopyPlus,
  Trash2,
  FileInput,
  LayoutTemplate,
  Save,
  Settings2,
  FolderUp,
  Palette,
  X,
} from 'lucide-react'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import {
  type ComponentProps,
  createContext,
  type KeyboardEvent,
  memo,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { PdfBox } from '../../integrations/pdf'
import { markupBounds } from '../markups/geometry/hits'
import { type LocateStep, ObjectLocate, pulseBox } from './condition-locate'
import {
  type TakeoffFilters,
  TakeoffFiltersButton,
  takeoffFiltersNote,
  type TakeoffPageScope,
} from './conditions-filters'
import { type ConditionPlace, conditionPlaces } from './condition-places'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '../../ui/components/dropdown-menu'
import { Button } from '../../ui/components/button'
import { IconButton } from '../../ui/components/icon-button'
import { DragCard, DragGhost } from '../../ui/components/drag-ghost'
import { InsertionLine } from '../../ui/components/insertion-line'
import { SectionToolbar, SectionToolbarSearch } from '../../ui/components/section-toolbar'
import {
  groupState,
  LayerToggleColumns,
  type LayerVisibility,
  LockToggle,
  nextVisibility,
  nextVisibilityText,
  VisibilityToggle,
} from '../../ui/components/layer-toggles'
import { ListTooltips } from '../../ui/components/tooltip'
import { type RowCheckModifiers, RowHoverActions, TreeRow } from '../../ui/components/tree-row'
import { COMPACT_ROWS_VIRTUALIZE, TreeRowList } from '../../ui/components/tree-row-list'
import { type DragPayload, useDragSource, useDropRows } from '../../ui/drag/drag-session'
import { useConfirm } from '../../ui/hooks/use-confirm'
import { type ListDropTarget, useListDrag } from '../../ui/hooks/use-list-drag'
import { useExpandScope, useExpandState } from '../../ui/lib/expand/scope'
import {
  type LatestStore,
  type RowFlags,
  sameProps,
  useLatestStore,
  useLatestValue,
  useRowFlag,
  useRowFlags,
  useStableSet,
} from '../../ui/lib/row-flags'
import { cn } from '../../ui/lib/utils'
import { useRowRename } from '../../ui/rename-input'
import {
  RowContextMenu,
  RowMenu,
  RowMenuItem,
  RowMenuSub,
  RowMenuRename,
  RowMenuSeparator,
} from '../../ui/row-menu'
import { renameMeasurementTypeMutation } from '../commands/measurement-types'
import {
  addTakeoffFolderMutation,
  conditionDeleteRefusal,
  deleteTakeoffFolderMutation,
  duplicateConditionMutation,
  moveTakeoffItemsMutation,
  moveTakeoffItemsRefusal,
  nextTakeoffFolderName,
  reassignConditionMutation,
  reassignRefusal,
  renameTakeoffFolderMutation,
  type TakeoffDropTarget,
  type TakeoffItemRef,
} from '../commands/takeoff'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { SheetQuery, SheetStoreCascades, TotalsFilter } from '../store/types'
import { isMeasurementKind } from '../model/measurement'
import { conditionsHiddenText, type HideMode } from '../view/hide-isolate'
import { isTakeoffKind, TAKEOFF_FOLDER_MAX_DEPTH } from '../model/takeoff'
import {
  conditionsOf,
  narrowedTakeoffRows,
  type PdfCondition,
  takeoffChildren,
  takeoffDropTargetOf,
  takeoffMoveItems,
  type TakeoffTreeRow,
} from '../model/takeoff-tree'
import { Count, countText } from '../panel/count'
import { useRowSelection } from '../panel/row-selection'
import { useCheckRange } from '../../ui/row-selection'
import { SectionRow, sectionChecked } from '../panel/section-row'
import { useFollowInSection } from '../panel/use-follow-in-section'
import { cascadeRefusal } from '../store/file-store'
import { asConditionTemplate } from '../template/model'
import { type PdfTemplateStore, usePdfTemplates } from '../template/store'
import type { ConditionDialogRequest } from './condition-dialog'
import { AddFamilyToBookDialog } from './add-family-to-book-dialog'
import { BringIntoProjectDialog } from './bring-into-project-dialog'
import { activeProjectTakeoffSync, useProjectTakeoffInfo } from '../project/takeoff-sync'
import { hasPdfOnlySetup } from '../project/takeoff-setup'
import { isDefaultMeasurementType, type PdfMeasurementType } from '../model/measurement-type'
import { appMeasureTypeMemory } from '../tools/measure/dimension/measure-type-memory'
import { ConditionIcon, markupsDragSource, PDF_MARKUPS_PAYLOAD } from './markup-drag'
import type { ConditionReuseRequest } from './reuse-dialogs'
import { readTakeoffPreference, useTakeoffPreference, writeTakeoffPreference } from './preferences'
import { familyRows, familyTreeOf } from './family-rows'
import {
  focusTakeoffRow,
  revealTakeoffRowByIndex,
  revealWhileFoldersOpen,
  rowInScrollerView,
  TAKEOFF_LIST_ATTRIBUTE,
  takeoffRowIn,
} from './follow-reveal'
import { foldersToOpen, followTarget } from './follow-selection'
import { type ConditionTotals, idleDefaultConditions, shownConditionQuantities } from './quantities'
import { useEstimateCosts } from './use-estimate-costs'
import { useFamilyNames } from './use-family-names'
import { fieldChoiceNames, zoneChoiceFields } from './zones'

/** A tinted row's ghost buttons hover a step over its blue, not grey (a locked lock keeps its own). */
const TINTED_ROW_BUTTONS =
  '[&_[data-row-menu]:hover]:bg-info/25 [&_[data-layer-toggles]_button:not([data-layer-lock=locked]):hover]:bg-info/25'

export interface ConditionsPanelProps {
  /** The view: the conditions, folders and setup. */
  document: PdfDocument
  /** Every page's takeoff (the store's query): totals and objects of the conditions. */
  sheets: SheetQuery
  run: PdfRunCommand
  /** The store's cascades (Delete condition with its objects on every page). */
  cascades: SheetStoreCascades
  /** The page in the middle of the tab (This page). */
  currentPageId: string | null
  /** The tab's filters (`conditions-filters.tsx`). */
  filters: TakeoffFilters
  onFiltersChange: (patch: Partial<TakeoffFilters>) => void
  /** The active condition (K5), or null. */
  activeConditionId: string | null
  /**
   * The condition the running tool draws with, by any route: the panel, the toolbar, a chord or the
   * bar's Condition field (`takeoffRunConditionId`). Only following reads it (FS5).
   */
  runConditionId: string | null
  /** A click on a condition row: `typeId`, or null to end the active one. */
  onActivate: (typeId: string | null) => void
  /** The objects selected on the page. */
  selectedIds: readonly string[]
  /** Selects objects on the page (Select all objects). */
  onSelectObjects: (ids: readonly string[]) => void
  /**
   * The tab's hidden set as the conditions read it: the switch, Hide others / Show all and Show
   * selected / Hide selected write to it, so they and the bottom bar's Hide/Isolate menu show one
   * state.
   */
  hidden: ConditionsHiddenSet
  /**
   * The tab's locks over conditions (`pick-locks.ts`): a locked condition's objects are drawn and
   * counted but not selected on the page. Absent: no lock buttons.
   */
  locks?: ConditionsLockSet
  /** Goes to a page holding a condition's objects; no tool starts. */
  onLocatePage: (place: ConditionPlace) => void
  /** Flashes objects (page mm) on arrival at `place`. */
  onFlashObjects: (pageId: string, boxes: readonly PdfBox[]) => void
  /** The popover closed: the page takes the whole pane again. */
  onLocateEnd: () => void
  /** Set while a condition's popover is open: F3 / ⇧F3 step there. */
  locateStepRef: RefObject<LocateStep | null>
  /** Set by the panel: focuses the first row of the list (the Conditions command). */
  focusFirstRowRef?: RefObject<(() => void) | null>
  /** Opens the condition dialog. */
  onOpenDialog: (request: ConditionDialogRequest) => void
  /**
   * The takeoff workbook is the tile in use (WB68): a click shows the condition or family in the
   * Inspector, and starts no measuring tool.
   */
  onInspect?: (target: { kind: 'condition' | 'family'; id: string; name: string }) => void
  /** Opens a reuse dialog: Import conditions…, templates, Conditions for new PDFs. */
  onReuse?: (request: ConditionReuseRequest) => void
  /** The library's templates: New from template ▸ lists those with conditions. */
  templateStore: PdfTemplateStore
  /** New from template ▸: opens Apply template with only Conditions ticked. */
  onApplyTemplate?: (templateId: string) => void
  /** A refusal for the status message (null clears). */
  onMessage: (message: string | null) => void
  /**
   * Add note… in a condition's row menu: a project note pinned to the condition. Absent (a PDF
   * outside a project): not offered.
   */
  onAddNote?: (typeId: string, name: string) => void
  open: boolean
  onToggle: () => void
}

/** The tab's hidden set as the Conditions panel reads and writes it. */
export interface ConditionsHiddenSet {
  /** A condition's mode in the set (`dim`: a half-open eye), or null when shown. */
  modeOf: (conditionId: string) => HideMode | null
  /** Conditions hidden or dimmed: "3 conditions hidden" in the header (HI7). */
  count: number
  hide: (conditionIds: readonly string[]) => void
  /** Dims them (the eye's middle state); absent: the eye goes from shown to hidden. */
  dim?: (conditionIds: readonly string[]) => void
  show: (conditionIds: readonly string[]) => void
  /** Every condition shown again (markups hidden one by one stay hidden). */
  showAll: () => void
}

/** The tab's locks as the Conditions panel reads and writes them (`pick-locks.ts`). */
export interface ConditionsLockSet {
  isLocked: (conditionId: string) => boolean
  setLocked: (conditionIds: readonly string[], locked: boolean) => void
}

/** A condition's eye state from its mode in the hidden set. */
const visibilityOfMode = (mode: HideMode | null): LayerVisibility =>
  mode === 'hide' ? 'hidden' : mode === 'dim' ? 'dimmed' : 'shown'

/** A dragged row's card in the drag ghost: its icon (and swatch) and name. */
function TakeoffGhostCard({ row }: { row: TakeoffTreeRow }) {
  return (
    <DragCard
      icon={
        row.kind === 'condition' ? (
          <ConditionIcon type={row.type} />
        ) : (
          <SidebarIcon id="doc-folder" />
        )
      }
      name={row.name}
    />
  )
}

/** Why a family's row refuses dragged objects. */
const FOLDER_REFUSAL = 'A family takes no objects. Drop them onto a condition.'

/** The page in view, for a condition's open places: they follow it, the section does not. */
const LocatePage = createContext<string | null>(null)

function LiveConditionLocate(props: Omit<ComponentProps<typeof ObjectLocate>, 'currentPageId'>) {
  return <ObjectLocate {...props} currentPageId={useContext(LocatePage)} />
}

export function ConditionsPanel({ currentPageId, selectedIds, ...props }: ConditionsPanelProps) {
  const selection = useLatestStore(selectedIds)
  const { markups } = props.document.records
  const selectedConditions = useRowFlags(
    useMemo(() => {
      const wanted = new Set(selectedIds)
      const ids = new Set<string>()
      for (const markup of markups)
        if (wanted.has(markup.id) && isMeasurementKind(markup.kind) && 'typeId' in markup)
          ids.add(markup.typeId)
      return ids
    }, [markups, selectedIds]),
  )
  return (
    <LocatePage value={currentPageId}>
      <ListTooltips>
        <ConditionsSection
          {...props}
          selection={selection}
          selectedConditions={selectedConditions}
          scopePageId={props.filters.scope === 'page' ? currentPageId : null}
        />
      </ListTooltips>
    </LocatePage>
  )
}

/**
 * The toolbar's count of objects selected on the page, the handle that drags them onto a condition:
 * a segment of a fixed strip, it comes and goes without moving the rows.
 */
function TakeoffSelectionChip({
  document,
  selection,
}: {
  document: PdfDocument
  selection: LatestStore<readonly string[]>
}) {
  const selectedIds = useLatestValue(selection)
  const { startDrag } = useDragSource()
  const selectedTakeoffIds = useMemo(() => {
    const wanted = new Set(selectedIds)
    return document.records.markups
      .filter((markup) => wanted.has(markup.id) && 'typeId' in markup && isTakeoffKind(markup.kind))
      .map((markup) => markup.id)
  }, [document.records, selectedIds])
  if (!selectedTakeoffIds.length) return null
  return (
    <div
      data-takeoff-selection-chip
      className="flex shrink-0 cursor-grab touch-none items-center gap-1 border-l border-border px-2 select-none hover:bg-accent"
      title="Drag onto a condition to reassign"
      onPointerDown={(event) => startDrag(event, markupsDragSource(document, selectedTakeoffIds))}
    >
      <GripVertical className="size-3 shrink-0" aria-hidden="true" />
      <span className="tabular-nums">{selectedTakeoffIds.length}</span>
      <span className="sr-only">
        {selectedTakeoffIds.length === 1 ? ' selected object' : ' selected objects'}
      </span>
    </div>
  )
}

/**
 * Following. Keyed on the object ids, not the selected conditions: a second object of one condition
 * goes back to its row. Its own component, so a selection renders this and not the section; what it
 * reads of the section is from the section's last render.
 */
function ConditionsFollow({
  selection,
  markups,
  shownRows,
  shownConditionIds,
  runConditionId,
  open,
  enabled,
  listRef,
  reveal,
}: {
  selection: LatestStore<readonly string[]>
  markups: readonly PdfMarkup[]
  shownRows: readonly TakeoffTreeRow[]
  shownConditionIds: readonly string[]
  runConditionId: string | null
  open: boolean
  enabled: boolean
  listRef: RefObject<HTMLElement | null>
  reveal: (id: string | null, wait: RefObject<(() => void) | null>) => void
}) {
  const selectedIds = useLatestValue(selection)
  const selectionKey = selectedIds.length > 0 ? selectedIds.join('\n') : null
  const wait = useRef<(() => void) | null>(null)
  useEffect(() => () => wait.current?.(), [selectionKey, runConditionId, open, enabled])
  useFollowInSection(
    selectionKey,
    () => {
      const list = listRef.current
      reveal(
        followTarget({
          selectedIds,
          markups,
          shownRows,
          isInView: (id) => {
            const row = list && takeoffRowIn(list, id)
            return !!row && rowInScrollerView(row)
          },
        }),
        wait,
      )
    },
    enabled,
  )
  useFollowInSection(
    runConditionId,
    (id) => reveal(shownConditionIds.includes(id) ? id : null, wait),
    enabled,
  )
  return null
}

/** A condition's row reads its totals here: one read, and a second only under a filter. */
export function conditionRowTotals(
  sheets: Pick<SheetQuery, 'totals'>,
  id: string,
  filter: TotalsFilter,
): { totals: ConditionTotals | null; allObjects: readonly string[] } {
  const totals = sheets.totals(id, filter)
  const filtered = !!filter.pageIds?.length || !!filter.zones?.length
  return { totals, allObjects: (filtered ? sheets.totals(id) : totals)?.markupIds ?? [] }
}

/** See `conditionRowApi` in `ConditionsSection`. */
interface ConditionRowApi {
  openDialog: (request: ConditionDialogRequest) => void
  startRename: (id: string, name: string) => void
  duplicate: (type: PdfMeasurementType) => void
  ownStyle: (id: string, on: boolean) => void
  selectObjects: (ids: readonly string[]) => void
  addNote?: ((typeId: string, name: string) => void) | undefined
  showAll: () => void
  hideOthers: (id: string) => void
  moveTo: (parentId: string | null, id: string) => void
  remove: (type: PdfCondition) => void
  check: (id: string, on: boolean, modifiers: RowCheckModifiers) => void
  click: (type: PdfCondition, active: boolean) => void
  eye: (id: string, state: LayerVisibility, alt: boolean) => void
  setLocked: (id: string, locked: boolean) => void
  locate: (id: string, open: boolean) => void
  locatePlace: (place: ConditionPlace) => void
}

/** All a condition's row shows reads these and the row's own subscription; `api` runs its actions. */
interface ConditionRowProps {
  row: TakeoffTreeRow & { kind: 'condition' }
  document: PdfDocument
  sheets: SheetQuery
  totalsFilter: TotalsFilter
  hiddenQuantities: readonly (2 | 3)[]
  /** The conditions of the objects selected on the page: only a row whose answer changes renders. */
  selectedConditions: RowFlags
  hiddenMode: HideMode | null
  anyHidden: boolean
  dims: boolean
  /** Null: the tab has no locks, so no lock button. */
  locked: boolean | null
  active: boolean
  renaming: { titleContent: ReactNode; actions: ReactNode } | null
  checked: boolean
  selecting: boolean
  dragged: boolean
  locating: boolean
  fromProject: boolean
  ownStyled: boolean
  pdfOnly: boolean
  projectName: string | undefined
  canAddNote: boolean
  moveFolders: readonly TakeoffTreeRow[]
  /** `useDropRows`' attributes: new each render, the same when alike. */
  drop: Record<string, string | undefined>
  locateStepRef: RefObject<LocateStep | null>
  api: RefObject<ConditionRowApi>
}

/** Whether a condition's row can keep its last render (`memo`). */
export function sameConditionRow<Props extends { drop: object }>(a: Props, b: Props): boolean {
  const { drop: dropA, ...restA } = a
  const { drop: dropB, ...restB } = b
  return sameProps(restA, restB) && sameProps(dropA, dropB)
}

const ConditionRow = memo(function ConditionRow({
  row,
  document,
  sheets,
  totalsFilter,
  hiddenQuantities,
  selectedConditions,
  hiddenMode,
  anyHidden,
  dims,
  locked,
  active,
  renaming,
  checked,
  selecting,
  dragged,
  locating,
  fromProject,
  ownStyled,
  pdfOnly,
  projectName,
  canAddNote,
  moveFolders,
  drop,
  locateStepRef,
  api,
}: ConditionRowProps) {
  const type = row.type
  const selected = useRowFlag(selectedConditions, type.id)
  const { totals, allObjects } = conditionRowTotals(sheets, type.id, totalsFilter)
  const shown = shownConditionQuantities(type, hiddenQuantities)
  const values = shown
    .map((number) => totals?.quantities[number]?.text)
    .filter((text): text is string => !!text)
    .join(' · ')
  const empty = !totals?.objectCount
  const hidden = hiddenMode !== null
  const deleteRefusal = conditionDeleteRefusal(document, type.id, { withObjects: true })
  const uncalibrated = totals?.uncalibrated
    ? ` (${countText(totals.uncalibrated, 'object', 'objects')} on pages without a scale)`
    : ''
  const menu = (
    <>
      <RowMenuItem onSelect={() => api.current.openDialog({ mode: 'edit', typeId: type.id })}>
        <Pencil />
        Edit…
      </RowMenuItem>
      <RowMenuRename onSelect={() => api.current.startRename(type.id, type.name)} />
      <RowMenuItem onSelect={() => api.current.duplicate(type)}>
        <CopyPlus />
        Duplicate
      </RowMenuItem>
      {fromProject && (
        <RowMenuItem onSelect={() => api.current.ownStyle(type.id, !ownStyled)}>
          <Palette />
          {ownStyled ? 'Use the project’s style' : 'Own style in this PDF'}
        </RowMenuItem>
      )}
      <RowMenuItem
        disabled={!allObjects.length}
        onSelect={() => api.current.selectObjects(allObjects)}
      >
        <MousePointerClick />
        Select all objects
      </RowMenuItem>
      {canAddNote && (
        <RowMenuItem onSelect={() => api.current.addNote?.(type.id, type.name)}>
          <StickyNote />
          Add note…
        </RowMenuItem>
      )}
      {anyHidden ? (
        <RowMenuItem onSelect={() => api.current.showAll()}>
          <Eye />
          Show all
        </RowMenuItem>
      ) : (
        <RowMenuItem onSelect={() => api.current.hideOthers(type.id)}>
          <EyeOff />
          Hide others
        </RowMenuItem>
      )}
      <RowMenuSeparator />
      <RowMenuSub
        label={
          <>
            <Folder />
            Move to…
          </>
        }
      >
        <RowMenuItem
          disabled={row.parentId === null}
          onSelect={() => api.current.moveTo(null, type.id)}
        >
          Top level
        </RowMenuItem>
        {moveFolders.map((folder) => (
          <RowMenuItem
            key={folder.id}
            disabled={folder.id === row.parentId}
            onSelect={() => api.current.moveTo(folder.id, type.id)}
          >
            <span style={{ paddingLeft: `${folder.depth}rem` }}>{folder.name}</span>
          </RowMenuItem>
        ))}
      </RowMenuSub>
      <RowMenuSeparator />
      <RowMenuItem
        variant="destructive"
        disabled={!!deleteRefusal}
        onSelect={() => api.current.remove(type)}
      >
        <Trash2 />
        {allObjects.length ? `Delete with ${allObjects.length} objects…` : 'Delete'}
      </RowMenuItem>
    </>
  )
  const node = (
    <TreeRow
      compact
      depth={row.depth}
      className={cn(dragged && 'opacity-40')}
      rowProps={{
        'data-takeoff-row': type.id,
        'data-takeoff-kind': 'condition',
        'data-condition-active': active || undefined,
        ...(renaming ? {} : { 'data-list-drag-row': type.id }),
        ...drop,
      }}
      icon={<ConditionIcon type={type} />}
      label={type.name}
      titleContent={renaming?.titleContent}
      // Quantities give way to the name in a narrow sidebar (they are in the description).
      secondaryClassName="min-w-0 max-w-[65%] shrink truncate"
      secondary={
        renaming ? undefined : (
          <>
            <span data-condition-values>{values}</span>
            {pdfOnly && (
              <span
                className="ml-1 rounded-sm border border-border px-1 text-[10px] text-muted-foreground"
                data-condition-pdf-only=""
                title={`This PDF only: not in ${projectName ?? 'the project'}’s conditions (Bring into project… copies it there).`}
              >
                This PDF only
              </span>
            )}
            {ownStyled && (
              <span
                className="ml-1 rounded-sm border border-border px-1 text-[10px] text-muted-foreground"
                data-condition-own-style=""
                title="A project condition with its own style in this PDF."
              >
                Own style
              </span>
            )}
          </>
        )
      }
      ariaLabel={`Condition ${type.name}`}
      description={`${type.name}${values ? `: ${values}` : ''}${uncalibrated}${active ? ' (active)' : ''}`}
      descriptionTooltip
      active={active}
      selectable={!renaming}
      selecting={selecting}
      selected={checked}
      selectionLabel={`Select condition ${type.name}`}
      onSelectChange={(on, modifiers) => api.current.check(type.id, on, modifiers)}
      rowClassName={cn(
        // The fill under the hover-only ⋯ (RowHoverActions) is the row's own, hovered too.
        active &&
          `bg-info/20 text-foreground hover:bg-info/30 [--tree-row-fill:color-mix(in_oklab,var(--info)_20%,var(--background))] hover:[--tree-row-fill:color-mix(in_oklab,var(--info)_30%,var(--background))] ${TINTED_ROW_BUTTONS}`,
        !active &&
          selected &&
          `bg-info/10 hover:bg-info/20 hover:[--tree-row-fill:color-mix(in_oklab,var(--info)_20%,var(--background))] ${TINTED_ROW_BUTTONS}`,
        (empty || hidden) && 'text-muted-foreground',
      )}
      onClick={renaming ? undefined : () => api.current.click(type, active)}
      onDoubleClick={() => api.current.startRename(type.id, type.name)}
      trailing={
        renaming?.actions ?? (
          <>
            <RowHoverActions>
              {(allObjects.length > 0 || locating) && (
                <LiveConditionLocate
                  id={type.id}
                  name={type.name}
                  readPlaces={() => conditionPlaces(sheets, type.id)}
                  sheets={sheets}
                  open={locating}
                  onOpenChange={(open) => api.current.locate(type.id, open)}
                  onLocate={(place) => api.current.locatePlace(place)}
                  stepRef={locateStepRef}
                />
              )}
              <RowMenu label={`Condition actions ${type.name}`}>{menu}</RowMenu>
            </RowHoverActions>
            <LayerToggleColumns>
              {locked !== null && (
                <LockToggle
                  state={groupState([locked ? 'locked' : 'unlocked'], 'unlocked')}
                  name={type.name}
                  onToggle={() => api.current.setLocked(type.id, !locked)}
                />
              )}
              <VisibilityToggle
                state={visibilityOfMode(hiddenMode)}
                name={type.name}
                data={{
                  'data-condition-hidden': hiddenMode ?? undefined,
                  'data-condition-dimmed': hiddenMode === 'dim' || undefined,
                }}
                tooltip={nextVisibilityText(visibilityOfMode(hiddenMode), type.name, dims)}
                onToggle={(event) =>
                  api.current.eye(type.id, visibilityOfMode(hiddenMode), event.altKey)
                }
              />
            </LayerToggleColumns>
          </>
        )
      }
    />
  )
  return renaming ? node : <RowContextMenu items={menu}>{node}</RowContextMenu>
}, sameConditionRow)

/**
 * Under `memo`: the app keeps its handlers, and what reads the tab's hidden set and locks is new
 * with them. Only This page (`scopePageId`) renders the section with each page passed. A selection
 * does not render it: the rows it changes, the chip and following each subscribe.
 */
const ConditionsSection = memo(function ConditionsSection(
  props: Omit<ConditionsPanelProps, 'currentPageId' | 'selectedIds'> & {
    scopePageId: string | null
    selection: LatestStore<readonly string[]>
    selectedConditions: RowFlags
  },
) {
  const {
    document,
    sheets,
    run,
    cascades,
    scopePageId,
    filters,
    onFiltersChange,
    activeConditionId,
    selection,
    selectedConditions,
    hidden: hiddenSet,
    onMessage,
  } = props
  const preference = useTakeoffPreference()
  const conditionRowApi = useRef<ConditionRowApi>(null!)
  const templateList = usePdfTemplates(props.templateStore)
  const templates = useMemo(
    () => templateList.templates.flatMap((template) => asConditionTemplate(template) ?? []),
    [templateList.templates],
  )
  // The built-in starters open in Apply template (Import conditions… reads only the library's).
  const starters = props.onApplyTemplate ? templateList.starters : []
  const reuse = props.onReuse
  const folders = useExpandState()
  const collapsed = folders.ids
  const [query, setQuery] = useState('')
  const searching = query.trim() !== ''
  // Folders with matches open by themselves: what is closed during a search is apart from
  // `collapsed`, and starts over with each change of the search.
  const searchFolders = useExpandState()
  const searchCollapsed = searchFolders.ids
  const search = (next: string) => {
    setQuery(next)
    searchFolders.clear()
  }
  const shownFolders = searching ? searchFolders : folders
  const toggleFolder = shownFolders.toggle
  const [focusedId, setFocusedId] = useState<string | null>(null)
  /** The condition whose places are open. */
  const [locatingId, setLocatingId] = useState<string | null>(null)
  // The project's takeoff setup in this PDF (which items are the project's), Bring into project…,
  // and its one-time offer (dismissed per browser, per PDF and project).
  const projectInfo = useProjectTakeoffInfo(document.documentId)
  const [bringing, setBringing] = useState(false)
  // WB23: a project-only family going to the book.
  const [toBook, setToBook] = useState<string | null>(null)
  const offerKey = projectInfo
    ? `auxx-bring-into-project:${projectInfo.projectId}:${document.documentId}`
    : null
  const [offerDismissed, setOfferDismissed] = useState(0)
  const offerShown =
    !!projectInfo &&
    !!offerKey &&
    offerDismissed >= 0 &&
    !readOfferDismissed(offerKey) &&
    hasPdfOnlySetup(document, projectInfo.project)
  const dismissOffer = () => {
    if (offerKey) writeOfferDismissed(offerKey)
    setOfferDismissed((n) => n + 1)
  }
  const ownStyle = (typeId: string, on: boolean) =>
    void activeProjectTakeoffSync()
      ?.setOwnStyle(document.documentId, typeId, on)
      .then((refusal) => refusal && onMessage(refusal))
  const { scope, onlyUsed, zone: zoneChoice } = filters
  // The zones' choice fields; `set` names the field (`setId` its id).
  const zoneOptions = zoneChoiceFields(document).map((field) => ({
    set: field,
    names: fieldChoiceNames(document, field.id),
  }))
  const zone =
    zoneChoice &&
    zoneOptions.some((o) => o.set.id === zoneChoice.fieldId && o.names.includes(zoneChoice.name))
      ? zoneChoice
      : null
  const [confirm, ConfirmDialog] = useConfirm()
  // The Default conditions no markup uses are not listed (they only catch objects drawn without
  // a condition, imported or falling back); the active one stays.
  // The same set while its contents hold: a new active condition does not build every row again.
  const omitted = useStableSet(
    useMemo(
      () => idleDefaultConditions(sheets, document.records, activeConditionId),
      [sheets, document.records, activeConditionId],
    ),
  )
  // WB75: the tree as a person reads it, with how the books name their families.
  const familyNames = useFamilyNames(document)
  const tree = useMemo(
    () => familyTreeOf(document.records, familyNames),
    [document.records, familyNames],
  )
  /** The record a row stands for in a command: a tab drawn as one row with its family. */
  const outerRow = useMemo(() => {
    const tabOf = new Map([...tree.merged].map(([tab, family]) => [family, tab]))
    return (id: string) => {
      let at = id
      while (tabOf.has(at)) at = tabOf.get(at)!
      return at
    }
  }, [tree])
  const rowsOf = (shut?: ReadonlySet<string>) =>
    familyRows(document.records, tree, familyNames, shut, omitted)
  // Every row, collapsed folders' too: the order of the checkbox selection and each folder's
  // conditions (its own and its subfolders').
  const allRows = useMemo(() => rowsOf(), [document.records, tree, familyNames, omitted])
  const openRows = useMemo(
    () => rowsOf(collapsed),
    [document.records, tree, familyNames, collapsed, omitted],
  )
  const totalsFilter = useMemo(
    () => ({
      ...(scopePageId ? { pageIds: [scopePageId] } : {}),
      ...(zone ? { zones: [{ setId: zone.fieldId, names: new Set([zone.name]) }] } : {}),
    }),
    [scopePageId, zone],
  )
  /** The rows the search and Only used here leave, or null while nothing narrows them. */
  const shownIds = useMemo(() => {
    const used = onlyUsed
      ? new Set(
          allRows.flatMap((row) =>
            row.kind === 'condition' && sheets.totals(row.id, totalsFilter)?.objectCount
              ? [row.id]
              : [],
          ),
        )
      : undefined
    const keep = new Set([activeConditionId, locatingId].filter((id) => id !== null))
    return narrowedTakeoffRows(allRows, { query, used, keep })
  }, [allRows, onlyUsed, sheets, totalsFilter, activeConditionId, locatingId, query])
  const narrowed = shownIds !== null
  const shownRows = useMemo(
    () => (shownIds ? allRows.filter((row) => shownIds.has(row.id)) : allRows),
    [allRows, shownIds],
  )
  const rows = useMemo(() => {
    const open = searching ? rowsOf(searchCollapsed) : openRows
    return shownIds ? open.filter((row) => shownIds.has(row.id)) : open
  }, [document.records, tree, familyNames, searching, searchCollapsed, omitted, openRows, shownIds])
  const rowById = useMemo(() => new Map(allRows.map((row) => [row.id, row])), [allRows])
  /** Each parent's rows, nested under it as drawn (`null`: the top level). */
  const childRows = useMemo(() => {
    const out = new Map<string | null, TakeoffTreeRow[]>()
    for (const row of shownRows) out.set(row.parentId, [...(out.get(row.parentId) ?? []), row])
    return out
  }, [shownRows])
  const openRowIds = useMemo(() => rows.map((row) => row.id), [rows])
  const conditionIds = useMemo(
    () => allRows.flatMap((row) => (row.kind === 'condition' ? [row.id] : [])),
    [allRows],
  )
  const shownConditionIds = useMemo(
    () => shownRows.flatMap((row) => (row.kind === 'condition' ? [row.id] : [])),
    [shownRows],
  )
  const folderConditions = useMemo(() => {
    const parentOf = new Map(allRows.map((row) => [row.id, row.parentId]))
    const out = new Map<string, string[]>()
    for (const row of shownRows) {
      if (row.kind !== 'condition') continue
      for (let parent = row.parentId; parent; parent = parentOf.get(parent) ?? null)
        out.set(parent, [...(out.get(parent) ?? []), row.id])
    }
    return out
  }, [allRows, shownRows])
  const checked = useRowSelection(conditionIds)
  const checkAll = (ids: readonly string[], on: boolean) => {
    const next = new Set(checked.ids)
    for (const id of ids) {
      if (on) next.add(id)
      else next.delete(id)
    }
    checked.set({ ids: conditionIds.filter((id) => next.has(id)), anchor: null })
  }
  // Shift-click checks the conditions shown between the last checked one and it (not those in a
  // closed folder).
  const checkRange = useCheckRange(
    useMemo(() => rows.flatMap((row) => (row.kind === 'condition' ? [row.id] : [])), [rows]),
  )
  // What is checked and filtered away stays checked, but Show and Hide selected leave it alone.
  const checkedIds = shownConditionIds.filter((id) => checked.ids.has(id))
  const showConditions = (ids: readonly string[], visible: boolean) =>
    visible ? hiddenSet.show(ids) : hiddenSet.hide(ids)
  const dims = !!hiddenSet.dim
  /** A condition's, folder's or the header's eye: Shown, Dimmed, Hidden; Alt straight to Hidden. */
  const turnEye = (ids: readonly string[], state: LayerVisibility, alt: boolean) => {
    const next = nextVisibility(state, alt, dims)
    if (next === 'dimmed') hiddenSet.dim?.(ids)
    else showConditions(ids, next === 'shown')
  }
  const locks = props.locks
  // The toggle columns at each row's end (lock, eye), a folder's and the header's over the
  // conditions inside: its click turns them all the same way round.
  const visibilityOf = (ids: readonly string[]) =>
    groupState(
      ids.map((id) => visibilityOfMode(hiddenSet.modeOf(id))),
      'shown',
    )
  const lockToggle = (ids: readonly string[], name: string) =>
    locks && (
      <LockToggle
        state={groupState(
          ids.map((id) => (locks.isLocked(id) ? 'locked' : 'unlocked')),
          'unlocked',
        )}
        name={name}
        onToggle={() =>
          locks.setLocked(
            ids,
            ids.some((id) => !locks.isLocked(id)),
          )
        }
      />
    )
  const groupToggles = (ids: readonly string[], name: string) => (
    <LayerToggleColumns>
      {lockToggle(ids, name)}
      <VisibilityToggle
        state={visibilityOf(ids)}
        name={name}
        tooltip={nextVisibilityText(visibilityOf(ids), name, dims)}
        disabledReason={ids.length ? undefined : 'No conditions'}
        onToggle={(event) => turnEye(ids, visibilityOf(ids), event.altKey)}
      />
    </LayerToggleColumns>
  )
  const report = (refusal: string | null) => {
    onMessage(refusal)
    return refusal
  }
  const renameCondition = useRowRename((id, name) => {
    const refusal = run(renameMeasurementTypeMutation(id, name))
    const kind = document.records.measurementTypes.find((type) => type.id === id)?.kind
    if (!refusal && kind) appMeasureTypeMemory.write(document.documentId, kind, id)
    return refusal
  })
  const duplicateCondition = (type: PdfMeasurementType) => {
    let added = ''
    const refusal = run(duplicateConditionMutation(type.id, { onAdded: (id) => (added = id) }))
    report(refusal)
    if (!refusal && added) appMeasureTypeMemory.write(document.documentId, type.kind, added)
  }
  const locatePlace = (place: ConditionPlace) => {
    props.onLocatePage(place)
    void sheets.records(place.markupIds).then((markups) =>
      props.onFlashObjects(
        place.pageId,
        markups.map((markup) => pulseBox(place, markupBounds(markup))),
      ),
    )
  }
  const renameFolder = useRowRename((id, name) => run(renameTakeoffFolderMutation(id, name)))

  const newFolder = (parentId: string | null) => {
    const name = nextTakeoffFolderName(document, parentId)
    let added: string | null = null
    if (report(run(addTakeoffFolderMutation(name, parentId, { onAdded: (id) => (added = id) }))))
      return
    // The new row is renamed in place: nothing may filter it away.
    search('')
    if (onlyUsed) onFiltersChange({ onlyUsed: false })
    if (!props.open) props.onToggle()
    if (parentId) folders.setOpen(parentId, true)
    if (added) renameFolder.start(added, name)
  }
  const toggleQuantity = (number: 2 | 3, shown: boolean) => {
    const hidden = new Set(readTakeoffPreference().hiddenQuantities)
    if (shown) hidden.delete(number)
    else hidden.add(number)
    writeTakeoffPreference({ ...readTakeoffPreference(), hiddenQuantities: [...hidden] })
  }
  const dropItems = (target: TakeoffDropTarget, items: readonly TakeoffItemRef[]) =>
    report(run(moveTakeoffItemsMutation(items, target)))

  /** Whether a row's checkbox is on: a condition checked, or a folder with all its conditions. */
  const isChecked = (id: string) => {
    const row = rowById.get(id)
    if (!row) return false
    if (row.kind === 'condition') return checked.ids.has(id)
    const inside = folderConditions.get(id) ?? []
    return inside.length > 0 && sectionChecked(inside, checked.ids) === true
  }
  /** Whether `id` is one of `moving` or inside a folder among them. */
  const withinMoving = (id: string, moving: ReadonlySet<string>) => {
    const seen = new Set<string>()
    for (let at: string | null = id; at && !seen.has(at); at = rowById.get(at)?.parentId ?? null) {
      if (moving.has(at)) return true
      seen.add(at)
    }
    return false
  }
  /** The command's target of a tree drop, or null where it changes nothing or is refused. */
  const treeDrop = (movingIds: readonly string[], target: ListDropTarget) => {
    if (target.kind === 'slot' || withinMoving(target.id, new Set(movingIds))) return null
    // Into a row is into its family; beside it, or moving it, is its tab, whole.
    const place = target.kind === 'into' ? target : { ...target, id: outerRow(target.id) }
    const moving = movingIds.map(outerRow)
    const to = takeoffDropTargetOf(document.records, place, moving)
    const items = takeoffMoveItems(document.records, moving)
    if (!to || !items.length || moveTakeoffItemsRefusal(document.records, items, to.parentId))
      return null
    return { to, items }
  }
  // The tree's drag: the open rows in panel order, folders taking drops into them.
  const treeDrag = useListDrag({
    // Between the rows of a narrowed tree there are rows not shown: no place is clear.
    disabled: narrowed,
    ids: openRowIds,
    selectedIds: [],
    tree: {
      parentOf: (id) => rowById.get(id)?.parentId ?? null,
      depthOf: (id) => rowById.get(id)?.depth ?? 0,
      acceptsInto: (id) => rowById.get(id)?.kind === 'folder',
    },
    // A checked row drags every checked row (folders whole); another row drags alone (T1).
    dragIds: (grabId) =>
      isChecked(grabId)
        ? takeoffMoveItems(
            document.records,
            allRows.flatMap((row) => (isChecked(row.id) ? [row.id] : [])),
          ).map((item) => item.id)
        : [grabId],
    canDrop: (movingIds, target) => treeDrop(movingIds, target) !== null,
    onDrop: (movingIds, target) => {
      const drop = treeDrop(movingIds, target)
      if (drop) dropItems(drop.to, drop.items)
    },
    onHoverOpen: (id) => {
      if (!collapsed.has(id)) return false
      folders.setOpen(id, true)
      return true
    },
    onHoverClose: (id) => folders.setOpen(id, false),
    scrollToRow: (id) =>
      !!listRef.current && revealTakeoffRowByIndex(listRef.current, childRows, id),
  })
  const listRef = treeDrag.listRef
  const revealCondition = (id: string | null, wait: RefObject<(() => void) | null>) => {
    wait.current?.()
    wait.current = null
    const list = listRef.current
    if (!id || !list || !props.open) return
    for (const folderId of foldersToOpen(allRows, id, shownFolders.isOpen))
      shownFolders.setOpen(folderId, true)
    wait.current = revealWhileFoldersOpen(
      list,
      () => takeoffRowIn(list, id),
      () => revealTakeoffRowByIndex(list, childRows, id),
    )
  }
  // The expand and collapse keys: the folders shown, in the set the list is showing.
  const expandScope = useExpandScope({
    nodes: () =>
      shownRows.flatMap((row) =>
        row.kind === 'folder'
          ? [
              {
                id: row.id,
                parentId: row.parentId,
                hasChildren: !!childRows.get(row.id)?.length,
                open: shownFolders.isOpen(row.id),
              },
            ]
          : [],
      ),
    apply: shownFolders.apply,
  })
  const draggedIds = useMemo(
    () => new Set(treeDrag.drag?.phase === 'dragging' ? treeDrag.drag.movingIds : []),
    [treeDrag.drag],
  )
  const reassign = (ids: readonly string[], typeId: string) => {
    const refusal = reassignRefusal(document, ids, typeId)
    if (refusal) return report(refusal)
    return report(run(reassignConditionMutation(ids, typeId)))
  }
  // Objects dragged onto a row: a condition takes those it can, a folder none. A project's Markups
  // List drags rows of sheets not loaded too: they are checked by their index rows and loaded
  // (`records`) before the command runs on the view.
  const unheld = (ids: readonly string[]) => {
    const held = new Set(document.records.markups.map((markup) => markup.id))
    return ids.some((markupId) => !held.has(markupId))
  }
  const dropRefusal = (ids: readonly string[], typeId: string) => {
    if (!unheld(ids)) return reassignRefusal(document, ids, typeId)
    const rows = sheets.markups({ ids }).map((row) => ({ id: row.id, kind: row.kind }))
    return reassignRefusal(
      { records: { ...document.records, markups: rows as unknown as PdfMarkup[] } },
      ids,
      typeId,
    )
  }
  const markupDrop = useDropRows({
    type: PDF_MARKUPS_PAYLOAD,
    accepts: (id: string, payload: DragPayload) =>
      rowById.get(id)?.kind === 'condition' ? dropRefusal(payload.ids, id) : FOLDER_REFUSAL,
    onDrop: (id: string, payload: DragPayload) => {
      if (rowById.get(id)?.kind !== 'condition') return
      if (!unheld(payload.ids)) return void reassign(payload.ids, id)
      const ids = [...payload.ids]
      void sheets.records(ids).then(
        () => report(run(reassignConditionMutation(ids, id))),
        (error: unknown) => report(error instanceof Error ? error.message : String(error)),
      )
    },
  })
  const remove = async (type: PdfCondition) => {
    const { markupIds: objects, locked } = sheets.usage({ kind: 'condition', id: type.id })
    const what = objects.length
      ? ` with ${countText(objects.length, 'object', 'objects')}${locked ? ` (${locked} locked)` : ''}`
      : ''
    const ok =
      (await confirm({
        title: 'Delete condition',
        description: `Delete "${type.name}"${what}? Undo brings ${objects.length ? 'them' : 'it'} back.`,
        confirmText: 'Delete',
        destructive: true,
      })) === true
    // A store cascade (SH9): in a project the objects on other sheets go in a background job.
    if (ok) report(cascadeRefusal(cascades.deleteCondition(type.id, objects.length > 0)))
    return null
  }

  const focusId = (id: string) => {
    setFocusedId(id)
    if (listRef.current) focusTakeoffRow(listRef.current, childRows, id)
  }
  // The Conditions command: the first row of the list, not the first one its window has rendered.
  const { focusFirstRowRef } = props
  useEffect(() => {
    if (!focusFirstRowRef) return
    focusFirstRowRef.current = () => {
      if (rows[0]) focusId(rows[0].id)
    }
    return () => {
      focusFirstRowRef.current = null
    }
  })

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('input, textarea')) return
    const index = rows.findIndex((row) => row.id === focusedId)
    const win = ownerWindow(event.currentTarget)
    const focusRow = (next: number) => {
      const row = rows[Math.max(0, Math.min(rows.length - 1, next))]
      if (row) focusId(row.id)
    }
    if (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      // Alt ↑/↓: the focused row one place among its siblings (T5), as pages move.
      event.preventDefault()
      const row = rows[index]
      if (!row || narrowed) return
      const siblings = takeoffChildren(document.records, row.parentId, omitted).map(
        (child) => child.id,
      )
      const moved = outerRow(row.id)
      const at = siblings.indexOf(moved)
      const beforeId =
        event.key === 'ArrowUp'
          ? at > 0
            ? siblings[at - 1]
            : undefined
          : at < siblings.length - 1
            ? (siblings[at + 2] ?? null)
            : undefined
      if (beforeId === undefined) return
      if (!dropItems({ parentId: row.parentId, beforeId }, [{ kind: row.kind, id: moved }]))
        win.requestAnimationFrame(() => focusId(row.id))
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      focusRow(index < 0 ? 0 : index + (event.key === 'ArrowDown' ? 1 : -1))
      return
    }
    const row = rows[index]
    if (!row) return
    if (event.key === 'Enter' && row.kind === 'condition') {
      event.preventDefault()
      if (props.onInspect) props.onInspect({ kind: 'condition', id: row.id, name: row.name })
      else props.onActivate(row.id === activeConditionId ? null : row.id)
    } else if (event.key === 'F2') {
      event.preventDefault()
      if (row.kind === 'condition') renameCondition.start(row.id, row.name)
      else renameFolder.start(row.id, row.name)
    }
  }

  // PO3: called for what it does, its result unused. Reading the costs runs `autoBind` and the link
  // notice, and the Cost tile that also calls it is closed by default: without
  // this call, conditions would silently stop reaching the estimate while drawing.
  useEstimateCosts(document)
  /** What a condition's row does, read when it happens: `ConditionRow` holds across renders. */
  conditionRowApi.current = {
    openDialog: props.onOpenDialog,
    startRename: renameCondition.start,
    duplicate: duplicateCondition,
    ownStyle,
    selectObjects: props.onSelectObjects,
    addNote: props.onAddNote,
    showAll: hiddenSet.showAll,
    hideOthers: (id) =>
      hiddenSet.hide(
        openRows.flatMap((other) =>
          other.kind === 'condition' && other.id !== id ? [other.id] : [],
        ),
      ),
    moveTo: (parentId, id) => dropItems({ parentId, beforeId: null }, [{ kind: 'condition', id }]),
    remove: (type) => void remove(type),
    check: (id, on, modifiers) => checkAll(checkRange.rows(id, on, modifiers), on),
    click: (type, active) => {
      setFocusedId(type.id)
      if (props.onInspect) props.onInspect({ kind: 'condition', id: type.id, name: type.name })
      else props.onActivate(active ? null : type.id)
    },
    eye: (id, state, alt) => turnEye([id], state, alt),
    setLocked: (id, locked) => locks?.setLocked([id], locked),
    locate: (id, open) => {
      if (open) setLocatingId(id)
      else {
        setLocatingId(null)
        props.onLocateEnd()
      }
    },
    locatePlace,
  }
  const moveFolders = useMemo(() => allRows.filter((other) => other.kind === 'folder'), [allRows])
  const conditionRow = (row: TakeoffTreeRow & { kind: 'condition' }) => {
    const id = row.id
    const fromProject = !!projectInfo?.included.has(id)
    return (
      <ConditionRow
        row={row}
        document={document}
        sheets={sheets}
        totalsFilter={totalsFilter}
        hiddenQuantities={preference.hiddenQuantities}
        selectedConditions={selectedConditions}
        hiddenMode={hiddenSet.modeOf(id)}
        anyHidden={hiddenSet.count > 0}
        dims={dims}
        locked={locks ? locks.isLocked(id) : null}
        active={activeConditionId === id}
        renaming={renameCondition.row(id, `Rename ${row.type.name}`)}
        checked={checked.ids.has(id)}
        selecting={checked.ids.size > 0}
        dragged={draggedIds.has(id)}
        locating={locatingId === id}
        fromProject={fromProject}
        ownStyled={fromProject && !!projectInfo?.overridden.has(id)}
        pdfOnly={!!projectInfo && !fromProject && !isDefaultMeasurementType(row.type)}
        projectName={projectInfo?.projectName}
        canAddNote={!!props.onAddNote}
        moveFolders={moveFolders}
        drop={markupDrop.dropRowProps(id)}
        locateStepRef={props.locateStepRef}
        api={conditionRowApi}
      />
    )
  }

  const folderRow = (row: TakeoffTreeRow & { kind: 'folder' }) => {
    const renaming = renameFolder.row(row.id, `Rename ${row.name}`)
    const children = childRows.get(row.id) ?? []
    const count = children.length
    const inside = folderConditions.get(row.id) ?? []
    const depth = row.depth + 1
    // A family that gives values is marked (an icon).
    const family = familyGivesValues(row.folder) ? row.folder.family : undefined
    const projectOnly = !!family && isProjectOnlyFamily(row.folder, projectInfo?.included)
    const menu = (
      <>
        <RowMenuRename onSelect={() => renameFolder.start(row.id, row.name)} />
        <RowMenuItem onSelect={() => props.onOpenDialog({ mode: 'family', folderId: row.id })}>
          <FolderCog />
          Edit family…
        </RowMenuItem>
        {family && (
          <RowMenuItem onSelect={() => props.onOpenDialog({ mode: 'sizes', folderId: row.id })}>
            <ListPlus />
            New sizes…
          </RowMenuItem>
        )}
        {family && projectOnly && (
          <RowMenuItem onSelect={() => setToBook(row.id)}>
            <BookPlus />
            Add to the book…
          </RowMenuItem>
        )}
        <RowMenuItem onSelect={() => props.onOpenDialog({ mode: 'new', folderId: row.id })}>
          <Plus />
          New condition here
        </RowMenuItem>
        <RowMenuItem
          disabled={depth >= TAKEOFF_FOLDER_MAX_DEPTH}
          onSelect={() => newFolder(row.id)}
        >
          <FolderPlus />
          New family here
        </RowMenuItem>
        {reuse && (
          <RowMenuItem onSelect={() => reuse({ kind: 'save-template', folderId: row.id })}>
            <Save />
            Save family as template…
          </RowMenuItem>
        )}
        <RowMenuSeparator />
        <RowMenuItem
          variant="destructive"
          onSelect={() => report(run(deleteTakeoffFolderMutation(row.id)))}
        >
          <Trash2 />
          Delete family
        </RowMenuItem>
      </>
    )
    const node = (
      <TreeRow
        compact
        depth={row.depth}
        className={cn(draggedIds.has(row.id) && 'opacity-40')}
        expandId={row.id}
        rowProps={{
          'data-takeoff-row': row.id,
          'data-takeoff-kind': 'folder',
          ...(projectOnly
            ? {
                title:
                  'Project only: this family is not in a cost book. Add to the book… offers it to other projects.',
                'data-family-project-only': '',
              }
            : {}),
          ...(renaming ? {} : { 'data-list-drag-row': row.id }),
          ...markupDrop.dropRowProps(row.id),
        }}
        icon={family ? <SidebarIcon id="condition-family" /> : <SidebarIcon id="doc-folder" />}
        label={row.name}
        titleContent={renaming?.titleContent}
        secondary={
          renaming ? undefined : <Count value={count} title={countText(count, 'item', 'items')} />
        }
        secondaryPlacement="title"
        ariaLabel={`Family ${row.name}`}
        selectable={!renaming && inside.length > 0}
        selecting={checked.ids.size > 0}
        selected={sectionChecked(inside, checked.ids)}
        active={false}
        selectionLabel={`Select the conditions in ${row.name}`}
        onSelectChange={(on) => checkAll(inside, on)}
        expandable
        isOpen={shownFolders.isOpen(row.id)}
        onToggleOpen={() => toggleFolder(row.id)}
        onClick={
          renaming
            ? undefined
            : () => {
                setFocusedId(row.id)
                toggleFolder(row.id)
                props.onInspect?.({ kind: 'family', id: row.id, name: row.name })
              }
        }
        onDoubleClick={() => renameFolder.start(row.id, row.name)}
        endActions={
          renaming ? undefined : (
            // The ⋯, then New condition here's +, both floating over the row's text on hover.
            <RowHoverActions>
              <RowMenu label={`Family actions ${row.name}`}>{menu}</RowMenu>
              <IconButton
                variant="ghost"
                size="icon-xs"
                label={`New condition in ${row.name}`}
                tooltip="New condition"
                data-testid="pdf-takeoff-folder-add"
                onClick={() => props.onOpenDialog({ mode: 'new', folderId: row.id })}
              >
                <Plus />
              </IconButton>
            </RowHoverActions>
          )
        }
        trailing={renaming?.actions ?? groupToggles(inside, row.name)}
      >
        {children.length > 0 && renderRows(children, row.id)}
      </TreeRow>
    )
    return renaming ? node : <RowContextMenu items={menu}>{node}</RowContextMenu>
  }

  /** Rows of one parent, each folder with its own rows nested. */
  const renderRows = (items: TakeoffTreeRow[], parentId: string | null): ReactNode => (
    <TreeRowList
      items={items}
      data={{ [TAKEOFF_LIST_ATTRIBUTE]: parentId ?? '' }}
      // A folder's height follows its rows, so only a list of conditions alone is virtualized.
      {...(items.every((row) => row.kind === 'condition') && {
        virtualize: COMPACT_ROWS_VIRTUALIZE,
        // Keyboard focus, a rename's draft and a target's F3 stay, scrolled away.
        keepRendered: (row: TakeoffTreeRow) =>
          row.id === focusedId || row.id === locatingId || !!renameCondition.row(row.id, ''),
      })}
      getKey={(row) => `${row.kind}:${row.id}`}
      renderRow={(row) =>
        row.kind === 'condition'
          ? conditionRow(row as TakeoffTreeRow & { kind: 'condition' })
          : folderRow(row as TakeoffTreeRow & { kind: 'folder' })
      }
    />
  )
  const drag = treeDrag.drag
  const hiddenNote = conditionsHiddenText(hiddenSet.count)
  const filtersNote = takeoffFiltersNote({ scope, zone, onlyUsed })
  const conditionCount = conditionsOf(document.records).length

  return (
    <div className="pdf-takeoff" aria-label="Takeoff">
      <SectionRow
        sectionId="takeoff"
        label="Takeoff"
        icon={<SidebarIcon id="takeoff" />}
        open={props.open}
        onToggle={props.onToggle}
        secondary={
          <>
            {/* HI7: a hidden condition is not read as zero (quantities never change). */}
            {hiddenNote && (
              <span
                className="mr-1 truncate text-xs text-accent-600"
                data-takeoff-hidden-note=""
                title="Hidden or dimmed in this tab; quantities count them all"
              >
                {hiddenNote}
              </span>
            )}
            <Count
              value={narrowed ? shownConditionIds.length : conditionCount}
              title={
                narrowed
                  ? `${shownConditionIds.length} of ${countText(conditionCount, 'condition', 'conditions')}`
                  : countText(conditionCount, 'condition', 'conditions')
              }
            />
          </>
        }
        description="Conditions: named lengths, areas, perimeters and counts with their totals."
        nested
        trailing={groupToggles(
          shownConditionIds,
          narrowed ? 'the conditions shown' : 'all conditions',
        )}
        selection={{
          selected: sectionChecked(shownConditionIds, checked.ids),
          selecting: checked.ids.size > 0,
          label: narrowed ? 'Select the conditions shown' : 'Select all conditions',
          onChange: (on) => checkAll(shownConditionIds, on),
        }}
        actions={
          <IconButton
            variant="ghost"
            size="icon-xs"
            label="New condition"
            data-testid="pdf-takeoff-add"
            onClick={() => props.onOpenDialog({ mode: 'new', folderId: null })}
          >
            <Plus />
          </IconButton>
        }
        menu={
          <>
            <DropdownMenuItem onSelect={() => props.onOpenDialog({ mode: 'new', folderId: null })}>
              <Plus />
              New condition…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => newFolder(null)}>
              <FolderPlus />
              New family
            </DropdownMenuItem>
            {projectInfo && (
              <DropdownMenuItem
                data-testid="conditions-bring-into-project"
                onSelect={() => setBringing(true)}
              >
                <FolderUp />
                Bring into project…
              </DropdownMenuItem>
            )}
            {reuse && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => reuse({ kind: 'import' })}>
                  <FileInput />
                  Import conditions…
                </DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger disabled={!templates.length && !starters.length}>
                    <LayoutTemplate />
                    New from template
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {templates.map((template) => (
                      <DropdownMenuItem
                        key={template.id}
                        onSelect={() =>
                          props.onApplyTemplate
                            ? props.onApplyTemplate(template.id)
                            : reuse({ kind: 'import', templateId: template.id })
                        }
                      >
                        {template.name}
                      </DropdownMenuItem>
                    ))}
                    {starters.length > 0 && (
                      <>
                        {templates.length > 0 && <DropdownMenuSeparator />}
                        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                          Starters
                        </DropdownMenuLabel>
                        {starters.map((starter) => (
                          <DropdownMenuItem
                            key={starter.documentId}
                            onSelect={() => props.onApplyTemplate?.(starter.documentId)}
                          >
                            {starter.name}
                          </DropdownMenuItem>
                        ))}
                      </>
                    )}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuItem onSelect={() => reuse({ kind: 'save-template', folderId: null })}>
                  <Save />
                  Save all as template…
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => reuse({ kind: 'new-pdfs' })}>
                  <Settings2 />
                  Conditions for new PDFs…
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
              Totals of
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={scope}
              onValueChange={(value) => onFiltersChange({ scope: value as TakeoffPageScope })}
            >
              <DropdownMenuRadioItem value="page">This page</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="all">All pages</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={!preference.hiddenQuantities.includes(2)}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(checked) => toggleQuantity(2, checked === true)}
            >
              Show Quantity 2
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              checked={!preference.hiddenQuantities.includes(3)}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(checked) => toggleQuantity(3, checked === true)}
            >
              Show Quantity 3
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={checkedIds.length === 0}
              onSelect={() => showConditions(checkedIds, true)}
            >
              <Eye />
              Show selected
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={checkedIds.length === 0}
              onSelect={() => showConditions(checkedIds, false)}
            >
              <EyeOff />
              Hide selected
            </DropdownMenuItem>
            {hiddenSet.count > 0 && (
              <DropdownMenuItem onSelect={hiddenSet.showAll}>
                <Eye />
                Show all conditions
              </DropdownMenuItem>
            )}
          </>
        }
        toolbar={
          <>
            <SectionToolbar>
              <SectionToolbarSearch
                aria-label="Search conditions"
                placeholder="Search conditions"
                value={query}
                onChange={(event) => search(event.target.value)}
                onKeyDown={(event) => {
                  // The list's keys stay out of the field.
                  event.stopPropagation()
                  if (event.key === 'Escape') search('')
                }}
              />
              <TakeoffSelectionChip document={document} selection={selection} />
              <TakeoffFiltersButton
                filters={{ scope, zone, onlyUsed }}
                zoneOptions={zoneOptions}
                onChange={onFiltersChange}
              />
              {/*
               * The strip's end, so a Filter count does not move it. `!`: the strip's `[&_button]`
               *                   segment rules outrank a plain utility. Width and icon as an icon-only segment.
               */}
              <IconButton
                label="Follow selection"
                tooltip="Follow selection"
                size="icon-xs"
                variant="ghost"
                aria-pressed={preference.followSelection}
                data-testid="pdf-takeoff-follow-selection"
                className={cn(
                  'w-auto [&_svg]:size-3',
                  preference.followSelection &&
                    'bg-comparison-100! text-comparison-700! hover:bg-comparison-200! hover:text-comparison-700!',
                )}
                onClick={() =>
                  writeTakeoffPreference({
                    ...readTakeoffPreference(),
                    followSelection: !preference.followSelection,
                  })
                }
              >
                <ArrowDownToDot aria-hidden="true" />
              </IconButton>
            </SectionToolbar>
            {/*
             * Totals of one page or category are never read as the whole PDF's; a line of its
             *                 own, because the header's width belongs to the title in a narrow sidebar.
             */}
            {filtersNote && (
              <div
                className="truncate border-b border-border px-3 py-0.5 text-xs text-muted-foreground"
                data-takeoff-filters-note=""
              >
                {filtersNote}
              </div>
            )}
            {offerShown && projectInfo && (
              <div
                className="flex items-center gap-2 border-b border-border py-1 pr-1 pl-3 text-xs"
                data-bring-into-project-offer=""
              >
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  This PDF has conditions of its own. Share them with {projectInfo.projectName}?
                </span>
                <Button size="xs" variant="outline" onClick={() => setBringing(true)}>
                  Bring into project…
                </Button>
                <IconButton label="Dismiss" size="icon-xs" onClick={dismissOffer}>
                  <X />
                </IconButton>
              </div>
            )}
          </>
        }
      >
        <div
          ref={listRef}
          {...treeDrag.listProps}
          {...expandScope}
          className="relative"
          data-takeoff-tree
          onKeyDown={onKeyDown}
        >
          {renderRows(childRows.get(null) ?? [], null)}
          {narrowed && shownRows.length === 0 && <p className="panel-empty">No conditions match</p>}
          {drag?.phase === 'dragging' && drag.mark && <InsertionLine mark={drag.mark} />}
          {drag && (
            <DragGhost
              pointer={treeDrag.pointer}
              grab={drag.grab}
              count={drag.movingIds.length}
              settleTo={drag.settleTo}
              onSettled={treeDrag.settled}
              cards={[drag.grabId, ...drag.movingIds.filter((id) => id !== drag.grabId)]
                .slice(0, 4)
                .flatMap((id) => {
                  const row = rowById.get(id)
                  return row ? [<TakeoffGhostCard key={id} row={row} />] : []
                })}
            />
          )}
        </div>
      </SectionRow>
      <ConditionsFollow
        selection={selection}
        markups={document.records.markups}
        shownRows={shownRows}
        shownConditionIds={shownConditionIds}
        runConditionId={props.runConditionId}
        open={props.open}
        enabled={preference.followSelection}
        listRef={listRef}
        reveal={revealCondition}
      />
      {ConfirmDialog()}
      {projectInfo && (
        <AddFamilyToBookDialog
          folderId={toBook}
          projectId={projectInfo.projectId}
          onClose={() => setToBook(null)}
        />
      )}
      {projectInfo && (
        <BringIntoProjectDialog
          open={bringing}
          onOpenChange={(open) => {
            setBringing(open)
            if (!open) dismissOffer()
          }}
          document={document}
          info={projectInfo}
        />
      )}
    </div>
  )
})

/** Whether the Bring into project offer `key` was dismissed in this browser. */
function readOfferDismissed(key: string): boolean {
  try {
    return globalThis.localStorage?.getItem(key) === '1'
  } catch {
    return false
  }
}
function writeOfferDismissed(key: string): void {
  try {
    globalThis.localStorage?.setItem(key, '1')
  } catch {
    // Storage refused: the offer comes back next time.
  }
}
