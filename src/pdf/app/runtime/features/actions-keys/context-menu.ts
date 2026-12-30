/**
 * The context menu's actions and entries (PDF context menu plan), PA-6g: the menu bar's actions
 * at the right-click, its target, choices, categories, edge tags, holes and page entries. Moved
 * from `pdf-app.tsx` as it was; the menu itself (JSX) stays in the root.
 */
import type { TileWindow } from '../../../../../app-windows/tile-window-context'
import type { Setter } from '../../../../../runtime/core/cell-setter'
import type { PdfBox } from '../../../../../integrations/pdf'
import type { ResolvedAction } from '../../../../../shell/actions/registry'
import { openProjectSheets } from '../../../../../shell/project-sheets-route'
import { toast } from '../../../../../ui/components/sonner'
import { setFieldValueMutation } from '../../../../commands/fields'
import { LOCKED_MARKUP_MESSAGE, updateMarkupsMutation } from '../../../../commands/markups'
import { measurementTypesOfKind } from '../../../../commands/measurement-types'
import { type PdfNotePopupScope, popupCounts } from '../../../../commands/note-popups'
import { insertionIndex } from '../../../../commands/pages'
import { reassignConditionMutation } from '../../../../commands/takeoff'
import { fillOpeningMutation, VARYING_TEXTS } from '../../../../commands/varying-fields'
import type {
  PdfContextMenuChoice,
  PdfContextMenuEdgeTags,
  PdfContextMenuPageEntry,
  PdfContextMenuSelect,
  PdfContextMenuTarget,
} from '../../../../context-menu'
import type { PdfEdgeSelection } from '../../../../edit/edge-picking'
import type { PdfContextNode } from '../../../../edit/node-menu'
import { edgeTagRows } from '../../../../inspector/edge-fields'
import {
  choiceRowValue,
  fieldRowsForSelection,
  fieldRowWriteMutation,
} from '../../../../inspector/field-rows'
import { holeFieldMenu } from '../../../../inspector/hole-field-menu'
import { holeAt } from '../../../../inspector/hole-fields'
import type { PdfRunCommand } from '../../../../inspector/run-command'
import type { PdfSelectionContent, PdfSelectionStore } from '../../../../interaction/selection'
import type { usePdfLinks } from '../../../../links/use-pdf-links'
import { edgeAt } from '../../../../markups/geometry/edge-hits'
import type { LeaderRef } from '../../../../markups/geometry/leaders'
import { MARKUP_GEOMETRY } from '../../../../markups/geometry/policy'
import type { PdfDocument } from '../../../../model/document'
import {
  hasTaggableEdges,
  type PdfEdgeRef,
  type PdfEdgeTagMarkup,
} from '../../../../model/edge-tags'
import { holeLoopIndexes } from '../../../../model/hole-fields'
import type { PdfMarkup } from '../../../../model/markup'
import { isTakeoffKind } from '../../../../model/takeoff'
import type { PagesBrowserPlace } from '../../../../panel/pages-browser/pages-browser-store'
import { pageEntriesShown } from '../../../../panel/sheets-section/page-operations'
import type { PdfSidebarSections } from '../../../../panel/sidebar-sections'
import type { PinnedNoteRequest } from '../../../../project/add-note-dialog'
import { projectRegister } from '../../../../store/project-pages'
import type { SheetQuery, SheetStore } from '../../../../store/types'
import {
  categoryValueLabel,
  categoryValueMarkupIds,
  sameCategoryMarkupIds,
  selectionCategoryValues,
} from '../../../../takeoff/category-panel'
import type { PdfGoToPlacement } from '../../../../view'
import { drawingPresetOfAction } from '../../../../view/hidden-drawing'
import { cssPxPerMm } from '../../../../view/page-layout'
import type { CountFromLegend } from '../../../../visual-search/use-count-from-legend'
import { pdfLiveCameras } from '../../../../workspace/camera-store'
import type { PdfPresentation } from '../../../../workspace/contracts'
import type { DialogRequestSetter } from '../../../dialog-requests'
import type { PdfPanePointer } from '../../../pdf-pane'
import type { PdfPageOperations } from '../../../ports'
import type { PdfAppFramePreferences } from '../../../preferences'
import { sheetHistoryPageEntries, tabSheetHistory } from '../../../sheet-history'
import type { HiddenDrawing } from '../../../use-hidden-drawing'
import type { SheetStores } from '../../../use-sheet-stores'

