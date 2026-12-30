/**
 * Hosting one PDF markup tool (PDF-2 brief, P2-h; used by the shape tools and the text tools): the
 * tool's state between events, its preview and bar, commits through `commitMarkupDrafts` (one at a
 * time, after the author prompt, with the step's `commitOptions`), and the canvas pointer and Enter/Escape keys turned into
 * `PdfToolEvent`s.
 *
 * Mount contract (`P2-m` in `pdf-app.tsx`, `P2-g`'s page view slots):
 * 1. `const host = usePdfToolHost({ tool, context, commit, onDone })` in the pane that owns the
 *    page view, `tool` null for Select; `context` from the open document, the page view's stack
 *    and the hidden markup layers.
 * 2. `usePdfToolPointer({ element: canvas, camera, viewport, send: host.send, enabled })` on the
 *    page view's canvas (stack mm from the camera); and `usePdfToolKeys(host.send, active)`.
 * 3. `<PdfToolOverlay preview={host.preview} stack={…} />` inside the page view's canvas (its tool
 *    preview slot); `<PdfToolBadges …/>` over it; `host.statusRow` in the amber action bar, its
 *    fields' values to `host.send({ type: 'typed', input })`, Cancel to `cancel`, Accept to
 *    `enter`.
 */
import { isElement } from '../../../app-windows/dom-guards'
import { listenAppWindows } from '../../../app-windows/listen'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Point2 } from '../../../geometry/vec2'
import { beyondDragThreshold, clientPoint } from '../../../scene/interaction/pointer-drag'
import { DRAG_START_PX } from '../../../config/editor-policy'
import {
  cssPxPerMm,
  pageIndexAt,
  type PageStack,
  pageToStack,
  screenToStack,
  stackToPageMm,
  type ViewportSize,
} from '../../view/page-layout'
import type { PdfCamera } from '../../workspace/contracts'
import type { PdfMarkupGeometryEdit } from '../../commands/markups'
import {
  commitMarkupDrafts,
  commitMarkupEdits,
  commitToolMutation,
  NO_TOOL_STEPS,
  PDF_CONTEXT_FIELD,
  PDF_FINISH_FIELD,
  PDF_KEY_FIELD,
  type PdfDraftCommitOptions,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfToolStatusRow,
  type PdfToolCommitEnv,
  type PdfToolCommitResult,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
  type PdfToolPreview,
  type PdfToolStep,
  type PdfToolSteps,
  type PdfVisibleStack,
} from '../common'
import { useAppShown } from '../../../shell/app-visibility'
import {
  PDF_REPEAT_FIELD,
  pdfToolRepeat,
  repeatStep,
  setPdfToolRepeat,
  withRepeatSwitch,
} from '../repeat'
import type { PdfDocument } from '../../model/document'
import { snapRoleOfKind } from '../../snap/relevance'
import type { SnapToolRole } from '../../snap/snap-class'
import { type InteractionHandle, interaction } from '../../../telemetry'

export interface PdfToolHostOptions<S> {
  /** The running tool; null: none (Select). A new tool ends the previous one with `finish`. */
  tool: PdfHostedTool<S> | null
  context: PdfToolContext
  commit: PdfToolCommitEnv
  /**
   * The tool ended (`done`): the app returns to Select. A new tool, or none, ends the previous one
   * with `finish`, after `enter` while its `finishesOnLeave` says so (`toolLeaveSteps`); its
   * commits go to the document the run drew on, also when the app switched document first.
   */
  onDone?(): void
  /** Each finished commit (the new markup ids to select, or the refusal). */
  onCommit?(result: PdfToolCommitResult): void
  /**
   * The tool was left (another tool, another tab) with something it could not keep: its `finish`
   * step's error (an invalid sketch is not saved), or the refusal of a commit that arrived after
   * its run ended (Finish of Edit sketch refused by the project store or a zone rule).
   */
  onLeaveRefused?(message: string): void
  /** A step's `notice`, once its `mutation` is committed; a refused one says only its refusal. */
  onNotice?(message: string, options?: { undo?: boolean }): void
  /** A step's point to pan into view (`PdfToolStep.reveal`, a Detect helper's end); absent: none. */
  onReveal?(reveal: NonNullable<PdfToolStep<unknown>['reveal']>): void
  /** A step's box to fit the view to (`PdfToolStep.frame`, a sketch session's Show issue). */
  onFrame?(frame: NonNullable<PdfToolStep<unknown>['frame']>): void
  /** The document's Redo, for a step's `redoDocument`; absent: nothing happens. */
  redoDocument?(): void
}

