/**
 * The location badges of a guide line, HTML over a pane's canvas: while a guide line is dragged
 * (out of a ruler or along its normal) and while one guide line is selected, its distance from the
 * page's ruler origin beside the ruler it is read on, and dimension-like distances to its
 * neighbouring parallel guide lines, all in the rulers' units (`formatRulerDistance`). On a
 * selected guide line the badges are fields, as the builder's dimension-driven move: a value typed
 * and Enter places the line there (one undo step); Escape leaves the field. Positions follow the
 * live camera.
 *
 * Each badge sits on a dimension line (`./dimensions.ts`) between the guide line and what it
 * measures, drawn near the cursor along the line and kept on the page and in the pane. They follow
 * the cursor only while the line is dragged or moved; on a selected line they stay where the cursor
 * was when it was selected (otherwise they would run away from the pointer reaching for a field). While Move,
 * Copy or Array runs on guide lines alone, one dimension from where the move started to where it
 * goes holds the distance, an editable badge: a value typed and Enter places it (as the action
 * bar's Distance; the destination is held to the lines' normal, `guideLineMoveNormal`).
 */
import { isHTMLElement } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Point2 } from '../../geometry/vec2'
import type { PdfDisplayUnits } from '../app/format'
import { setGuideLinePositionMutation } from '../commands/guide-lines'
import { guideLineMoveNormal } from '../edit/modify-session'
import {
  pdfMarkupModifyKey,
  pdfModifyStore,
  setPdfMarkupModifyTyped,
  usePdfModifyState,
} from '../edit/modify-store'
import type { PdfRunCommand } from '../inspector/run-command'
import { type PdfSelectionStore, usePdfSelectionContent } from '../interaction/selection'
import { pdfLengthScale } from '../measure/length-scale'
import type { PdfDocument } from '../model/document'
import {
  guideLineFoot,
  guideLineNormal,
  guideLineSegment,
  guideLinesOf,
  type PdfGuideLine,
} from '../model/guide-line'
import { pageToStack, stackToScreen } from '../view/page-layout'
import { formatRulerDistance, pdfRulerExtents, rulerFrame, rulerScaleAt } from '../view/rulers'
import { usePdfLiveCamera } from '../workspace/camera-store'
import type { PdfPresentation } from '../workspace/contracts'
import {
  guideLineAxis,
  guideLineNeighbours,
  guideLinePositionAtReading,
  guideLinePositionFromNeighbour,
  guideLineReading,
} from './location'
import { type GuideLineDimension, guideLineDimension, guideLineDimensionAcross } from './dimensions'
import type { GuideLineSessionStore } from './session'

const RULER_MARK_OWNER = 'guide-lines'

export interface PdfGuideLineBadgesProps {
  presentation: PdfPresentation
  document: PdfDocument
  selection: PdfSelectionStore
  session: GuideLineSessionStore
  paperUnits: PdfDisplayUnits
  run: PdfRunCommand
  onMessage(message: string | null): void
  /** Guide lines show (View › Show guide lines). */
  shown: boolean
  /** A selected guide line's badges take typed values (the Select tool, guide lines editable). */
  editable: boolean
}

interface Badge {
  key: 'origin' | 'before' | 'after' | 'move'
  text: string
  /** The dimension the badge sits on (pane px). */
  dimension: GuideLineDimension
  /** Commits a typed value (paper mm); null: the badge only shows. */
  commit: ((paperMm: number) => void) | null
  /** The move's badge: each valid value is held as it is typed (the preview follows). */
  hold?: (paperMm: number | null) => void
}