/** What it reads of the root's render, by the root's names. */
export interface PdfContextMenuInput {
  updateFrame: (patch: Partial<PdfAppFramePreferences>) => void
  sidebarSections: PdfSidebarSections
  sheetStores: SheetStores
  sheetQueryOf: (document: PdfDocument) => SheetQuery
  setVersionView: Setter<{ documentId: string; pageId: string; frameBox?: PdfBox } | null>
  contextPoint: { current: (PdfPanePointer & { presentationId: string }) | null }
  contextPageId: string | null
  contextLinkId: string | null
  contextLeader: ({ markupId: string } & LeaderRef) | null | undefined
  contextNode: PdfContextNode | null
  setPageReveal: Setter<{ pageId: string; rename: boolean; to: PagesBrowserPlace } | null>
  setZoneSetsOpen: DialogRequestSetter<boolean>
  setZoneSetsAt: DialogRequestSetter<string | null>
  openCategoriesAt: (
    setId: string,
    onValueChanged?: (setId: string, from: string, to: string | null) => void,
  ) => void
  setEdgePicks: Setter<PdfEdgeSelection | null>
  setPinnedNote: DialogRequestSetter<PinnedNoteRequest | null>
  activeId: string | null
  activePresentation: PdfPresentation | null
  selection: PdfSelectionStore | null
  selected: PdfSelectionContent
  activeStore: SheetStore | null
  activeDocument: PdfDocument | null
  currentPageNow: () => string | null
  hiddenDrawing: HiddenDrawing
  runCommand: PdfRunCommand
  countFromLegend: CountFromLegend
  noteProjectId: string | null
  pageOperations: PdfPageOperations | undefined
  tileWindow: TileWindow
  refused: (refusal: string | null) => void
  selectedMarkupList: () => PdfMarkup[]
  selectedMarkups: PdfMarkup[]
  leaderMarkup: PdfMarkup | null
  nodeMarkup: PdfMarkup | null
  selectionLocked: boolean
  setNotePopupsIn: (scope: PdfNotePopupScope, open: boolean) => void
  selectedCountPoints: number[] | null
  selectedHoles: number[] | null
  selectedEdges: PdfEdgeRef[] | null
  links: ReturnType<typeof usePdfLinks>
  goToPage: (
    pageId: string,
    pointMm?: { x: number; y: number },
    placement?: PdfGoToPlacement,
  ) => void
  pasteFromMenu: (
    at: (PdfPanePointer & { presentationId: string }) | null,
    keepPaperSize?: boolean,
  ) => Promise<void>
  actions: ResolvedAction<
    | 'File'
    | 'Edit'
    | 'View'
    | 'Document'
    | 'Project'
    | 'Markup'
    | 'Measure'
    | 'Takeoff'
    | 'Tools'
    | 'Help'
  >[]
  /** A module constant of `pdf-app.tsx`. */
  NOTE_PAGE_ACTIONS: ReadonlySet<string>
  /** A module constant of `pdf-app.tsx`. */
  LOCK_REFUSALS: ReadonlySet<string>
}