export interface PdfToolHost {
  readonly toolId: string | null
  /** The running tool's state (the text tools' editor request reads it), or null. */
  readonly state: unknown
  readonly preview: PdfToolPreview | null
  readonly statusRow: PdfToolStatusRow | null
  readonly busy: boolean
  /**
   * What the running tool takes of Undo and Redo now (`PdfHostedTool.steps`); both false with no
   * tool or a tool without the slot. Optional so a stand-in host need not give it.
   */
  readonly steps?: PdfToolSteps
  /**
   * Runs the document's Undo (`undo`, true when it undid something) and tells the running tool
   * what it did (`PdfHostedTool.documentUndone`). Optional as `steps` is.
   */
  undoDocument?(undo: () => boolean): void
  /** The bar's error (a refusal of the tool or of its last commit), or null. */
  readonly error: string | null
  /**
   * Acquired tracking points of the run and their page (`usePdfToolSnapAssist`), page mm; absent
   * or null: none.
   */
  readonly acquired?: { pageId: string; points: readonly Point2[] } | null
  send(event: PdfToolEvent): void
  /**
   * The stack the tools read now (`PdfToolContext.stack`), not as of the last render; the pointer
   * gives the cursor in it (`pointOnStack`). Optional so a stand-in host need not give it.
   */
  toolStack?(): PageStack
  /**
   * The running tool now, not as of the last render (an agent edit reads it between renders): its
   * id, its label and whether it holds unfinished input; null when none runs. Optional so a
   * stand-in host need not give it.
   */
  current?(): { id: string; label: string; busy: boolean } | null
  /**
   * Whether the running tool takes a ⌘/Ctrl click now (`PdfHostedTool.modClick`), read at the
   * press; optional so a stand-in host need not give it.
   */
  modClicks?(): boolean
  /**
   * Whether the running tool takes Tab now (`PdfHostedTool.tab`), read at the press by the snap
   * assist's Tab; optional so a stand-in host need not give it. `back`: Shift+Tab
   * (`PdfHostedTool.shiftTab`).
   */
  tabs?(back?: boolean): boolean
  /**
   * Whether the running tool is told of the ⌘/Ctrl key (`PdfHostedTool.modKey`), read by the snap
   * assist at each change; optional so a stand-in host need not give it.
   */
  modKeys?(): boolean
  /**
   * Whether the running tool takes coalesced samples on its drags (`PdfHostedTool.wantsTrail`),
   * read at each drag; optional so a stand-in host need not give it.
   */
  wantsTrail?(): boolean
  /**
   * The running tool's snap role now (`toolSnapRole`), read by the snap assist's Tab cycle and
   * pointers; optional so a stand-in host need not give it (`markup`).
   */
  snapRole?(): SnapToolRole
  /**
   * The plain keys the running tool claims now (`PdfHostedTool.keys`), read at the press for
   * `usePdfToolKeys`; optional so a stand-in host need not give it (none).
   */
  keys?(): readonly string[]
  /**
   * Whether the running tool takes a right-click now (`PdfHostedTool.takesContext`), read at the
   * click; optional so a stand-in host need not give it (never).
   */
  takesContext?(): boolean
}

/** The snap role of a tool in `state`: its own, else by its kind. */
export function toolSnapRole<S>(
  tool: Pick<PdfHostedTool<S>, 'kind' | 'snapRole'>,
  state: S,
): SnapToolRole {
  return tool.snapRole?.(state) ?? snapRoleOfKind(tool.kind)
}

interface Running<S> {
  tool: PdfHostedTool<S>
  state: S
  error: string | null
  /** The document the run started on (`documentId`): its commits belong to it. */
  documentId: string
}

/**
 * The options a run left from outside finishes with: the latest of `candidates` (renders whose
 * context showed the run's document) whose commit still writes to that document. A render that
 * switched document can show the old context (the app's last one, while the new tab has none) with
 * a commit already bound to the new document; that one is passed over. Undefined: none fits.
 */
export function runLeaveOptions<O extends { commit: Pick<PdfToolCommitEnv, 'document'> }>(
  candidates: readonly O[],
  documentId: string,
): O | undefined {
  for (let index = candidates.length - 1; index >= 0; index--) {
    const candidate = candidates[index] as O
    const writes = candidate.commit.document?.()?.documentId ?? documentId
    if (writes === documentId) return candidate
  }
  return undefined
}

/**
 * `recorded` (`usePdfToolHost`'s `runOptions`) after a render with `options`: taken only from a
 * render of the running tool on its document. The render that starts another tool, or a copy of
 * this one (a Type picked), comes while the old run is still live: its options are the next
 * run's, whose label and type the old run's last commit must not take.
 */