export function PdfGuideLineBadges(props: PdfGuideLineBadgesProps) {
  const { session, document, presentation } = props
  const state = useSyncExternalStore(session.subscribe, session.get, session.get)
  const { ids } = usePdfSelectionContent(props.selection)
  const camera = usePdfLiveCamera(presentation.id, presentation.camera)
  const modifyStore = pdfModifyStore(presentation.id)
  const modify = usePdfModifyState(modifyStore).session
  const scene = state.scene
  const dragged = state.drag && !state.drag.discard ? state.drag.lines : null
  const lines = guideLinesOf(document)
  // Move, Copy or Array of guide lines alone, at its destination step: the move's dimension.
  const moving =
    modify &&
    (modify.tool === 'move' || modify.tool === 'copy' || modify.tool === 'array') &&
    modify.machine.phase === 'destination' &&
    modify.machine.base &&
    guideLineMoveNormal(modify.machine.members, { document })
      ? modify
      : null
  const movingLine = moving
    ? (lines.find((item) => moving.machine.members?.guideLineIds?.includes(item.id)) ?? null)
    : null
  const selectedLines = props.shown ? lines.filter((line) => ids.includes(line.id)) : []
  const line: PdfGuideLine | null =
    movingLine ??
    (dragged?.length === 1
      ? dragged[0]
      : !dragged && !modify && selectedLines.length === 1 && ids.length === 1
        ? selectedLines[0]
        : null)
  const typing = !dragged && !!line && props.editable && !line.locked
  // The dimensions follow the pointer only while the line is dragged or moved; on a selected line
  // they stay where the pointer was when it was selected, so the pointer can reach the fields.
  const cursor = usePaneCursor(!!dragged || !!moving, line?.id ?? null)
  // The line's mark on its ruler (RG4).
  const markKey = line
    ? `${line.pageId}|${line.direction === 'vertical' ? 'x' : 'y'}|${line.direction === 'vertical' ? line.point.x : line.point.y}`
    : null
  useEffect(() => {
    if (!line || !markKey) {
      pdfRulerExtents.set(presentation.id, RULER_MARK_OWNER, null)
      return
    }
    const at = line.direction === 'vertical' ? line.point.x : line.point.y
    const interval: readonly [number, number] = [at, at]
    pdfRulerExtents.set(presentation.id, RULER_MARK_OWNER, [
      line.direction === 'vertical'
        ? { pageId: line.pageId, x: interval }
        : { pageId: line.pageId, y: interval },
    ])
  }, [presentation.id, markKey])
  useEffect(
    () => () => pdfRulerExtents.set(presentation.id, RULER_MARK_OWNER, null),
    [presentation.id],
  )
  if (!scene || !line) return <span ref={cursor.ref} hidden />
  const slot = scene.stack.byId.get(line.pageId)
  const page = document.pages.find((item) => item.id === line.pageId)
  if (!slot || !page) return <span ref={cursor.ref} hidden />
  const frame = rulerFrame(slot, page)
  const axis = guideLineAxis(frame, line)
  const reading = guideLineReading(frame, line)
  const center = guideLineFoot(line, { x: page.widthMm / 2, y: page.heightMm / 2 })
  const scale = rulerScaleAt(document, page, center, props.paperUnits)
  const toPane = (point: Point2) => stackToScreen(camera, scene.size, pageToStack(slot, point))
  const normal = guideLineNormal(line.direction)
  /** Where a page point lies across the line's axis on the pane (px along `axis`). */
  const paneAlong = (point: Point2) => toPane(point)[axis]
  /** Where a reading lies across the line's axis on the pane. */
  const paneAt = (value: number) => {
    const shifted =
      guideLinePositionAtReading(frame, line, value) -
      guideLinePositionAtReading(frame, line, reading)
    return paneAlong({
      x: line.point.x + normal.x * shifted,
      y: line.point.y + normal.y * shifted,
    })
  }
  // The page along the line on the pane, cut to the pane: where the dimensions may stand.
  const other = axis === 'x' ? 'y' : 'x'
  const segment = guideLineSegment(line, page)
  const paneSize = other === 'x' ? scene.size.width : scene.size.height
  const span: [number, number] = segment
    ? [
        Math.max(0, Math.min(toPane(segment.a)[other], toPane(segment.b)[other])),
        Math.min(paneSize, Math.max(toPane(segment.a)[other], toPane(segment.b)[other])),
      ]
    : [0, paneSize]
  const across = (row: number) =>
    guideLineDimensionAcross(span, cursor.at ? cursor.at[other] : null, row)
  const parse = (text: string) =>
    pdfLengthScale(scale.kind === 'real' ? scale.calibration : null, props.paperUnits).parse(text)
  const badges: Badge[] = []
  if (moving?.machine.base) {
    const base = moving.machine.base
    const to = moving.machine.pointer?.point ?? base
    const typed = moving.machine.typed.lengthMm
    const live = Math.abs((to.x - base.x) * normal.x + (to.y - base.y) * normal.y)
    const host = {
      store: modifyStore,
      selection: props.selection,
      run: props.run,
      context: () => ({ document, ids: props.selection.get().ids }),
    }
    const hold = (paperMm: number | null) =>
      setPdfMarkupModifyTyped(modifyStore, {
        move: { ...moving.machine.typed, lengthMm: paperMm ?? undefined },
      })
    badges.push({
      key: 'move',
      text: formatRulerDistance(typed ?? live, scale),
      dimension: guideLineDimension(axis, paneAlong(base), paneAlong(to), across(-1)),
      hold,
      commit: (paperMm) => {
        hold(Math.abs(paperMm))
        pdfMarkupModifyKey(host, 'enter')
      },
    })
  } else {
    badges.push({
      key: 'origin',
      text: formatRulerDistance(reading, scale),
      dimension: guideLineDimension(axis, paneAt(0), paneAt(reading), across(-1)),
      commit: (paperMm) =>
        props.onMessage(
          props.run(
            setGuideLinePositionMutation(line.id, guideLinePositionAtReading(frame, line, paperMm)),
          ),
        ),
    })
    const neighbours = guideLineNeighbours(frame, line, lines)
    for (const neighbour of [neighbours.before, neighbours.after]) {
      if (!neighbour) continue
      const other = reading + neighbour.side * neighbour.distance
      badges.push({
        key: neighbour.side < 0 ? 'before' : 'after',
        text: formatRulerDistance(neighbour.distance, scale),
        dimension: guideLineDimension(axis, paneAt(other), paneAt(reading), across(1)),
        commit: (paperMm) =>
          props.onMessage(
            props.run(
              setGuideLinePositionMutation(
                line.id,
                guideLinePositionFromNeighbour(
                  frame,
                  line,
                  { side: neighbour.side, reading: other },
                  paperMm,
                ),
              ),
            ),
          ),
      })
    }
  }
  return (
    <div
      ref={cursor.ref}
      className="pointer-events-none absolute inset-0 z-[4] overflow-hidden"
      data-guide-line-badges={line.id}
    >
      <svg
        className="absolute inset-0 h-full w-full text-primary"
        aria-hidden
        data-guide-line-dimensions={badges.length}
      >
        {badges.map((badge) => (
          <DimensionLines key={badge.key} dimension={badge.dimension} />
        ))}
      </svg>
      {badges.map((badge) => (
        <GuideLineBadge
          key={`${line.id}:${badge.key}`}
          badge={badge}
          editable={badge.key === 'move' || (typing && !!badge.commit)}
          onCommit={(text) => {
            const parsed = parse(text)
            if (!parsed.ok) return props.onMessage(parsed.error)
            if (!Number.isFinite(parsed.millimeters)) return
            badge.commit?.(parsed.millimeters)
          }}
          onDraft={
            badge.hold
              ? (text) => {
                  const parsed = text.trim() ? parse(text) : null
                  badge.hold?.(parsed?.ok ? Math.abs(parsed.millimeters) : null)
                }
              : undefined
          }
        />
      ))}
    </div>
  )
}

