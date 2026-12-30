/**
 * The inline text editor's frame, without any design code: a field over the canvas at the text's
 * insertion point, drawn at its on-screen size and rotation in Inter with the layout's line height,
 * so the typed lines sit where the text will draw them. The building editor's `TextEditorOverlay`
 * (`text-editor-overlay.tsx`) resolves a note's style and puts its parameter-token editor in the
 * frame; the PDF app uses the frame with the plain field (PDF-2 brief, P2-e; decision 3: markup
 * text is plain).
 *
 * The plain field is a `textarea`: Enter adds a line (commits with `singleLine`), ⌘/Ctrl+Enter or
 * a click outside commits, Escape cancels.
 */
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Vector3 } from 'three'
import { ANNOTATION_TEXT } from '../config/editor-policy'
import { layoutText, measureTextMm, textFace, type TextBox } from '../geometry/text-layout'
import type { Point2 } from '../geometry/vec2'
import { radToDeg } from '../units/angle'
import type { AnnotationSizingMode } from '../units/paper'
import type { SketchPlane } from '../editor/sketch/plane-types'
import { resolveSketchColor } from './sketch-style-core'
import { useSceneTheme } from './scene-theme'
import { useDomOverlay } from './use-dom-overlay'
import { projectToCanvas } from './interaction/screen-ray'
import { cameraZoom } from './primitives/zoom-scaled'

export type TextEditorAlign = 'left' | 'center' | 'right'
export type TextEditorAnchor = 'top' | 'middle' | 'bottom'

/** Where and how the edited text sits, in its view plane. */
export interface TextEditorFrameDraft {
  at: Point2
  rotationRad: number
  /** Wrap width in paper mm; absent: no wrapping. */
  widthMm?: number
  align: TextEditorAlign
  anchor: TextEditorAnchor
}

/** The resolved text style the field draws with (paper mm; a colour token or `#rrggbb`). */
export interface TextEditorFrameStyle {
  heightMm: number
  weight: 'regular' | 'bold'
  italic: boolean
  color: string
}

/** What the frame hands its field. */
export interface TextEditorFieldProps<V> {
  value: V
  autoFocus: true
  singleLine?: boolean
  label: string
  style: CSSProperties
  onChange: (value: V) => void
  onCommit: (value: V) => void
  onCancel: () => void
}

export interface TextEditorFrameProps<V> {
  draft: TextEditorFrameDraft
  /** The text when the editor opens. */
  initialText: V
  /** The text as typed, for layout (identity for plain strings). */
  preview: (value: V) => string
  style: TextEditorFrameStyle
  plane: SketchPlane
  /** The view's scale (model mm per paper mm). */
  scale: number
  mode?: AnnotationSizingMode
  singleLine?: boolean
  /** Accessible name of the field (default "Text note"). */
  label?: string
  /** The field; absent: the plain field (`PlainTextField`, strings only). */
  field?: (props: TextEditorFieldProps<V>) => ReactNode
  /**
   * The drawn text's extent for a value (paper mm at `style.heightMm`, origin on the insertion
   * point, x along the text, y up): the field is placed on it, so the surface sits where the canvas
   * draws the text (a rich note's `textNoteLayout(...).rich.textBox`). Absent: the frame lays the
   * preview out with `layoutText` and shifts the field by alignment and anchor.
   */
  textBox?: (value: V) => TextBox

  onChange?: (value: V) => void
  onCommit: (value: V) => void
  onCancel: () => void
}

interface Placement {
  x: number
  y: number
  angleDeg: number
  fontPx: number
}

const ALIGN_SHIFT = { left: '0%', center: '-50%', right: '-100%' } as const
const ANCHOR_SHIFT = { top: '0%', middle: '-50%', bottom: '-100%' } as const

/**
 * What a key does in the plain field: Escape cancels; Enter commits with ⌘/Ctrl or on a
 * single-line field and otherwise adds a line (null: the text area's own behaviour).
 */
