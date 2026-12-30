/**
 * Hide/Isolate on the active tab (moved from `pdf-app.tsx`), React-free: the tab's hidden set over
 * its document, the new hidden markups kept shown, the action state, the commands and isolate by
 * place. Made once per render where the root declared `hideIsolateViewOf`, with that render's
 * values, as the closures it replaces. The per-tab sets (`hideIsolateOf`, `updateHideIsolate`,
 * `revealOf`, `newIdsOf`) are the tabs cluster's; `seenMarkups` and `concealedIds` are the
 * feature's holders.
 *
 * It writes two holders while it runs, as the root's render did: the new hidden ids of the active
 * tab (`newHiddenTabs`, against `seenMarkups`) and what snapping leaves out (`concealedIds`).
 */
import { toast } from '../../../../../ui/components/sonner'
import type { PdfSelectionContent, PdfSelectionStore } from '../../../../interaction/selection'
import type { PdfDocument } from '../../../../model/document'
import type { PdfMarkup, PdfZoneMarkup } from '../../../../model/markup'
import { conditionsOf } from '../../../../model/takeoff-tree'
import { zoneLabelOf } from '../../../../model/zone'
import type { SheetStore } from '../../../../store/types'
import {
  type CategoryHideIsolateRequest,
  categoryHideIsolate,
  categoryHideIsolateText,
  categoryValueReader,
} from '../../../../takeoff/category-hide-isolate'
import { zoneLabel } from '../../../../takeoff/zones'
import {
  applyHideIsolate,
  EMPTY_HIDE_ISOLATE,
  EMPTY_HIDE_ISOLATE_VIEW,
  HIDE_ISOLATE_COMMANDS,
  HIDE_ISOLATE_NOTHING,
  type HideIsolateCommand,
  type HideIsolateState,
  hideIsolateBlock,
  hideIsolateEmpty,
  hideIsolateSummary,
  hideIsolateTargets,
  hideIsolateView,
  isolateHardens,
} from '../../../../view/hide-isolate'
import {
  keptNewIds,
  newHiddenIds,
  showMarkupsEntries,
  shownAgainText,
  withShownAnyway,
} from '../../../../view/hide-isolate-reveal'
import {
  conditionsWithObjectsIn,
  madeByHistory,
  shownElsewhere,
  takenOffConditionIdsIn,
  wholeSetSummary,
} from '../../../../view/hide-isolate-set'
import {
  takenOffConditionIds,
  takenOffHidden,
  toggleHideTakenOff,
} from '../../../../view/hide-taken-off'
import type { PdfActionState } from '../../../actions'
import type { HiddenDrawing } from '../../../use-hidden-drawing'
import {
  endPlaceIsolate,
  type FadeDrawingPreference,
  ISOLATE_ZONE_NO_ZONE,
  isolatePlace,
  isolateZoneTarget,
  placeIsolateLabel,
  placeIsolateOf,
  placeLoops,
  windowPlaceEntry,
  zonePlaceEntry,
} from '../../../place-isolate'
import type { PdfAppRuntime } from '../../core'
import { pdfResultsOf } from '../../results'
import type { Holder, IsolateWindowRegion, SeenMarkups } from './views-navigation'

export interface HideIsolateInput {
  hideIsolateOf: (presentationId: string) => HideIsolateState
  revealOf: (presentationId: string) => boolean
  activePresentationId: string | null
  focusConditionId: string | null
  newIdsOf: (presentationId: string) => ReadonlySet<string>
  activeDocument: PdfDocument | null
  activeStore: SheetStore | null
  newHiddenTabs: { current: Map<string, ReadonlySet<string>> }
  selected: PdfSelectionContent
  hiddenDrawing: HiddenDrawing
  selectedMarkups: readonly PdfMarkup[]
  currentPageId: string | null
  selection: PdfSelectionStore | null
  updateHideIsolate: (
    presentationId: string,
    update: (state: HideIsolateState) => HideIsolateState,
  ) => void
  setRevealTabs: (
    update: (tabs: Readonly<Record<string, boolean>>) => Readonly<Record<string, boolean>>,
  ) => void
  activeId: string | null
  fadeDrawing: FadeDrawingPreference
  setFadeDrawing: (fade: FadeDrawingPreference) => void
}

export interface HideIsolateHolders {
  seenMarkups: Holder<SeenMarkups>
  concealedIds: Holder<ReadonlySet<string> | null>
}