/** A dimension's lines: the dimension line, the witness lines and the ticks (thin, primary). */
function DimensionLines({ dimension }: { dimension: GuideLineDimension }) {
  const segment = ([a, b]: readonly [Point2, Point2], key: string) => (
    <line key={key} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
  )
  return (
    <g stroke="currentColor" strokeWidth={1} shapeRendering="crispEdges">
      {segment([dimension.start, dimension.end], 'line')}
      {dimension.witnesses.map((witness, i) => segment(witness, `w${i}`))}
      <g strokeWidth={1.5} shapeRendering="auto">
        {dimension.ticks.map((tick, i) => segment(tick, `t${i}`))}
      </g>
    </g>
  )
}

/**
 * The pointer over the pane the badges cover (pane px), in steps of a few px so a pointer move
 * renders only when the dimensions would move; null until the pointer comes over it. With
 * `follow` false it holds still, taking the pointer's place again only when `anchor` changes.
 */
function usePaneCursor(follow: boolean, anchor: string | null) {
  const ref = useRef<HTMLElement | null>(null)
  const [at, setAt] = useState<Point2 | null>(null)
  const live = useRef<Point2 | null>(null)
  const following = useRef(follow)
  following.current = follow
  useEffect(() => {
    const host = ref.current?.parentElement
    if (!host) return
    const step = 6
    const onMove = (event: PointerEvent) => {
      const box = host.getBoundingClientRect()
      const x = Math.round((event.clientX - box.left) / step) * step
      const y = Math.round((event.clientY - box.top) / step) * step
      live.current = { x, y }
      if (following.current) setAt((now) => (now && now.x === x && now.y === y ? now : { x, y }))
    }
    host.addEventListener('pointermove', onMove, { passive: true })
    return () => host.removeEventListener('pointermove', onMove)
  }, [])
  // Another line (or a drag starting): from where the pointer is now.
  useEffect(() => {
    setAt(live.current)
  }, [anchor, follow])
  return {
    at,
    ref: (element: HTMLElement | null) => {
      ref.current = element
    },
  }
}

