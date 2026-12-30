/**
 * Views and navigation (pdf-app-split.md wave 2), React-free: the frame and sidebar wiring, search
 * mode, Hide/Isolate and pick locks, navigation and the camera, links and place routing, and
 * stitch, moved out of `pdf-app.tsx`.
 *
 * The feature owns what used to be the root's refs that only carry values between a render and
 * event time (`concealedIds`, `seenMarkups`, the stitch refs, the condition locate refs), and the
 * commands that code declared earlier in the root calls: they are bound on the command port
 * (`runtime.commands.bind`) by the hooks at the places the closures were declared, so earlier code
 * calls `runtime.commands.goToPage(…)` and `runtime.commands.revealHidden(…)` without forward
 * references, and the `latestX.current = x` render-time bridges are gone.
 *
 * The per-tab state (the hidden sets, the pick locks, the reveal flags, the new hidden ids) is the
 * tabs cluster's: it comes in as inputs with the root's names.
 */
import type { PdfBox } from '../../../../../integrations/pdf'
import type { ResolvedAction } from '../../../../../shell/actions/registry'
import type { JumpRequest } from '../../../../drawing-index/level-navigation'
import type { PdfLinkPlace } from '../../../../links/use-pdf-links'
import type { PdfDocument } from '../../../../model/document'
import type { PdfMarkup, PdfZoneMarkup } from '../../../../model/markup'
import type { StitchView } from '../../../../overlay/stitch-view'
import type { SeamFrame } from '../../../../takeoff/seam-cut'
import type { ConditionPlace } from '../../../../takeoff/condition-places'
import type { LocateStep } from '../../../../takeoff/condition-locate'
import type { HiddenDrawingMasks } from '../../../../view/hidden-drawing'
import {
  type EyeState,
  type HideIsolateState,
  type HideIsolateSummary,
  hideIsolateHiding,
  setConditionsEye,
} from '../../../../view/hide-isolate'
import type { PdfGoToPlacement } from '../../../../view/page-layout'
import type { PdfPageViewController } from '../../../../view/page-view'
import { hasPickLock, type PickLocks, setPickLocks } from '../../../../view/pick-locks'
import type { PdfPageMode, PdfPresentation } from '../../../../workspace/contracts'
import type { PdfWorkspaceOperations } from '../../../../workspace/use-pdf-workspace'
import { HIDE_ISOLATE_ACTION_IDS, type PdfMenu } from '../../../actions'
import type { DialogRequestSetter } from '../../../dialog-requests'
import type { PdfHiddenRuleRequest } from '../../../hidden-rule-dialog'
import { pdfIsolateWindowTool } from '../../../isolate-window-tool'
import type { windowPlaceEntry } from '../../../place-isolate'
import type { PdfPagesSource } from '../../../ports'
import type { HiddenDrawing } from '../../../use-hidden-drawing'
import type { FeatureInstance } from '../../../../../runtime/feature'
import { definePdfAppFeature } from '../feature'

/** A point on a page, in millimetres. */
export interface PagePointMm {
  x: number
  y: number
}

/** The region the Isolate window tool reports (`pdfIsolateWindowTool`). */
export type IsolateWindowRegion = Parameters<typeof windowPlaceEntry>[0]

declare module '../../core' {
  interface PdfAppCommands {
    /** The active tab's page (a point of it, placed as asked), its sheet shown first if hidden. */
    goToPage: (pageId: string, pointMm?: PagePointMm, placement?: PdfGoToPlacement) => void
    /**
     * A page of the active tab its scroll filter hides: the store widens the view, and `then` runs
     * once the pane laid the page out. False when the page is shown (or unknown).
     */
    revealHidden: (pageId: string, then: () => void) => boolean
    /** The active tab's page mode (decision 21). */
    setPageMode: (pageMode: PdfPageMode, coverPage: boolean) => void
    locateText: (pageId: string, boxMm: PdfBox) => void
    locateConditionPage: (place: ConditionPlace, box?: PdfBox) => void
    showZonePlace: (place: ConditionPlace, box: PdfBox, then: () => void) => void
    goToZoneById: (zoneId: string) => void
    goToListMarkup: (documentId: string, markupId: string) => void
    isolateZoneRecord: (zone: PdfZoneMarkup) => void
    /** The Isolate window tool's region: everything outside it dims. */
    isolateWindow: (region: IsolateWindowRegion) => void
    /** `showLinkPlace` on the active tab's view now (after a reveal widened it). */
    showActivePlace: (place: PdfLinkPlace) => void
    showPlace: (place: PdfLinkPlace) => void
    stitchActivate: (
      presentation: PdfPresentation,
      memberKey: string,
      anchor?: { x: number; y: number },
    ) => void
    stitchOff: (presentationId: string) => void
  }
}

