/**
 * The running Edit sketch on a clip of a board tab: `start(clipId)` opens the PDF's region sketch
 * session (`region-sketch.ts`) on the clip's outline and masks (`clipOutlineOf`); the canvas
 * reaches it through `bridge` (`ClipSketchBridge`, the board tool `clip-sketch`), the pane draws
 * `statusRow` in the amber action bar (`ToolStatusBar` with `emit` and `run`). Finish applies the
 * outline with `applyClipOutline` (one undo step; the drawing stays put, DB24); a refusal keeps the
 * session with its reasons. Cancel and Escape (with nothing pending in the session) leave the clip
 * as it was.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import type { BoardClip } from '../../../board/model'
import type { PdfDisplayUnits } from '../../app/format'
import { pdfSketchMoveSlots } from '../../measure/sketch/sketch-grip-move'
import { pdfSketchTakesSpace } from '../../measure/sketch/sketch-session'
import { measurementDrawer } from '../../markups/render/measurements'
import {
  beginRegionSketch,
  type RegionSketchState,
  reduceRegionSketch,
  regionSketchPreview,
  regionSketchStatusRow,
} from '../../measure/sketch/region-sketch'
import type { PdfSelectionStore } from '../../interaction/selection'
import type { PdfToolEvent, PdfToolStatusRow } from '../../tools/common'
import { PDF_FINISH_FIELD } from '../../tools/common'
import type { ToolBarCommand } from '../../../shell/ui/tool-status-bar'
import type { BoardStore } from '../board-store'
import type { ClipSketchBridge } from '../canvas/tools/clip-sketch-tool'
import {
  applyClipOutline,
  type BoardMask,
  type ClipOutline,
  clipOutlineOf,
  clipOutlineReasons,
} from '../clip-outline'
import type { ClipSnapSource } from '../strip-snap'
import {
  CLIP_SKETCH_LOADING,
  CLIP_SKETCH_LOCKED,
  CLIP_SKETCH_MISSING,
  CLIP_SKETCH_NO_PAGE,
  clipSketchContext,
  clipSketchPageToBoard,
  clipSketchPointer,
  clipSketchScreenRight,
} from './clip-sketch-session'

export interface ClipSketchInput {
  store: BoardStore
  selection: PdfSelectionStore
  snapSource: ClipSnapSource
  rotationOf(documentId: string, pageId: string): number
  paperUnits?: PdfDisplayUnits
}

interface Running {
  clipId: string
  state: RegionSketchState
  error: string | null
}

export interface ClipSketch {
  /** The session for the canvas; null when none runs. */
  bridge: ClipSketchBridge | null
  /** The amber bar of the session; null when none runs. */
  statusRow: PdfToolStatusRow | null
  /** A bar field's value. */
  emit(field: string | null, value: unknown): void
  /** A bar button (Cancel, Finish). */
  run(command: ToolBarCommand): void
  /** Starts the session on `clipId`; the refusal when it does not open. */
  start(clipId: string): string | null
  /** Ends the session without a change. */
  cancel(): void
}

const clipOf = (store: BoardStore, clipId: string): BoardClip | undefined =>
  store.document.items.find((item): item is BoardClip => item.kind === 'clip' && item.id === clipId)

const MOVE_SLOTS = pdfSketchMoveSlots((state: RegionSketchState) => state.sketch)