function GuideLineBadge(props: {
  badge: Badge
  editable: boolean
  onCommit(text: string): void
  /** Every edit of the text (the move's badge holds valid values as they are typed). */
  onDraft?(text: string): void
}) {
  const { badge } = props
  const [draft, setDraft] = useState<string | null>(null)
  const input = useRef<HTMLInputElement | null>(null)
  /** A digit typed anywhere started the text: the focus keeps it (no select-all). */
  const seeded = useRef(false)
  const draftOf = useRef(props.onDraft)
  draftOf.current = props.onDraft
  // The move's badge takes a distance typed anywhere (a digit starts it), as the builder's badges.
  const typedAnywhere = badge.key === 'move' && props.editable
  useEffect(() => {
    if (!typedAnywhere) return
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || !/^[0-9.]$/.test(event.key)) return
      const target = event.target
      if (isHTMLElement(target) && target.closest('input,textarea,select,[contenteditable]')) return
      const element = input.current
      if (!element) return
      event.preventDefault()
      event.stopPropagation()
      seeded.current = true
      setDraft(event.key)
      draftOf.current?.(event.key)
      element.focus()
    }
    return listenAppWindows('window', 'keydown', onKey, true)
  }, [typedAnywhere])
  const className =
    'pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-sm border border-border bg-background/95 px-1 py-px text-[11px] leading-4 tabular-nums text-foreground shadow-sm'
  const style = { left: badge.dimension.label.x, top: badge.dimension.label.y }
  if (!props.editable)
    return (
      <output
        className={`${className} pointer-events-none`}
        style={style}
        data-guide-line-badge={badge.key}
      >
        {badge.text}
      </output>
    )
  return (
    <input
      ref={input}
      className={`${className} w-[9ch] text-center outline-none focus:ring-1 focus:ring-inset focus:ring-primary`}
      style={style}
      data-guide-line-badge={badge.key}
      aria-label={
        badge.key === 'origin'
          ? 'Guide line position'
          : badge.key === 'move'
            ? 'Move distance'
            : 'Distance to the next guide line'
      }
      value={draft ?? badge.text}
      onFocus={(event) => {
        if (seeded.current) {
          seeded.current = false
          return
        }
        setDraft(badge.text)
        event.currentTarget.select()
      }}
      onChange={(event) => {
        setDraft(event.currentTarget.value)
        props.onDraft?.(event.currentTarget.value)
      }}
      onBlur={() => setDraft(null)}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') {
          event.preventDefault()
          const text = draft ?? badge.text
          setDraft(null)
          event.currentTarget.blur()
          props.onCommit(text)
        } else if (event.key === 'Escape') {
          event.preventDefault()
          setDraft(null)
          event.currentTarget.blur()
        }
      }}
    />
  )
}
