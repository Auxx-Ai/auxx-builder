/**
 * The route of an action key (keys): the steps a key of `usePdfKeys` goes through, in order, the
 * first that takes the key deciding what it returns. Moved from the root's `usePdfKeys` callback as
 * it was: expand → board → sketch → region delete → session route → disabled and visible → paste
 * specials → run.
 *
 * The board step is the `board-key-route` gate on the `key` surface (`registerPdfGates`); the
 * session keys' gate stays in `usePdfKeys`'s `isLive` and `onRefused`, ahead of the route.
 */
import { expandCommandOf } from '../../../../../shell/actions/expand-keys'
import { recordRecentCommand } from '../../../../../shell/command-line/recents'
import { runExpandCommand } from '../../../../../ui/lib/expand/target'
import type { PdfActionDefinition, PdfActionRuntime, PdfActionState } from '../../../actions'
import { boardKeyRoute } from '../../../board-actions'
import { pdfSessionKeys } from '../../../session-keys'

/** The steps of the route, in their order. */
export const PDF_KEY_ROUTE_STEPS = [
  'expand',
  'board',
  'sketch',
  'region-delete',
  'session-route',
  'disabled-visible',
  'paste-specials',
  'run',
] as const

export type PdfKeyRouteStep = (typeof PDF_KEY_ROUTE_STEPS)[number]

/** What a step reads of the key and of the app's latest render. */
export interface PdfKeyRouteContext {
  readonly id: string
  readonly chord: string | undefined
  readonly definition: PdfActionDefinition | undefined
  /** The key's action state: the live navigation state of a live id, else the latest render's. */
  state(): PdfActionState
  readonly runtime: PdfActionRuntime
  /** The sketch session's Undo, Redo and Delete; null with no session. */
  readonly sketchCommand: ((id: string) => boolean) | null
  /** Delete of a lone selected scale region; null when none is. */
  readonly regionDelete: (() => void) | null
  /** The handler gates' board key route takes the key (`board-key-route`, `key` surface). */
  boardRoutes(): boolean
  /** ⇧⌘/Ctrl V and ⌥⌘/Ctrl V: their `paste` event's wait (`onPaste` reads the presses). */
  readonly pasteSpecialPressed: { current: number }
  readonly pastePaperSizePressed: { current: number }
  readonly pasteWaitMs: number
  /** `window.setTimeout`, passed in so a test runs the wait. */
  readonly later: (run: () => void, ms: number) => unknown
}

/** A step's outcome: the key is taken (with what `usePdfKeys` gets back), or goes on. */
export type PdfKeyOutcome = { readonly result: boolean | undefined } | null

const taken = (result: boolean | undefined): PdfKeyOutcome => ({ result })

/** A paste whose `paste` event decides (Paste Special, Paste at paper size), or the wait's run. */
function pasteAfterEvent(
  context: PdfKeyRouteContext,
  pressedRef: { current: number },
  run: () => void,
): PdfKeyOutcome {
  const pressed = Date.now()
  pressedRef.current = pressed
  context.later(() => {
    if (pressedRef.current !== pressed) return
    pressedRef.current = 0
    run()
  }, context.pasteWaitMs)
  return taken(false)
}

export const PDF_KEY_ROUTE: readonly {
  readonly step: PdfKeyRouteStep
  readonly route: (context: PdfKeyRouteContext) => PdfKeyOutcome
}[] = [
  {
    // The list under the pointer or the focus: false with none, and ⌘/Ctrl keeps the browser's.
    step: 'expand',
    route: ({ id }) => {
      const expand = expandCommandOf(id)
      return expand ? taken(runExpandCommand(expand)) : null
    },
  },
  {
    // A board tab: the keys of the kinds the board offers run its commands.
    step: 'board',
    route: (context) => {
      if (!context.boardRoutes()) return null
      const boardCommand = boardKeyRoute(context.state(), context.id)
      return boardCommand ? taken(context.runtime.board?.command(boardCommand) ?? false) : null
    },
  },
  {
    step: 'sketch',
    route: ({ id, sketchCommand: sketch }) =>
      sketch && (id === 'undo' || id === 'redo' || id === 'delete') && sketch(id)
        ? taken(true)
        : null,
  },
  {
    // Undo and Redo with a tool holding points go on to `rt.history`, which sends the tool its step
    // back or forward.
    step: 'region-delete',
    route: ({ id, regionDelete: region }) => {
      if (!(region && id === 'delete')) return null
      region()
      return taken(true)
    },
  },
  {
    // A session's routed chords run its own command: in Edit form Fillet's `FL` arms List box and
    // `FP` toggles Preview (`formSessionChordRoute`).
    step: 'session-route',
    route: (context) => {
      const routed = pdfSessionKeys(context.state())?.route?.(context.id, context.chord)
      if (!routed) return null
      routed(context.runtime)
      return taken(true)
    },
  },
  {
    step: 'disabled-visible',
    route: ({ definition, state }) =>
      !definition || definition.disabled?.(state()) || definition.visible?.(state()) === false
        ? taken(false)
        : null,
  },
  {
    step: 'paste-specials',
    route: (context) => {
      const { id, runtime: rt } = context
      // ⌘/Ctrl V keeps the browser's default: its `paste` event follows with the system
      // clipboard's content, which decides between an image and the markups (`onPaste`).
      if (id === 'paste') return taken(false)
      // ⇧⌘/Ctrl V: the same through its `paste` event (`onPaste`); a browser that sends none
      // for it opens the menu after a moment through the clipboard read of Edit › Paste Special.
      if (id === 'pdf-paste-special')
        return pasteAfterEvent(context, context.pasteSpecialPressed, () => rt.edit.pasteSpecial())
      // ⌥⌘/Ctrl V: Paste at paper size, by its `paste` event or after the same wait.
      if (id === 'pdf-paste-paper-size')
        return pasteAfterEvent(context, context.pastePaperSizePressed, () =>
          rt.edit.pastePaperSize(),
        )
      return null
    },
  },
  {
    step: 'run',
    route: ({ definition, runtime }) => {
      if (!definition) return taken(false)
      if (definition.repeatable) recordRecentCommand('pdf', definition.id)
      definition.run(runtime)
      return taken(true)
    },
  },
]

/** Routes a key through `PDF_KEY_ROUTE`: what the first step that takes it returns. */
export function routePdfKey(context: PdfKeyRouteContext): boolean | undefined {
  for (const { route } of PDF_KEY_ROUTE) {
    const outcome = route(context)
    if (outcome) return outcome.result
  }
  return false
}

/** `state` memoized: the live navigation state is read once a key, when a step first needs it. */
export function keyStateOnce(read: () => PdfActionState): () => PdfActionState {
  let state: PdfActionState | undefined
  return () => {
    state ??= read()
    return state
  }
}