export function plainFieldKey(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'isComposing'>,
  singleLine = false,
): 'commit' | 'cancel' | null {
  if (event.isComposing) return null
  if (event.key === 'Escape') return 'cancel'
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey || singleLine)) return 'commit'
  return null
}

/** The plain field: a `textarea` with the editor's keys; `placeholder` shows while it is empty. */
export function PlainTextField(props: TextEditorFieldProps<string> & { placeholder?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !props.autoFocus) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  // Only a blur of the mounted field in a live overlay commits. React StrictMode (dev) mounts the
  // overlay root twice and drops the first: the dropped field loses the focus to the new one (or
  // is removed while focused), and that blur would commit the empty text and close the editor the
  // moment it opens (`useDomOverlay` marks a dropped root `data-overlay-closed`).
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  return (
    <textarea
      ref={ref}
      aria-label={props.label}
      aria-multiline={!props.singleLine}
      data-text-editor="open"
      data-plain-text-editor="true"
      rows={1}
      spellCheck={false}
      placeholder={props.placeholder}
      value={props.value}
      style={props.style}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onChange={(event) => props.onChange(event.currentTarget.value)}
      onKeyDown={(event) => {
        event.stopPropagation()
        const action = plainFieldKey(
          {
            key: event.key,
            metaKey: event.metaKey,
            ctrlKey: event.ctrlKey,
            isComposing: event.nativeEvent.isComposing,
          },
          props.singleLine,
        )
        if (!action) return
        event.preventDefault()
        if (action === 'cancel') props.onCancel()
        else props.onCommit(event.currentTarget.value)
      }}
      onBlur={(event) => {
        const field = event.currentTarget
        if (mounted.current && field.isConnected && !field.closest('[data-overlay-closed]'))
          props.onCommit(field.value)
      }}
    />
  )
}

const plainField = (props: TextEditorFieldProps<unknown>) => (
  <PlainTextField {...(props as TextEditorFieldProps<string>)} />
)