export function recordedRunOptions<
  O extends { tool: unknown; context: { document?: { documentId: string } | null } },
>(recorded: O[], options: O, running: { tool: unknown; documentId: string } | null): O[] {
  if (
    !running ||
    options.tool !== running.tool ||
    options.context?.document?.documentId !== running.documentId
  )
    return recorded
  return [...recorded.slice(-1), options]
}

/**
 * The steps that end a run left from outside (another tool, Select, another document): `enter`
 * first while the tool's `finishesOnLeave` says so (a pending input it keeps), then `finish` on
 * what that left, unless `enter` already ended the run. The tool's own Escape or Cancel never come
 * here: a run that ended itself is no longer live when it is left.
 */
export function toolLeaveSteps<S>(
  tool: Pick<PdfHostedTool<S>, 'reduce' | 'finishesOnLeave'>,
  state: S,
  context: PdfToolContext,
): PdfToolStep<S>[] {
  if (!tool.finishesOnLeave?.(state)) return [tool.reduce(state, { type: 'finish' }, context)]
  const entered = tool.reduce(state, { type: 'enter' }, context)
  if (entered.done) return [entered]
  return [entered, tool.reduce(entered.state, { type: 'finish' }, context)]
}

/**
 * Whether a step leaves the run as it is: the tool returned the state it was given, with nothing to
 * commit, not done and the bar's error unchanged. The host then keeps its running object, so a
 * pointer move a tool does not react to renders nothing again (the app renders on every change of
 * the host). A tool that follows the pointer returns a new state on each move and still updates.
 */
export function toolStepUnchanged<S>(
  current: { state: S; error: string | null },
  step: PdfToolStep<S>,
): boolean {
  return (
    Object.is(step.state, current.state) &&
    !step.done &&
    !step.commit?.length &&
    !step.edits?.length &&
    !step.mutation &&
    (step.error ?? null) === current.error
  )
}

/** What a tool takes of Undo and Redo in `state` (`PdfHostedTool.steps`); neither without the slot. */
export function toolSteps<S>(
  tool: Pick<PdfHostedTool<S>, 'steps'> | null | undefined,
  state: S,
): PdfToolSteps {
  return tool?.steps?.(state) ?? NO_TOOL_STEPS
}

/**
 * The event an Undo (`undo`) or Redo (`redo`) action sends the running tool instead of changing the
 * document, or null: the document's own undo or redo.
 */
export function toolHistoryEvent(
  id: string,
  steps: PdfToolSteps | null | undefined,
): PdfToolEvent | null {
  if (id === 'undo' && steps?.back) return { type: 'step-back' }
  if (id === 'redo' && steps?.forward) return { type: 'step-forward' }
  return null
}

