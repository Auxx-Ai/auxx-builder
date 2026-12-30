/**
 * Varying values on the sheet, while one area with a varying field is selected: its edges lit with
 * their depth badges, and points at its corners. A click on a badge, an edge, a point or a corner's
 * grip (no drag: grips and the markup's own drag stay as they are), by a press that began on this
 * area, opens its editor (a click that selected it only selects it): type a value (blank unsets
 * it); Enter or a click elsewhere saves it, and text it cannot read keeps the editor open with why.
 * A click on a neighbouring object picks nothing. A value worked out from the others shows muted.
 * `PdfSelectedAreaBadges` places the badges, the switcher and the arrow's badge, and holds the
 * field and what is open; a badge that doesn't fit is a tick, which takes no press, so a click
 * reaches its line as ever.
 *
 * A field with a slope arrow draws the arrow, a line with a head and its value, only here, while
 * selected (VF14). Its edges and points show the plane's values, muted and read-only; a click on
 * one, or on the arrow's shaft, opens Edit sketch on the arrow's fields (VF41), the one place they
 * are edited.
 *
 * Typed slopes and several targets: an edge's editor also reads a slope, which sets the far end
 * from the edge's real run. Shift on a lit edge, point or badge adds it to the open editor, or
 * opens one, and Shift on an added one takes it off; a value or a picked neighbour then goes on all
 * of them in one step. A press with travel stays the grips' and the drag's, so that press is only
 * claimed at its release: a `pointercancel` then ends it for every listener under it (the markup
 * drag, edge picking, the page interactions, a grip), none of which toggles anything for a
 * cancelled press.
 */
import { type Dispatch, type SetStateAction, useContext, useEffect, useRef } from 'react'
import { isElement, isNode } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { ownerWindow } from '../../app-windows/owner'
import { DRAG_START_PX, TOUCH_POINTER } from '../../config/editor-policy'
import type { Point2 } from '../../geometry/vec2'
import { beyondDragThreshold } from '../../scene/interaction/pointer-drag'
import { GRIP_DRAG } from '../../scene/primitives/annotation-grips'
import { defaultUnitFor, type DisplayPreferences, formatDisplayLength } from '../../units/display'
import { setVaryingValueMutation } from '../commands/varying-fields'
import type { PdfFormScene } from '../forms/form-layer'
import { PdfDrawSlopeArrowContext } from '../inspector/field-rows-view'
import type { PdfRunCommand } from '../inspector/run-command'
import { measurementScale } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import type { PdfMeasurementMarkup } from '../model/markup'
import { cssPxPerMm, pageToStack, stackToScreen } from '../view/page-layout'
import { PdfEdgeBadge, PdfEdgeBadgeEditor, PdfEdgeBadgeTicks } from './edge-badge'
import { pressKeptTarget } from './edge-picking'
import {
  openVaryingTargets,
  type SelectedAreaBadgeLayout,
  VARYING_POINT_PX,
  varyingBadgeKey,
} from './edge-badge-inputs'
import {
  onVaryingArrowShaft,
  type PdfVaryingPressOn,
  type PdfVaryingTarget,
  toggledVaryingKeys,
  VARYING_EDITOR_PLACEHOLDER,
  varyingClickTarget,
  varyingEdgeBadgeTitle,
  varyingEdgeReachPx,
  varyingEntryWrite,
  varyingGripTarget,
  varyingPressReachPx,
  varyingShiftTarget,
  varyingTargetText,
} from './varying-badges'

/** How close a click must be to take a point; how a point and the arrow's head are drawn (px). */
const VARYING_LOOK = Object.freeze({
  pointHitPx: 9,
  pointPx: VARYING_POINT_PX,
  arrowHeadPx: 9,
})

/** What an open editor owns besides itself: the touch bar and sheet, portalled out of it. */
const EDITOR_PARTS = '[data-varying-editor], .touch-value-entry, [data-touch-numeric-entry]'

