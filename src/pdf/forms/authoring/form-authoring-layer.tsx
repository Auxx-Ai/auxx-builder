/**
 * What the Edit form session draws over the pages (every field outlined in the selection blue with
 * its name at the top left, required fields with a `--destructive` dot; FA24's inline name badge;
 * `FA-d`). DOM over the canvas like B2's field layer (`../form-layer.tsx`), never drawn into tiles
 * or exports. The fields' own look is `FA-b`'s appearance builder; this layer only names and
 * outlines them.
 *
 * Mounted by the pane while the session runs, in the pane's positioned box, with the page view's
 * stack and camera. Pointer events pass through to the canvas (the session's tool picks), except
 * on the name badge.
 */
import { type CSSProperties, useEffect, useRef } from 'react'
import { type PageStack, pageToStack, type ViewportSize, visibleRect } from '../../view/page-layout'
import type { PdfCamera } from '../../workspace/contracts'
import type { PdfToolEvent } from '../../tools/common'
import type { PdfDocumentForm } from '../document-form'
import { stackToScreen } from '../placement'
import { type EditFormState, FORM_RENAME_FIELD, formRenameValue } from './edit-form-tool'
import { FORM_GRIPS, formGripPoint } from './session-edit'

const SELECTION = 'var(--info, rgb(59 130 246))'
const SELECTED_FILL = 'color-mix(in srgb, var(--info, rgb(59 130 246)) 16%, transparent)'
const REQUIRED = 'var(--destructive, rgb(220 38 38))'

/** One outlined box on screen, CSS px in the pane. */
export interface FormOutline {
  widgetId: string
  name: string
  required: boolean
  selected: boolean
  left: number
  top: number
  width: number
  height: number
}

/** The boxes of the fields on the pages in view, placed on screen. */
export function formOutlines(
  form: PdfDocumentForm,
  selection: readonly string[],
  stack: PageStack,
  camera: PdfCamera,
  viewport: ViewportSize,
): FormOutline[] {
  if (!form.hasFields) return []
  const view = visibleRect(camera, viewport)
  const selected = new Set(selection)
  const outlines: FormOutline[] = []
  for (const slot of stack.slots) {
    const top = Math.max(slot.top, slot.bottom)
    const bottom = Math.min(slot.top, slot.bottom)
    if (slot.right < view.minX || slot.left > view.maxX || top < view.minY || bottom > view.maxY)
      continue
    for (const { field, widget } of form.pageWidgets(slot.pageId)) {
      if (widget.hidden) continue
      const { box } = widget
      const corners = [
        { x: box.minX, y: box.minY },
        { x: box.maxX, y: box.minY },
        { x: box.maxX, y: box.maxY },
        { x: box.minX, y: box.maxY },
      ].map((p) => stackToScreen(camera, viewport, pageToStack(slot, p)))
      const xs = corners.map((p) => p.x)
      const ys = corners.map((p) => p.y)
      const left = Math.min(...xs)
      const topPx = Math.min(...ys)
      outlines.push({
        widgetId: widget.id,
        name: field.name,
        required: field.required,
        selected: selected.has(widget.id),
        left,
        top: topPx,
        width: Math.max(...xs) - left,
        height: Math.max(...ys) - topPx,
      })
    }
  }
  return outlines
}

export interface PdfFormAuthoringLayerProps {
  form: PdfDocumentForm
  state: EditFormState
  stack: PageStack
  camera: PdfCamera
  viewport: ViewportSize
  send(event: PdfToolEvent): void
}