export function usePdfToolHost<S>(options: PdfToolHostOptions<S>): PdfToolHost {
  const latest = useRef(options)
  latest.current = options
  const [running, setRunning] = useState<Running<S> | null>(null)
  const live = useRef<Running<S> | null>(null)
  /**
   * The options of the last two renders of the running tool whose context showed its document: a
   * run left because the app switched document or tool (the new options already given) finishes
   * and commits on its own document and values, not the next run's (`runLeaveOptions` picks among
   * them).
   */
  const runOptions = useRef<PdfToolHostOptions<S>[]>([])
  runOptions.current = recordedRunOptions(runOptions.current, options, live.current)
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  /**
   * A refused commit of `tool`'s run: on its bar while that run is still live; otherwise (the run
   * ended with that step, e.g. Finish of Edit sketch, or another tool runs now) said like a left
   * run's refusal, never dropped silently.
   */
  const refused = useCallback((result: PdfToolCommitResult, tool: PdfHostedTool<S>) => {
    if (result.status !== 'refused') return
    if (live.current?.tool === tool) {
      live.current = { ...live.current, error: result.message }
      setRunning(live.current)
    } else latest.current.onLeaveRefused?.(result.message)
  }, [])

  // `env`: the commit of a left run, bound to the document it drew on; absent: the current one.
  const commit = useCallback(
    (
      tool: PdfHostedTool<S>,
      drafts: readonly PdfMarkupDraft[],
      how?: PdfDraftCommitOptions,
      env?: PdfToolCommitEnv,
    ) => {
      queue.current = queue.current.then(async () => {
        const result = await commitMarkupDrafts(env ?? latest.current.commit, drafts, how)
        latest.current.onCommit?.(result)
        refused(result, tool)
      })
    },
    [refused],
  )

  const commitEdits = useCallback(
    (tool: PdfHostedTool<S>, edits: readonly PdfMarkupGeometryEdit[], env?: PdfToolCommitEnv) => {
      queue.current = queue.current.then(() => {
        const result = commitMarkupEdits(env ?? latest.current.commit, edits)
        latest.current.onCommit?.(result)
        refused(result, tool)
      })
    },
    [refused],
  )

  const commitMutation = useCallback(
    (
      tool: PdfHostedTool<S>,
      mutation: NonNullable<PdfToolStep<S>['mutation']>,
      env?: PdfToolCommitEnv,
      notice?: string,
      noticeUndo?: boolean,
    ) => {
      queue.current = queue.current.then(() => {
        const result = commitToolMutation(env ?? latest.current.commit, mutation)
        latest.current.onCommit?.(result)
        refused(result, tool)
        if (notice && result.status === 'committed')
          latest.current.onNotice?.(notice, noticeUndo ? { undo: true } : undefined)
      })
    },
    [refused],
  )

  const apply = useCallback(
    (event: PdfToolEvent) => {
      const current = live.current
      if (!current) return
      // The bar's Repeat: the host's, remembered per tool.
      const repeat = pdfToolRepeat(current.tool.id)
      if (repeat !== null && event.type === 'typed' && event.input.field === PDF_REPEAT_FIELD) {
        setPdfToolRepeat(current.tool.id, event.input.value === true)
        live.current = { ...current }
        setRunning(live.current)
        return
      }
      const context = latest.current.context
      const step = repeatStep(
        current.tool,
        current.tool.reduce(current.state, event, context),
        event,
        context,
        repeat,
      )
      if (toolStepUnchanged(current, step)) return
      const refusal = step.commit?.length
        ? (latest.current.commit.refuse?.(step.commit) ?? null)
        : null
      // A finish that cannot be saved stops there, with the points kept to go on from; Escape and
      // an ended run drop them, as nothing can come of them.
      if (refusal && event.type !== 'escape' && !step.done) {
        const kept = (step as { unsaved?: S }).unsaved ?? current.state
        live.current = { ...current, state: kept, error: refusal }
        setRunning(live.current)
        return
      }
      if (refusal) latest.current.onLeaveRefused?.(refusal)
      else if (step.commit?.length) commit(current.tool, step.commit, step.commitOptions)
      if (step.edits?.length) commitEdits(current.tool, step.edits)
      if (step.mutation)
        commitMutation(current.tool, step.mutation, undefined, step.notice, step.noticeUndo)
      else if (step.notice)
        latest.current.onNotice?.(step.notice, step.noticeUndo ? { undo: true } : undefined)
      if (step.reveal) latest.current.onReveal?.(step.reveal)
      if (step.frame) latest.current.onFrame?.(step.frame)
      if (step.done) {
        live.current = null
        setRunning(null)
        latest.current.onDone?.()
        return
      }
      live.current = { ...current, state: step.state, error: step.error ?? null }
      setRunning(live.current)
      if (step.redoDocument) latest.current.redoDocument?.()
    },
    [commit, commitEdits, commitMutation],
  )

  // Start the tool, and finish the previous one (keeping what it drew) when it changes.
  const tool = options.tool
  useEffect(() => {
    if (!tool) return
    const context = latest.current.context
    const started: Running<S> = {
      tool,
      state: tool.begin(context),
      error: null,
      documentId: context.document.documentId,
    }
    live.current = started
    runOptions.current = [latest.current]
    setRunning(started)
    return () => {
      const current = live.current
      if (current?.tool !== tool) return
      // On the run's own document (`runOptions`): `enter` first when the tool keeps pending input
      // on leave, then `finish`.
      const { context: runContext, commit: env } =
        runLeaveOptions(runOptions.current, current.documentId) ?? latest.current
      for (const step of toolLeaveSteps(tool, current.state, runContext)) {
        if (step.commit?.length) commit(tool, step.commit, step.commitOptions, env)
        if (step.edits?.length) commitEdits(tool, step.edits, env)
        if (step.mutation) commitMutation(tool, step.mutation, env, step.notice)
        else if (step.notice) latest.current.onNotice?.(step.notice)
        // What the tool could not keep is said, never dropped silently (an invalid sketch).
        if (step.error) latest.current.onLeaveRefused?.(step.error)
      }
      live.current = null
      setRunning(null)
    }
  }, [tool, commit, commitEdits, commitMutation])

  const context = options.context

  // The document before a document Undo: the tool hears once the new one reaches its context.
  const undoneFrom = useRef<PdfDocument | null>(null)
  const undoDocument = useCallback((undo: () => boolean) => {
    undoneFrom.current = live.current?.tool.documentUndone ? latest.current.context.document : null
    if (!undo()) undoneFrom.current = null
  }, [])
  const contextDocument = context?.document
  useEffect(() => {
    const before = undoneFrom.current
    if (!before || before === contextDocument) return
    undoneFrom.current = null
    const current = live.current
    if (!current?.tool.documentUndone) return
    const state = current.tool.documentUndone(current.state, before, latest.current.context)
    if (Object.is(state, current.state)) return
    live.current = { ...current, state, error: null }
    setRunning(live.current)
  }, [contextDocument])

  const preview = useMemo(
    () => (running ? running.tool.preview(running.state, context) : null),
    [running, context],
  )
  const statusRow = useMemo(() => {
    if (!running?.tool.statusRow) return null
    const row = withRepeatSwitch(
      running.tool.statusRow(running.state, context, preview),
      pdfToolRepeat(running.tool.id),
    )
    return running.error ? { ...row, error: running.error } : row
  }, [running, context, preview])
  const steps = useMemo(
    () => (running ? toolSteps(running.tool, running.state) : NO_TOOL_STEPS),
    [running],
  )
  const current = useCallback(() => {
    const now = live.current
    return now ? { id: now.tool.id, label: now.tool.label, busy: now.tool.busy(now.state) } : null
  }, [])
  const modClicks = useCallback(() => {
    const now = live.current
    return !!now?.tool.modClick?.(now.state)
  }, [])
  const tabs = useCallback((back?: boolean) => {
    const now = live.current
    return back ? !!now?.tool.shiftTab?.(now.state) : !!now?.tool.tab?.(now.state)
  }, [])
  const modKeys = useCallback(() => {
    const now = live.current
    return !!now?.tool.modKey?.(now.state)
  }, [])
  const wantsTrail = useCallback(() => !!live.current?.tool.wantsTrail, [])
  const snapRole = useCallback((): SnapToolRole => {
    const now = live.current
    return now ? toolSnapRole(now.tool, now.state) : 'markup'
  }, [])
  const toolStack = useCallback((): PageStack => latest.current.context.stack, [])
  const keys = useCallback((): readonly string[] => {
    const now = live.current
    return now?.tool.keys?.(now.state) ?? NO_KEYS
  }, [])
  const takesContext = useCallback(() => {
    const now = live.current
    return !!now?.tool.takesContext?.(now.state)
  }, [])
  return {
    toolId: running?.tool.id ?? null,
    state: running?.state ?? null,
    preview,
    statusRow,
    busy: running ? running.tool.busy(running.state) : false,
    steps,
    undoDocument,
    error: running?.error ?? null,
    send: apply,
    toolStack,
    current,
    modClicks,
    tabs,
    modKeys,
    wantsTrail,
    snapRole,
    keys,
    takesContext,
  }
}

