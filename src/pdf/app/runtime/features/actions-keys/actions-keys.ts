/**
 * The PDF app's actions and keys (pdf-app-split.md wave 2): the handler gates of the action
 * handlers, the resolved actions and the keys (`registerPdfGates`), the handlers gated in one pass,
 * and the live navigation state the menus and the keys read.
 *
 * - The handlers (toolbar, menus, ribbon) take the `handler` surface: view-only (a toast of the
 *   session's `editRefusal`), then the board key route (the board's command runs instead).
 * - The resolved actions and the live navigation take the `action` surface: view-only, with the
 *   menus' `refusedReason`.
 * - The keys take the `key` surface's board route in their route (`./key-route.ts`); the session
 *   keys' gate is `usePdfKeys`'s `isLive` and `onRefused`.
 * - The `command` and `start-tool` gates are registered with the rest (one order for every
 *   surface); their call sites stay where they are until their packages.
 *
 * `deps()` returns the latest render's values, read when a gate is asked.
 */
import { timedActionHandlers } from '../../../../../shell/actions/interaction-telemetry'
import { recordRecentCommand } from '../../../../../shell/command-line/recents'
import { noteGettingStartedAction } from '../../../../../shell/getting-started/store'
import { toast } from '../../../../../ui/components/sonner'
import { reviewerAllowsTool } from '../../../../commands/reviewer'
import { PDF_HIDE_SIMILAR_TOOL_ID } from '../../../../tools/hide-similar/hide-similar-tool'
import { PDF_SELECT_TEXT_TOOL_ID } from '../../../../tools/text/select-text-tool'
import { DRAWING_PRESET_ACTION_IDS } from '../../../../view/hidden-drawing'
import {
  PDF_ACTION_DEFINITIONS,
  PDF_MARKUP_TOOLS,
  type PdfActionRuntime,
  type PdfActionState,
  pdfViewOnlyAllows,
} from '../../../actions'
import { boardKeyRoute } from '../../../board-actions'
import { pdfKeyLive, pdfSessionKeys } from '../../../session-keys'
import type { FeatureInstance } from '../../../../../runtime/feature'
import type { PdfAppRuntime } from '../../core'
import { type PdfGateInputs, registerPdfGates } from '../../registries/pdf-registries'
import { definePdfAppFeature } from '../feature'

/** What the gates read of the root's render, by the root's names. */
export interface PdfActionsKeysDeps {
  /** The session's `editRefusal` (view only, or no sheets), or null when the PDF is editable. */
  editRefusal: string | null
  /** The menus' reason: `PDF_VIEW_ONLY_REASON` or `PDF_NO_SHEETS_REASON`. */
  refusedReason: string
  /** The render's action state (the handlers' board route and the session keys read it). */
  actionState: PdfActionState
  /** The key path's state of `id`: its live navigation state for a live id, else `actionState`. */
  keyState: (id: string) => PdfActionState
  /** `startTool`'s reviewer reason: `session.reviewer(activeId)` or the project's. */
  reviewerReason: () => string | null
  activeBoardId: string | null
}

/** The gates' inputs (`registerPdfGates`), each reading `deps()` when asked. */
export function pdfGateInputs(deps: () => PdfActionsKeysDeps): PdfGateInputs {
  return {
    viewOnly: {
      editRefusal: () => deps().editRefusal || null,
      allows: pdfViewOnlyAllows,
      // A view-only PDF keeps the select tools only (its history refuses edits anyway), and Hide
      // similar, which writes nothing.
      startToolAllows: (toolId) =>
        toolId === 'select' ||
        toolId === 'pan' ||
        toolId === PDF_SELECT_TEXT_TOOL_ID ||
        toolId === PDF_HIDE_SIMILAR_TOOL_ID,
      refusedReason: () => deps().refusedReason,
      report: (refusal) => void toast.error(refusal),
    },
    reviewer: {
      reason: () => deps().reviewerReason() || null,
      // A reviewer's PDF keeps the markup tools (its history refuses the other edits anyway).
      allows: (toolId) =>
        toolId === PDF_HIDE_SIMILAR_TOOL_ID || reviewerAllowsTool(toolId, PDF_MARKUP_TOOLS),
      report: (refusal) => void toast.error(refusal),
    },
    boardRoutes: (id, surface) =>
      !!boardKeyRoute(surface === 'handler' ? deps().actionState : deps().keyState(id), id),
    sessionKeys: {
      refusal: (id) => pdfSessionKeyRefusal(deps().actionState, id),
      report: reportSessionKeyRefusal,
    },
    boardTab: () => !!deps().activeBoardId,
  }
}

