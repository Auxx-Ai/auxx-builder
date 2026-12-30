import { createPortal, flushSync } from 'react-dom'
import { listenAppWindows } from '../app-windows/listen'
import { ownerWindow } from '../app-windows/owner'
import { ViewportActionButton } from './viewport-action-button'
import { ConstraintBadgeContent, constraintGlyphLabel } from './constraint-glyph'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Lock, Pin, Tag } from 'lucide-react'
import type {
  CanvasMeasurement,
  DimensionLabelTarget,
  MeasurementApplyReason,
} from '../editor/measurement-types'
import { LABEL_NEW_PARAMETER, labelAsText } from '../editor/measurement-types'
import {
  useBadgeAnchors,
  useBadgePositions,
  type BadgeAnchor,
  type BadgeAnchorSource,
} from '../editor/badge-anchors'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import { parseScaleFactor } from '../units/scale-factor'
import { SCALE_INVALID_FACTOR_MESSAGE } from '../editor/sketch/modify-tools/messages'
import { MeasurementDraft, STALE_DRAFT_MESSAGE } from '../units/measurement-draft'
import { DRAG_START_PX, HANDLE_STYLE, PLUS_HANDLE_STYLE } from '../config/editor-policy'
import { beyondDragThreshold, clientPoint } from '../scene/interaction/pointer-drag'
import { formatDegrees, parseDegrees } from '../units/angle'
import type { ParseLengthResult } from '../units/length'
import {
  entryPrefix,
  readRelativeDegrees,
  readRelativeLength,
  type RelativeEntryResult,
} from '../units/relative-entry'
import { parseSlope } from '../units/slope'
import { defaultUnitFor, formatDisplayLength, type DisplayPreferences } from '../units/display'
import { MeasurementEditorInput } from './measurement-editor-input'
import { measurementContextOf, type MeasurementSource } from './measurement-field'
import { useTouchPointer } from './lib/pointer-kind'
import { useMeasurementField } from './use-measurement-field'
import './touch-badge-dock.css'
import { useWheelThrough } from './wheel-through'
import {
  isMinusField,
  type PlusButtonBinding,
  plusTargetOf,
} from '../editor/mep/plus-menu/target-field'
import { glyphKeyBadge } from './badge-hand-off'

/** What badge text reads of its document: the display units (a design or a `MeasurementContext`). */
type BadgeUnits = { readonly preferences: DisplayPreferences }

const formatted = (m: CanvasMeasurement, document: BadgeUnits) =>
  m.displayText ??
  (m.kind === 'angle'
    ? formatDegrees(m.value)
    : `${m.dimensionPrefix ? `${m.dimensionPrefix} ` : ''}${formatDisplayLength(m.value, document.preferences)}`)

/** The touch keypad of a badge: a factor types on the angle's keys (digits and the point). */
const keypadKind = (m: CanvasMeasurement): 'length' | 'angle' =>
  m.kind === 'length' ? 'length' : 'angle'

/** The badge text: the labelling parameter's name before the value ("legHeight = 300 mm"). */
export const badgeText = (m: CanvasMeasurement, document: BadgeUnits) =>
  m.parameterName
    ? `${m.parameterName} = ${formatted({ ...m, dimensionPrefix: undefined }, document)}`
    : formatted(m, document)

/**
 * The unit a bare number typed into a badge means: the badge's own units when it shows a value
 * under an annotation's override, else the design's.
 */
export const badgeDefaultUnit = (m: CanvasMeasurement, document: BadgeUnits) =>
  defaultUnitFor({ displayUnits: m.displayUnits ?? document.preferences.displayUnits })

/** The badges' source is the design (`document`) or any document's `context` (`MeasurementSource`). */
export type MeasurementBadgeProps = MeasurementSource & MeasurementBadgeOptions

export interface MeasurementBadgeOptions {
  measurements: CanvasMeasurement[]
  /**
   * Where the badges stand. From a store (the editor's own badges) the layer renders when a badge
   * appears or goes and moves the badges without a render; a list is rendered as given.
   */
  anchors: BadgeAnchorSource
  canvas: HTMLCanvasElement | null
  apply: (
    measurement: CanvasMeasurement,
    value: number,
    revision: string,
    reason: MeasurementApplyReason,
  ) => string | null
  /** A `typedText` badge's text that is no length (the Pipe tool's Offset targets); the refusal or null. */
  applyText?: (
    measurement: CanvasMeasurement,
    text: string,
    revision: string,
    reason: MeasurementApplyReason,
  ) => string | null
  unlock?: (measurement: CanvasMeasurement) => void
  action?: (measurement: CanvasMeasurement) => void
  /**
   * The Label menu of badges with `labelMenu` (a 3D object's dimensions in edit mode): labels the
   * dimension with an existing or a new parameter; returns the refusal to show, or null.
   */
  label?: (measurement: CanvasMeasurement, target: DimensionLabelTarget) => string | null
  cancel?: () => void
  creation?: boolean
  /**
   * A leading `+` or `−` typed in a badge changes its shown value and `=` forces an absolute value.
   * Default: on outside `creation` (a selected element's badges), off for a running tool's, whose
   * shown value follows the pointer. Cursor references and draft-segment badges (`creation:*`)
   * never read relative.
   */
  relativeEntry?: boolean
  /**
   * Tab on the canvas focuses the first badge (default: `creation`). The two-point tools pass
   * false: their Tab cycles snap points, and Tab inside a badge still moves to the next one.
   */
  canvasTab?: boolean
  /**
   * The piping `+` and `−` (`pipe-plus` badges): a drag continues at once, a click opens the
   * target's menu. Absent: those badges are not drawn.
   */
  pipePlus?: PipePlusBadgeBinding
}

/** `MeasurementBadgeOptions.pipePlus`: the editor's binding and where a refusal goes. */
export type PipePlusBadgeBinding = PlusButtonBinding & { onRefusal?: (message: string) => void }

