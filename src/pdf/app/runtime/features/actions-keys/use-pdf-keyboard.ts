/**
 * The PDF app's keys: the command line at the cursor, the action keys (routed through
 * `PDF_KEY_ROUTE`, `./key-route.ts`, and the session keys' gate) and Find's keys. Moved from
 * `pdf-app.tsx` in its order, at the position of `const commandLinePage`.
 */
import { type Dispatch, type SetStateAction, useRef } from 'react'
import type { TileWindow } from '../../../../../app-windows/tile-window-context'
import { findAction } from '../../../../../shell/actions/registry'
import { useCursorCommandLine } from '../../../../../shell/ui/cursor-command'
import type { PdfFormatPainterState } from '../../../../edit/format-painter'
import type { PdfModifyState } from '../../../../edit/modify-store'
import type { LocateStep } from '../../../../takeoff/condition-locate'
import type { PdfToolHost } from '../../../../tools/host/use-pdf-tool-host'
import { PDF_ACTION_DEFINITIONS, type PdfActionState } from '../../../actions'
import { usePdfFindKeys } from '../../../find-keys'
import { pdfKeyIgnored, usePdfKeys } from '../../../keys'
import {
  endPdfSearchMode,
  isPdfSearchModeActive,
  searchModeTakesEscape,
} from '../../../search-mode'
import { pdfSessionKeys } from '../../../session-keys'
import type { PdfAppRuntime } from '../../core'
import { pdfSessionKeyRefusal, reportSessionKeyRefusal } from './actions-keys'
import { keyStateOnce, routePdfKey } from './key-route'
import type { usePdfActions } from './use-pdf-actions'
import type { usePdfKeyLatest } from './use-pdf-key-latest'

type PdfActions = ReturnType<typeof usePdfActions>

/** What it reads of the root's render, by the root's names. */
export interface PdfKeyboardInput {
  setPaletteOpen: Dispatch<SetStateAction<boolean>>
  pasteSpecialPressed: { current: number }
  pastePaperSizePressed: { current: number }
  modifyState: PdfModifyState
  tileWindow: TileWindow
  toolHost: PdfToolHost
  resetPdfLetters: { current: () => void }
  painter: PdfFormatPainterState
  actionState: PdfActionState
  conditionLocateStep: { current: LocateStep | null }
  liveNavigationLatest: PdfActions['liveNavigationLatest']
  liveNavigationSources: PdfActions['liveNavigationSources']
  latest: ReturnType<typeof usePdfKeyLatest>['latest']
  /** Module constants of `pdf-app.tsx`. */
  PDF_PAGE_VIEW_SELECTOR: string
  PASTE_SPECIAL_EVENT_WAIT_MS: number
}

export function usePdfKeyboard(runtime: PdfAppRuntime, input: PdfKeyboardInput) {
  const {
    setPaletteOpen,
    pasteSpecialPressed,
    pastePaperSizePressed,
    modifyState,
    tileWindow,
    toolHost,
    resetPdfLetters,
    painter,
    actionState,
    conditionLocateStep,
    liveNavigationLatest,
    liveNavigationSources,
    latest,
    PDF_PAGE_VIEW_SELECTOR,
    PASTE_SPECIAL_EVENT_WAIT_MS,
  } = input
  // The command line at the cursor: `/` over a PDF page, the page under the pointer (in the window
  // the pointer is in), else the first one shown.
  const commandLinePage = useRef<Element | null>(null)
  const commandLine = useCursorCommandLine((point) => {
    const doc = point?.document ?? tileWindow.document
    const under = point
      ? doc.elementFromPoint(point.x, point.y)?.closest(PDF_PAGE_VIEW_SELECTOR)
      : null
    commandLinePage.current = under ?? doc.querySelector(PDF_PAGE_VIEW_SELECTOR)
    return commandLinePage.current
  })
  const { handlerGates } = runtime.registries
  resetPdfLetters.current = usePdfKeys(
    PDF_ACTION_DEFINITIONS,
    (id, chord) => {
      const {
        actionState: storedState,
        actionRuntime: rt,
        sketchCommand: sketch,
        regionDelete: region,
      } = latest.current
      // The route, in its order (`PDF_KEY_ROUTE`): expand, board, sketch, region delete,
      // session route, disabled and visible, paste specials, run.
      return routePdfKey({
        id,
        chord,
        definition: findAction(PDF_ACTION_DEFINITIONS, id),
        state: keyStateOnce(() =>
          liveNavigationSources[id]
            ? liveNavigationLatest.current.navigationState(id)
            : storedState,
        ),
        runtime: rt,
        sketchCommand: sketch,
        regionDelete: region,
        boardRoutes: () => handlerGates.refusal(id, 'key')?.gate === 'board-key-route',
        pasteSpecialPressed,
        pastePaperSizePressed,
        pasteWaitMs: PASTE_SPECIAL_EVENT_WAIT_MS,
        later: (run, ms) => window.setTimeout(run, ms),
      })
    },
    () => setPaletteOpen(true),
    {
      // A session leaves only its own keys live; another key runs nothing and says why, one toast
      // replacing the last.
      isLive: (id) => pdfSessionKeyRefusal(latest.current.actionState, id) === null,
      onRefused: () => {
        const session = pdfSessionKeys(latest.current.actionState)
        if (session) reportSessionKeyRefusal(session.reason)
      },
    },
    commandLine.open,
  )

  // Find's keys: ⌘/Ctrl F, F3 and ⇧F3 never the browser's; Esc ends search mode after a running
  // tool or session has had it, before the selection.
  const findEscapeBusy = useRef(false)
  findEscapeBusy.current =
    !!toolHost.toolId || !!modifyState.session || painter.active || actionState.editingGroup
  usePdfFindKeys({
    definitions: PDF_ACTION_DEFINITIONS,
    run: (id) => {
      const stepPlace = conditionLocateStep.current
      if (stepPlace && (id === 'find-next' || id === 'find-previous'))
        return stepPlace.step(id === 'find-next' ? 1 : -1)
      const definition = findAction(PDF_ACTION_DEFINITIONS, id)
      const { actionState: state, actionRuntime: rt } = latest.current
      if (!definition || definition.disabled?.(state)) return
      definition.run(rt)
    },
    escape: (event) =>
      !pdfKeyIgnored(event) &&
      searchModeTakesEscape({
        active: isPdfSearchModeActive(),
        busy: findEscapeBusy.current,
      }) &&
      endPdfSearchMode(),
  })
  return { commandLine, commandLinePage }
}