export function PdfFormAuthoringLayer(props: PdfFormAuthoringLayerProps) {
  const { form, state } = props
  const outlines = formOutlines(form, state.selection, props.stack, props.camera, props.viewport)
  const badge = state.badge
    ? outlines.find((outline) => outline.widgetId === state.badge?.widgetId)
    : undefined
  // FA21: the grips of the single selected box while Select rests (corners and edge midpoints).
  const gripped =
    !state.tool &&
    !state.modify &&
    !state.align &&
    !state.match &&
    !state.press &&
    !state.preview &&
    state.selection.length === 1
      ? form.widgetById(state.selection[0])
      : undefined
  const slot = gripped ? props.stack.byId.get(gripped.widget.pageId) : undefined
  const grips =
    gripped && slot && !gripped.widget.locked
      ? FORM_GRIPS.map((grip) => ({
          grip,
          at: stackToScreen(
            props.camera,
            props.viewport,
            pageToStack(slot, formGripPoint(gripped.widget.box, grip)),
          ),
        }))
      : []
  return (
    <div
      className="pdf-form-authoring-layer"
      data-pdf-form-authoring=""
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}
    >
      {outlines.map((outline) => (
        <div
          key={outline.widgetId}
          data-pdf-form-outline={outline.name}
          data-widget-id={outline.widgetId}
          data-selected={outline.selected || undefined}
          style={outlineStyle(outline)}
        >
          <span
            style={{
              position: 'absolute',
              left: -1,
              bottom: '100%',
              padding: '0 3px',
              fontSize: 10,
              lineHeight: '13px',
              whiteSpace: 'nowrap',
              color: 'white',
              background: SELECTION,
              borderRadius: '2px 2px 0 0',
              opacity: outline.selected ? 1 : 0.85,
            }}
          >
            {outline.required && (
              <span
                aria-label="Required"
                style={{
                  display: 'inline-block',
                  width: 5,
                  height: 5,
                  marginRight: 3,
                  borderRadius: '50%',
                  background: REQUIRED,
                  verticalAlign: 'middle',
                }}
              />
            )}
            {outline.name}
          </span>
        </div>
      ))}
      {grips.map(({ grip, at }) => (
        <div
          key={grip}
          data-pdf-form-grip={grip}
          style={{
            position: 'absolute',
            left: at.x - 4,
            top: at.y - 4,
            width: 8,
            height: 8,
            boxSizing: 'border-box',
            border: `1px solid ${SELECTION}`,
            background: 'var(--background, white)',
          }}
        />
      ))}
      {badge && (
        <NameBadge
          key={badge.widgetId}
          outline={badge}
          onEnd={(name) =>
            props.send({
              type: 'typed',
              input: {
                field: FORM_RENAME_FIELD,
                value: name === null ? null : formRenameValue(badge.widgetId, name),
                commit: true,
              },
            })
          }
        />
      )}
    </div>
  )
}

const outlineStyle = (outline: FormOutline): CSSProperties => ({
  position: 'absolute',
  left: outline.left,
  top: outline.top,
  width: Math.max(outline.width, 2),
  height: Math.max(outline.height, 2),
  boxSizing: 'border-box',
  border: `${outline.selected ? 2 : 1}px solid ${SELECTION}`,
  background: outline.selected ? SELECTED_FILL : undefined,
})

/**
 * The inline name badge (FA24): opens on a placed box with its name selected; typing replaces it,
 * Enter or a click elsewhere accepts, Escape keeps the name.
 */
function NameBadge({ outline, onEnd }: { outline: FormOutline; onEnd(name: string | null): void }) {
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  const latest = useRef(onEnd)
  latest.current = onEnd
  useEffect(() => {
    const element = input.current
    if (!element) return
    element.focus({ preventScroll: true })
    element.select()
  }, [])
  const end = (name: string | null) => {
    if (done.current) return
    done.current = true
    latest.current(name)
  }
  return (
    <input
      ref={input}
      aria-label="Form field name"
      data-pdf-form-name-badge=""
      defaultValue={outline.name}
      spellCheck={false}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') {
          event.preventDefault()
          end(event.currentTarget.value)
        } else if (event.key === 'Escape') {
          event.preventDefault()
          end(null)
        }
      }}
      onBlur={(event) => end(event.currentTarget.value)}
      style={{
        position: 'absolute',
        left: outline.left,
        top: outline.top + outline.height + 4,
        minWidth: 120,
        height: 22,
        padding: '0 6px',
        fontSize: 12,
        pointerEvents: 'auto',
        border: `1px solid ${SELECTION}`,
        borderRadius: 4,
        background: 'var(--popover, white)',
        color: 'var(--popover-foreground, black)',
        boxShadow: '0 2px 6px rgb(0 0 0 / 0.2)',
      }}
    />
  )
}