const NO_KEYS: readonly string[] = Object.freeze([])

// ── Pointer ──────────────────────────────────────────────────────────────────────────────────

export interface PdfToolPointerOptions {
  /** The page view's canvas element. */
  element: HTMLElement | null
  camera: PdfCamera
  viewport: ViewportSize
  send(event: PdfToolEvent): void
  enabled: boolean
  /** The cursor as the tool should read it, from the frame of `camera`; absent: as it is. */
  rebase?(point: Point2): Point2
  /** Whether a ⌘/Ctrl press goes to the tool now (`PdfToolHost.modClicks`); absent: never. */
  modClicks?(): boolean
  /**
   * Whether drags carry the event's coalesced samples (`PdfToolHost.wantsTrail`, PS8); absent:
   * never.
   */
  wantsTrail?(): boolean
  /**
   * Whether a right-click on the canvas goes to the tool now (`PdfToolHost.takesContext`), under
   * `PDF_CONTEXT_FIELD` and with no menu; absent: never.
   */
  takesContext?(): boolean
}

/** Presses this close in time and place count as one multi-click (the browsers' double-click). */
const MULTI_PRESS = { ms: 500, px: 5 } as const

/** A press as the host counts it: when, where (client px) and its place in a run of presses. */
export interface CountedPress {
  time: number
  screen: Point2
  count: number
}

/** The count of a press after `last`: one more when it follows closely in time and place, else 1. */
export function pressCount(last: CountedPress | null, time: number, screen: Point2): number {
  const repeated =
    last !== null &&
    time - last.time <= MULTI_PRESS.ms &&
    Math.hypot(screen.x - last.screen.x, screen.y - last.screen.y) <= MULTI_PRESS.px
  return repeated ? last.count + 1 : 1
}