export function pdfContextMenuParts(input: PdfContextMenuInput) {
  const {
    updateFrame,
    sidebarSections,
    sheetStores,
    sheetQueryOf,
    setVersionView,
    contextPoint,
    contextPageId,
    contextLinkId,
    contextLeader,
    contextNode,
    setPageReveal,
    setZoneSetsOpen,
    setZoneSetsAt,
    openCategoriesAt,
    setEdgePicks,
    setPinnedNote,
    activeId,
    activePresentation,
    selection,
    selected,
    activeStore,
    activeDocument,
    currentPageNow,
    hiddenDrawing,
    runCommand,
    countFromLegend,
    noteProjectId,
    pageOperations,
    tileWindow,
    refused,
    selectedMarkupList,
    selectedMarkups,
    leaderMarkup,
    nodeMarkup,
    selectionLocked,
    setNotePopupsIn,
    selectedCountPoints,
    selectedHoles,
    selectedEdges,
    links,
    goToPage,
    pasteFromMenu,
    actions,
    NOTE_PAGE_ACTIONS,
    LOCK_REFUSALS,
  } = input
  // ── The context menu (PDF context menu plan) ────────────────────────────────────────────────
  // The menu bar's actions: Paste lands at the point of the right-click, and an action the
  // selection's lock refuses names the lock as the menu's other refused entries do. A link
  // right-clicked without selecting it: its three entries act on it alone.
  const contextLink =
    contextLinkId && activeId && activeDocument
      ? (activeDocument.records.markups.find(
          (markup) => markup.id === contextLinkId && markup.kind === 'link',
        ) ?? null)
      : null
  const contextLinkRun = (id: string): (() => void) | null => {
    if (!contextLink || !activeId) return null
    if (id === 'follow-link') return () => links.follow(activeId, contextLink.id)
    if (id === 'copy-link-target') return () => links.copyTarget(activeId, contextLink.id)
    if (id === 'edit-link') return () => links.editLink(activeId, contextLink.id)
    return null
  }
  /** The page menu's Open and Close all notes on page take the page under the right-click (N8). */
  const contextNoteAction = (action: (typeof actions)[number]): (typeof actions)[number] => {
    const pageId = contextPageId
    if (!pageId || !activeDocument) return action
    const open = action.id === 'open-notes-on-page'
    const counts = popupCounts(activeDocument.records.markups, { kind: 'page', pageId })
    const none = (open ? counts.closed : counts.open) === 0
    return {
      ...action,
      disabled: none,
      disabledReason: none
        ? open
          ? 'No closed note on this page'
          : 'No open note on this page'
        : undefined,
      run: () => setNotePopupsIn({ kind: 'page', pageId }, open),
    }
  }
  /** A preset in the right-click menu acts on the page under the right-click (HS7). */
  const contextPresetAction = (action: (typeof actions)[number]) => {
    const preset = drawingPresetOfAction(action.id)
    if (!preset || !contextPageId) return action
    const reason = hiddenDrawing.presetReason(contextPageId)
    return {
      ...action,
      disabled: reason !== null,
      disabledReason: reason ?? undefined,
      run: () => void hiddenDrawing.runPreset(preset, contextPageId),
    }
  }
  const contextActions = actions.map((action) =>
    action.id === 'paste'
      ? { ...action, run: () => void pasteFromMenu(contextPoint.current) }
      : NOTE_PAGE_ACTIONS.has(action.id)
        ? contextNoteAction(action)
        : action.disabledReason && LOCK_REFUSALS.has(action.disabledReason)
          ? { ...action, disabledReason: LOCKED_MARKUP_MESSAGE }
          : contextPresetAction(action),
  )
  const paneContextActions = contextLink
    ? contextActions.map((action) => {
        const run = contextLinkRun(action.id)
        if (!run) return action
        const locked = action.id === 'edit-link' && contextLink.locked
        return {
          ...action,
          run,
          disabled: locked,
          disabledReason: locked ? LOCKED_MARKUP_MESSAGE : undefined,
        }
      })
    : contextActions
  const markupsContextTarget: PdfContextMenuTarget = {
    kind: 'markups',
    ...(selectionLocked ? { lockReason: LOCKED_MARKUP_MESSAGE } : {}),
    ...(selectedMarkups.some((markup) => markup.compare) ? { compareClouds: true } : {}),
  }
  const contextTarget: PdfContextMenuTarget = contextLink
    ? { kind: 'link', markupId: contextLink.id }
    : leaderMarkup && contextLeader
      ? {
          kind: 'leader',
          markupId: contextLeader.markupId,
          side: contextLeader.side,
          tip: contextLeader.tip,
          ...(leaderMarkup.locked ? { lockReason: LOCKED_MARKUP_MESSAGE } : {}),
        }
      : nodeMarkup && contextNode
        ? {
            kind: contextNode.kind,
            markupId: contextNode.markupId,
            ...(nodeMarkup.locked ? { lockReason: LOCKED_MARKUP_MESSAGE } : {}),
          }
        : selected.ids.length
          ? markupsContextTarget
          : { kind: 'page', pageId: contextPageId }
  /** Status and Layer: one value over the selection, one undo step, as the Inspector's fields. */
  const contextChoice = (
    rows: readonly { id: string; name: string }[],
    field: 'statusId' | 'layerId',
    manage?: PdfContextMenuChoice['manage'],
  ): PdfContextMenuChoice | undefined => {
    if (!selectedMarkups.length) return undefined
    const [first, ...rest] = selectedMarkups.map((markup) => markup[field])
    return {
      rows: rows.map((row) => ({ id: row.id, label: row.name })),
      value: rest.every((value) => value === first) ? first : null,
      ...(selectionLocked ? { disabledReason: LOCKED_MARKUP_MESSAGE } : {}),
      onChoose: (id) =>
        refused(
          runCommand(
            updateMarkupsMutation(
              selectedMarkupList().map((markup) => markup.id),
              { [field]: id },
            ),
          ),
        ),
      ...(manage ? { manage } : {}),
    }
  }
  /**
   * Condition (takeoff objects only): reassigns the selected objects to a condition of their kind,
   * one undo step, as a drag onto a Takeoff row. Objects of several kinds take none.
   */
  const contextCondition = (document: PdfDocument): PdfContextMenuChoice | undefined => {
    if (!selectedMarkups.length || !selectedMarkups.every((markup) => isTakeoffKind(markup.kind)))
      return undefined
    const kinds = new Set(selectedMarkups.map((markup) => markup.kind).filter(isTakeoffKind))
    const kind = kinds.size === 1 ? [...kinds][0] : null
    const typeIds = new Set(
      selectedMarkups.map((markup) => ('typeId' in markup ? markup.typeId : undefined)),
    )
    const reason = !kind
      ? 'The selection has objects of several kinds: a condition takes one kind.'
      : selectionLocked
        ? LOCKED_MARKUP_MESSAGE
        : undefined
    return {
      rows: kind
        ? measurementTypesOfKind(document, kind).map((type) => ({
            id: type.id,
            label: type.name,
          }))
        : [],
      value: typeIds.size === 1 ? ([...typeIds][0] ?? null) : null,
      ...(reason ? { disabledReason: reason } : {}),
      onChoose: (typeId) =>
        refused(
          runCommand(
            reassignConditionMutation(
              selectedMarkupList().map((markup) => markup.id),
              typeId,
            ),
          ),
        ),
    }
  }
  /**
   * Fields › (was Category): a value by hand per choice field over the selected takeoff objects, or
   * the picked items of a count (as the Inspector's rows), one undo step. A field of several values
   * (F11) adds the value, or takes it off when all hold it.
   */
  const contextCategories = (document: PdfDocument) => {
    const fields = fieldRowsForSelection(document, selectedMarkups, selectedCountPoints ?? null)
    if (!fields) return undefined
    return fields.rows
      .filter((row) => row.group === 'choice' && !row.readOnly)
      .map((row) => {
        const value = row.state.value
        return {
          title: row.field.name,
          choice: {
            rows: row.choices.map((choice) => ({ id: choice.name, label: choice.name })),
            value:
              row.state.mixed || row.field.several
                ? null
                : typeof value === 'string'
                  ? value
                  : null,
            ...(selectionLocked ? { disabledReason: LOCKED_MARKUP_MESSAGE } : {}),
            onChoose: (name: string) => {
              const all = row.chosen.some((each) => each.name === name && each.on === 'all')
              refused(
                runCommand(
                  fieldRowWriteMutation(fields, row.field.id, choiceRowValue(row, name, !all)),
                ),
              )
            },
            manage: {
              label: 'Edit fields…',
              run: () => openCategoriesAt(row.field.id),
            },
          },
        }
      })
  }
  /**
   * Select ›: Same categories, then All "<value>" for each value of the selected takeoff objects,
   * on the page being read or in the document.
   */
  const contextSelect = (document: PdfDocument): PdfContextMenuSelect | undefined => {
    const ids = selectedMarkupList().map((markup) => markup.id)
    const values = selectionCategoryValues(document, ids)
    if (!values.length) return undefined
    const pick = (found: readonly string[]) => {
      if (found.length) selection?.select(found)
      else toast.message('Nothing to select on this page.')
    }
    const both = (id: string, label: string, find: (pageId: string | null) => string[]) => [
      {
        id: `${id}:page`,
        label: `${label} on this page`,
        run: () => pick(find(currentPageNow())),
      },
      {
        id: `${id}:document`,
        label: `${label} in the document`,
        run: () => pick(find(null)),
      },
    ]
    const bySet = new Map<
      string,
      {
        heading: string
        entries: PdfContextMenuSelect['sections'][number]['entries'][number][]
      }
    >()
    for (const value of values) {
      let section = bySet.get(value.setId)
      if (!section) bySet.set(value.setId, (section = { heading: value.setName, entries: [] }))
      section.entries.push(
        ...both(
          `${value.setId}\n${value.name ?? ''}`,
          `All “${categoryValueLabel(value.name)}”`,
          (pageId) =>
            categoryValueMarkupIds(sheetQueryOf(document), value.setId, value.name, pageId),
        ),
      )
    }
    return {
      sections: [
        {
          entries: both('same', 'Same categories', (pageId) =>
            sameCategoryMarkupIds(sheetQueryOf(document), document, ids, pageId),
          ),
        },
        ...bySet.values(),
      ],
    }
  }
  /**
   * Edge tags › for the one selected area, perimeter or Linear: the picked edges when the
   * right-click is on one of them or on no edge, else the edge under it. Each value of every edge
   * set toggles over them (on all: taken off; otherwise given to all), one undo step; the edges
   * become the picked ones.
   */
  const contextEdgeTags = (document: PdfDocument): PdfContextMenuEdgeTags | undefined => {
    const markups = selectedMarkupList()
    const markup = markups.length === 1 ? markups[0] : null
    if (!markup || !hasTaggableEdges(markup.kind)) return undefined
    const tagged = markup as PdfEdgeTagMarkup
    const at = contextPoint.current
    const zoom = activePresentation
      ? (pdfLiveCameras.get(activePresentation.id) ?? activePresentation.camera).zoom
      : undefined
    const under =
      at && at.pageId === markup.pageId && zoom
        ? edgeAt(tagged, at.point, MARKUP_GEOMETRY.pickTolerancePx / cssPxPerMm(zoom))
        : null
    const picked = selectedEdges ?? []
    const edges =
      picked.length &&
      (!under || picked.some((edge) => edge.loop === under.loop && edge.index === under.index))
        ? picked
        : under
          ? [under]
          : []
    if (!edges.length) return undefined
    const rows = edgeTagRows(document, tagged, edges)
    // Each edge's own values per field, so a toggle keeps what the others hold (F10, F11).
    const perEdge = edges.map((edge) => ({ edge, rows: edgeTagRows(document, tagged, [edge]) }))
    return {
      ...(markup.locked ? { disabledReason: LOCKED_MARKUP_MESSAGE } : {}),
      sets: rows.map((row) => ({
        id: row.set.id,
        title: row.set.name,
        rows: row.options.map((option) => {
          const on = row.values.find((value) => value.name === option.value)?.on
          return {
            id: option.value,
            label: option.label,
            checked: on === 'all' ? true : on === 'some' ? ('indeterminate' as const) : false,
          }
        }),
        onToggle: (name: string) => {
          const all = row.values.some((value) => value.name === name && value.on === 'all')
          const key = name.trim().toLowerCase()
          const refusal = runCommand((candidate, base) => {
            for (const each of perEdge) {
              const held = (each.rows.find((own) => own.set.id === row.set.id)?.values ?? [])
                .map((value) => value.name)
                .filter((other) => other.trim().toLowerCase() !== key)
              const next = all ? held : [...held, name]
              setFieldValueMutation(
                { kind: 'edges', markupId: markup.id, edges: [each.edge] },
                row.set.id,
                next.length ? next : null,
              )(candidate, base)
            }
          })
          if (refusal) return refused(refusal)
          setEdgePicks({ markupId: markup.id, edges })
        },
      })),
      manage: {
        label: 'Edit fields…',
        run: () => {
          const first = rows[0]?.set.id
          if (first) openCategoriesAt(first)
          else {
            setZoneSetsAt(null)
            setZoneSetsOpen(true)
          }
        },
      },
    }
  }
  /**
   * Hole › for the one selected area with holes: the picked holes, else the hole under the
   * right-click, else every hole. The first holes field's choices, where its family has one; Fill
   * the opening either way.
   */
  const contextHole = (document: PdfDocument) => {
    const markups = selectedMarkupList()
    const area = markups.length === 1 ? markups[0] : null
    if (area?.kind !== 'measure-area') return undefined
    const at = contextPoint.current
    const under = at && at.pageId === area.pageId ? holeAt(area, at.point) : null
    const picked = selectedHoles?.length ? selectedHoles : under !== null ? [under] : []
    const menu = holeFieldMenu(document, area, picked)
    const every = holeLoopIndexes(area.geometry.loops)
    const chosen = picked.filter((loop) => every.includes(loop))
    // VF31: one hole, picked or under the click; the area drawn is on the condition chosen here.
    const holes = menu ? menu.loops : chosen.length ? chosen : every
    if (!menu && !holes.length) return undefined
    const conditions = (document.records.measurementTypes ?? []).filter(
      (type) => type.kind === 'measure-area',
    )
    if (!menu && !conditions.length) return undefined
    return {
      title: menu?.title ?? (holes.length === 1 ? 'Hole' : 'Holes'),
      ...(conditions.length
        ? {
            fill: {
              rows: conditions.map((type) => ({ id: type.id, label: type.name })),
              ...(holes.length === 1 && holes[0] >= 0
                ? {}
                : { disabledReason: VARYING_TEXTS.notHole }),
              onChoose: (typeId: string) =>
                refused(
                  runCommand(
                    fillOpeningMutation({
                      markupId: area.id,
                      loop: holes[0],
                      typeId,
                    }),
                  ),
                ),
            },
          }
        : {}),
      ...(menu
        ? {
            choice: {
              rows: menu.rows,
              value: menu.value,
              ...(menu.disabledReason ? { disabledReason: menu.disabledReason } : {}),
              onChoose: (id: string) => refused(runCommand(menu.choose(id))),
            },
          }
        : {}),
    }
  }
  /**
   * The page menu's Open in new tab and Open in new tile on a Sheets tab: a copy of this tab
   * scrolled to the register sheet of page `pageId`; none on any other tab.
   */
  const sheetNewTabPageEntries = (pageId: string): PdfContextMenuPageEntry[] => {
    const tab = sheetStores.projectTab(activeId)
    const project = tab?.project()
    const sheetId = project ? projectRegister(project).page(pageId)?.sheet.id : undefined
    if (!tab || !sheetId) return []
    const open = (newTab: 'tab' | 'tile') => () =>
      void openProjectSheets({ projectId: tab.projectId, sheetId, newTab })
    return [
      { id: 'open-new-tab', label: 'Open in new tab', separator: true, run: open('tab') },
      { id: 'open-new-tile', label: 'Open in new tile', run: open('tile') },
    ]
  }
  /** The page menu's Page submenu: the page row's commands for the page under the cursor. */
  const contextPageEntries = (): PdfContextMenuPageEntry[] => {
    const pageId = contextPageId
    if (!pageOperations || !activeDocument || !pageId) return []
    if (!activeDocument.pages.some((page) => page.id === pageId)) return []
    const after = () => insertionIndex(activeDocument.pages, [pageId], pageId)
    const show = (ids: string[] | null) => {
      if (ids?.length) tileWindow.window.requestAnimationFrame(() => goToPage(ids[0]))
    }
    // The Pages section shows the page in its row: the sidebar opens for it. A hidden section
    // beside a sheet bar stays hidden: the tile's bar shows it.
    const reveal = (rename: boolean) => {
      const section = sidebarSections.reveals('pages')
      if (section) updateFrame({ leftOpen: true })
      setPageReveal({ pageId, rename, to: section ? 'section' : 'bar' })
    }
    const entries: PdfContextMenuPageEntry[] = [
      {
        id: 'show-in-pages',
        // On a project tab the section is the Sheets section (SR-A).
        label: activeStore?.capabilities.sheets ? 'Show in Sheets' : 'Show in Pages',
        run: () => reveal(false),
      },
      // A project's sheet: Open in new tab and Open in new tile.
      ...sheetNewTabPageEntries(pageId),
      {
        id: 'insert-blank',
        separator: true,
        label: 'Insert blank page after',
        run: () => void pageOperations.insertBlank(after()).then(show),
      },
      {
        id: 'paste',
        label: 'Paste pages after',
        run: () => void pageOperations.paste(after()).then(show),
      },
      {
        id: 'copy',
        label: 'Copy',
        separator: true,
        run: () => pageOperations.copy([pageId]),
      },
      { id: 'cut', label: 'Cut', run: () => pageOperations.cut([pageId]) },
      {
        id: 'duplicate',
        label: 'Duplicate',
        run: () => void pageOperations.duplicate([pageId]).then(show),
      },
      {
        id: 'delete',
        label: 'Delete',
        destructive: true,
        run: () => void pageOperations.delete([pageId]),
      },
      {
        id: 'rename',
        label: 'Rename',
        separator: true,
        run: () => reveal(true),
      },
      // A project note pinned to the sheet, when the PDF is in a project.
      ...(noteProjectId
        ? [
            {
              id: 'add-note',
              label: 'Add note…',
              separator: true,
              run: () => {
                const page = activeDocument.pages.find((candidate) => candidate.id === pageId)
                setPinnedNote({
                  setId: noteProjectId,
                  pin: {
                    setId: noteProjectId,
                    documentId: activeDocument.documentId,
                    pageId,
                  },
                  what: `sheet ${page?.label ?? ''}`.trim(),
                })
              },
            },
          ]
        : []),
      // Count from legend over a legend view under the right-click.
      ...countFromLegend.pageEntries(pageId, contextPoint.current?.point ?? null),
      // A project sheet's revisions: an earlier one opens read-only.
      ...sheetHistoryPageEntries(tabSheetHistory(sheetStores, activeId, pageId), (revision) =>
        setVersionView(activeId ? { documentId: activeId, pageId: revision } : null),
      ),
    ]
    // A store that cannot change pages (a project's sheets, SH6) leaves their entries out.
    return pageEntriesShown(entries, activeStore?.capabilities ?? null)
  }
  return {
    markupsContextTarget,
    contextTarget,
    contextActions,
    paneContextActions,
    contextChoice,
    contextCondition,
    contextCategories,
    contextHole,
    contextEdgeTags,
    contextSelect,
    contextPageEntries,
  }
}