/** The overlay's own controls, which may stand over an edge or the arrow: a click there is theirs. */
const OVERLAY_CONTROLS = '[data-varying-fields]'

/** What a press landed on, for `varyingShiftTarget`. */
function pressOn(event: Event, canvas: HTMLCanvasElement | null): PdfVaryingPressOn | null {
  const { target } = event
  if (!isElement(target)) return null
  if (target === canvas) return { on: 'canvas' }
  const badge = target.closest('[data-varying-badge]')?.getAttribute('data-varying-badge')
  if (badge !== null && badge !== undefined) return { on: 'badge', key: badge }
  // The row of grips, for a grip's wider touch target beside the grip itself.
  return target.closest('[data-pdf-markup-grips]') ? { on: 'grip' } : null
}

/** Ends a press for every listener under it, and takes the click the browser sends after it. */
function endPress(event: PointerEvent) {
  event.target?.dispatchEvent(
    new PointerEvent('pointercancel', {
      bubbles: true,
      composed: true,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
    }),
  )
  const swallow = (click: MouseEvent) => {
    click.stopPropagation()
    click.preventDefault()
  }
  const win = ownerWindow(event)
  win.addEventListener('click', swallow, { capture: true, once: true })
  win.setTimeout(() => win.removeEventListener('click', swallow, true), 0)
}

