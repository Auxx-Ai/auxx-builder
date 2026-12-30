/**
 * The PDF app's actions of a render (pdf-app-split.md wave 2): the action runtime assembled from
 * its contributions (`./action-runtime.ts`), the handlers gated in one pass (`./actions-keys.ts`),
 * the live navigation the menus and the keys read, the resolved menu actions and toolbar items, and
 * the panel toggles the ribbon's docks take. Moved from `pdf-app.tsx`'s body in its order, at the
 * position of `const actionRuntime`.
 */
import { useCallback, useMemo, useRef } from 'react'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import {
  findAction,
  type ResolvedAction,
  resolveActions,
  resolveToolbar,
} from '../../../../../shell/actions/registry'
import { useAgentShown } from '../../../../../shell/agent/host'
import {
  afterMergePoints,
  sketchSimplifyRibbonItems,
} from '../../../../../ui/sketch-simplify-ribbon'
import { popupCounts } from '../../../../commands/note-popups'
import { SKETCH_POINTS_HOVER_FIELD } from '../../../../measure/sketch/sketch-points'
import type { PdfPage } from '../../../../model/document'
import type { PdfMarkup } from '../../../../model/markup'
import type { PdfToolHost } from '../../../../tools/host/use-pdf-tool-host'
import { DRAWING_PRESET_ACTION_IDS } from '../../../../view/hidden-drawing'
import type { PdfPageStore } from '../../../../workspace/page-store'
import {
  PDF_ACTION_DEFINITIONS,
  PDF_NO_SHEETS_REASON,
  PDF_VIEW_ONLY_REASON,
  type PdfActionDefinition,
  type PdfActionRuntime,
  type PdfActionState,
  type PdfMenu,
  pdfViewOnlyAllows,
} from '../../../actions'
import { typed } from '../../../app-helpers'
import { PDF_SKETCH_RIBBON_TAB } from '../../../ribbon-tabs'
import { pdfSessionSimplify } from '../../../session-simplify'
import type { PdfLevels } from '../../../level-wiring'
import { useKeptActions } from '../../../pdf-app-support/hooks'
import type { usePdfAppSet } from '../../../set-wiring'
import type { HiddenDrawing } from '../../../use-hidden-drawing'
import type { PdfAppRuntime } from '../../core'
import type { PdfActionRuntimeDeps } from './action-deps'
import { buildPdfActionRuntime } from './action-runtime'
import {
  PDF_LIVE_NAVIGATION_IDS,
  pdfActionRefusal,
  pdfActionsKeysFeature,
  pdfGatedHandlers,
} from './actions-keys'

/** What it reads of the root's render, by the root's names. */
export interface PdfActionsInput {
  /** What the action runtime's contributions read (`./action-deps.ts`). */
  runtimeDeps: PdfActionRuntimeDeps
  actionState: PdfActionState
  keyedDefinitions: readonly PdfActionDefinition[]
  pageStore: PdfPageStore
  viewOnly: string | null
  editRefusal: string | null
  activePresentationId: string | null
  activeBoardId: string | null
  currentPageNow: () => string | null
  hiddenDrawing: HiddenDrawing
  noticeUndo: { current: () => void }
  toolHost: PdfToolHost
  sketchRuns: boolean
  pages: PdfPage[]
  appSet: ReturnType<typeof usePdfAppSet>
  levels: PdfLevels
  activeMarkups: PdfMarkup[] | null
  hasPreviousVersion: (pageId: string | null) => boolean
  /** `startTool`'s reviewer reason (the `reviewer` gate): the session's, else the project's. */
  reviewerReason: () => string | null
  /** A module constant of `pdf-app.tsx`. */
  SKETCH_POINTS_PREVIEW_OF: Readonly<
    Record<string, 'connect' | 'merge' | 'merge-center' | 'close-gaps'>
  >
}

