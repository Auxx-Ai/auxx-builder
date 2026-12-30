/**
 * Tab cycling and acquired tracking points for the running drawing tool, around the tool host's
 * `send`: the tools snap inside their own reducers, so the host steers them through the pointer it
 * sends.
 *
 * - **Snap settings:** every pointer carries the user's settings with the held modifiers (Shift
 *   inverts orthogonal, Alt suspends), as before.
 * - **Tab cycling:** Tab collects the snaps under the resting cursor (`pdfSnapCandidates` with the
 *   tool's snap role, the demoted ones after the offered, R5) and steps through them
 *   (`advanceCandidateCycle`). A choice other than the first is given to the tool as a pointer
 *   standing exactly on the chosen point with only that point's snap kind on (`cycledToolPointer`),
 *   so the tool's own snap lands on it. Leaving the stability radius or a click ends the choice.
 *   Not during a pointer drag. A tool that takes Tab now (`PdfHostedTool.tab`, a chain measure's
 *   Detect helper line) gets it first, as typed input under `PDF_TAB_FIELD`; Shift+Tab stays the
 *   snaps' unless the tool takes it too (`PdfHostedTool.shiftTab`, a sketch session's Show issue),
 *   with the value -1.
 * - **The ⌘/Ctrl key:** a tool that asks (`PdfHostedTool.modKey`, a Detect preview) is told when it
 *   is pressed and released, under `PDF_MOD_KEY_FIELD`. The key is not stopped or prevented, so ⌘
 *   shortcuts work. A release the window never hears (it lost focus) is covered by its blur, and by
 *   the tool reading `mod` off every pointer sample.
 * - **Acquired points:** a tracker (`createAcquisitionTracker`) observes the snapped cursor of each
 *   preview; the acquired points go to the tool with every pointer (`PdfToolPointer.acquired`) and
 *   are drawn by the overlay. When the dwell timer acquires or releases a point, the last pointer
 *   move is sent again. A placed point or a finished object drops them, and so does Escape, which
 *   goes no further then (`PDF_SNAP_ACQUIRE`). A tool's cursor is identified by its place on the
 *   page; a crossing of tracking lines is never acquired.
 */
import { isElement } from '../../../app-windows/dom-guards'
import { listenAppWindows } from '../../../app-windows/listen'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PDF_SNAP_ACQUIRE } from '../../../config/pdf-policy'
import type { AcquiredPoint } from '../../../editor/snap/acquisition'
import {
  type AcquisitionTracker,
  createAcquisitionTracker,
} from '../../../editor/snap/acquisition-tracker'
import {
  beyondCursorStability,
  type CandidateCycle,
  EMPTY_CANDIDATE_CYCLE,
} from '../../../editor/snap/cycling'
import {
  acquiringOn,
  SNAP_KINDS,
  type SnapGlyph,
  type SnapKinds,
  type SnapSettings,
} from '../../../editor/snap/settings'
import { ACQUIRED_CROSSING_KEY_PREFIX } from '../../../editor/snap/inference'
import type { Point2 } from '../../../geometry/vec2'
import {
  type PdfSnapCandidate,
  pdfSnapCandidates,
  pdfSnapCycleChoice,
  pdfSnapTargets,
  stepPdfSnapCycle,
} from '../../snap/provider'
import { pdfGestureSnapSettings } from '../../snap/settings'
import { pageToStack, stackToPageMm } from '../../view/page-layout'
import {
  PDF_MOD_KEY_FIELD,
  PDF_TAB_FIELD,
  pageUnderPoint,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
  type PdfToolPreview,
} from '../common'
import type { PdfToolHost } from './use-pdf-tool-host'
import { useAppShown } from '../../../shell/app-visibility'

/** The settings with only the snap kind of `glyph` on: a pointer on that point snaps to it. */
export function cycledSnapSettings(settings: SnapSettings, glyph: SnapGlyph): SnapSettings {
  const kinds = Object.fromEntries(SNAP_KINDS.map((kind) => [kind, kind === glyph])) as SnapKinds
  return { ...settings, master: true, kinds }
}