/** A value carried from a render to event time (the root's former `useRef`s). */
export interface Holder<T> {
  current: T
}

const holder = <T>(current: T): Holder<T> => ({ current })

/** The stitched plan of the active tab as takeoff is cut by it. */
export type StitchSeam = { tabId: string; frame: SeamFrame } | null

/** How a stitched plan narrows the level list's views (`stitchStepViews`). */
export type StitchNarrow = JumpRequest['narrow'] | null

/** What the active tab's document looked like last render (`HI-2`'s new hidden markups). */
export type SeenMarkups = { documentId: string; markups: readonly PdfMarkup[] } | null

export const viewsNavigationFeature = definePdfAppFeature<undefined, ViewsNavigation>(
  'viewsNavigation',
  ({ runtime }) => ({
    concealedIds: holder<ReadonlySet<string> | null>(null),
    seenMarkups: holder<SeenMarkups>(null),
    stitchSeam: holder<StitchSeam>(null),
    stitchSnapView: holder<StitchView | null>(null),
    stitchNarrow: holder<StitchNarrow>(null),
    conditionLocateStep: holder<LocateStep | null>(null),
    focusFirstConditionRow: holder<(() => void) | null>(null),
    conditionLocateCamera: holder<{ zoom: number; pan: { x: number; y: number } } | null>(null),
    // Made once per runtime, as the root's `useMemo(…, [])`; the region goes to the latest binding.
    isolateWindowTool: pdfIsolateWindowTool((region) => runtime.commands.isolateWindow(region)),
  }),
)

export interface ViewsNavigation extends FeatureInstance {
  /** What snapping leaves out in the active tab (`PdfSnapContent.concealedIds`), set each render. */
  readonly concealedIds: Holder<ReadonlySet<string> | null>
  readonly seenMarkups: Holder<SeenMarkups>
  readonly stitchSeam: Holder<StitchSeam>
  readonly stitchSnapView: Holder<StitchView | null>
  readonly stitchNarrow: Holder<StitchNarrow>
  /** F3 / ⇧F3 while a condition's places are open. */
  readonly conditionLocateStep: Holder<LocateStep | null>
  readonly focusFirstConditionRow: Holder<(() => void) | null>
  /** The camera the last place left, to give the page the whole pane back on closing (CL5). */
  readonly conditionLocateCamera: Holder<{ zoom: number; pan: { x: number; y: number } } | null>
  readonly isolateWindowTool: ReturnType<typeof pdfIsolateWindowTool>
}

/** View › Navigator in sidebar opens the board's Navigator on a board tab (BW15). */
export function navigatorSectionOf(
  boardShown: boolean,
  pdfNavigatorSectionOpen: boolean,
  boardNavigatorSectionOpen: boolean,
) {
  return {
    navigatorSectionId: boardShown ? ('boardNavigator' as const) : ('navigator' as const),
    navigatorSectionOpen: boardShown ? boardNavigatorSectionOpen : pdfNavigatorSectionOpen,
  }
}

export interface GoToPageInInput {
  activePresentationId: string | null
  goToPage: (pageId: string, pointMm?: PagePointMm, placement?: PdfGoToPlacement) => void
  controllers: { current: Map<string, PdfPageViewController> }
  operations: PdfWorkspaceOperations
}

/** `goToPage` in a tile's own pane (the active tile's also widens a filter hiding the page). */
export function goToPageInOf({
  activePresentationId,
  goToPage,
  controllers,
  operations,
}: GoToPageInInput) {
  return (presentationId: string): PdfPagesSource['goToPage'] =>
    presentationId === activePresentationId
      ? goToPage
      : (pageId, pointMm, placement) => {
          const controller = controllers.current.get(presentationId)
          if (controller) controller.goToPage(pageId, pointMm, placement)
          else operations.updatePresentation(presentationId, { pageId })
        }
}