/**
 * The badge a digit typed on the canvas opens (the measurement badge hand-off, `wall-length-type`):
 * first an explicit `directType` badge, else a length whose id ends in `:length` (a wall's or a
 * beam's length, Move's distance, Extrude face's depth), else a badge that takes typed digits
 * whatever its kind (`:typed`, Rotate's angle), else while creating the cursor's X, then Y, then
 * any cursor reference.
 */
export function typedMeasurement(
  eligible: readonly CanvasMeasurement[],
  creation: boolean,
): CanvasMeasurement | undefined {
  return (
    eligible.find((m) => m.directType) ??
    eligible.find((m) => m.kind === 'length' && m.id.endsWith(':length')) ??
    eligible.find((m) => m.id.endsWith(':typed')) ??
    (creation
      ? (eligible.find((m) => m.cursorReference && m.dimensionPrefix === 'X' && !m.locked) ??
        eligible.find((m) => m.cursorReference && m.dimensionPrefix === 'Y' && !m.locked) ??
        eligible.find((m) => m.cursorReference))
      : undefined)
  )
}

/**
 * Whether badge `m` lets the pointer through to the canvas: a connector label (read only, never
 * covering the `+` beside it, FX10, FX11); a cursor badge (X, Y) or a draft segment's own badge
 * (`creation:*`: a drawn line's length and angle) not held and not being edited, so the click that
 * places the next point is the canvas's even where the badge covers the segment's end (a short run
 * at low zoom); Tab, a typed digit or the badge's letter still opens it. With a touch pointer they
 * stay tappable (no Tab there). So does the angle of an item being placed (`pending:*`), held by
 * Space or not: it trails the pointer by a frame and took the placing click. So does every badge of
 * a running tool (`creation`: a sketch segment's length and angle, a rectangle's sides, a radius),
 * held or not: the click places the tool's point. A held value's buttons take their own clicks.
 * Every badge while ⇧, ⌘ or Ctrl is held.
 */
export function badgePassesPointer(
  m: Pick<CanvasMeasurement, 'id' | 'kind' | 'connectorLabel' | 'cursorReference' | 'locked'>,
  state: { editing: string | null; touch: boolean; modifier: boolean; creation?: boolean },
): boolean {
  if (m.connectorLabel) return true
  if (state.modifier && !state.editing) return true
  const draft = m.cursorReference || m.id.startsWith('creation:')
  // Move, Copy, Array, Rotate and Scale hold their badge away from the pointer: a click opens it.
  const modify = /^(move|rotate|scale):/.test(m.id)
  const trailing =
    (state.creation && !modify) || (m.kind === 'angle' && m.id.startsWith('pending:'))
  return (trailing || (!!draft && !m.locked)) && state.editing !== m.id && !state.touch
}

/**
 * Whether badge `m` stands in the strip at the edge of the canvas (`touchBadgeDock`) rather than on
 * the drawing: a touch pointer and a running tool's badge, which would lie where the finger taps
 * next. The badges of Move, Rotate and Scale dock with them.
 */
export function badgeDocks(
  m: Pick<CanvasMeasurement, 'id' | 'readOnly' | 'mark' | 'connectorLabel' | 'action'>,
  state: { touch: boolean; creation?: boolean },
): boolean {
  if (!state.touch || m.readOnly || m.mark || m.connectorLabel || m.action) return false
  return !!state.creation || /^(creation:|move:|rotate:|scale:)/.test(m.id)
}

/**
 * Whether `m` is the angle of a guessed line whose length is not typed yet: Enter then only holds
 * it. A typed length places the segment, along the angle its chip shows.
 */
export const awaitsLength = (
  m: Pick<CanvasMeasurement, 'id' | 'kind' | 'guessed'>,
  all: readonly Pick<CanvasMeasurement, 'id' | 'kind' | 'guessed' | 'locked'>[],
): boolean =>
  !!m.guessed &&
  m.kind === 'angle' &&
  all.some((other) => other.guessed && other.kind === 'length' && !other.locked)

const DOCK_CLASS = 'touch-badge-dock'
/** The canvas's one strip of docked badges: every badge layer over it puts its chips there. */
function touchBadgeDock(canvas: HTMLCanvasElement | null): HTMLElement | null {
  const parent = canvas?.parentElement
  if (!parent) return null
  const found = parent.querySelector<HTMLElement>(`:scope > .${DOCK_CLASS}`)
  if (found) return found
  const dock = parent.ownerDocument.createElement('div')
  dock.className = DOCK_CLASS
  parent.append(dock)
  return dock
}

/** A docked badge's text: its short name, then the value once a pointer gave one. */
const dockName = (m: CanvasMeasurement) =>
  m.dimensionPrefix || m.glyph || m.parameterName ? '' : m.kind === 'angle' ? 'Angle' : 'Length'

/** Travel at which a press on a badge becomes a drag (reaching it counts). */
const BADGE_DRAG_THROUGH = { px: DRAG_START_PX.marquee, inclusive: true, touch: true } as const

/**
 * Hands a press on a badge to the canvas once it turns into a drag (4 px): the canvas gets the
 * press at the pressed point, captures the pointer and drags what lies under the badge. A press
 * that does not move stays the badge's click.
 */