/**
 * What a press released without a drag sends: the click, and `double-click` after the second press
 * of a run. Both read the host's own count (`presses`), since Chromium gives a pointer event no
 * click count (`detail` 0); `detail` is never below it.
 */
export function clickEvents(
  pointer: PdfToolPointer,
  detail: number,
  presses: number,
): PdfToolEvent[] {
  const click: PdfToolEvent = {
    type: 'click',
    pointer,
    detail: Math.max(detail || 1, presses),
    presses,
  }
  return presses === 2 ? [click, { type: 'double-click' }] : [click]
}

/** What the view shows, stack mm, moved by `shift` into the tool's frame (`rebase` at the cursor). */
export function visibleStack(
  camera: PdfCamera,
  viewport: ViewportSize,
  shift: Point2 = { x: 0, y: 0 },
): PdfVisibleStack {
  const topLeft = screenToStack(camera, viewport, { x: 0, y: 0 })
  const bottomRight = screenToStack(camera, viewport, { x: viewport.width, y: viewport.height })
  return {
    min: { x: topLeft.x + shift.x, y: bottomRight.y + shift.y },
    max: { x: bottomRight.x + shift.x, y: topLeft.y + shift.y },
  }
}

/** A click's or drag's `pointerType` (PS10): given when the press is not a mouse's. */
export const pointerTypeOf = (type: string): Pick<PdfToolPointer, 'pointerType'> =>
  type && type !== 'mouse' ? { pointerType: type } : {}

/**
 * `point` of the stack `from` in the stack `to`: the same place on the same page, where the two are
 * laid out differently (sheets' real sizes arriving move every page below them).
 */
export function pointOnStack(point: Point2, from: PageStack, to: PageStack): Point2 {
  if (from === to) return point
  const slot = from.slots[pageIndexAt(from, point)]
  const there = slot ? to.byId.get(slot.pageId) : undefined
  return slot && there ? pageToStack(there, stackToPageMm(slot, point)) : point
}

/**
 * The canvas's primary-button presses, moves and releases as tool events in stack mm: a press that
 * travels past `DRAG_START_PX.item` is a drag (`drag-start`, `drag`, `drag-end`), otherwise a click
 * (with its click count; the second press of a run is also a `double-click`, `clickEvents`). Clicks
 * and drags also carry the host's own count of presses in quick succession (`presses`). Listens in the capture phase and
 * stops a primary press there, so the view's own drag (Pan) does not start; Space, the middle
 * button and the wheel keep panning and zooming.
 */
