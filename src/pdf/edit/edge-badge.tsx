/**
 * A badge on a selected area's edge, and its editor (items 2 and 3): the shared canvas badge look,
 * a click target over the canvas, whose press never reaches a markup's drag or the selection. The
 * editor is `MeasurementEditorInput` on a `useMeasurementField`, with the parse its caller gives:
 * depths and slopes read blank as "clear", which `BadgeEditor`'s length, angle and factor parses
 * refuse.
 */
import { useEffect, useRef, type MouseEvent, type RefObject, type SyntheticEvent } from 'react'
import type { Point2 } from '../../geometry/vec2'
import {
  MeasurementEditorInput,
  type MeasurementEditorTouch,
} from '../../ui/measurement-editor-input'
import { useMeasurementField } from '../../ui/use-measurement-field'
import type { EdgeBadgeTick, EdgeBadgeTone } from './edge-badge-inputs'

type DataAttributes = Record<`data-${string}`, string>

const stop = (event: SyntheticEvent) => event.stopPropagation()
/** A press and a click on a badge are the badge's own. */
const OWN_POINTER = { onPointerDown: stop, onClick: stop, onDoubleClick: stop, onContextMenu: stop }

export function PdfEdgeBadge(props: {
  text: string
  at: Point2
  /** The button's accessible name. */
  label: string
  title?: string | undefined
  /** A value worked out from others (a value that follows a source). */
  muted?: boolean
  /** One of the targets of the open editor. */
  marked?: boolean
  /** Absent: not editable, and the pointer passes through to the canvas. */
  onOpen?: (() => void) | undefined
  /** The pointer on and off an editable badge, for a peek's linger; the read-only one takes no pointer. */
  onPointerEnter?: (() => void) | undefined
  onPointerLeave?: (() => void) | undefined
  attributes: DataAttributes
}) {
  const className = `measurement-badge${props.muted ? ' follows' : ''}${
    props.marked ? ' ring-2 ring-primary' : ''
  }`
  const place = { left: props.at.x, top: props.at.y }
  if (!props.onOpen)
    return (
      <output
        className={`measurement-helper dimension ${className}`}
        style={place}
        title={props.title}
        {...props.attributes}
      >
        {props.text}
      </output>
    )
  const { onOpen } = props
  return (
    <div
      className="measurement-helper dimension"
      style={{ ...place, pointerEvents: 'auto' }}
      {...props.attributes}
      {...OWN_POINTER}
      onPointerEnter={props.onPointerEnter}
      onPointerLeave={props.onPointerLeave}
    >
      <button
        type="button"
        className={className}
        aria-label={props.label}
        title={props.title ?? `${props.label} · click to edit`}
        onClick={(event: MouseEvent) => {
          event.stopPropagation()
          if (!event.shiftKey) onOpen()
        }}
      >
        {props.text}
      </button>
    </div>
  )
}

/** Whether an editor's text writes: not if never touched, nor as it opened (a rounded value, a link). */
export function edgeBadgeTextWrites(entry: {
  touched: boolean
  text: string
  opened: string
  /** Several targets: typed text writes even when it reads as `opened`, which is only the first's. */
  writesSameText: boolean
}): boolean {
  if (!entry.touched) return false
  const text = entry.text.trim()
  return entry.writesSameText || !text || text !== entry.opened.trim()
}

const TICK_COLOUR: Record<EdgeBadgeTone, string | undefined> = {
  saved: undefined,
  'worked-out': 'text-muted-foreground',
  blank: 'text-(--severity-warning-fg)',
}

/**
 * A collapsed badge: a short mark across its edge, for an overlay's SVG, which is `text-primary`.
 * It takes no events: a press on it is a press on the line.
 */
export function PdfEdgeBadgeTicks({ ticks }: { ticks: readonly EdgeBadgeTick[] }) {
  return ticks.map(({ edge, tone, a, b }) => (
    <line
      key={edge}
      data-edge-badge-tick={edge}
      data-edge-badge-tick-tone={tone}
      className={TICK_COLOUR[tone]}
      x1={a.x}
      y1={a.y}
      x2={b.x}
      y2={b.y}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      pointerEvents="none"
    />
  ))
}

export function PdfEdgeBadgeEditor(props: {
  label: string
  /** The text it opens with, selected. */
  text: string
  at: Point2
  canvas: HTMLCanvasElement | null
  placeholder?: string
  /** The touch keypad's keys: a slope has none of its own (its `:` and words need the keyboard). */
  touch?: Pick<MeasurementEditorTouch, 'badge' | 'kind'>
  /** Leaving the field neither commits nor closes: a click elsewhere is the caller's to read. */
  keepOnBlur?: boolean
  /** Several targets: typed text writes even when it reads as `text`, which is only the first's. */
  writesSameText?: boolean
  /** Filled with what a click elsewhere runs: commits as Enter does; the refusal, or null once closed. */
  leaveRef?: RefObject<(() => string | null) | null>
  attributes: DataAttributes
  /** Applies typed text: blank means clear. The message to show keeps the editor open. */
  commit(text: string): string | null
  onClose(): void
  /** Called when it opens and closes (the pane hides the T and Fields buttons meanwhile). */
  onEditing?: ((open: boolean) => void) | undefined
}) {
  const { onEditing, canvas } = props
  useEffect(() => {
    onEditing?.(true)
    return () => onEditing?.(false)
  }, [onEditing])
  const touched = useRef(false)
  const field = useMeasurementField({
    lifecycle: 'editor',
    displayText: props.text,
    mountSelection: 'all',
    onText: () => {
      touched.current = true
    },
    commit: (text) =>
      edgeBadgeTextWrites({
        touched: touched.current,
        text,
        opened: props.text,
        writesSameText: !!props.writesSameText,
      })
        ? props.commit(text)
        : null,
    onClose: (reason) => {
      props.onClose()
      if (reason !== 'blur') canvas?.focus({ preventScroll: true })
    },
    onAdvance: () => props.onClose(),
  })
  if (props.leaveRef) props.leaveRef.current = field.commitOnLeave
  const inputProps = {
    ...field.inputProps,
    ...(props.placeholder ? { placeholder: props.placeholder } : {}),
    ...(props.keepOnBlur ? { onBlur: () => {} } : {}),
  }
  return (
    <div
      className="measurement-helper dimension"
      style={{ left: props.at.x, top: props.at.y, pointerEvents: 'auto' }}
      {...props.attributes}
      {...OWN_POINTER}
    >
      <MeasurementEditorInput
        field={{ ...field, inputProps }}
        label={props.label}
        className="measurement-editor"
        errorClassName="measurement-error"
        enterKeyHint="done"
        {...(props.touch ? { touch: { ...props.touch, canvas } } : {})}
      />
    </div>
  )
}