/** The session keys' one toast, replacing the last (`pdf-session-key`). */
export const reportSessionKeyRefusal = (refusal: string): void =>
  void toast.error(refusal, { id: 'pdf-session-key' })

/**
 * A session's refusal of key `id`: null while the key is live, else the session's reason (`''` with
 * no session to name).
 */
export function pdfSessionKeyRefusal(state: PdfActionState, id: string): string | null {
  if (pdfKeyLive(state, id)) return null
  return pdfSessionKeys(state)?.reason ?? ''
}

/**
 * The handlers of every PDF action (toolbar, menus, command search, ribbon), gated in one pass,
 * each run the interaction `command.<id>`.
 */
export function pdfGatedHandlers(
  runtime: PdfAppRuntime,
  actionState: PdfActionState,
  actionRuntime: PdfActionRuntime,
): Record<string, () => void> {
  const { handlerGates } = runtime.registries
  const handlers: Record<string, () => void> = Object.fromEntries(
    PDF_ACTION_DEFINITIONS.map((definition) => [
      definition.id,
      () => {
        const refused = handlerGates.refusal(definition.id, 'handler')
        // A view-only PDF: an editing action posts the reason from every entry point.
        if (refused?.gate === 'view-only') return void refused.report?.(refused.refusal)
        // A board tab: the toolbar's Select and markup tools run the board's, as their keys.
        const boardCommand =
          refused?.gate === 'board-key-route' && boardKeyRoute(actionState, definition.id)
        if (boardCommand) return void actionRuntime.board?.command(boardCommand)
        // A repeatable command is the box's Repeat.
        if (definition.repeatable) recordRecentCommand('pdf', definition.id)
        definition.run(actionRuntime)
        // A Getting started step without a signal (Export) is done by its action (G6).
        noteGettingStartedAction('pdf', definition.id)
      },
    ]),
  )
  return timedActionHandlers(handlers)
}

/** The view-only refusal of a resolved action (the menus, the toolbar, the live navigation). */
export const pdfActionRefusal = (runtime: PdfAppRuntime, id: string): string | null => {
  const refused = runtime.registries.handlerGates.refusal(id, 'action')
  return refused ? refused.refusal : null
}

/** The ids whose disabled state follows the page in view without a render (`liveDisabled`). */
export const PDF_LIVE_NAVIGATION_IDS = [
  'set-previous-sheet',
  'set-next-sheet',
  'previous-page',
  'next-page',
  'first-page',
  'last-page',
  'level-down',
  'level-up',
  'open-notes-on-page',
  'close-notes-on-page',
  'compare-previous-version',
  ...DRAWING_PRESET_ACTION_IDS,
] as const

/**
 * The feature: its gates' inputs read `deps()`; `bindGates` (re)binds the eight gates in their
 * order, on every render (as the editor's `bindActionGates`), so a remount finds them bound.
 */
export interface PdfActionsKeysApi extends FeatureInstance {
  bindGates(): void
}

export const pdfActionsKeysFeature = definePdfAppFeature<PdfActionsKeysDeps, PdfActionsKeysApi>(
  'actions-keys',
  ({ runtime, deps }) => {
    const inputs = pdfGateInputs(deps)
    return {
      bindGates: () => void registerPdfGates(runtime, inputs),
    }
  },
)