/**
 * The pointer that makes a tool snap to the Tab choice `candidate` on the page at `slot`; a
 * demoted choice (R5) snaps through every target (`unfiltered`), so the chosen point is placed.
 */
export function cycledToolPointer(
  pointer: PdfToolPointer,
  candidate: Pick<PdfSnapCandidate, 'point' | 'glyph' | 'demoted'>,
  slot: Parameters<typeof pageToStack>[0],
  settings: SnapSettings,
): PdfToolPointer {
  return {
    ...pointer,
    stack: pageToStack(slot, candidate.point),
    snap: cycledSnapSettings(settings, candidate.glyph),
    ...(candidate.demoted ? { unfiltered: true } : {}),
  }
}

/** Positions on a page closer than this are one acquired point, mm. */
const SAME_PLACE_MM = 1e-4

/** The key of a snapped cursor a tool reports without one: its place on its page. */
export const toolCursorKey = (pageId: string, point: Point2): string =>
  `pdf-cursor:${pageId}:${Math.round(point.x / SAME_PLACE_MM)},${Math.round(point.y / SAME_PLACE_MM)}`

/**
 * The snapped cursor of a preview (its `cursor` marker with a glyph), or null. A crossing of tracking
 * lines counts as none: it comes from the crosses already held, and the place key the tracker gets
 * would hide that from `acquireCandidate`.
 */
export function previewSnappedCursor(
  preview: PdfToolPreview | null,
): { pageId: string; point: Point2; glyph: SnapGlyph } | null {
  const marker = preview?.markers.find((m) => m.role === 'cursor' && m.glyph)
  return preview && marker?.glyph && !marker.targetKey?.startsWith(ACQUIRED_CROSSING_KEY_PREFIX)
    ? { pageId: preview.pageId, point: marker.at, glyph: marker.glyph }
    : null
}

/** Whether an event places a point or finishes the object: the crosses have done their work. */
export const endsAcquiredPoints = (event: PdfToolEvent): boolean =>
  event.type === 'click' ||
  event.type === 'drag-end' ||
  event.type === 'double-click' ||
  event.type === 'enter'

/** Keys go to the element's own use there: a field, a dialog or a menu. */
const inKeyField = (target: EventTarget | null): boolean =>
  isElement(target) &&
  !!target.closest(
    'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]',
  )

/**
 * What a key event says of ⌘/Ctrl (DF39): true pressed (not from a field), false released with
 * neither left down (from anywhere: a press may have come before the focus moved); null nothing.
 */
export function pdfModKeyChange(
  type: 'keydown' | 'keyup',
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey'>,
  fromField: boolean,
): boolean | null {
  if (event.key !== 'Meta' && event.key !== 'Control') return null
  if (type === 'keydown') return fromField ? null : true
  return event.metaKey || event.ctrlKey ? null : false
}

const NO_ACQUIRED: readonly AcquiredPoint[] = Object.freeze([])

export interface PdfToolSnapAssistOptions {
  host: PdfToolHost
  /** The running tool's context; null: no document. */
  context: PdfToolContext | null
  /** The snap toolbar's settings. */
  settings: SnapSettings
  /** The pane with the tool has the keyboard (Tab and Escape act here). */
  active: boolean
}