/** Mounts the field over the canvas and keeps it on the text through pans and zooms. */
export function TextEditorFrame<V>(props: TextEditorFrameProps<V>) {
  const { camera, gl, size, invalidate } = useThree()
  const palette = useSceneTheme()
  const { draft, plane, style } = props
  const [value, setValue] = useState<V>(props.initialText)
  /** Where the field sits on screen for the current camera (CSS px, degrees, font px). */
  const measure = (): Placement => {
    const zoom = cameraZoom(camera)
    const project = (p: Point2) =>
      projectToCanvas(camera, size.width, size.height, new Vector3(...plane.toWorld(p)))
    const origin = project(draft.at)
    const along = project({
      x: draft.at.x + Math.cos(draft.rotationRad) * 1000,
      y: draft.at.y + Math.sin(draft.rotationRad) * 1000,
    })
    // `textDrawnScale` of `annotations/text-pick.ts`: the view scale at every zoom.
    const drawn = props.scale
    return {
      x: Math.round(origin.x * 10) / 10,
      y: Math.round(origin.y * 10) / 10,
      angleDeg:
        Math.round(radToDeg(Math.atan2(along.y - origin.y, along.x - origin.x)) * 100) / 100,
      fontPx: Math.round(style.heightMm * drawn * zoom * 100) / 100,
    }
  }
  // Measured at mount, not on the first frame: the field exists (and takes focus) in the same
  // commit that opens the editor, so typing right after the placing click lands in it even before
  // the demand frame loop draws. Frames keep it in place through pans and zooms.
  const [placement, setPlacement] = useState<Placement | null>(measure)
  useFrame(() => {
    const next = measure()
    if (
      !placement ||
      placement.x !== next.x ||
      placement.y !== next.y ||
      placement.angleDeg !== next.angleDeg ||
      placement.fontPx !== next.fontPx
    )
      setPlacement(next)
  })
  useEffect(() => invalidate(), [invalidate])
  // Measured in CSS px: the layout is linear in the height, so the paper wrap width scales by the
  // same factor as the height (drawn px per paper mm = fontPx / heightMm).
  const fontPx = placement?.fontPx ?? 0
  const pxPerPaperMm = fontPx / style.heightMm
  const face = textFace(style.weight, style.italic)
  const layout = layoutText({
    text: props.preview(value) || ' ',
    heightMm: Math.max(fontPx, 1e-6),
    weight: style.weight,
    italic: style.italic,
    align: draft.align,
    anchor: draft.anchor,
    ...(draft.widthMm !== undefined ? { widthMm: draft.widthMm * pxPerPaperMm } : {}),
  })
  // The drawn text's extent (a rich note's layout), in CSS px from the insertion point, y down.
  const box = props.textBox?.(value)
  const placed = box
    ? {
        left: box.minX * pxPerPaperMm,
        top: -box.maxY * pxPerPaperMm,
        width: (box.maxX - box.minX) * pxPerPaperMm,
        height: (box.maxY - box.minY) * pxPerPaperMm,
      }
    : null
  // The wrap width, or the widest typed line plus room for the caret.
  const widthPx =
    draft.widthMm !== undefined
      ? draft.widthMm * pxPerPaperMm
      : placed
        ? // Room for the caret only where it does not move the text (left aligned).
          placed.width + (draft.align === 'left' ? fontPx * 0.6 : 0)
        : Math.max(...layout.lines.map((line) => measureTextMm(line.text, face, fontPx))) +
          fontPx * 0.6
  const heightPx = placed ? placed.height : layout.lines.length * layout.lineHeightMm
  const field = props.field ?? (plainField as (props: TextEditorFieldProps<V>) => ReactNode)
  // A click outside the field commits through its blur (the canvas, a panel or the menu).
  useDomOverlay(
    gl.domElement.parentElement,
    placement ? (
      <div
        className="text-editor-overlay"
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}
      >
        <div
          style={{
            position: 'absolute',
            left: placement.x,
            top: placement.y,
            pointerEvents: 'auto',
            transformOrigin: '0 0',
            transform: placed
              ? `rotate(${placement.angleDeg}deg) translate(${placed.left}px, ${placed.top}px)`
              : `rotate(${placement.angleDeg}deg) translate(${ALIGN_SHIFT[draft.align]}, ${ANCHOR_SHIFT[draft.anchor]})`,
            minWidth: placed ? undefined : Math.max(widthPx, 120),
          }}
        >
          {field({
            value,
            label: props.label ?? 'Text note',
            autoFocus: true,
            singleLine: props.singleLine,
            onChange: (text) => {
              setValue(text)
              props.onChange?.(text)
            },
            onCommit: props.onCommit,
            onCancel: props.onCancel,
            style: {
              width: Math.max(widthPx, 4),
              minHeight: Math.max(heightPx, fontPx * ANNOTATION_TEXT.lineSpacing),
              margin: 0,
              padding: 0,
              border: 'none',
              outline: `1px dashed ${palette.selection}`,
              background: 'transparent',
              resize: 'none',
              overflow: 'hidden',
              whiteSpace: draft.widthMm !== undefined ? 'pre-wrap' : 'pre',
              fontFamily: 'Inter, system-ui, sans-serif',
              fontSize: fontPx,
              lineHeight: ANNOTATION_TEXT.lineSpacing,
              fontWeight: style.weight === 'bold' ? 700 : 400,
              fontStyle: style.italic ? 'italic' : 'normal',
              fontKerning: 'normal',
              textAlign: draft.align,
              color: resolveSketchColor(style.color, palette.sketchColors),
              pointerEvents: 'auto',
            },
          })}
        </div>
      </div>
    ) : null,
    { keep: true },
  )
  return null
}