export function PdfVaryingOverlay(props: {
  markup: PdfMeasurementMarkup
  document: PdfDocument
  scene: PdfFormScene
  run: PdfRunCommand
  /** A click opens a badge (the Select tool, not locked). */
  editable: boolean
  /** Whether this markup is, right now, the one selected; the canvas settles a click first. */
  isSelected(): boolean
  /** The object's varying fields, and the one shown; the switcher asks for another. */
  fieldIds: readonly string[]
  fieldId: string
  onAskField(id: string): void
  targets: { edges: readonly PdfVaryingTarget[]; points: readonly PdfVaryingTarget[] }
  /** How its lengths read. */
  length: DisplayPreferences
  /** What the open editor writes; it stands at the first. */
  openKeys: readonly string[]
  setOpenKeys: Dispatch<SetStateAction<readonly string[]>>
  /** Where the shared pass stands things, and the ticks: this overlay's SVG draws them. */
  layout: SelectedAreaBadgeLayout & { arrowText: string }
  /** An editor opened or closed (the pane hides the T and Fields buttons meanwhile). */
  onEditing?(open: boolean): void
  onMessage(message: string | null): void
}) {
  const { markup, document, scene, run, editable, onMessage } = props
  const { fieldIds: ids, fieldId, targets, length, openKeys, setOpenKeys, layout } = props
  const root = useRef<HTMLDivElement>(null)
  const fields = document.records.fields
  const drawArrow = useContext(PdfDrawSlopeArrowContext)
  const slot = scene.stack.byId.get(markup.pageId)
  const geometry = markup.kind === 'measure-area' ? markup.geometry : null
  const arrow = geometry ? geometry.varyingArrows?.[fieldId] : undefined
  const write = (mm: number) => formatDisplayLength(mm, length)
  const toPane = (point: Point2) =>
    slot ? stackToScreen(scene.camera, scene.size, pageToStack(slot, point)) : point
  const openTargets = editable ? openVaryingTargets(targets, openKeys) : []
  const open = openTargets[0]
  const openIds = new Set(openTargets.map((target) => target.key))
  const fromEvent = (event: PointerEvent): Point2 | null => {
    const box = root.current?.getBoundingClientRect()
    return box ? { x: event.clientX - box.left, y: event.clientY - box.top } : null
  }
  const edgePx = varyingEdgeReachPx(markup.style.lineWidthMm, cssPxPerMm(scene.camera.zoom))
  // Read at the moment of a click, not when the listeners were added.
  const { isSelected } = props
  const latest = useRef({
    targets,
    toPane,
    open,
    openTargets,
    fieldId,
    markup,
    scene,
    edgePx,
    isSelected,
    drawArrow,
    arrowLine: null as { tail: Point2; head: Point2 } | null,
  })
  latest.current = {
    targets,
    toPane,
    open,
    openTargets,
    fieldId,
    markup,
    scene,
    edgePx,
    isSelected,
    drawArrow,
    arrowLine: arrow ? { tail: toPane(arrow.tail), head: toPane(arrow.head) } : null,
  }

  // VF41: the arrow's fields are Edit sketch's.
  const openArrowFields = () => {
    const now = latest.current
    if (now.fieldId) now.drawArrow?.(now.markup.id, now.fieldId, true)
  }

  // A click with no travel on an edge or point opens its badge; presses still reach the canvas.
  useEffect(() => {
    if (!editable || !fieldId) return
    let press: { x: number; y: number; markupId: string } | null = null
    const inPane = (event: PointerEvent) => {
      const pane = root.current?.parentElement
      return !!pane && isNode(event.target) && pane.contains(event.target)
    }
    const onDown = (event: PointerEvent) => {
      press =
        event.button === 0 && !event.shiftKey && inPane(event)
          ? { x: event.clientX, y: event.clientY, markupId: latest.current.markup.id }
          : null
    }
    const onUp = (event: PointerEvent) => {
      const start = press
      press = null
      if (!start || latest.current.open || !inPane(event)) return
      // This overlay stays mounted from one varying area to the next: the click that moved the
      // selection here only selects.
      if (!pressKeptTarget(start.markupId, latest.current.markup.id)) return
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_START_PX.item) return
      if (isElement(event.target) && event.target.closest(OVERLAY_CONTROLS)) return
      const at = fromEvent(event)
      if (!at) return
      // The canvas's own `pointerup` has run by now, so a click that took the selection elsewhere
      // reads here as no longer selected.
      const hit = varyingClickTarget(
        latest.current.targets,
        at,
        latest.current.toPane,
        {
          pointPx: VARYING_LOOK.pointHitPx,
          edgePx: varyingPressReachPx(latest.current.edgePx, event.pointerType),
        },
        latest.current.isSelected(),
      )
      if (hit) {
        if (hit.arrow) openArrowFields()
        else setOpenKeys([hit.key])
        return
      }
      // The arrow's shaft, as its badges: only where the click is the canvas's, not a button's.
      const { arrowLine, edgePx: reach, scene: view } = latest.current
      if (
        arrowLine &&
        event.target === view?.canvas &&
        onVaryingArrowShaft(at, arrowLine, reach, latest.current.isSelected())
      )
        openArrowFields()
    }
    const stops = [
      listenAppWindows('window', 'pointerdown', onDown),
      listenAppWindows('window', 'pointerup', onUp),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [editable, fieldId])

  // A plain click on a corner's own grip opens its badge. A grip stops its presses before the
  // listeners above, so these listen in capture, and only read: the grip keeps the press, and a
  // press that went past the grip's own threshold is its drag, wherever it ends. ⌘/Ctrl and Alt are
  // the grip's own (a node's removal), Shift the listeners below.
  useEffect(() => {
    if (!editable || !fieldId) return
    let press: { pointer: number; x: number; y: number } | null = null
    const onDown = (event: PointerEvent) => {
      const pane = root.current?.parentElement
      const plain = !(event.shiftKey || event.ctrlKey || event.metaKey || event.altKey)
      const now = latest.current
      press =
        event.button === 0 &&
        plain &&
        !now.open &&
        !!pane &&
        isNode(event.target) &&
        pane.contains(event.target) &&
        pressOn(event, now.scene?.canvas ?? null)?.on === 'grip'
          ? { pointer: event.pointerId, x: event.clientX, y: event.clientY }
          : null
    }
    const travelled = (event: PointerEvent) =>
      !!press &&
      beyondDragThreshold(
        press,
        { x: event.clientX, y: event.clientY },
        GRIP_DRAG,
        event.pointerType,
      )
    const onMove = (event: PointerEvent) => {
      if (event.pointerId === press?.pointer && travelled(event)) press = null
    }
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== press?.pointer) return
      const moved = travelled(event)
      press = null
      const at = fromEvent(event)
      if (moved || !at) return
      const now = latest.current
      const hit = varyingGripTarget(
        now.targets,
        at,
        now.toPane,
        event.pointerType === 'touch' ? TOUCH_POINTER.gripHitPx / 2 : VARYING_LOOK.pointHitPx,
        now.isSelected(),
      )
      if (!hit) return
      if (hit.arrow) openArrowFields()
      else setOpenKeys([hit.key])
    }
    const onCancel = (event: PointerEvent) => {
      if (event.pointerId === press?.pointer) press = null
    }
    const stops = [
      listenAppWindows('window', 'pointerdown', onDown, true),
      listenAppWindows('window', 'pointermove', onMove, true),
      listenAppWindows('window', 'pointerup', onUp, true),
      listenAppWindows('window', 'pointercancel', onCancel, true),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [editable, fieldId])

  // Shift on a lit target with no badge open opens one; capture, as it must end the press before the
  // canvas's own `pointerup`. A press with travel is left alone. Over a field an arrow holds, the
  // press is still taken and adds nothing.
  useEffect(() => {
    if (!editable || !fieldId) return
    let press: { x: number; y: number } | null = null
    const inPane = (event: PointerEvent) => {
      const pane = root.current?.parentElement
      return !!pane && isNode(event.target) && pane.contains(event.target)
    }
    const onDown = (event: PointerEvent) => {
      press =
        event.button === 0 && event.shiftKey && !latest.current.open && inPane(event)
          ? { x: event.clientX, y: event.clientY }
          : null
    }
    const onUp = (event: PointerEvent) => {
      const start = press
      press = null
      if (!start || !event.shiftKey || latest.current.open) return
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_START_PX.item) return
      const at = fromEvent(event)
      if (!at) return
      const now = latest.current
      const hit = varyingShiftTarget(
        now.targets,
        at,
        now.toPane,
        {
          pointPx: VARYING_LOOK.pointHitPx,
          edgePx: varyingPressReachPx(now.edgePx, event.pointerType),
        },
        now.isSelected(),
        pressOn(event, now.scene?.canvas ?? null),
      )
      if (!hit) return
      endPress(event)
      if (!hit.arrow) setOpenKeys([hit.key])
    }
    const stops = [
      listenAppWindows('window', 'pointerdown', onDown, true),
      listenAppWindows('window', 'pointerup', onUp, true),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [editable, fieldId])

  // While a badge is open a click elsewhere belongs to it: saving what was typed as Enter does and
  // closing it. Text refused keeps the editor, with no other badge taking over. Shift adds or removes a
  // lit target; Shift anywhere else saves and closes likewise and reaches the canvas.
  const leaveEditor = useRef<(() => string | null) | null>(null)
  const opened = !!open
  useEffect(() => {
    if (!opened) return
    let passing = false
    const own = (event: Event) => isElement(event.target) && !!event.target.closest(EDITOR_PARTS)
    const swallow = (event: Event) => {
      if (passing || own(event)) return
      event.stopPropagation()
      event.preventDefault()
    }
    const saved = () => (leaveEditor.current?.() ?? null) === null
    const onDown = (event: PointerEvent) => {
      if (own(event)) return
      if (event.shiftKey && event.button === 0) {
        const now = latest.current
        const at = fromEvent(event)
        const hit = at
          ? varyingShiftTarget(
              now.targets,
              at,
              now.toPane,
              {
                pointPx: VARYING_LOOK.pointHitPx,
                edgePx: varyingPressReachPx(now.edgePx, event.pointerType),
              },
              now.isSelected(),
              pressOn(event, now.scene?.canvas ?? null),
            )
          : null
        if (!hit) {
          if (!saved()) return event.stopPropagation()
          passing = true
          setOpenKeys([])
          return
        }
        event.stopPropagation()
        setOpenKeys((keys) => toggledVaryingKeys(keys, hit.key))
        return
      }
      // Not cancelled: the press's `mousedown` must still come, to keep the focus in the editor.
      event.stopPropagation()
      // Another of the object's badges takes over; no object beneath it is meant.
      const badge = isElement(event.target)
        ? event.target.closest('[data-varying-badge]')?.getAttribute('data-varying-badge')
        : null
      if (badge !== null && badge !== undefined) {
        if (saved()) setOpenKeys([badge])
        return
      }
      if (saved()) setOpenKeys([])
    }
    const stops = [
      listenAppWindows('window', 'pointerdown', onDown, true),
      listenAppWindows('window', 'mousedown', swallow, true),
      listenAppWindows('window', 'pointerup', swallow, true),
      listenAppWindows('window', 'click', swallow, true),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [opened])

  if (!slot || !geometry) return null
  /** The message to show under the editor, or null once it is saved. */
  const commit = (text: string): string | null => {
    const entry = varyingEntryWrite(
      openTargets,
      text,
      defaultUnitFor(length),
      measurementScale(document, markup)?.ratio ?? null,
    )
    if ('refusal' in entry) return entry.refusal
    onMessage(null)
    if ('nothing' in entry) return null
    return run(
      setVaryingValueMutation({ markupId: markup.id, fieldId, points: entry.points }, entry.value),
    )
  }
  const nameOf = (id: string) => fields?.find((field) => field.id === id)?.name ?? id
  const arrowEnds = arrow ? { tail: toPane(arrow.tail), head: toPane(arrow.head) } : null
  const { arranged, ticks, arrowBadgeAt, switcherAt, arrowText } = layout
  const openAt = open && arranged.get(varyingBadgeKey(open.key))?.at
  return (
    <div
      ref={root}
      // Above a peek while it holds the open editor (`PdfEdgeBadgePeeks`).
      className={`pointer-events-none absolute inset-0 ${open ? 'z-[7]' : 'z-[4]'} overflow-hidden`}
      data-varying={markup.id}
      data-varying-field={fieldId}
    >
      <svg className="absolute inset-0 h-full w-full text-primary" aria-hidden>
        {targets.edges
          .filter((edge) => openIds.has(edge.key))
          .map((edge) => {
            const [a, b] = [toPane(edge.from), toPane(edge.to)]
            return (
              <line
                key={edge.key}
                data-varying-target={edge.key}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="currentColor"
                strokeOpacity={0.35}
                strokeWidth={7}
                strokeLinecap="round"
              />
            )
          })}
        {targets.points
          .filter((target) => openIds.has(target.key))
          .map((target) => {
            const at = toPane(target.from)
            return (
              <circle
                key={target.key}
                data-varying-target={target.key}
                cx={at.x}
                cy={at.y}
                r={VARYING_LOOK.pointPx + 3.5}
                fill="currentColor"
                fillOpacity={0.35}
                stroke="none"
              />
            )
          })}
        {targets.edges.map((edge) => {
          const [a, b] = [toPane(edge.from), toPane(edge.to)]
          const unset = edge.shown.includes(undefined)
          return (
            <line
              key={edge.key}
              data-varying-edge={unset ? 'unset' : 'set'}
              className={unset ? 'text-(--severity-warning-fg)' : undefined}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke="currentColor"
              strokeWidth={2}
            />
          )
        })}
        <PdfEdgeBadgeTicks ticks={ticks} />
        {targets.points.map((target) => {
          const at = toPane(target.from)
          const unset = target.shown[0] === undefined
          return (
            <circle
              key={target.key}
              data-varying-point={unset ? 'unset' : target.calculated ? 'worked-out' : 'set'}
              className={unset ? 'text-(--severity-warning-fg)' : undefined}
              cx={at.x}
              cy={at.y}
              r={VARYING_LOOK.pointPx}
              fill={unset || target.calculated ? 'var(--background)' : 'currentColor'}
              stroke="currentColor"
              strokeWidth={1.5}
            />
          )
        })}
        {arrowEnds && <ArrowStroke {...arrowEnds} />}
      </svg>
      {targets.edges.map((edge) => {
        if (edge === open) return null
        const place = arranged.get(varyingBadgeKey(edge.key))
        if (!place || place.state === 'tick') return null
        return (
          <PdfEdgeBadge
            key={edge.key}
            text={varyingTargetText(edge, write, toPane)}
            at={place.at}
            label={`${nameOf(fieldId)} of this edge`}
            title={varyingEdgeBadgeTitle(edge)}
            muted={edge.calculated || edge.arrow}
            marked={openIds.has(edge.key)}
            onOpen={
              editable
                ? () => (edge.arrow ? openArrowFields() : setOpenKeys([edge.key]))
                : undefined
            }
            attributes={{ 'data-varying-badge': edge.key }}
          />
        )
      })}
      {arrow && arrowBadgeAt && (
        <PdfEdgeBadge
          text={arrowText}
          at={arrowBadgeAt}
          label={`${nameOf(fieldId)} slope arrow`}
          title="Slope arrow · click for its fields"
          onOpen={editable ? openArrowFields : undefined}
          attributes={{ 'data-varying-arrow-badge': fieldId }}
        />
      )}
      {switcherAt && (
        <div
          className="pointer-events-auto absolute flex w-max -translate-x-1/2 -translate-y-1/2 gap-px rounded-sm border border-border bg-background/95 p-px whitespace-nowrap shadow-sm"
          style={{ left: switcherAt.x, top: switcherAt.y }}
          data-varying-fields=""
        >
          {ids.map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={id === fieldId}
              className="rounded-[3px] px-1 text-[11px] leading-4 text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
              onClick={() => {
                props.onAskField(id)
                setOpenKeys([])
              }}
            >
              {nameOf(id)}
            </button>
          ))}
        </div>
      )}
      {open && openAt && (
        <PdfEdgeBadgeEditor
          key={open.key}
          label={
            openTargets.length > 1
              ? `${nameOf(fieldId)} of these ${openTargets.length} targets`
              : `${nameOf(fieldId)} of this ${open.kind}`
          }
          at={openAt}
          canvas={scene.canvas}
          placeholder={VARYING_EDITOR_PLACEHOLDER}
          touch={{ badge: varyingTargetText(open, write, toPane), kind: 'length' }}
          keepOnBlur
          writesSameText={openTargets.length > 1}
          leaveRef={leaveEditor}
          attributes={{ 'data-varying-editor': '' }}
          text={
            open.values.every((value) => value === open.values[0]) && open.values[0] !== undefined
              ? write(open.values[0])
              : ''
          }
          commit={commit}
          onClose={() => setOpenKeys([])}
          onEditing={props.onEditing}
        />
      )}
    </div>
  )
}

/** The arrow on the sheet: not the fold's dashed look (VF32), a solid line with a head. */
function ArrowStroke({ tail, head }: { tail: Point2; head: Point2 }) {
  const run = Math.hypot(head.x - tail.x, head.y - tail.y)
  if (!(run > 0)) return null
  const size = Math.min(VARYING_LOOK.arrowHeadPx, run / 2)
  const back = { x: (tail.x - head.x) / run, y: (tail.y - head.y) / run }
  const side = (turn: 1 | -1) => ({
    x: head.x + size * (back.x * 0.87 - turn * back.y * 0.5),
    y: head.y + size * (back.y * 0.87 + turn * back.x * 0.5),
  })
  const [a, b] = [side(1), side(-1)]
  return (
    <g data-varying-arrow="">
      <line
        x1={tail.x}
        y1={tail.y}
        x2={head.x}
        y2={head.y}
        stroke="var(--info)"
        strokeWidth={1.5}
      />
      <polygon
        points={`${head.x},${head.y} ${a.x},${a.y} ${b.x},${b.y}`}
        fill="var(--info)"
        stroke="none"
      />
      <circle cx={tail.x} cy={tail.y} r={2.5} fill="var(--info)" stroke="none" />
    </g>
  )
}