export interface HideIsolateMenuInput {
  activePresentation: PdfPresentation | null
  hideIsolateSummaryNow: HideIsolateSummary | null
  actions: readonly ResolvedAction<PdfMenu>[]
  activeHideIsolate: HideIsolateState
  activeHiddenMasks: { current: HiddenDrawingMasks | null }
  hiddenDrawing: HiddenDrawing
  activeDocument: PdfDocument | null
  setHiddenRuleRequest: DialogRequestSetter<PdfHiddenRuleRequest | null>
  conditionName: (id: string) => string
  updateHideIsolate: (
    presentationId: string,
    update: (state: HideIsolateState) => HideIsolateState,
  ) => void
}

/** The tab's Hide/Isolate menu: the bottom bar's button and the frame label open this one. */
export function hideIsolateMenuOf({
  activePresentation,
  hideIsolateSummaryNow,
  actions,
  activeHideIsolate,
  activeHiddenMasks,
  hiddenDrawing,
  activeDocument,
  setHiddenRuleRequest,
  conditionName,
  updateHideIsolate,
}: HideIsolateMenuInput) {
  return activePresentation && hideIsolateSummaryNow
    ? {
        actions: HIDE_ISOLATE_ACTION_IDS.flatMap((id) => {
          const action = actions.find((candidate) => candidate.id === id)
          return action ? [action] : []
        }),
        empty: !hideIsolateHiding(activeHideIsolate),
        count: hideIsolateSummaryNow.count + (activeHiddenMasks.current?.count ?? 0),
        markupEntries: hideIsolateSummaryNow.markupEntries,
        drawingGroups: hiddenDrawing.rows.map((row) => ({
          key: row.key,
          label: row.label,
          page:
            row.sheets ?? activeDocument?.pages.find((page) => page.id === row.pageId)?.label ?? '',
          ...(row.off ? { off: true } : {}),
          ...(row.preset ? { applies: true } : {}),
        })),
        onDrawingOff: hiddenDrawing.setOff,
        onRemoveDrawing: hiddenDrawing.remove,
        onApplyDrawing: (key: string) => {
          const label = hiddenDrawing.rows.find((row) => row.key === key)?.label
          if (label) setHiddenRuleRequest({ key, label })
        },
        onPreviewDrawing: hiddenDrawing.previewEntry,
        conditions: hideIsolateSummaryNow.conditions.map((entry) => ({
          ...entry,
          name: conditionName(entry.conditionId),
        })),
        onConditionsEye: (ids: readonly string[], eye: EyeState) =>
          updateHideIsolate(activePresentation.id, (state) => setConditionsEye(state, ids, eye)),
      }
    : null
}

/**
 * The sidebar sections' locks on the active tab: conditions, zones and category values (the three
 * `*Locks` memos, folded in `PA-1`). `updateLocks` applies an update to the active tab's locks.
 */
export function sectionLocksOf(
  activePickLocks: PickLocks,
  updateLocks: (update: (locks: PickLocks) => PickLocks) => unknown,
) {
  const lock = (keys: Parameters<typeof setPickLocks>[1], locked: boolean) =>
    updateLocks((locks) => setPickLocks(locks, keys, locked))
  return {
    conditionLocks: {
      isLocked: (id: string) =>
        hasPickLock(activePickLocks, { kind: 'condition', conditionId: id }),
      setLocked: (ids: readonly string[], locked: boolean) =>
        lock(
          ids.map((conditionId) => ({ kind: 'condition', conditionId })),
          locked,
        ),
    },
    zoneLocks: {
      isLocked: (zoneId: string) => hasPickLock(activePickLocks, { kind: 'zone', zoneId }),
      setLocked: (ids: readonly string[], locked: boolean) =>
        lock(
          ids.map((zoneId) => ({ kind: 'zone', zoneId })),
          locked,
        ),
    },
    categoryLocks: {
      isLocked: (setId: string, value: string | null) =>
        hasPickLock(activePickLocks, { kind: 'category', setId, value }),
      setLocked: (setId: string, values: readonly (string | null)[], locked: boolean) =>
        lock(
          values.map((value) => ({ kind: 'category', setId, value })),
          locked,
        ),
    },
  }
}