function dragThrough(press: PointerEvent, canvas: HTMLCanvasElement) {
  const win = ownerWindow(canvas)
  const stop = () => {
    win.removeEventListener('pointermove', move, true)
    win.removeEventListener('pointerup', stop, true)
    win.removeEventListener('pointercancel', stop, true)
  }
  const move = (event: PointerEvent) => {
    if (event.pointerId !== press.pointerId) return
    if (
      !beyondDragThreshold(
        clientPoint(press),
        clientPoint(event),
        BADGE_DRAG_THROUGH,
        press.pointerType,
      )
    )
      return
    stop()
    // The release ends on the canvas, which captured the pointer, while the press began here: the
    // browser sends no click to the canvas, so send the one its drag expects to swallow.
    const release = (up: PointerEvent) => {
      if (up.pointerId !== press.pointerId) return
      win.removeEventListener('pointerup', release, true)
      win.removeEventListener('pointercancel', release, true)
      if (up.type !== 'pointerup') return
      const { clientX, clientY } = up
      // After the canvas has handled the release itself.
      win.setTimeout(() =>
        canvas.dispatchEvent(
          new win.MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            clientX,
            clientY,
            button: 0,
          }),
        ),
      )
    }
    win.addEventListener('pointerup', release, true)
    win.addEventListener('pointercancel', release, true)
    // A touch belongs to the badge it began on until another element captures it.
    if (press.pointerType === 'touch') canvas.setPointerCapture(press.pointerId)
    canvas.dispatchEvent(
      new win.PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        clientX: press.clientX,
        clientY: press.clientY,
        button: 0,
        buttons: 1,
        pointerId: press.pointerId,
        pointerType: press.pointerType,
        isPrimary: press.isPrimary,
      }),
    )
  }
  win.addEventListener('pointermove', move, true)
  win.addEventListener('pointerup', stop, true)
  win.addEventListener('pointercancel', stop, true)
}

/**
 * Fallback position for a creation badge opened by direct typing before a frame has projected its
 * anchor or while its anchor lies outside the viewport: clamped inside the canvas (or centered).
 */
function clampedFallbackAnchor(
  id: string,
  anchor: BadgeAnchor | undefined,
  canvas: HTMLCanvasElement | null,
): BadgeAnchor {
  const width = canvas?.clientWidth || canvas?.width || 320
  const height = canvas?.clientHeight || canvas?.height || 240
  const padX = Math.min(48, width / 2)
  const padY = Math.min(32, height / 2)
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
  const x = anchor && Number.isFinite(anchor.x) ? clamp(anchor.x, padX, width - padX) : width / 2
  const y = anchor && Number.isFinite(anchor.y) ? clamp(anchor.y, padY, height - padY) : height / 2
  return { id, x, y, visible: true }
}