export function useClipSketch(input: ClipSketchInput): ClipSketch {
  const latest = useRef(input)
  latest.current = input
  const [running, setRunning] = useState<Running | null>(null)
  const live = useRef<Running | null>(null)
  const set = useCallback((next: Running | null) => {
    live.current = next
    setRunning(next)
  }, [])
  const ids = useRef(0)
  const newId = useCallback(() => `cs${++ids.current}`, [])

  /** The session's context on the clip's page now; null when the clip or its page is gone. */
  const contextOf = useCallback(
    (clipId: string) => {
      const clip = clipOf(latest.current.store, clipId)
      if (!clip) return null
      const read = latest.current.snapSource(clip.source.documentId)
      if (!read) return null
      const context = clipSketchContext(read.document, clip.source.pageId, read.content, newId)
      if (!context) return null
      const toBoard = clipSketchPageToBoard(
        clip,
        latest.current.rotationOf(clip.source.documentId, clip.source.pageId),
      )
      return { clip, context: { ...context, screenRight: clipSketchScreenRight(toBoard) } }
    },
    [newId],
  )

  const start = useCallback(
    (clipId: string): string | null => {
      const clip = clipOf(latest.current.store, clipId)
      if (!clip) return CLIP_SKETCH_MISSING
      if (clip.locked) return CLIP_SKETCH_LOCKED
      const read = latest.current.snapSource(clip.source.documentId)
      if (!read) return CLIP_SKETCH_LOADING
      if (!clipSketchContext(read.document, clip.source.pageId, undefined, newId))
        return CLIP_SKETCH_NO_PAGE
      const outline = clipOutlineOf(clip)
      const state = beginRegionSketch({
        pageId: clip.source.pageId,
        outline: { loops: outline.loops, masks: outline.masks },
        reasons: (next) => clipOutlineReasons(next as ClipOutline),
        newId,
      })
      // The board's selection would take Delete and the grips; the session has its own.
      latest.current.selection.clear()
      set({ clipId, state, error: null })
      return null
    },
    [newId, set],
  )

  const cancel = useCallback(() => set(null), [set])

  const send = useCallback(
    (event: PdfToolEvent) => {
      const current = live.current
      if (!current) return
      const found = contextOf(current.clipId)
      if (!found) return set(null)
      const step = reduceRegionSketch(current.state, event, found.context)
      if (step.done) return set(null)
      if (step.finished) {
        const result = applyClipOutline(
          latest.current.store,
          current.clipId,
          { loops: step.finished.loops, masks: step.finished.masks as BoardMask[] },
          {
            pageRotationCw: latest.current.rotationOf(
              found.clip.source.documentId,
              found.clip.source.pageId,
            ),
          },
        )
        if (result.ok) return set(null)
        return set({ ...current, state: step.state, error: result.reasons.join(' ') })
      }
      if (step.state === current.state && (step.error ?? null) === current.error) return
      set({ ...current, state: step.state, error: step.error ?? null })
    },
    [contextOf, set],
  )

  const escape = useCallback(() => {
    const current = live.current
    if (!current) return
    const machine = current.state.sketch.machine
    // Nothing pending in the session: Escape is Cancel (the clip stays as it was).
    if (
      !machine.toolState &&
      !machine.grip.drag &&
      !machine.grip.selection.length &&
      !current.state.sketch.marquee
    )
      return set(null)
    send({ type: 'escape' })
  }, [send, set])

  const finish = useCallback(
    () => send({ type: 'typed', input: { field: PDF_FINISH_FIELD, value: true } }),
    [send],
  )

  const bridge = useMemo<ClipSketchBridge | null>(() => {
    if (!running) return null
    const found = contextOf(running.clipId)
    if (!found) return null
    const { clip, context } = found
    const toBoard = clipSketchPageToBoard(
      clip,
      latest.current.rotationOf(clip.source.documentId, clip.source.pageId),
    )
    const preview = regionSketchPreview(running.state, context)
    return {
      clipId: running.clipId,
      pointer: (pointer, mmPerPixel) =>
        clipSketchPointer(toBoard, context.stack, pointer.board, mmPerPixel, {
          shift: pointer.shiftKey,
          alt: pointer.altKey,
        }),
      send,
      preview: () => preview,
      pageToBoard: () => toBoard,
      drawer: () => measurementDrawer(context.document),
      takesSpace: () => pdfSketchTakesSpace(running.state.sketch),
      keys: () => MOVE_SLOTS.keys(running.state),
      escape,
      finish,
    }
  }, [running, contextOf, send, escape, finish])

  const statusRow = useMemo(() => {
    if (!running) return null
    const found = contextOf(running.clipId)
    if (!found) return null
    return regionSketchStatusRow(
      running.state,
      found.context.document,
      latest.current.paperUnits,
      running.error,
    )
  }, [running, contextOf])

  const emit = useCallback(
    (field: string | null, value: unknown) => {
      if (field)
        send({ type: 'typed', input: { field, value: value as string | number | boolean | null } })
    },
    [send],
  )

  const run = useCallback(
    (command: ToolBarCommand) => {
      if (command.run === 'finish') return finish()
      if (command.run === 'enter') return send({ type: 'enter' })
      if (command.run === 'step-back') return send({ type: 'step-back' })
      if (command.run === 'drop-draft') return send({ type: 'drop-draft' })
      cancel()
    },
    [finish, send, cancel],
  )

  return { bridge, statusRow, emit, run, start, cancel }
}

/**
 * The one-line registration with `DB-8`'s commands (`useBoardCommands(...).clipSketch.register`):
 * `useEffect(() => registerClipSketchHandler({ register }, { start }), [register, start])`, where
 * `register` is stable; the refusal goes back so the commands can show it.
 */
export function registerClipSketchHandler(
  commands: { register(handler: { start(clipId: string): string | null }): () => void },
  sketch: Pick<ClipSketch, 'start'>,
): () => void {
  return commands.register({ start: (clipId) => sketch.start(clipId) })
}