export function usePdfToolPointer(options: PdfToolPointerOptions): void {
  const latest = useRef(options)
  latest.current = options
  const { element, enabled } = options
  useEffect(() => {
    if (!element || !enabled) return
    let press: {
      id: number
      type: string
      screen: Point2
      dragging: boolean
      count: number
      /** A ⌘/Ctrl press the tool takes (`modClicks`): a click only. */
      mod: boolean
    } | null = null
    // The press as the interaction `gesture.draw`, until its release.
    let drawing: InteractionHandle | null = null
    const endDrawing = () => {
      const ended = drawing
      drawing = null
      try {
        ended?.end()
      } catch {
        /* telemetry never stops the tool */
      }
    }
    // The last press, to count presses in quick succession (`presses`): Chromium gives a pointer
    // event no click count, and none carries one for a press that becomes a drag.
    let last: CountedPress | null = null
    const rebased = (point: Point2) => latest.current.rebase?.(point) ?? point
    const rawStackOf = (event: PointerEvent, bounds: DOMRect): Point2 => {
      const { camera, viewport } = latest.current
      return screenToStack(camera, viewport, {
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top,
      })
    }
    const stackOf = (event: PointerEvent, bounds: DOMRect): Point2 =>
      rebased(rawStackOf(event, bounds))
    const sample = (event: PointerEvent): PdfToolPointer => {
      const { camera, viewport } = latest.current
      const bounds = element.getBoundingClientRect()
      const raw = rawStackOf(event, bounds)
      const stack = rebased(raw)
      return {
        stack,
        mmPerPixel: 1 / cssPxPerMm(camera.zoom),
        visible: visibleStack(camera, viewport, { x: stack.x - raw.x, y: stack.y - raw.y }),
        ...(event.shiftKey ? { shift: true } : {}),
        ...(event.altKey ? { alt: true } : {}),
        ...(event.metaKey || event.ctrlKey ? { mod: true } : {}),
      }
    }
    const send = (event: PdfToolEvent) => latest.current.send(event)
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return
      // ⌘/Ctrl: the view's (zoom, pan) unless the tool takes node clicks now.
      const mod = event.ctrlKey || event.metaKey
      if (mod && !latest.current.modClicks?.()) return
      // Space is held: the press is the view's pan.
      if (element.dataset.spacePan === 'true') return
      event.stopPropagation()
      const screen = clientPoint(event)
      const count = pressCount(last, event.timeStamp, screen)
      last = { time: event.timeStamp, screen, count }
      press = { id: event.pointerId, type: event.pointerType, screen, dragging: false, count, mod }
      endDrawing()
      try {
        drawing = interaction('gesture.draw')
      } catch {
        drawing = null
      }
      element.setPointerCapture?.(event.pointerId)
    }
    const move = (event: PointerEvent) => {
      if (!press || press.id !== event.pointerId) {
        if (event.buttons === 0) send({ type: 'move', pointer: sample(event) })
        return
      }
      event.stopPropagation()
      // A ⌘/Ctrl press is a click only: it never drags.
      if (press.mod) return
      if (!press.dragging) {
        if (
          !beyondDragThreshold(
            press.screen,
            clientPoint(event),
            { px: DRAG_START_PX.item, touch: true },
            press.type,
          )
        )
          return void send({ type: 'move', pointer: sample(event) })
        press.dragging = true
        const bounds = element.getBoundingClientRect()
        const { camera, viewport } = latest.current
        send({
          type: 'drag-start',
          ...(press.count > 1 ? { presses: press.count } : {}),
          pointer: {
            ...sample(event),
            ...pointerTypeOf(press.type),
            stack: rebased(
              screenToStack(camera, viewport, {
                x: press.screen.x - bounds.left,
                y: press.screen.y - bounds.top,
              }),
            ),
          },
        })
      }
      send({ type: 'drag', pointer: { ...sample(event), ...dragExtras(press.type, event) } })
    }
    // A drag's pointer type (PS10) and, for a tool that asks, its coalesced samples (PS8): all
    // but the last, which is the event's own point.
    const dragExtras = (type: string, event: PointerEvent): Partial<PdfToolPointer> => {
      const extras: Partial<PdfToolPointer> = pointerTypeOf(type)
      if (!latest.current.wantsTrail?.()) return extras
      const coalesced = event.getCoalescedEvents?.() ?? []
      if (coalesced.length < 2) return extras
      const bounds = element.getBoundingClientRect()
      return { ...extras, trail: coalesced.slice(0, -1).map((each) => stackOf(each, bounds)) }
    }
    const up = (event: PointerEvent) => {
      if (!press || press.id !== event.pointerId) return
      event.stopPropagation()
      const was = press
      press = null
      if (element.hasPointerCapture?.(event.pointerId))
        element.releasePointerCapture(event.pointerId)
      try {
        if (was.dragging)
          send({ type: 'drag-end', pointer: { ...sample(event), ...pointerTypeOf(was.type) } })
        else
          for (const sent of clickEvents(
            { ...sample(event), ...pointerTypeOf(was.type) },
            event.detail,
            was.count,
          ))
            send(sent)
      } finally {
        endDrawing()
      }
    }
    const cancel = (event: PointerEvent) => {
      if (press?.id !== event.pointerId) return
      press = null
      endDrawing()
    }
    // Leaving the view with no press: the run's hover goes (a sketch session's hovered line).
    const leave = (event: PointerEvent) => {
      if (!press && event.buttons === 0)
        send({ type: 'move', pointer: { ...sample(event), left: true } })
    }
    // On the document in capture, ahead of the view's own right-click pick and menu.
    const context = (event: MouseEvent) => {
      if (event.target !== element || !latest.current.takesContext?.()) return
      event.preventDefault()
      event.stopPropagation()
      // On a Mac a Ctrl-click is this gesture: its press is no click of the tool's.
      press = null
      endDrawing()
      send({ type: 'typed', input: { field: PDF_CONTEXT_FIELD, value: true } })
    }
    const page = element.ownerDocument
    page.addEventListener('contextmenu', context, { capture: true })
    element.addEventListener('pointerleave', leave)
    element.addEventListener('pointerdown', down, { capture: true })
    element.addEventListener('pointermove', move, { capture: true })
    element.addEventListener('pointerup', up, { capture: true })
    element.addEventListener('pointercancel', cancel, { capture: true })
    return () => {
      page.removeEventListener('contextmenu', context, { capture: true })
      element.removeEventListener('pointerdown', down, { capture: true })
      element.removeEventListener('pointermove', move, { capture: true })
      element.removeEventListener('pointerup', up, { capture: true })
      element.removeEventListener('pointercancel', cancel, { capture: true })
      element.removeEventListener('pointerleave', leave)
      endDrawing()
    }
  }, [element, enabled])
}