export function MeasurementBadgeInputs(props: MeasurementBadgeProps) {
  const { measurements, canvas, creation } = props
  const context = measurementContextOf(props)
  const anchors = useBadgeAnchors(props.anchors)
  const canvasTab = props.canvasTab ?? creation
  /** Touch mode: no Tab or digit opens the cursor's X and Y badges, so a tap does. */
  const touch = useTouchPointer()
  const [editing, setEditing] = useState<string | null>(null)
  /** The badge whose "Label as new parameter…" name prompt is open. */
  const [naming, setNaming] = useState<string | null>(null)
  const [labelError, setLabelError] = useState<{ id: string; message: string } | null>(null)
  const [modifier, setModifier] = useState(false)
  const cursorResume = useRef<string | null>(null)
  const initialText = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!creation) cursorResume.current = null
  }, [creation])
  const refs = useRef(new Map<string, HTMLButtonElement>())
  const helpers = useRef(new Map<string, HTMLElement>())
  useBadgePositions(props.anchors, helpers)
  useWheelThrough(canvas, helpers)
  const editable = measurements.filter((m) => !m.readOnly)
  const eligible = editable.filter(
    (m) =>
      !m.hiddenUntilEditing &&
      (badgeDocks(m, { touch, creation }) || anchors.some((a) => a.id === m.id && a.visible)),
  )
  useEffect(() => {
    if (!canvas) return
    canvas.dataset.wallCursorEditing = String(editing?.startsWith('wall-cursor:') ?? false)
    return () => {
      canvas.dataset.wallCursorEditing = 'false'
    }
  }, [canvas, editing])
  useEffect(() => {
    const key = (e: KeyboardEvent) => setModifier(e.shiftKey || e.ctrlKey || e.metaKey)
    const reset = () => setModifier(false)
    const stops = [
      listenAppWindows('window', 'keydown', key),
      listenAppWindows('window', 'keyup', key),
      listenAppWindows('window', 'blur', reset),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [])
  useLayoutEffect(() => {
    if (!canvas) return
    const focus = (event: Event) => {
      // Existing distance helpers own their event when both kinds are present.
      if (event.defaultPrevented || !eligible.length) return
      event.preventDefault()
      initialText.current = undefined
      const cursor = eligible.filter((m) => m.cursorReference)
      const fields = creation && cursor.length ? cursor : eligible
      const reverse = (event as CustomEvent).detail?.reverse
      const previous = fields.findIndex((m) => m.id === cursorResume.current)
      const index =
        creation && cursor.length && previous >= 0
          ? (previous + (reverse ? -1 : 1) + fields.length) % fields.length
          : reverse
            ? fields.length - 1
            : 0
      setEditing(fields[index].id)
    }
    /** The key was typed on the canvas (focused or hovered), outside fields, dialogs and menus. */
    const onCanvas = (event: KeyboardEvent) => {
      const target = event.target as Element | null
      return (
        (event.target === canvas || canvas.matches(':hover')) &&
        !target?.closest(
          'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="combobox"], [data-measurement-helper]',
        ) &&
        !canvas.ownerDocument.querySelector('[role="dialog"], [role="menu"]')
      )
    }
    const creationKey = (event: KeyboardEvent) => {
      // A badge's glyph letter opens it, as Tab reaching it does; the key is taken from the
      // shortcuts and the running tool (window capture, ahead of both).
      const lettered =
        creation && !event.isComposing && eligible.length
          ? glyphKeyBadge(eligible, event)
          : undefined
      if (lettered && onCanvas(event)) {
        initialText.current = undefined
        setEditing(lettered.id)
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (canvasTab && event.key === 'Tab' && eligible.length && onCanvas(event)) {
        focus(
          new CustomEvent('measurement-tab', {
            detail: { reverse: event.shiftKey },
            cancelable: true,
          }),
        )
        event.preventDefault()
        event.stopPropagation()
      }
    }
    const typeLength = (event: Event) => {
      const length =
        typedMeasurement(eligible, !!creation) ??
        (creation ? typedMeasurement(editable, true) : undefined)
      if (!length || editing) return
      event.preventDefault()
      initialText.current = (event as CustomEvent<{ text: string }>).detail.text
      // The custom event hands off the first digit. Mount and focus the input before
      // returning so a second digit cannot reopen the badge and replace the first.
      flushSync(() => setEditing(length.id))
    }
    // One named badge opens for typing (`openBadge`: an elevation annotation's value).
    const editBadge = (event: Event) => {
      const prefix = (event as CustomEvent<{ prefix: string }>).detail.prefix
      const badge = eligible.find((m) => m.id.startsWith(prefix))
      if (!badge) return
      event.preventDefault()
      initialText.current = undefined
      setEditing(badge.id)
    }
    canvas.addEventListener('measurement-edit', editBadge)
    canvas.addEventListener('wall-length-type', typeLength)
    canvas.addEventListener('measurement-tab', focus)
    canvas.addEventListener('wall-distance-tab', focus)
    // Tab in the canvas's window (a popped-out tile's): the canvas is hovered or focused there.
    const win = ownerWindow(canvas)
    win.addEventListener('keydown', creationKey, true)
    return () => {
      canvas.removeEventListener('measurement-edit', editBadge)
      canvas.removeEventListener('wall-length-type', typeLength)
      canvas.removeEventListener('measurement-tab', focus)
      canvas.removeEventListener('wall-distance-tab', focus)
      win.removeEventListener('keydown', creationKey, true)
      canvas.dataset.measurementHelperActive = 'false'
    }
  }, [
    canvas,
    eligible.map((m) => m.id).join('|'),
    editable.map((m) => m.id).join('|'),
    creation,
    canvasTab,
    editing,
  ])
  useEffect(() => {
    if (editing && !measurements.some((m) => m.id === editing)) setEditing(null)
  }, [editing, measurements])
  const activate = (active: boolean) => {
    if (canvas) canvas.dataset.measurementHelperActive = String(active)
  }
  return (
    <>
      {measurements.map((m) => {
        if (m.hiddenUntilEditing && editing !== m.id) return null
        const dock = badgeDocks(m, { touch, creation }) ? touchBadgeDock(canvas) : null
        const anchor = dock ? undefined : anchors.find((a) => a.id === m.id)
        const shownAnchor = dock
          ? { id: m.id, x: 0, y: 0, visible: true }
          : anchor?.visible
            ? anchor
            : editing === m.id && creation
              ? clampedFallbackAnchor(m.id, anchor, canvas)
              : null
        if (!shownAnchor) return null
        // A passive mark (the fixed end, LCC4): drawn only while a badge it names is typed in.
        if (m.mark)
          return editing && m.mark.whileEditing.includes(editing) ? (
            <FixedEndMark
              key={m.id}
              id={m.id}
              x={shownAnchor.x}
              y={shownAnchor.y}
              // Moved with the badges, frame by frame (`useBadgePositions`).
              register={(node) => {
                if (node && anchor?.visible) helpers.current.set(m.id, node)
                else helpers.current.delete(m.id)
              }}
            />
          ) : null
        const close = (focus = false) => {
          if (m.cursorReference) cursorResume.current = m.id
          setEditing(null)
          activate(false)
          if (focus) canvas?.focus({ preventScroll: true })
        }
        const badge = (
          <div
            key={m.id}
            ref={(node) => {
              if (node && anchor?.visible) helpers.current.set(m.id, node)
              else helpers.current.delete(m.id)
            }}
            data-measurement-helper={m.id}
            className={`measurement-helper ${m.style === 'helper' ? 'helper' : 'dimension'}`}
            style={
              dock
                ? undefined
                : {
                    left: shownAnchor.x,
                    top: shownAnchor.y,
                    pointerEvents: badgePassesPointer(m, { editing, touch, modifier, creation })
                      ? 'none'
                      : undefined,
                  }
            }
            onPointerDown={(e) => {
              e.stopPropagation()
              // An elevation annotation's badge lies on its text: a drag started on it moves the
              // annotation, as a drag on a text note's body does. A finger's badge covers the
              // middle of the item it measures, so its drag moves the item.
              if (
                (m.elevationDrive || m.slopeDrive || (e.pointerType === 'touch' && !dock)) &&
                canvas &&
                e.button === 0 &&
                editing !== m.id
              )
                dragThrough(e.nativeEvent, canvas)
            }}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.stopPropagation()}
            onPointerEnter={() => activate(true)}
            onPointerLeave={() => {
              if (!editing) activate(false)
            }}
          >
            {naming === m.id && props.label ? (
              <LabelPrompt
                close={() => {
                  setNaming(null)
                  activate(false)
                }}
                apply={(target) => props.label!(m, target)}
              />
            ) : editing === m.id ? (
              <BadgeEditor
                key={m.id}
                {...props}
                measurement={m}
                relativeEntry={props.relativeEntry ?? !creation}
                initialText={initialText.current}
                close={close}
                advance={(reverse) => {
                  initialText.current = undefined
                  const fields = m.cycleTab
                    ? editable.filter((item) => item.cycleTab)
                    : eligible.filter((item) => !!item.cursorReference === !!m.cursorReference)
                  const index = fields.findIndex((item) => item.id === m.id),
                    next = index + (reverse ? -1 : 1)
                  if (m.cursorReference || m.cycleTab)
                    setEditing(fields[(next + fields.length) % fields.length].id)
                  else if (next >= 0 && next < fields.length) setEditing(fields[next].id)
                  else {
                    close()
                    refs.current.get(m.id)?.focus({ preventScroll: true })
                  }
                }}
              />
            ) : (
              <>
                {m.actionOnly ? null : m.readOnly ? (
                  <span
                    className={`measurement-badge readonly${m.connectorLabel ? ' connector-label' : ''}`}
                    aria-label={`${m.label} (read only)`}
                  >
                    {m.spanReference && !m.displayText ? 'Clear ' : ''}
                    {m.connectorLabel ? (
                      <ConnectorLabelContent label={m.connectorLabel} />
                    ) : m.displayIcon === 'lock' ? (
                      <Lock size={12} aria-hidden="true" className="measurement-badge-icon" />
                    ) : (
                      badgeText(m, context)
                    )}
                    {/* A locked dimension (item lock) shows its value with the pin. */}
                    {(m.dimensionDrive || m.elevationDrive || m.slopeDrive) && m.locked && (
                      <>
                        {' '}
                        <Pin
                          size={12}
                          aria-label={
                            m.elevationDrive
                              ? 'Elevation locked'
                              : m.slopeDrive
                                ? 'Slope locked'
                                : 'Dimension locked'
                          }
                          className="measurement-badge-icon"
                        />
                      </>
                    )}
                  </span>
                ) : (
                  <button
                    type="button"
                    ref={(node) => {
                      if (node) refs.current.set(m.id, node)
                      else refs.current.delete(m.id)
                    }}
                    className="measurement-badge"
                    aria-label={m.label}
                    onFocus={() => activate(true)}
                    onBlur={() => activate(false)}
                    onClick={() => {
                      // A made-up value is not offered for editing: the field opens empty.
                      initialText.current = m.guessed ? '' : undefined
                      setEditing(m.id)
                    }}
                  >
                    {dock && dockName(m) ? (
                      <span className="touch-badge-dock-name">{dockName(m)}</span>
                    ) : null}
                    {m.glyph ? (
                      <span className="measurement-badge-glyph" aria-hidden="true">
                        {m.glyph}
                      </span>
                    ) : null}
                    {m.spanReference && !m.displayText ? 'Clear ' : ''}
                    {dock && m.guessed && !m.locked && m.kind === 'length'
                      ? null
                      : badgeText(m, context)}
                  </button>
                )}
                {m.locked &&
                  props.unlock &&
                  !m.dimensionDrive &&
                  !m.elevationDrive &&
                  !m.slopeDrive && (
                    <ViewportActionButton
                      label={`Unlock ${m.label}`}
                      onClick={() => props.unlock?.(m)}
                    >
                      <Lock size={12} aria-label="Dimension locked" />
                    </ViewportActionButton>
                  )}
                {m.action === 'pipe-plus' && props.pipePlus ? (
                  <PipePlusButton measurement={m} canvas={canvas} binding={props.pipePlus} />
                ) : m.action === 'pipe-plus' ? null : (
                  m.action && (
                    <ViewportActionButton
                      label={m.actionLabel ?? m.action}
                      className={m.action === 'continue-line' ? PLUS_HANDLE_CLASS : undefined}
                      onClick={() => props.action?.(m)}
                    >
                      {m.action === 'pivot' ? (
                        '⇄'
                      ) : m.action === 'continue-line' ? (
                        <PlusHandleGlyph />
                      ) : (
                        '…'
                      )}
                    </ViewportActionButton>
                  )
                )}
                {/* The constraint glyph or EQ toggle; the editor's action runs it. */}
                {m.constraint && m.constraint.state !== 'unavailable' && (
                  <ViewportActionButton
                    label={constraintGlyphLabel(m.constraint)}
                    data-constraint-state={m.constraint.state}
                    onClick={() => props.action?.(m)}
                  >
                    <ConstraintBadgeContent constraint={m.constraint} />
                  </ViewportActionButton>
                )}
                {m.labelMenu && props.label && (
                  <LabelMenu
                    measurement={m}
                    onNew={() => {
                      setLabelError(null)
                      setNaming(m.id)
                    }}
                    onExisting={(id) => {
                      const message = props.label!(m, { id })
                      setLabelError(message ? { id: m.id, message } : null)
                    }}
                  />
                )}
                {labelError?.id === m.id && (
                  <div className="measurement-error" role="alert">
                    {labelError.message}
                  </div>
                )}
              </>
            )}
          </div>
        )
        return dock ? createPortal(badge, dock, m.id) : badge
      })}
    </>
  )
}

/** The refusal of a plain length below the badge's minimum. */
const POSITIVE_LENGTH_MESSAGE = 'Enter a valid positive measurement.'

/**
 * The refusal of a relative entry whose result is below the badge's minimum (RBT5): names the
 * result, and the minimum when it is not 0 (`minimum` absent).
 */
export const relativeResultRefusal = (result: string, minimum?: string) =>
  minimum === undefined
    ? `The result, ${result}, is not a positive length.`
    : `The result, ${result}, is below the minimum, ${minimum}.`

/** Whether badge `m` reads a leading `+`/`−` as a change of its shown value (RBT2). */
export const badgeReadsRelative = (
  m: Pick<CanvasMeasurement, 'id' | 'cursorReference'>,
  options: { relativeEntry?: boolean; creation?: boolean },
) =>
  (options.relativeEntry ?? !options.creation) &&
  !m.cursorReference &&
  !m.id.startsWith('creation:')

/** `value` written as badge `m` writes its own value (no prefix, no display override). */
const badgeValueText = (m: CanvasMeasurement, value: number, units: BadgeUnits) =>
  formatted({ ...m, value, displayText: undefined, dimensionPrefix: undefined }, units)

/**
 * The draft of a badge's typed length: read against the shown value when relative (RBT1, RBT3), so
 * its evaluation, the minimum check and the preview all see the result, not the typed change.
 */
export function badgeDraft(
  measurement: CanvasMeasurement,
  revision: string,
  text: string,
  units: BadgeUnits,
  relative: boolean,
): MeasurementDraft {
  const unit = badgeDefaultUnit(measurement, units)
  const parse = relative
    ? (typed: string): ParseLengthResult => {
        const read = readRelativeLength(typed, measurement.value, unit)
        return read.ok ? { ok: true, millimeters: read.value } : read
      }
    : undefined
  return new MeasurementDraft(revision, measurement.value, text, unit, parse)
}

/** An angle typed in a badge, in degrees: relative to the shown value when `relative`. */
function readBadgeDegrees(text: string, current: number, relative: boolean): RelativeEntryResult {
  if (relative) return readRelativeDegrees(text, current)
  const parsed = parseDegrees(text)
  return parsed.ok ? { ok: true, value: parsed.degrees, relative: false } : parsed
}

/** What one commit of a badge reads (`BadgeEditor`; exported for its tests). */
export interface BadgeCommit {
  measurement: CanvasMeasurement
  /** The text typed, and the text the editor opened with. */
  text: string
  baseText: string
  draft: MeasurementDraft
  /** The revision the editor opened on, and the one the apply runs on. */
  baseRevision: string
  revision: string
  units: BadgeUnits
  relative: boolean
  creation?: boolean
  /** The user typed in the editor (or opened it with typed text). */
  touched: boolean
  reason: MeasurementApplyReason
  apply: MeasurementBadgeOptions['apply']
  applyText?: MeasurementBadgeOptions['applyText']
}

/**
 * Reads a badge's typed text and applies it: a length through the draft (its minimum checked on
 * the result, RBT5), an angle in degrees, a factor or slope by its own grammar. Returns the
 * refusal to show, or null.
 */
export function commitBadge(c: BadgeCommit): string | null {
  const { measurement: m, text } = c
  let value = m.value
  if (m.kind === 'length' && (!m.cursorReference || text !== c.baseText)) {
    const minimum = m.minimum ?? 0
    const relativeText = c.relative && entryPrefix(c.draft.text) === 'relative'
    const result = c.draft.evaluate(c.baseRevision, (mm) =>
      mm >= minimum
        ? null
        : !relativeText
          ? POSITIVE_LENGTH_MESSAGE
          : relativeResultRefusal(
              badgeValueText(m, mm, c.units),
              minimum === 0 ? undefined : badgeValueText(m, minimum, c.units),
            ),
    )
    // PDU64: a target typed in the elevation badge ("Level 2 + 300") is the tool's to read.
    if (result.status === 'invalid' && m.typedText && c.applyText)
      return c.applyText(m, text, c.revision, c.reason)
    if (result.status === 'invalid' || result.status === 'stale') return result.error
    if (result.status === 'ready') value = result.millimeters
  } else if (m.kind === 'angle' && text !== c.baseText) {
    const read = readBadgeDegrees(text, m.value, c.relative)
    if (!read.ok) return read.error
    value = read.value
  } else if (m.kind === 'factor' && text !== c.baseText) {
    // Scale's factor: a positive number or a percentage; anything else stays in the editor.
    // A slope annotation's value reads through the slope grammar instead (radians).
    const slope = m.slopeDrive
    const typed = slope ? parseSlope(text, slope.format) : null
    if (typed && !typed.ok) return typed.error
    const parsed = typed ? typed.radians : parseScaleFactor(text)
    if (parsed === null) return SCALE_INVALID_FACTOR_MESSAGE
    value = parsed
  }
  // A running tool's badge applies its shown value too, but only on Enter (the tool's commit):
  // tabbing through or leaving a badge nobody typed in holds nothing (Tab locked the length and
  // angle it passed).
  if (
    (c.creation &&
      (c.touched || (c.reason === 'enter' && !m.cursorReference && !m.enterApplies))) ||
    Math.abs(value - m.value) > 1e-8
  )
    return c.apply(m, value, c.revision, c.reason)
  return null
}

/**
 * The live result of a relative entry (RBT4): the value `text` gives, written as the badge writes
 * its value, while it starts with `+` or `−` and reads; null otherwise (a plain or `=` entry is the
 * result itself).
 */
function relativeReadout(
  m: CanvasMeasurement,
  text: string,
  draft: MeasurementDraft,
  units: BadgeUnits,
): string | null {
  if (entryPrefix(text) !== 'relative') return null
  const value = draftValue(m, text, draft, true)
  return value === null ? null : badgeValueText(m, value, units)
}

/**
 * Text typed on the canvas for a badge that opens through its own button: the editor with this
 * measurement id starts with it (`typeIntoBadgeButton`). Cleared once that editor shows.
 */
let handedText: { id: string; text: string } | null = null

/**
 * Opens the editor behind `button`, the value of the dimension with measurement `id`, with `text`
 * typed in it, as a digit typed on the canvas opens a `MeasurementBadgeInputs` badge. A further
 * digit typed before the editor has the keyboard is added to it.
 */
export function typeIntoBadgeButton(button: HTMLButtonElement, id: string, text: string): void {
  handedText = { id, text: (handedText?.id === id ? handedText.text : '') + text }
  button.click()
}

/**
 * The open editor of one badge: the input with the badge's parsing (a length in the design's
 * units, an angle in degrees, a unitless factor), Enter and blur commit through `apply`, a refusal shows under the
 * input and keeps it open, Escape closes. On a selected element's badge (`relativeEntry`) a leading
 * `+` or `−` changes the shown value and the result shows beside the input (RBT4). Also mounted on
 * its own at the value text of a sketch dimension (`scene/sketch-dimensions.tsx`).
 */
export function BadgeEditor({
  measurement,
  initialText: givenText,
  canvas,
  apply,
  applyText,
  cancel,
  creation,
  relativeEntry,
  close,
  advance,
  onDraft,
  measurements,
  ...source
}: MeasurementBadgeProps & {
  measurement: CanvasMeasurement
  initialText?: string
  close: (focus?: boolean) => void
  advance: (reverse: boolean) => void
  /**
   * The typed text and its value (a length in mm, an angle in degrees; null while it does not
   * parse) on every change and on opening with `initialText`: a caller previews it (a PDF
   * dimension's ghost). A relative entry reports its result.
   */
  onDraft?: (value: number | null, text: string) => void
}) {
  const context = measurementContextOf(source)
  const [handed] = useState(() => (handedText?.id === measurement.id ? handedText.text : undefined))
  const initialText = givenText ?? handed
  useLayoutEffect(() => {
    if (handedText?.id === measurement.id) handedText = null
  }, [measurement.id])
  const relative = badgeReadsRelative(measurement, { relativeEntry, creation })
  const baseline = useRef({
    measurement,
    revision: context.revisionId,
    text: formatted(
      measurement.cursorReference ? { ...measurement, dimensionPrefix: undefined } : measurement,
      context,
    ),
    context,
  })
  const inputSeeded = useRef(false)
  const touched = useRef(false)
  const draft = useRef<MeasurementDraft | null>(null)
  if (!draft.current)
    draft.current = badgeDraft(
      measurement,
      context.revisionId,
      baseline.current.text,
      context,
      relative,
    )
  const typed = draft.current
  if (initialText !== undefined && !inputSeeded.current) {
    typed.setText(initialText)
    inputSeeded.current = true
    // Text typed on the canvas opened this editor: it is the user's value.
    touched.current = true
  }
  const commit = (text: string, reason: MeasurementApplyReason): string | null => {
    const base = baseline.current
    if (context.isStale(base.context)) return STALE_DRAFT_MESSAGE
    return commitBadge({
      measurement: base.measurement,
      text,
      baseText: base.text,
      draft: typed,
      baseRevision: base.revision,
      revision: context.revisionId,
      units: context,
      relative,
      creation,
      touched: touched.current,
      // An angle typed for a line without a pointer is held: placing now would make up its length.
      reason: reason === 'enter' && awaitsLength(base.measurement, measurements) ? 'blur' : reason,
      apply,
      applyText,
    })
  }
  // An editor opened with typed text previews it at once.
  useEffect(() => {
    if (onDraft && initialText !== undefined)
      onDraft(draftValue(measurement, initialText, typed, relative), initialText)
  }, [])
  const field = useMeasurementField({
    lifecycle: 'editor',
    displayText: initialText ?? baseline.current.text,
    mountSelection: initialText === undefined ? 'all' : 'end',
    onText: (text) => {
      touched.current = true
      typed.setText(text)
      if (onDraft) onDraft(draftValue(measurement, text, typed, relative), text)
    },
    commit,
    onCancel: () => {
      typed.cancel()
      if (creation) cancel?.()
    },
    onClose: (reason) => close(reason !== 'blur'),
    onAdvance: advance,
  })
  const text = field.text ?? initialText ?? baseline.current.text
  // The opening text is the shown value (a negative one starts with `−`), not a change.
  const readout =
    relative && !field.error && text !== baseline.current.text
      ? relativeReadout(measurement, text, typed, context)
      : null
  return (
    <>
      <MeasurementEditorInput
        field={field}
        label={measurement.label}
        className="measurement-editor"
        errorClassName="measurement-error"
        enterKeyHint="done"
        touch={{
          canvas,
          badge: measurement.guessed ? dockName(measurement) : badgeText(measurement, context),
          kind: keypadKind(measurement),
        }}
      />
      {readout !== null && (
        <span className="measurement-badge readonly" aria-label="Result">
          → {readout}
        </span>
      )}
    </>
  )
}

/**
 * Typed badge text as a value for `onDraft`: a length (through the badge's draft, so a relative
 * entry gives its result) or an angle; null when it does not parse.
 */
function draftValue(
  measurement: CanvasMeasurement,
  text: string,
  draft: MeasurementDraft,
  relative: boolean,
): number | null {
  if (measurement.kind === 'length') {
    const parsed = draft.parse(text)
    return parsed.ok ? parsed.millimeters : null
  }
  if (measurement.kind === 'angle') {
    const read = readBadgeDegrees(text, measurement.value, relative)
    return read.ok ? read.value : null
  }
  return null
}

/**
 * The badge menu of a labellable dimension (the smallest menu affordance: a tag glyph beside the
 * badge, like its action button): "Label as new parameter…" and "Label as <name>".
 */
function LabelMenu({
  measurement,
  onNew,
  onExisting,
}: {
  measurement: CanvasMeasurement
  onNew: () => void
  onExisting: (parameterId: string) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ViewportActionButton
          label={`Label ${measurement.label}`}
          data-dimension-label-menu={measurement.id}
        >
          <Tag size={11} aria-hidden="true" />
        </ViewportActionButton>
      </DropdownMenuTrigger>
      {/* The name prompt replaces the badge and takes the focus; the trigger is gone by then. */}
      <DropdownMenuContent align="start" onCloseAutoFocus={(event) => event.preventDefault()}>
        <DropdownMenuItem onSelect={onNew}>{LABEL_NEW_PARAMETER}</DropdownMenuItem>
        {measurement.labelMenu!.options.map((option) => (
          <DropdownMenuItem
            key={option.parameterId}
            onSelect={() => onExisting(option.parameterId)}
          >
            {labelAsText(option.name)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The name prompt of "Label as new parameter…", in place of the badge: Enter or Type creates a
 * type parameter, Instance an instance one; Escape closes it.
 */
function LabelPrompt({
  apply,
  close,
}: {
  apply: (target: DimensionLabelTarget) => string | null
  close: () => void
}) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const submit = (scope: 'type' | 'instance') => {
    if (!name.trim()) return setError('Name the parameter.')
    const message = apply({ create: { name: name.trim(), scope } })
    setError(message)
    if (!message) close()
  }
  return (
    <div className="measurement-editor measurement-label-prompt" data-dimension-label-prompt="">
      <input
        autoFocus
        enterKeyHint="done"
        aria-label="New parameter name"
        placeholder="Parameter name"
        value={name}
        onChange={(event) => {
          setName(event.target.value)
          setError(null)
        }}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Enter') {
            event.preventDefault()
            submit('type')
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            close()
          }
        }}
      />
      <ViewportActionButton label="Create a type parameter" onClick={() => submit('type')}>
        Type
      </ViewportActionButton>
      <ViewportActionButton label="Create an instance parameter" onClick={() => submit('instance')}>
        Instance
      </ViewportActionButton>
      {error && (
        <div className="measurement-error" role="alert">
          {error}
        </div>
      )}
    </div>
  )
}

/**
 * A connector label: the classification's symbol, tinted, beside the label (size, flow, fixture
 * units) on one line, small (`.connector-label`: the stack overflowed the badge and crowded small
 * fittings).
 */
function ConnectorLabelContent({
  label,
}: {
  label: NonNullable<CanvasMeasurement['connectorLabel']>
}) {
  const { symbol, lines } = label
  return (
    <span
      data-connector-label={symbol.kind}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 3, textAlign: 'left' }}
    >
      {symbol.path ? (
        <svg
          width={10}
          height={10}
          viewBox="0 0 16 16"
          aria-hidden="true"
          style={{ color: symbol.color, flex: 'none' }}
        >
          <path d={symbol.path} fill="none" stroke="currentColor" strokeWidth={1.75} />
        </svg>
      ) : symbol.text ? (
        <b aria-hidden="true" style={{ color: symbol.color }}>
          {symbol.text}
        </b>
      ) : null}
      <span>{lines.join(' ')}</span>
    </span>
  )
}

/**
 * The piping `+` (or `−`) of an open end, a fitting's side or opening: dragging it past the badge
 * drag threshold continues at once (the Pipe tool from that end) and the release places the first
 * point where it ends, as a click on the canvas; a click acts at once, with no menu (PDU63).
 */
function PipePlusButton({
  measurement,
  canvas,
  binding,
}: {
  measurement: CanvasMeasurement
  canvas: HTMLCanvasElement | null
  binding: PipePlusBadgeBinding
}) {
  const dragged = useRef(false)
  const target = plusTargetOf(measurement)
  if (!target) return null
  const minus = isMinusField(measurement.field)
  const press = (event: ReactPointerEvent<HTMLButtonElement>) => {
    dragged.current = false
    // An open end, a fitting's free opening (CR3) or a fixture's connector continues by a drag; a
    // fitting's free side and a coupling's `+` and `−` act on a click only (PDU63).
    const draws = target.kind !== 'fitting' || (target.unused !== undefined && !minus)
    if (event.button !== 0 || !draws || !canvas) return
    const down = event.nativeEvent
    const win = ownerWindow(canvas)
    const stop = () => {
      win.removeEventListener('pointermove', move, true)
      win.removeEventListener('pointerup', stop, true)
      win.removeEventListener('pointercancel', stop, true)
    }
    const move = (next: PointerEvent) => {
      if (next.pointerId !== down.pointerId) return
      if (!beyondDragThreshold(clientPoint(down), clientPoint(next), BADGE_DRAG_THROUGH)) return
      stop()
      dragged.current = true
      binding.drag(target)
      const release = (up: PointerEvent) => {
        if (up.pointerId !== down.pointerId) return
        win.removeEventListener('pointerup', release, true)
        win.removeEventListener('pointercancel', release, true)
        if (up.type !== 'pointerup') return
        const { clientX, clientY } = up
        // The release places the Pipe tool's first point there, as a click does.
        win.setTimeout(() =>
          canvas.dispatchEvent(
            new win.MouseEvent('click', { bubbles: true, cancelable: true, clientX, clientY }),
          ),
        )
      }
      win.addEventListener('pointerup', release, true)
      win.addEventListener('pointercancel', release, true)
    }
    win.addEventListener('pointermove', move, true)
    win.addEventListener('pointerup', stop, true)
    win.addEventListener('pointercancel', stop, true)
  }
  return (
    <ViewportActionButton
      label={measurement.actionLabel ?? measurement.label}
      className={PLUS_HANDLE_CLASS}
      data-pipe-plus={measurement.field}
      onPointerDown={press}
      onClick={() => {
        if (dragged.current) return
        // PDU63: a click acts at once, no menu (`PlusButtonBinding.click`).
        const refusal = binding.click(target)
        if (refusal) binding.onRefusal?.(refusal)
      }}
    >
      <PlusHandleGlyph minus={minus} />
    </ViewportActionButton>
  )
}

/** The class of a canvas `+` button (LCC14): the blue disc, not the gray badge look. */
const PLUS_HANDLE_CLASS = 'canvas-plus-handle'

/**
 * The look of every canvas `+`: a disc in the selection colour with the background ring and a `+`
 * (or `−`) in the background colour, centred in the button's `PLUS_HANDLE_STYLE.hitSizePx` square;
 * colours from the theme (styles.css).
 */
function PlusHandleGlyph({ minus = false }: { minus?: boolean }) {
  const { radiusPx: r, glyphHalfPx: g, glyphStrokePx, hitSizePx: size } = PLUS_HANDLE_STYLE
  return (
    <svg
      width={size}
      height={size}
      viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`}
      aria-hidden="true"
    >
      <circle
        r={r}
        className="canvas-plus-handle-disc"
        // Painted under the fill: only the outer half shows, the ring's width.
        strokeWidth={HANDLE_STYLE.ringWidthPx * 2}
      />
      <path
        d={minus ? `M${-g} 0H${g}` : `M${-g} 0H${g}M0 ${-g}V${g}`}
        className="canvas-plus-handle-mark"
        strokeWidth={glyphStrokePx}
        strokeLinecap="round"
      />
    </svg>
  )
}

/**
 * The mark at a line element's fixed end while its length or angle is typed (LCC4): the round
 * mark of a point that is no edit handle (a background disc with a selection-colour ring), passive.
 */
function FixedEndMark({
  id,
  x,
  y,
  register,
}: {
  id: string
  x: number
  y: number
  register: (node: HTMLDivElement | null) => void
}) {
  const r = HANDLE_STYLE.radiusPx
  const size = Math.ceil(r * 2 + 2)
  return (
    <div
      ref={register}
      data-measurement-mark={id}
      className="measurement-helper"
      style={{ left: x, top: y, pointerEvents: 'none' }}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`}>
        <circle r={r - 0.5} className="line-fixed-end-mark" strokeWidth={2} />
      </svg>
    </div>
  )
}