/** `host` with a `send` that adds the snap settings, the Tab choice and the acquired points. */
export function usePdfToolSnapAssist(options: PdfToolSnapAssistOptions): PdfToolHost {
  const { host } = options
  const latest = useRef(options)
  latest.current = options
  const [acquired, setAcquired] = useState<readonly AcquiredPoint[]>(NO_ACQUIRED)
  const tracker = useRef<AcquisitionTracker | null>(null)
  tracker.current ??= createAcquisitionTracker(setAcquired, undefined, PDF_SNAP_ACQUIRE)
  const held = useRef(acquired)
  held.current = acquired
  /** The page the acquired points are on. */
  const acquiredPage = useRef<string | null>(null)
  const last = useRef<{ pointer: PdfToolPointer; type: PdfToolEvent['type'] } | null>(null)
  const dragging = useRef(false)
  const cycle = useRef<CandidateCycle<PdfSnapCandidate>>(EMPTY_CANDIDATE_CYCLE)
  const running = !!host.toolId

  /** The page under a pointer with the cursor in its mm and in CSS pixels. */
  const located = useCallback((pointer: PdfToolPointer) => {
    const context = latest.current.context
    const page = context ? pageUnderPoint(context.stack, pointer.stack) : null
    if (!context || !page) return null
    return {
      context,
      page,
      point: stackToPageMm(page.slot, pointer.stack),
      position: {
        x: pointer.stack.x / pointer.mmPerPixel,
        y: pointer.stack.y / pointer.mmPerPixel,
      },
    }
  }, [])

  const sendPointer = useCallback(
    (event: Extract<PdfToolEvent, { pointer: PdfToolPointer }>, step = 0) => {
      const { settings } = latest.current
      const raw = event.pointer
      const role = latest.current.host.snapRole?.() ?? 'markup'
      let pointer: PdfToolPointer = {
        ...raw,
        snap: pdfGestureSnapSettings(settings, { shift: raw.shift, alt: raw.alt }),
        // The stored settings beside Shift's (the pen's straight segments, PS17).
        ...(raw.shift ? { userSnap: settings } : {}),
        ...(held.current.length ? { acquired: held.current } : {}),
        ...(role !== 'markup' ? { role } : {}),
      }
      const cyclable = (event.type === 'move' || event.type === 'click') && !raw.alt
      const at = cyclable ? located(raw) : null
      if (!at) cycle.current = EMPTY_CANDIDATE_CYCLE
      else {
        if (beyondCursorStability(cycle.current.anchor, at.position))
          cycle.current = EMPTY_CANDIDATE_CYCLE
        if (step) {
          const collect = () =>
            pdfSnapCandidates(
              {
                document: at.context.document,
                pageId: at.page.pageId,
                point: at.point,
                mmPerPixel: raw.mmPerPixel,
                hiddenLayerIds: at.context.hiddenLayerIds,
                ...(at.context.snapContent ? { content: at.context.snapContent } : {}),
                ...(role !== 'markup' ? { role } : {}),
              },
              // R5: after the offered snaps, the ones snap relevance leaves out.
              { settings, demoted: true },
            )
          cycle.current = stepPdfSnapCycle(cycle.current, at.position, step, collect)
        }
        const chosen = pdfSnapCycleChoice(cycle.current)
        if (chosen) pointer = cycledToolPointer(pointer, chosen, at.page.slot, settings)
      }
      latest.current.host.send({ ...event, pointer } as PdfToolEvent)
      // A click takes the choice.
      if (event.type === 'click') cycle.current = EMPTY_CANDIDATE_CYCLE
    },
    [located],
  )

  const send = useCallback(
    (event: PdfToolEvent) => {
      if (event.type === 'escape' && tracker.current?.state.acquired.length) {
        // Escape first drops the acquired tracking points, as in the builder.
        tracker.current.release()
        return
      }
      if (!('pointer' in event)) {
        latest.current.host.send(event)
        if (endsAcquiredPoints(event)) tracker.current?.release()
        return
      }
      if (event.type === 'drag-start') dragging.current = true
      if (event.type === 'drag-end') dragging.current = false
      last.current = { pointer: event.pointer, type: event.type }
      const { stack, mmPerPixel } = event.pointer
      tracker.current?.pointer({ x: stack.x / mmPerPixel, y: stack.y / mmPerPixel }, mmPerPixel)
      sendPointer(event)
      // After the tool took the point with them.
      if (endsAcquiredPoints(event)) tracker.current?.release()
    },
    [sendPointer],
  )

  /** The last pointer move again (a Tab step, a point acquired): not during a drag. */
  const resend = useCallback(
    (step: number) => {
      const was = last.current
      if (!was || dragging.current || (was.type !== 'move' && was.type !== 'click')) return false
      sendPointer({ type: 'move', pointer: was.pointer }, step)
      return true
    },
    [sendPointer],
  )

  // Tab and Shift+Tab step through the snaps under the cursor while a tool runs. A hidden PDF app
  // (kept mounted by the router) takes no key.
  const shown = useAppShown()
  useEffect(() => {
    if (!running || !options.active || !shown) return
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented) return
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const target = event.target
      if (inKeyField(target)) return
      const step = event.shiftKey ? -1 : 1
      const host = latest.current.host
      if (host.tabs?.(step < 0)) {
        host.send({ type: 'typed', input: { field: PDF_TAB_FIELD, value: step } })
        // The tool's Tab alone: not the typing badges' as well (`MeasurementBadgeInputs` listens
        // on the window too).
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      if (!resend(step)) {
        // From the canvas (focused by the click that placed a point), Tab is the tool's even with
        // nothing to step through: the browser does not move focus off the drawing.
        if (isElement(target) && target.closest('[data-pdf-page-view]')) event.preventDefault()
        return
      }
      event.preventDefault()
      event.stopPropagation()
    }
    return listenAppWindows('window', 'keydown', key, { capture: true })
  }, [running, options.active, resend, shown])

  // DF39: the tool that asks hears the ⌘/Ctrl key; losing the pane or the window is a release.
  useEffect(() => {
    if (!running || !options.active || !shown) return
    const tell = (on: boolean) => {
      const host = latest.current.host
      if (!host.modKeys?.()) return
      // The last pointer sent again (a Tab step, a point acquired) says the key as it is now.
      const was = last.current
      if (was) {
        const { mod: _was, ...pointer } = was.pointer
        last.current = { ...was, pointer: on ? { ...pointer, mod: true } : pointer }
      }
      host.send({ type: 'typed', input: { field: PDF_MOD_KEY_FIELD, value: on } })
    }
    const heard = (type: 'keydown' | 'keyup') => (event: KeyboardEvent) => {
      const change = pdfModKeyChange(type, event, inKeyField(event.target))
      if (change !== null) tell(change)
    }
    const stops = [
      listenAppWindows('window', 'keydown', heard('keydown'), { capture: true }),
      listenAppWindows('window', 'keyup', heard('keyup'), { capture: true }),
      // Not in capture: an element's blur passes through the window on its way down.
      listenAppWindows('window', 'blur', () => tell(false)),
    ]
    return () => {
      for (const stop of stops) stop()
      tell(false)
    }
  }, [running, options.active, shown])

  // The tracker observes the snapped cursor of each preview.
  const preview = host.preview
  useEffect(() => {
    const t = tracker.current
    if (!t) return
    const { context, settings } = latest.current
    const cursor = previewSnappedCursor(preview)
    if (preview && acquiredPage.current !== null && acquiredPage.current !== preview.pageId)
      t.clear()
    if (preview) acquiredPage.current = preview.pageId
    if (!cursor || !context || dragging.current || !acquiringOn('sketch', settings))
      return t.observe(null)
    // An endpoint carries the extension of the one segment it ends (Extension snap).
    const targets =
      cursor.glyph === 'endpoint'
        ? pdfSnapTargets({
            document: context.document,
            pageId: cursor.pageId,
            point: cursor.point,
            mmPerPixel: last.current?.pointer.mmPerPixel ?? 0,
            hiddenLayerIds: context.hiddenLayerIds,
            ...(context.snapContent ? { content: context.snapContent } : {}),
            role: latest.current.host.snapRole?.() ?? 'markup',
          }).targets
        : null
    t.observe(
      {
        point: cursor.point,
        glyph: cursor.glyph,
        targetKey: toolCursorKey(cursor.pageId, cursor.point),
      },
      targets,
    )
  }, [preview])

  // A point acquired or released by the dwell timer: the tool snaps again from the resting cursor.
  useEffect(() => {
    resend(0)
  }, [acquired, resend])

  // Another tool, or none: nothing is held.
  useEffect(() => {
    tracker.current?.clear()
    cycle.current = EMPTY_CANDIDATE_CYCLE
    last.current = null
    dragging.current = false
    acquiredPage.current = null
  }, [host.toolId])
  useEffect(() => () => tracker.current?.dispose(), [])

  return useMemo(
    () => ({
      ...host,
      send,
      acquired:
        acquired.length && acquiredPage.current
          ? { pageId: acquiredPage.current, points: acquired.map((point) => point.point) }
          : null,
    }),
    [host, send, acquired],
  )
}