export function hideIsolateFor(input: HideIsolateInput, holders: HideIsolateHolders) {
  const {
    hideIsolateOf,
    revealOf,
    activePresentationId,
    focusConditionId,
    newIdsOf,
    activeDocument,
    activeStore,
    newHiddenTabs,
    selected,
    hiddenDrawing,
    selectedMarkups,
    currentPageId,
    selection,
    updateHideIsolate,
    setRevealTabs,
    activeId,
    fadeDrawing,
    setFadeDrawing,
  } = input
  const { seenMarkups, concealedIds } = holders
  /** A tab's hidden set over its document's markups (kept while neither changes). */
  const hideIsolateViewOf = (presentationId: string, document: PdfDocument) =>
    withShownAnyway(
      hideIsolateView(
        hideIsolateOf(presentationId),
        document.records.markups,
        {
          reveal: revealOf(presentationId),
          // Focus dims in the active tab only, where the condition's tool runs.
          ...(presentationId === activePresentationId && focusConditionId
            ? { focusConditionId }
            : {}),
          // Category entries (Isolate category) read the object's values in the set.
          markupValuesOf: categoryValueReader(document),
        },
        document.revisionId,
      ),
      newIdsOf(presentationId),
    )
  const activeHideIsolate = activePresentationId
    ? hideIsolateOf(activePresentationId)
    : EMPTY_HIDE_ISOLATE
  // Markups the active tab's document gained since the last render that a condition entry hides or
  // dims stay shown anyway; ones gone or no longer hidden that way drop out. SG-10: only those its
  // store's history made (a project's sheet scrolling in brings none).
  if (activePresentationId && activeDocument) {
    const markups = activeDocument.records.markups
    const seen = seenMarkups.current
    const inputs = { markupValuesOf: categoryValueReader(activeDocument) }
    let ids = newIdsOf(activePresentationId)
    if (
      activeHideIsolate.entries.length &&
      seen?.documentId === activeDocument.documentId &&
      seen.markups !== markups
    ) {
      const before = new Set(seen.markups.map((markup) => markup.id))
      const created = newHiddenIds(
        activeHideIsolate,
        madeByHistory(
          activeStore,
          markups.filter((markup) => !before.has(markup.id)),
        ),
        inputs,
      )
      if (created.length) ids = new Set([...ids, ...created])
    }
    ids = keptNewIds(activeHideIsolate, markups, ids, inputs)
    if (ids !== newIdsOf(activePresentationId)) newHiddenTabs.current.set(activePresentationId, ids)
    seenMarkups.current = { documentId: activeDocument.documentId, markups }
  }
  const activeHideIsolateView =
    activePresentationId && activeDocument
      ? hideIsolateViewOf(activePresentationId, activeDocument)
      : EMPTY_HIDE_ISOLATE_VIEW
  concealedIds.current = activeHideIsolateView.concealedIds.size
    ? activeHideIsolateView.concealedIds
    : null
  // The count over every sheet (the store's rows the view does not hold, `query.markups`).
  const activeQuery = activeStore?.query ?? null
  const hideIsolateSummaryNow = activeDocument
    ? wholeSetSummary(
        hideIsolateSummary(activeHideIsolate, activeDocument.records.markups, {
          markupValuesOf: categoryValueReader(activeDocument),
        }),
        activeHideIsolate,
        activeQuery,
        activeDocument.records.markups,
      )
    : null
  const hideIsolateTargetsNow = activeDocument
    ? hideIsolateTargets(activeDocument.records.markups, selected.ids)
    : { markupIds: [], conditionIds: [] }
  const hideIsolateState: PdfActionState['hideIsolate'] = activeDocument
    ? {
        reasons: {
          ...Object.fromEntries(
            HIDE_ISOLATE_COMMANDS.map((command) => [
              command,
              // `HH` and `HI` act on a drawing pick when there is one.
              hiddenDrawing.pick && (command === 'hide-element' || command === 'isolate-element')
                ? null
                : hideIsolateBlock(command, hideIsolateTargetsNow),
            ]),
          ),
          reset: hideIsolateEmpty(activeHideIsolate) ? HIDE_ISOLATE_NOTHING : null,
        } as Record<HideIsolateCommand | 'reset', string | null>,
        hardens: {
          'isolate-element':
            !hiddenDrawing.pick &&
            isolateHardens(activeHideIsolate, 'isolate-element', hideIsolateTargetsNow),
          'isolate-condition': isolateHardens(
            activeHideIsolate,
            'isolate-condition',
            hideIsolateTargetsNow,
          ),
        },
        isolateZone: isolateZoneTarget(selectedMarkups) ? null : ISOLATE_ZONE_NO_ZONE,
        presets: hiddenDrawing.presetReason(currentPageId),
      }
    : undefined
  /** Runs a Hide/Isolate command on the active tab's selection (`HH`, `HI`, `HC`, `IC`). */
  const runHideIsolate = (command: HideIsolateCommand) => {
    if (!activePresentationId || !activeDocument || !selection) return
    // A drawing pick takes `HH` and `HI`; the markup rule is as ever without one.
    if (hiddenDrawing.pick && (command === 'hide-element' || command === 'isolate-element'))
      return void hiddenDrawing.hidePick(command)
    const result = applyHideIsolate(activeHideIsolate, command, {
      markups: activeDocument.records.markups,
      // Isolate condition dims the conditions that have objects: one with none dims nothing, and
      // the panel's "n conditions hidden" counts what the user sees dimmed. SG-10: objects on any
      // sheet (the store's query), and Isolate element dims the sheets not loaded too.
      conditionIds: activeQuery
        ? conditionsWithObjectsIn(
            activeQuery,
            conditionsOf(activeDocument.records).map((condition) => condition.id),
          )
        : [],
      ...(activeQuery && command === 'isolate-element'
        ? {
            elsewhere: shownElsewhere(
              activeHideIsolate,
              activeQuery,
              activeDocument.records.markups,
            ),
          }
        : {}),
      selection: selection.get().ids,
      inputs: { markupValuesOf: categoryValueReader(activeDocument) },
    })
    if (!result) return
    const presentationId = activePresentationId
    updateHideIsolate(presentationId, () => result.state)
    selection.select(result.selection)
    toast(result.message, { id: 'pdf-hide-isolate' })
  }
  /** `RH`: Reveal Hidden on or off in the active tab. */
  const toggleRevealHidden = () => {
    if (!activePresentationId) return
    const presentationId = activePresentationId
    setRevealTabs((tabs) => ({
      ...tabs,
      [presentationId]: !tabs[presentationId],
    }))
  }
  /** The selection's markups the active tab hides or dims but draws (Reveal Hidden, new objects). */
  const revealedSelection = () => {
    const revealed = activeHideIsolateView.revealedIds
    if (!activeDocument || !revealed.size) return []
    const wanted = new Set(selected.ids.filter((id) => revealed.has(id)))
    return wanted.size ? activeDocument.records.markups.filter((m) => wanted.has(m.id)) : []
  }
  /** Show: every entry that hides or dims the selected revealed markups removed. */
  const showHiddenSelection = () => {
    // A hidden group picked under Reveal Hidden, alone or beside markups.
    hiddenDrawing.showRevealed()
    const markups = revealedSelection()
    if (!activePresentationId || !activeDocument || !markups.length) return
    const inputs = { markupValuesOf: categoryValueReader(activeDocument) }
    updateHideIsolate(activePresentationId, (state) => showMarkupsEntries(state, markups, inputs))
    toast(shownAgainText(markups.length), { id: 'pdf-hide-isolate' })
  }
  /**
   * Before a list (an Issue, a Summary row, the Markups List) selects and frames markups: the
   * entries that hide or dim them in the active tab are removed, as the builder shows an Issue's
   * hidden item.
   */
  const showHiddenMarkups = (document: PdfDocument, ids: readonly string[]) => {
    if (!activePresentationId || activeId !== document.documentId) return
    if (hideIsolateEmpty(hideIsolateOf(activePresentationId))) return
    const wanted = new Set(ids)
    const markups = document.records.markups.filter((markup) => wanted.has(markup.id))
    const inputs = { markupValuesOf: categoryValueReader(document) }
    updateHideIsolate(activePresentationId, (state) => showMarkupsEntries(state, markups, inputs))
  }
  /** The Categories section's Hide category and Isolate category. */
  const hideIsolateCategory = (request: CategoryHideIsolateRequest) => {
    if (!activePresentationId) return
    updateHideIsolate(activePresentationId, (state) => categoryHideIsolate(state, request))
    toast(categoryHideIsolateText(request), { id: 'pdf-hide-isolate' })
  }
  const resetHideIsolate = () => {
    if (!activePresentationId) return
    updateHideIsolate(activePresentationId, () => EMPTY_HIDE_ISOLATE)
    toast('Hide/isolate reset', { id: 'pdf-hide-isolate' })
  }
  // ── Isolate by place ───────────────────────────────────────
  /** Isolate zone: everything outside the selected zone dims (the tab's one place isolate). */
  const isolateZone = () => {
    const zone = isolateZoneTarget(selectedMarkups)
    if (zone) isolateZoneRecord(zone)
  }
  const isolateZoneRecord = (zone: PdfZoneMarkup) => {
    if (!activePresentationId) return
    updateHideIsolate(activePresentationId, (state) => isolatePlace(state, zonePlaceEntry(zone)))
    toast(`Everything outside ${zoneLabelOf(zone)} is dimmed`, {
      id: 'pdf-hide-isolate',
    })
  }
  const isolateWindow = (region: IsolateWindowRegion) => {
    if (!activePresentationId) return
    updateHideIsolate(activePresentationId, (state) =>
      isolatePlace(state, windowPlaceEntry(region)),
    )
    toast('Everything outside the window is dimmed', {
      id: 'pdf-hide-isolate',
    })
  }
  /** A pane's isolate bar and Fade drawing for its tab's place isolate (none: both null). */
  const placeIsolatePaneProps = (presentationId: string, document: PdfDocument) => {
    const place = placeIsolateOf(hideIsolateOf(presentationId))
    if (!place) return { placeIsolate: null, fadeDrawing: null }
    const zoneId = place.source.kind === 'zone' ? place.source.zoneId : null
    const zone = zoneId ? document.records.markups.find((markup) => markup.id === zoneId) : null
    return {
      placeIsolate: {
        label: placeIsolateLabel(place, zone?.kind === 'zone' ? zoneLabel(document, zone) : null),
        fade: fadeDrawing,
        onFade: setFadeDrawing,
        onEnd: () => updateHideIsolate(presentationId, endPlaceIsolate),
      },
      fadeDrawing: fadeDrawing.on
        ? {
            pageId: place.pageId,
            loops: placeLoops(place),
            strength: fadeDrawing.strength / 100,
          }
        : null,
    }
  }
  // View › Hide taken off: a hide entry per condition with objects, so the panel's eyes and Show
  // entries read it; HR clears it. HOOK for Fade drawing: `hideTakenOffOn` fades the drawing
  // slightly less than a place isolate does. SG-10: the conditions with objects on any sheet (the
  // store's query), not the loaded ones'.
  const takenOffIds =
    activeDocument && activeQuery
      ? takenOffConditionIdsIn(activeQuery, takenOffConditionIds(activeDocument.records))
      : []
  const takenOffWithObjects = activeQuery ? conditionsWithObjectsIn(activeQuery, takenOffIds) : []
  const hideTakenOffOn = takenOffHidden(activeHideIsolate, takenOffWithObjects)
  const toggleTakenOff = () => {
    if (!activePresentationId || !takenOffWithObjects.length) return
    // The conditions with objects, as Isolate condition dims: an empty one hides nothing and would
    // only fill "n conditions hidden".
    updateHideIsolate(activePresentationId, (state) =>
      toggleHideTakenOff(state, takenOffWithObjects, takenOffWithObjects),
    )
    toast(hideTakenOffOn ? 'Takeoff shown' : 'Takeoff hidden', {
      id: 'pdf-hide-isolate',
    })
  }
  /** The active tab's conditions in its set, with their names, for the bottom bar and panel. */
  const conditionName = (id: string) =>
    activeDocument?.records.measurementTypes.find((type) => type.id === id)?.name ?? 'Condition'
  return {
    hideIsolateViewOf,
    activeHideIsolate,
    activeHideIsolateView,
    activeQuery,
    hideIsolateSummaryNow,
    hideIsolateState,
    runHideIsolate,
    toggleRevealHidden,
    revealedSelection,
    showHiddenSelection,
    showHiddenMarkups,
    hideIsolateCategory,
    resetHideIsolate,
    isolateZone,
    isolateZoneRecord,
    isolateWindow,
    placeIsolatePaneProps,
    takenOffWithObjects,
    hideTakenOffOn,
    toggleTakenOff,
    conditionName,
  }
}

/**
 * `hideIsolateFor` with the feature's holders, at the root's place of it: `isolateZoneRecord` and
 * the Isolate window tool's `isolateWindow` are bound on the command port (`latestIsolateZoneRecord`
 * and `isolateWindowRef` before), and the tool itself is the feature's.
 */
export function pdfHideIsolate(runtime: PdfAppRuntime, input: HideIsolateInput) {
  const { seenMarkups, concealedIds, isolateWindowTool } =
    pdfResultsOf(runtime).read<'viewsNavigation'>('viewsNavigation')
  const hideIsolate = hideIsolateFor(input, { seenMarkups, concealedIds })
  runtime.commands.bind({
    isolateZoneRecord: hideIsolate.isolateZoneRecord,
    isolateWindow: hideIsolate.isolateWindow,
  })
  return { ...hideIsolate, isolateWindowTool }
}