// ── Keys ─────────────────────────────────────────────────────────────────────────────────────

const typingTarget = (target: EventTarget | null) =>
  isElement(target) &&
  !!target.closest(
    'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]',
  )

/**
 * A plain Enter stays with the control it was pressed on, inside an element marked
 * `data-tool-keeps-enter` (the Inspector's rows during Edit sketch, risk 2): a button there opens
 * or toggles rather than finishing the session.
 */
export const toolKeepsEnter = (target: EventTarget | null): boolean =>
  isElement(target) && !!target.closest('[data-tool-keeps-enter]')

/**
 * The event a key without ⌘/Ctrl or Alt sends the running tool, or null: the key is not the tool's
 * and falls through. Enter and Escape always; Backspace and Delete only while the run takes a step
 * back (`stepsBack`: the tool's `steps(state).back`).
 */
export function toolKeyEvent(key: string, stepsBack: boolean): PdfToolEvent | null {
  if (key === 'Enter') return { type: 'enter' }
  if (key === 'Escape') return { type: 'escape' }
  if ((key === 'Backspace' || key === 'Delete') && stepsBack) return { type: 'step-back' }
  return null
}

/**
 * The key a press sends the running tool under `PDF_KEY_FIELD` (`PdfHostedTool.keys`), in lower
 * case, or null: not claimed. Only a single character among `claimed`, without ⌘/Ctrl, Alt or
 * Shift, and not while an input method composes.
 */
export function toolClaimedKey(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'> & {
    isComposing?: boolean
  },
  claimed: readonly string[],
): string | null {
  if (!claimed.length || event.key.length !== 1) return null
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing)
    return null
  const key = event.key.toLowerCase()
  return claimed.includes(key) ? key : null
}

/**
 * Enter and Escape to the running tool (the sketch gate: not from a field, dialog or menu), ahead
 * of the app's own handlers; Backspace and Delete as `step-back` while `stepsBack`, and otherwise
 * left to the app (Delete of the selection). `P2-m` may route keys itself instead.
 */
export function usePdfToolKeys(
  send: (event: PdfToolEvent) => void,
  enabled: boolean,
  /** ⌘/Ctrl Enter goes to the tool as its Finish (`PDF_FINISH_FIELD`): a sketch session runs. */
  finish = false,
  /** The run removes its last point now (`PdfToolHost.steps.back`). */
  stepsBack = false,
  /**
   * The plain keys the tool claims, read at the press (`PdfToolHost.keys`), and what a claimed
   * key also does (the app drops a chord letter typed before it); absent: none.
   */
  claims?: { keys(): readonly string[]; claimed?(): void },
): void {
  const latest = useRef(send)
  latest.current = send
  const claimsRef = useRef(claims)
  claimsRef.current = claims
  const finishes = useRef(finish)
  finishes.current = finish
  const backs = useRef(stepsBack)
  backs.current = stepsBack
  // A hidden PDF app (kept mounted by the router) takes no key.
  const shown = useAppShown()
  useEffect(() => {
    if (!enabled || !shown) return
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey) return
      if (typingTarget(event.target)) return
      // ⌘/Ctrl Enter: the session's Finish (a sketch session; other tools ignore it).
      if (
        finishes.current &&
        (event.ctrlKey || event.metaKey) &&
        event.key === 'Enter' &&
        !event.shiftKey
      ) {
        latest.current({ type: 'typed', input: { field: PDF_FINISH_FIELD, value: true } })
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (event.ctrlKey || event.metaKey) return
      // A key the tool claims (`PdfHostedTool.keys`): stopped here in the capture phase on the
      // window, so the app's letters and chords (bubbling on the window) never see it.
      const claim = claimsRef.current
      const key = claim ? toolClaimedKey(event, claim.keys()) : null
      if (key !== null) {
        event.preventDefault()
        event.stopPropagation()
        claim?.claimed?.()
        if (!event.repeat)
          latest.current({ type: 'typed', input: { field: PDF_KEY_FIELD, value: key } })
        return
      }
      if (event.key === 'Enter' && toolKeepsEnter(event.target)) return
      const sent = toolKeyEvent(event.key, backs.current)
      if (!sent) return
      latest.current(sent)
      event.preventDefault()
      event.stopPropagation()
    }
    return listenAppWindows('window', 'keydown', keyDown, { capture: true })
  }, [enabled, shown])
}