export function usePdfActions(runtime: PdfAppRuntime, input: PdfActionsInput) {
  const {
    runtimeDeps,
    actionState,
    keyedDefinitions,
    pageStore,
    viewOnly,
    editRefusal,
    activePresentationId,
    activeBoardId,
    currentPageNow,
    hiddenDrawing,
    noticeUndo,
    toolHost,
    sketchRuns,
    pages,
    appSet,
    levels,
    activeMarkups,
    hasPreviousVersion,
    reviewerReason,
    SKETCH_POINTS_PREVIEW_OF,
  } = input
  // The action runtime, assembled from every group's contribution.
  const actionRuntime: PdfActionRuntime = buildPdfActionRuntime(runtimeDeps)
  noticeUndo.current = actionRuntime.history.undo

  // A view-only PDF: an editing action posts the reason from every entry point (a key, a chord,
  // the toolbar) and is disabled with it in the menus and the toolbar.
  // An empty Sheets tab does the same with its own reason.
  const viewOnlyRefused = (id: string) => !!editRefusal && !pdfViewOnlyAllows(id)
  const refusedReason = viewOnly ? PDF_VIEW_ONLY_REASON : PDF_NO_SHEETS_REASON
  // The handlers, gated in one pass (view-only, then the board route) when they run.
  const handlers = pdfGatedHandlers(runtime, actionState, actionRuntime)
  // View › Agent and Ask agent about this follow the agent host (IA25).
  useAgentShown()
  const navigationState = (id: string) => {
    const pageId = currentPageNow()
    if (id === 'set-previous-sheet' || id === 'set-next-sheet')
      return { ...actionState, set: appSet.actionStateForPage(pageId) }
    if (id === 'level-down' || id === 'level-up')
      return {
        ...actionState,
        ...(id === 'level-down'
          ? { levelDownReason: levels.stepReason('down') }
          : { levelUpReason: levels.stepReason('up') }),
      }
    if (id === 'compare-previous-version')
      return { ...actionState, previousVersion: hasPreviousVersion(pageId) }
    if ((id === 'open-notes-on-page' || id === 'close-notes-on-page') && activeMarkups)
      return {
        ...actionState,
        notePopups: {
          page: pageId
            ? popupCounts(activeMarkups, { kind: 'page', pageId })
            : { open: 0, closed: 0 },
          all: actionState.notePopups?.all ?? { open: 0, closed: 0 },
        },
      }
    if (DRAWING_PRESET_ACTION_IDS.some((presetId) => presetId === id) && actionState.hideIsolate)
      return {
        ...actionState,
        hideIsolate: { ...actionState.hideIsolate, presets: hiddenDrawing.presetReason(pageId) },
      }
    const index = pages.findIndex((page) => page.id === pageId)
    return { ...actionState, pageIndex: index < 0 ? null : index }
  }
  const liveNavigationLatest = useRef({ navigationState, viewOnlyRefused, refusedReason })
  liveNavigationLatest.current = { navigationState, viewOnlyRefused, refusedReason }
  const liveNavigationSources = useMemo(
    () =>
      Object.fromEntries(
        PDF_LIVE_NAVIGATION_IDS.map((id) => [
          id,
          {
            subscribe: (listener: () => void) =>
              activePresentationId ? pageStore.subscribe(activePresentationId, listener) : () => {},
            read: () => {
              const latest = liveNavigationLatest.current
              const refusal = pdfActionRefusal(runtime, id)
              if (refusal !== null) return refusal
              const state = latest.navigationState(id)
              const definition = findAction(PDF_ACTION_DEFINITIONS, id)
              return definition?.disabled?.(state)
                ? (definition.disabledReason?.(state) ?? 'Not available')
                : null
            },
          },
        ]),
      ) as Record<string, NonNullable<ResolvedAction['liveDisabled']>>,
    [pageStore, activePresentationId],
  )
  // The handler gates (`registerPdfGates`, PDF_GATES order), bound with this render's values
  // before the actions below read them.
  const actionsKeys = useRuntimeFeature(runtime, pdfActionsKeysFeature, {
    editRefusal,
    refusedReason,
    actionState,
    keyState: (id: string) => (liveNavigationSources[id] ? navigationState(id) : actionState),
    reviewerReason,
    activeBoardId,
  })
  actionsKeys.bindGates()
  /** The view-only gate on the resolved actions: disabled with the menus' reason. */
  const guardedAction = <A extends { id: string }>(action: A) => {
    const refusal = pdfActionRefusal(runtime, action.id)
    return refusal !== null ? { ...action, disabled: true, disabledReason: refusal } : action
  }
  const actions = useKeptActions(
    resolveActions<PdfActionState, PdfMenu>(keyedDefinitions, actionState, handlers, 'View').map(
      (action) => {
        const guarded = guardedAction(action)
        const liveDisabled = liveNavigationSources[action.id]
        return liveDisabled ? { ...guarded, liveDisabled } : guarded
      },
    ),
  )
  // Simplify ▾ of a sketch session, from its bar field.
  const simplifyField = sketchRuns
    ? toolHost.statusRow?.row?.fields?.find((field) => field.kind === 'simplify')
    : undefined
  const simplify = simplifyField
    ? pdfSessionSimplify(simplifyField, (field, value) => {
        if ('field' in field) toolHost.send(typed(field.field, value))
      })
    : null
  const simplifyItems = sketchRuns
    ? sketchSimplifyRibbonItems(simplify, { tab: PDF_SKETCH_RIBBON_TAB, group: 'edit' })
    : []
  const registryItems = resolveToolbar(keyedDefinitions, actionState, handlers).map((item) => {
    const guarded = guardedAction(item)
    const liveDisabled = liveNavigationSources[item.id]
    const kept = liveDisabled ? { ...guarded, liveDisabled } : guarded
    // Connect and Merge points preview on hover.
    const previewed = sketchRuns ? SKETCH_POINTS_PREVIEW_OF[kept.id] : undefined
    return previewed
      ? {
          ...kept,
          preview: (on: boolean) =>
            toolHost.send(typed(SKETCH_POINTS_HOVER_FIELD, on ? previewed : '')),
        }
      : kept
  })
  const toolbarItems = useKeptActions(afterMergePoints(registryItems, simplifyItems))
  // The toolbars (`memo`) render when what they show changes, not with every render of the app,
  // such as the one per page passed while scrolling.
  const latestActionRuntime = useRef(actionRuntime)
  latestActionRuntime.current = actionRuntime
  const toggleLeft = useCallback(() => latestActionRuntime.current.view.toggleLeft(), [])
  const toggleRight = useCallback(() => latestActionRuntime.current.view.toggleRight(), [])
  return {
    actionRuntime,
    viewOnlyRefused,
    refusedReason,
    handlers,
    navigationState,
    liveNavigationLatest,
    liveNavigationSources,
    actions,
    toolbarItems,
    toggleLeft,
    toggleRight,
  }
}
