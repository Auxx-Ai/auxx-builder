/**
 * The field layer of the page view (`FORM-e`): the DOM over the canvas that shows the hovered and
 * focused form field and edits its value. Like the modify overlay it is positioned with the page's
 * view transform (`placement.ts`), so it follows pans and zooms and turns with the view's and the
 * page's rotation; it is mounted in the pane's positioned box beside the canvas, and a bridge in
 * the canvas (`PdfFormSceneBridge`, the page view's `overlays.tool` slot) hands it the stack and
 * camera.
 *
 * - **Picking** is the page interactions' (`formFields` of the page view, `pdfFormFieldPicks`):
 *   after the markups, only in the Select tool. A hover shows a light highlight on a fillable
 *   field (and the signature tooltip, F12); a click focuses the widget: a checkbox ticks and a
 *   radio button is chosen at once, a text field opens its input and a choice field its list.
 * - **Editors:** an `<input>` (a `<textarea>` for multiline) at the field's font size (auto: fitted,
 *   12 pt at most) scaled with the zoom, with `maxLength`, comb cells and password masking; Enter
 *   (one line), Tab, a click outside, a press on the canvas, a change of page or the editor going
 *   away commits, Escape cancels. Dropdowns and list boxes: the app's `Popover` with a `Command`
 *   list (an editable combo box takes the typed text; a multi-select list box commits its ticks
 *   when it closes). While a text editor is open, pdf.js leaves that field out of the drawing
 *   (`setEditingField`).
 * - **Keys:** the editors keep their keys from the app (its chords are off in a field). A focused
 *   widget without an editor takes Tab and Shift Tab (next and previous fillable field, F8, then the
 *   next page, scrolled into view), Space (tick, choose, open), Enter (open), the arrows (radio
 *   group, dropdown) and Escape (unfocus).
 * - **Formats** (FA25, FA27): a text field with a format (its file's `/AA` calls, or its own) opens
 *   with its saved value as typed (`fieldEditText`), filters keystrokes, asks for the numeric
 *   keyboard on touch, and a date field has a calendar in the app's popover. Enter and Tab commit
 *   only what the format and range accept: a refusal shows its reason under the editor, which stays
 *   open (Escape returns the earlier value); a click away with a refused value commits nothing and
 *   posts the reason. The value is saved unformatted.
 * - **Commits:** one undo step each (`commitFormValue`: nothing when the shown value is unchanged).
 * - **Highlight form fields** (F6, `FORM-f`): with the view toggle on, every fillable widget of the
 *   pages in view is tinted in the selection blue, a required one also outlined in `--destructive`.
 *   It is DOM over the canvas, so never drawn into tiles, thumbnails or exports.
 */
import { CalendarDays } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ownerDocument } from '../../app-windows/owner'
import type { PageContentOf } from '../store/types'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  COMMAND_FOOTER_CLASS,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '../../ui/components/command'
import { Calendar } from '../../ui/components/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { MM_PER_POINT } from '../../units/paper'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PageFormFieldPicks } from '../interaction/page-interactions'
import { usePdfPageScene } from '../interaction/page-scene-context'
import type { PdfPage } from '../model/document'
import type { PdfFormValue, PdfFormValues } from '../model/form'
import { type PageStack, type ViewportSize, visibleRect } from '../view/page-layout'
import type { PdfCamera } from '../workspace/contracts'
import type { PdfFormField, PdfFormFieldIndex, PdfFormWidget } from './field-cache'
import {
  clickedFormValue,
  commitFormValue,
  FIELD_LINE_HEIGHT,
  FIELD_PADDING_PT,
  fieldFontSizePt,
  formFieldEditable,
  formValueChecked,
  formValueChoices,
  formValueText,
  formWidgetFillable,
  radioWidgetOn,
  SIGNATURE_FIELD_TOOLTIP,
  shownFormValue,
  steppedOption,
  steppedRadioWidget,
} from './field-values'
import {
  type PdfFormFocusStore,
  type PdfFormWidgetRef,
  sameFormWidget,
  usePdfFormFocus,
} from './form-focus'
import { formDrawingOf } from './form-drawing'
import { adoptedFont } from './adopt'
import { FORM_CANVAS_FONTS } from './appearance-paint'
import { ownedFillWidgetPageId } from './owned-fill-index'
import {
  commitFieldInput,
  fieldEditText,
  fieldFormat,
  fieldInputMode,
  formatDateParts,
  keystrokeAccepted,
  parseDateText,
} from './formats'
import { placementShown, type WidgetPlacement, widgetPlacement } from './placement'
import { nextFormTabStop, tabStopRef } from './tab-order'

// ── The scene the layer is placed in ───────────────────────────────────────────────────────

/** What the layer reads of the page view's scene. */
export interface PdfFormScene {
  canvas: HTMLCanvasElement
  stack: PageStack
  camera: PdfCamera
  size: ViewportSize
}

export interface PdfFormSceneStore {
  get(): PdfFormScene | null
  set(scene: PdfFormScene | null): void
  subscribe(listener: () => void): () => void
}

export function createPdfFormSceneStore(): PdfFormSceneStore {
  let scene: PdfFormScene | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => scene,
    set(next) {
      if (
        next === scene ||
        (next &&
          scene &&
          next.canvas === scene.canvas &&
          next.stack === scene.stack &&
          next.camera === scene.camera &&
          next.size.width === scene.size.width &&
          next.size.height === scene.size.height)
      )
        return
      scene = next
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** In the canvas (the page view's `overlays.tool`): hands the layer the stack and camera. */
export function PdfFormSceneBridge({ store }: { store: PdfFormSceneStore }) {
  const scene = usePdfPageScene()
  const { canvas, stack, camera, size } = scene
  useEffect(() => {
    store.set({ canvas, stack, camera, size })
  }, [store, canvas, stack, camera, size])
  useEffect(() => () => store.set(null), [store])
  return null
}

// ── Focusing a widget ─────────────────────────────────────────────────────────────────────

/** What the layer and the picks act with. */
export interface PdfFormActions {
  fields: PdfFormFieldIndex | null
  values: PdfFormValues | undefined
  focus: PdfFormFocusStore
  run: PdfRunCommand
  /** The document is view only, or the form cannot be filled: nothing is editable. */
  readOnly: boolean
  /** Why the form cannot be filled (an encrypted file, F11): said when a field is clicked. */
  readOnlyReason?: string | null
  onMessage(message: string | null): void
  /**
   * A push button clicked or pressed with Space or Enter (form authoring FA28, `FA-k`): runs its
   * action. Absent: buttons are focused only.
   */
  onButton?(field: PdfFormField, widget: PdfFormWidget, pageId: string): void
  /**
   * A value written elsewhere than the document (a Set-linked field shown in its Set, FA36): the
   * refusal or null when written; undefined: the document's value is written as usual.
   */
  writeValue?(field: PdfFormField, value: PdfFormValue): string | null | undefined
}

/** Commits `value` of `field` (`commitFormValue`, or the actions' own writer). */
function commitFieldValue(actions: PdfFormActions, field: PdfFormField, value: PdfFormValue) {
  const elsewhere = actions.writeValue?.(field, value)
  return elsewhere !== undefined
    ? elsewhere
    : commitFormValue(actions.run, field, actions.values, value)
}

/** Whether a click on the widget runs a push button's action. */
const pressesButton = (
  actions: Pick<PdfFormActions, 'onButton'>,
  field: PdfFormField,
  widget: PdfFormWidget,
): boolean => field.kind === 'button' && !widget.hidden && !!actions.onButton

/** A widget reference of a field's widget on a page. */
export const widgetRef = (
  pageId: string,
  field: PdfFormField,
  widget: PdfFormWidget,
): PdfFormWidgetRef => ({
  name: field.name,
  pageId,
  sourceIndex: widget.sourceIndex,
  annotIndex: widget.annotIndex,
})

/** The field and widget a reference names, or null when the fields no longer have it. */
export function resolveWidget(
  fields: PdfFormFieldIndex | null,
  ref: PdfFormWidgetRef | null,
): { field: PdfFormField; widget: PdfFormWidget } | null {
  if (!fields || !ref) return null
  const hit = fields
    .pageWidgets(ref.sourceIndex, ref.pageId)
    .find((entry) => entry.widget.annotIndex === ref.annotIndex && entry.field.name === ref.name)
  return hit ?? null
}

/** Whether a widget can be filled here. */
export const widgetFillable = (
  actions: Pick<PdfFormActions, 'readOnly'>,
  field: PdfFormField,
  widget: PdfFormWidget,
): boolean => !actions.readOnly && formWidgetFillable(field, widget)

/**
 * Activates a widget (a click or a tap, F5): it takes the focus; a checkbox ticks and a radio
 * button is chosen (one undo step), a text or choice field opens its editor. Fields that cannot be
 * filled are focused only (the Inspector shows them).
 */
export function activateFormWidget(
  actions: PdfFormActions,
  pageId: string,
  field: PdfFormField,
  widget: PdfFormWidget,
  options: { touch?: boolean } = {},
): void {
  const ref = widgetRef(pageId, field, widget)
  if (pressesButton(actions, field, widget)) {
    actions.focus.focus(ref)
    actions.onButton?.(field, widget, pageId)
    return
  }
  if (!widgetFillable(actions, field, widget)) {
    if (actions.readOnlyReason && formWidgetFillable(field, widget))
      actions.onMessage(actions.readOnlyReason)
    actions.focus.focus(ref)
    return
  }
  const clicked = clickedFormValue(field, widget, actions.values)
  if (clicked !== null) {
    actions.onMessage(commitFieldValue(actions, field, clicked))
    actions.focus.focus(ref)
    return
  }
  actions.focus.focus(ref, { editing: true, touch: !!options.touch })
}

/** The page interactions' field picks over `actions` (read when called: always the latest). */
export function pdfFormFieldPicks(actions: () => PdfFormActions): PageFormFieldPicks {
  return {
    fields: () => actions().fields,
    hover(pick) {
      actions().focus.setHover(pick ? widgetRef(pick.pageId, pick.field, pick.widget) : null)
    },
    fillable: (pick) =>
      widgetFillable(actions(), pick.field, pick.widget) ||
      pressesButton(actions(), pick.field, pick.widget),
    click(pick, event) {
      const current = actions()
      if (!pick) {
        current.focus.blur()
        return
      }
      activateFormWidget(current, pick.pageId, pick.field, pick.widget, {
        touch: event.pointerType === 'touch',
      })
    },
  }
}

/**
 * Moves the focus to the next (`backwards`: previous) fillable widget in Tab order (F8): a text
 * field opens its editor; others are focused. Returns the stop, or null without one.
 */
export function focusNextFormField(
  actions: PdfFormActions,
  pages: readonly Pick<PdfPage, 'id' | 'sourceIndex'>[],
  current: PdfFormWidgetRef | null,
  backwards: boolean,
) {
  if (!actions.fields || actions.readOnly) return null
  const stop = nextFormTabStop(pages, actions.fields, current, backwards)
  const ref = stop ? tabStopRef(stop) : null
  // No other stop (the form's only field): the editor that Tab ended closes, the field focused. An
  // editor left open under the same focus would have ended already and drop what is typed next.
  const open = actions.focus.get().focus
  if (!stop || !ref || (open?.editing && sameFormWidget(ref, open))) {
    actions.focus.setEditing(false)
    return stop
  }
  actions.focus.focus(ref, { editing: stop.field.kind === 'text' })
  return stop
}

/**
 * An editor unmounted while open (the pane closed, its page left the window) has committed its
 * edit: the focus keeps the widget but no longer edits it, so the editor does not open again, and
 * take the keyboard, when the pane comes back. A focus already moved elsewhere is left alone.
 */
export function closeGoneEditor(focus: PdfFormFocusStore, editor: PdfFormWidgetRef): void {
  const open = focus.get().focus
  if (open?.editing && sameFormWidget(open, editor)) focus.setEditing(false)
}

// ── The layer ──────────────────────────────────────────────────────────────────────────────

export interface PdfFormLayerProps {
  scene: PdfFormSceneStore
  actions: PdfFormActions
  pages: readonly PdfPage[]
  /**
   * What each page is drawn from (`PdfPageViewProps.contentOf`): the edited field's page's reader
   * leaves the field out of its drawing.
   */
  contentOf: PageContentOf
  /** The Select tool runs here (no drawing tool, no pan): hover and focus show. */
  enabled: boolean
  /** View › Highlight form fields (F6): every fillable field of the pages in view tinted. */
  highlight?: boolean
  /** The presentation's current page: a change commits an open editor on another page. */
  currentPageId: string | null
  /** Shows a page with a point (page mm) of it at the pane's centre (Tab onto an unseen field). */
  onReveal(pageId: string, pointMm: { x: number; y: number }): void
}

const SELECTION = 'var(--info, rgb(59 130 246))'
const HOVER_FILL = 'color-mix(in srgb, var(--info, rgb(59 130 246)) 14%, transparent)'
const EDITOR_FILL = 'color-mix(in srgb, var(--info, rgb(59 130 246)) 6%, white)'
const HIGHLIGHT_FILL = 'color-mix(in srgb, var(--info, rgb(59 130 246)) 12%, transparent)'
const REQUIRED_OUTLINE = 'var(--destructive, rgb(220 38 38))'

/** A widget the highlight tints: its key, placement and whether its field is required. */
interface HighlightedWidget {
  key: string
  name: string
  required: boolean
  placement: WidgetPlacement
}

/** The fillable widgets of the pages in view (F6), placed on screen. */
export function highlightedWidgets(
  scene: Pick<PdfFormScene, 'stack' | 'camera' | 'size'>,
  actions: Pick<PdfFormActions, 'fields' | 'readOnly'>,
): HighlightedWidget[] {
  const fields = actions.fields
  if (!fields?.hasFields) return []
  const view = visibleRect(scene.camera, scene.size)
  const shown: HighlightedWidget[] = []
  for (const slot of scene.stack.slots) {
    const top = Math.max(slot.top, slot.bottom)
    const bottom = Math.min(slot.top, slot.bottom)
    if (slot.right < view.minX || slot.left > view.maxX || top < view.minY || bottom > view.maxY)
      continue
    for (const { field, widget } of fields.pageWidgets(slot.sourceIndex, slot.pageId)) {
      if (!widgetFillable(actions, field, widget)) continue
      shown.push({
        key: `${slot.pageId}:${widget.annotIndex}`,
        name: field.name,
        required: field.required,
        placement: widgetPlacement(slot, widget, scene.camera, scene.size),
      })
    }
  }
  return shown
}

/** The CSS box of a placement: centred on the widget, turned with its text. */
const boxStyle = (p: WidgetPlacement): CSSProperties => ({
  position: 'absolute',
  left: p.x,
  top: p.y,
  width: Math.max(p.width, 1),
  height: Math.max(p.height, 1),
  transform: `translate(-50%, -50%) rotate(${p.angleDeg}deg)`,
  boxSizing: 'border-box',
})

/** Whether the focus may move into the layer without taking it from another field or panel. */
function focusIsFree(canvas: HTMLCanvasElement | null, layer: HTMLElement | null): boolean {
  const doc = ownerDocument(canvas ?? layer)
  const active = doc.activeElement
  return (
    !active ||
    active === doc.body ||
    active === canvas ||
    (!!layer && layer.contains(active)) ||
    !active.isConnected
  )
}

/**
 * How an editor closed: committed by Enter, a click outside or Tab (`next`, `previous`), cancelled
 * by Escape, or `gone` (unmounted while open: commits and leaves the focus alone).
 */
type EditorEnd = 'enter' | 'blur' | 'next' | 'previous' | 'cancel' | 'gone'

export function PdfFormLayer(props: PdfFormLayerProps) {
  const { actions, enabled } = props
  const scene = useSyncExternalStore(props.scene.subscribe, props.scene.get, props.scene.get)
  const { focus, hover } = usePdfFormFocus(actions.focus)
  const latest = useRef(props)
  latest.current = props
  const layer = useRef<HTMLDivElement>(null)
  /** Commits the open editor (a press on the canvas, a change of page); null without one. */
  const commitEditor = useRef<(() => void) | null>(null)

  const focused = resolveWidget(actions.fields, focus)
  const hovered = enabled ? resolveWidget(actions.fields, hover) : null
  const canvas = scene?.canvas ?? null

  // A press on the canvas commits an open editor before the click acts (another field, nothing).
  useEffect(() => {
    if (!canvas) return
    const down = () => commitEditor.current?.()
    canvas.addEventListener('pointerdown', down, { capture: true })
    return () => canvas.removeEventListener('pointerdown', down, { capture: true })
  }, [canvas])
  // A change of page commits an editor open on another page.
  const currentPageId = props.currentPageId
  useEffect(() => {
    const open = latest.current.actions.focus.get().focus
    if (open?.editing && currentPageId && open.pageId !== currentPageId) commitEditor.current?.()
  }, [currentPageId])
  // Leaving the Select tool drops the focus.
  useEffect(() => {
    if (!enabled) {
      commitEditor.current?.()
      latest.current.actions.focus.blur()
      latest.current.actions.focus.setHover(null)
    }
  }, [enabled])
  // The signature field's tooltip (F12).
  const signatureHover = hovered?.field.kind === 'signature'
  useEffect(() => {
    if (!canvas || !signatureHover) return
    const before = canvas.title
    canvas.title = SIGNATURE_FIELD_TOOLTIP
    canvas.dataset.formFieldTooltip = 'signature'
    return () => {
      canvas.title = before
      canvas.dataset.formFieldTooltip = ''
    }
  }, [canvas, signatureHover])
  // pdf.js leaves the field being typed in out of the drawing; the editor covers it.
  const editingName =
    focus?.editing && focused?.field.kind === 'text' && !actions.readOnly ? focus.name : null
  const reader = focus ? (props.contentOf(focus.pageId)?.reader ?? null) : null
  useEffect(() => {
    if (!reader || !editingName) return
    const drawing = formDrawingOf(reader)
    drawing.setEditingField(editingName)
    return () => drawing.setEditingField(null)
  }, [reader, editingName])

  if (!scene || !actions.fields) return null
  const place = (ref: PdfFormWidgetRef, widget: PdfFormWidget) => {
    const slot = scene.stack.byId.get(ref.pageId)
    return slot ? widgetPlacement(slot, widget, scene.camera, scene.size) : null
  }

  const end = (how: EditorEnd, editor: PdfFormWidgetRef) => {
    const current = latest.current
    const open = current.actions.focus.get().focus
    if (how === 'gone') {
      closeGoneEditor(current.actions.focus, editor)
      return
    }
    if (how === 'next' || how === 'previous') {
      const stop = focusNextFormField(current.actions, current.pages, open, how === 'previous')
      if (stop) {
        const shown = scene.stack.byId.get(stop.pageId)
        const placement = shown
          ? widgetPlacement(shown, stop.widget, scene.camera, scene.size)
          : null
        if (!placement || !placementShown(placement, scene.size)) {
          const box = stop.widget.rectMm
          current.onReveal(stop.pageId, {
            x: (box.minX + box.maxX) / 2,
            y: (box.minY + box.maxY) / 2,
          })
        }
      }
      return
    }
    current.actions.focus.setEditing(false)
  }
  const commit = (field: PdfFormField, value: PdfFormValue) => {
    const current = latest.current.actions
    current.onMessage(commitFieldValue(current, field, value))
  }

  const focusPlacement = focus && focused ? place(focus, focused.widget) : null
  const hoverPlacement =
    hover &&
    hovered &&
    !sameFormWidget(hover, focus) &&
    widgetFillable(actions, hovered.field, hovered.widget)
      ? place(hover, hovered.widget)
      : null
  const fillable = !!focused && widgetFillable(actions, focused.field, focused.widget)
  const editing = !!focus?.editing && fillable
  const kind = focused?.field.kind

  return (
    <div
      ref={layer}
      className="pdf-form-layer"
      data-pdf-form-layer=""
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}
    >
      {props.highlight &&
        highlightedWidgets(scene, actions).map((shown) => (
          <div
            key={shown.key}
            data-pdf-form-highlight={shown.name}
            data-required={shown.required || undefined}
            style={{
              ...boxStyle(shown.placement),
              background: HIGHLIGHT_FILL,
              ...(shown.required ? { outline: `1px solid ${REQUIRED_OUTLINE}` } : {}),
            }}
          />
        ))}
      {hoverPlacement && (
        <div
          data-pdf-form-hover={hover?.name}
          style={{
            ...boxStyle(hoverPlacement),
            background: HOVER_FILL,
            outline: `1px solid ${SELECTION}`,
          }}
        />
      )}
      {focus && focused && focusPlacement && editing && kind === 'text' && (
        <FieldTextEditor
          key={`text:${focus.pageId}:${focus.annotIndex}`}
          field={focused.field}
          widget={focused.widget}
          placement={focusPlacement}
          initial={formValueText(shownFormValue(focused.field, actions.values))}
          commitRef={commitEditor}
          onEnd={(value, how) => {
            if (how !== 'cancel') {
              // A value the format or range refuses is not committed (FA25); the editor keeps
              // it open on Enter and Tab, so only a click away or a change of page gets here.
              const outcome = commitFieldInput(fieldFormat(focused.field), value)
              if (outcome.ok) commit(focused.field, outcome.value)
              else latest.current.actions.onMessage(outcome.reason)
            }
            end(how, focus)
          }}
        />
      )}
      {focus &&
        focused &&
        focusPlacement &&
        editing &&
        (kind === 'dropdown' || kind === 'listbox') && (
          <FieldChoiceEditor
            key={`choice:${focus.pageId}:${focus.annotIndex}`}
            field={focused.field}
            placement={focusPlacement}
            value={shownFormValue(focused.field, actions.values)}
            commitRef={commitEditor}
            onEnd={(value, how) => {
              if (value !== null && how !== 'cancel') commit(focused.field, value)
              end(how, focus)
            }}
          />
        )}
      {focus && focused && focusPlacement && !(editing && kind === 'text') && (
        <FieldFocusRing
          key={`ring:${focus.pageId}:${focus.annotIndex}`}
          field={focused.field}
          widget={focused.widget}
          placement={focusPlacement}
          checked={fieldChecked(focused.field, focused.widget, actions.values)}
          // The list's popover holds the keys while it is open.
          takeFocus={!editing}
          canvas={canvas}
          layer={layer}
          onKey={(event) => {
            const key = focusKey(event)
            if (!key) return
            event.preventDefault()
            event.stopPropagation()
            const current = latest.current.actions
            const { field, widget } = focused
            const can = widgetFillable(current, field, widget)
            if (key === 'escape') current.focus.blur()
            else if (key === 'next' || key === 'previous') end(key, focus)
            else if ((key === 'toggle' || key === 'open') && pressesButton(current, field, widget))
              current.onButton?.(field, widget, focus.pageId)
            else if (!can) return
            else if (key === 'toggle') {
              const clicked = clickedFormValue(field, widget, current.values)
              if (clicked !== null) commit(field, clicked)
              else current.focus.setEditing(true)
            } else if (key === 'open') {
              if (field.kind !== 'checkbox' && field.kind !== 'radio')
                current.focus.setEditing(true)
            } else if (field.kind === 'radio') {
              const next = steppedRadioWidget(field, widget, key === 'forward' ? 1 : -1)
              if (!next?.onValue) return
              commit(field, { radio: next.onValue })
              const page = current.focus.get().focus?.pageId ?? focus.pageId
              // A button on another page of the group: its page as the focus; a page the document
              // does not show keeps the focus here (it would ring the other page's box on this one).
              // An owned form's widget knows its document page.
              const pageId =
                ownedFillWidgetPageId(next) ??
                (next.sourceIndex === widget.sourceIndex
                  ? page
                  : latest.current.pages.find((p) => p.sourceIndex === next.sourceIndex)?.id)
              if (pageId) current.focus.focus(widgetRef(pageId, field, next))
            } else if (field.kind === 'dropdown') {
              const option = steppedOption(field, current.values, key === 'forward' ? 1 : -1)
              if (option !== null) commit(field, option)
            }
          }}
        />
      )}
    </div>
  )
}

/** A checkbox's tick or a radio button's choice, for the ring's `aria-checked`. */
function fieldChecked(
  field: PdfFormField,
  widget: PdfFormWidget,
  values: PdfFormValues | undefined,
): boolean | undefined {
  const value = shownFormValue(field, values)
  if (field.kind === 'checkbox') return formValueChecked(value)
  if (field.kind === 'radio') return radioWidgetOn(widget, value)
  return undefined
}

type FocusKey = 'next' | 'previous' | 'toggle' | 'open' | 'forward' | 'back' | 'escape'

/** What a key does to a focused widget without an editor (F8), or null (the app's). */
export function focusKey(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'>,
): FocusKey | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null
  switch (event.key) {
    case 'Tab':
      return event.shiftKey ? 'previous' : 'next'
    case ' ':
      return 'toggle'
    case 'Enter':
      return 'open'
    case 'ArrowDown':
    case 'ArrowRight':
      return 'forward'
    case 'ArrowUp':
    case 'ArrowLeft':
      return 'back'
    case 'Escape':
      return 'escape'
    default:
      return null
  }
}

const FIELD_ROLE: Partial<Record<PdfFormField['kind'], string>> = {
  checkbox: 'checkbox',
  radio: 'radio',
  dropdown: 'combobox',
  listbox: 'listbox',
  text: 'textbox',
}

/** The focused widget without an editor: a ring that holds the keyboard focus. */
function FieldFocusRing(props: {
  field: PdfFormField
  widget: PdfFormWidget
  placement: WidgetPlacement
  checked: boolean | undefined
  takeFocus: boolean
  canvas: HTMLCanvasElement | null
  layer: { current: HTMLElement | null }
  onKey(event: ReactKeyboardEvent<HTMLDivElement>): void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { takeFocus, canvas, layer } = props
  useLayoutEffect(() => {
    if (takeFocus && focusIsFree(canvas, layer.current)) ref.current?.focus({ preventScroll: true })
  }, [takeFocus, canvas, layer])
  const role = FIELD_ROLE[props.field.kind]
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role={role ?? 'group'}
      aria-label={props.field.name}
      aria-checked={props.checked}
      aria-readonly={!formFieldEditable(props.field) || undefined}
      data-pdf-form-focus={props.field.name}
      data-pdf-form-kind={props.field.kind}
      style={{
        ...boxStyle(props.placement),
        outline: `2px solid ${SELECTION}`,
        outlineOffset: 1,
        borderRadius: 1,
      }}
      onKeyDown={props.onKey}
      // Space ticks here; its key-up must not reach the Select tool's Space (window, key-up).
      onKeyUp={(event) => {
        if (event.key === ' ') event.stopPropagation()
      }}
    />
  )
}

/** Commits an editor once: blur, keys, canvas presses and unmounting all end it. */
function useEditorEnd<V>(
  value: V,
  commitRef: { current: (() => void) | null },
  onEnd: (value: V, how: EditorEnd) => void,
) {
  const done = useRef(false)
  const latest = useRef({ value, onEnd })
  latest.current = { value, onEnd }
  const finish = (how: EditorEnd, override?: V) => {
    if (done.current) return
    done.current = true
    latest.current.onEnd(override === undefined ? latest.current.value : override, how)
  }
  const finishRef = useRef(finish)
  finishRef.current = finish
  useEffect(() => {
    done.current = false
    const commit = () => finishRef.current('blur')
    commitRef.current = commit
    return () => {
      if (commitRef.current === commit) commitRef.current = null
      // Going away (the page left the window, the field's page was removed) commits the edit.
      if (!done.current) {
        done.current = true
        latest.current.onEnd(latest.current.value, 'gone')
      }
    }
  }, [commitRef])
  return finish
}

/** A text field's input in place (one line, multiline, comb, password; formats, FA27). */
function FieldTextEditor(props: {
  field: PdfFormField
  widget: PdfFormWidget
  placement: WidgetPlacement
  initial: string
  commitRef: { current: (() => void) | null }
  onEnd(value: string, how: EditorEnd): void
}) {
  const { field, widget, placement } = props
  const format = fieldFormat(field)
  const [draft, setDraft] = useState(() => fieldEditText(format, props.initial))
  const [refusal, setRefusal] = useState<string | null>(null)
  const finish = useEditorEnd(draft, props.commitRef, props.onEnd)
  /** Enter and Tab commit only what the format and range accept (FA25). */
  const commitOrRefuse = (how: EditorEnd, text = draft) => {
    const outcome = commitFieldInput(format, text)
    if (!outcome.ok) {
      setRefusal(outcome.reason)
      return
    }
    finish(how, text)
  }
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  const fontPx = fieldFontSizePt(field, widget) * MM_PER_POINT * placement.pxPerMm
  const padPx = FIELD_PADDING_PT * MM_PER_POINT * placement.pxPerMm
  const maxLength = field.maxLength && field.maxLength > 0 ? field.maxLength : undefined
  const comb = !!field.comb && !!maxLength && !field.multiline
  const cell = comb && maxLength ? placement.width / maxLength : 0
  const style: CSSProperties = {
    ...boxStyle(placement),
    pointerEvents: 'auto',
    margin: 0,
    padding: field.multiline ? padPx : `0 ${padPx}px`,
    border: 'none',
    outline: `2px solid ${refusal ? REQUIRED_OUTLINE : SELECTION}`,
    borderRadius: 1,
    background: EDITOR_FILL,
    color: '#000',
    resize: 'none',
    overflow: 'hidden',
    fontFamily: FORM_CANVAS_FONTS[adoptedFont(widget.fontName)],
    fontSize: fontPx,
    lineHeight: FIELD_LINE_HEIGHT,
    textAlign: widget.align,
    ...(comb
      ? {
          fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
          letterSpacing: Math.max(0, cell - fontPx * 0.6),
          padding: `0 0 0 ${Math.max(0, (cell - fontPx * 0.6) / 2)}px`,
          textAlign: 'left',
          backgroundImage: `repeating-linear-gradient(to right, transparent 0 ${cell - 1}px, rgb(0 0 0 / 0.25) ${cell - 1}px ${cell}px)`,
        }
      : {}),
  }
  const keyDown = (event: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      finish('cancel')
    } else if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      commitOrRefuse(event.shiftKey ? 'previous' : 'next')
    } else if (
      event.key === 'Enter' &&
      (!field.multiline || event.metaKey || event.ctrlKey) &&
      !event.shiftKey
    ) {
      event.preventDefault()
      commitOrRefuse('enter')
    }
  }
  const common = {
    'aria-label': field.name,
    'aria-invalid': refusal ? true : undefined,
    'data-pdf-form-editor': field.name,
    spellCheck: false,
    maxLength,
    inputMode: fieldInputMode(format),
    value: draft,
    style,
    onChange: (event: { currentTarget: { value: string } }) => {
      const next = event.currentTarget.value
      // The format's keystroke filter (`AF*_Keystroke`): a refused keystroke changes nothing.
      if (!keystrokeAccepted(format, next)) return
      setDraft(next)
      setRefusal(null)
    },
    onKeyDown: keyDown,
    onPointerDown: (event: { stopPropagation(): void }) => event.stopPropagation(),
    // A click outside commits (not the blur of a field being removed, nor a click in the date
    // picker, which keeps the focus).
    onBlur: (event: { currentTarget: HTMLElement }) => {
      if (event.currentTarget.isConnected) finish('blur')
    },
  }
  // The refusal and the date button sit in the widget's own frame (turned with its text).
  const frame: CSSProperties = { ...boxStyle(placement), pointerEvents: 'none' }
  return (
    <>
      {field.multiline ? (
        <textarea ref={ref} {...common} />
      ) : (
        <input
          ref={ref}
          type={field.password ? 'password' : 'text'}
          autoComplete="off"
          {...common}
        />
      )}
      {(format?.kind === 'date' || refusal) && (
        <div aria-hidden={!refusal || undefined} style={frame}>
          {format?.kind === 'date' && (
            <FieldDatePicker
              field={field}
              pattern={format.pattern}
              draft={draft}
              placement={placement}
              onPick={(text) => {
                setDraft(text)
                setRefusal(null)
                finish('enter', text)
              }}
            />
          )}
          {refusal && (
            <div
              role="alert"
              data-pdf-form-refusal={field.name}
              className="w-max max-w-72 rounded-md bg-destructive px-1.5 py-0.5 text-xs text-white shadow-sm"
              style={{ position: 'absolute', left: 0, top: '100%', marginTop: 2 }}
            >
              {refusal}
            </div>
          )}
        </div>
      )}
    </>
  )
}

/** A date field's calendar (FA27): a button at the editor's right end opens the app's popover. */
function FieldDatePicker(props: {
  field: PdfFormField
  pattern: string
  draft: string
  placement: WidgetPlacement
  onPick(text: string): void
}) {
  const { placement } = props
  const [open, setOpen] = useState(false)
  const parsed = parseDateText(props.draft, props.pattern)
  const selected = parsed ? new Date(parsed.year, parsed.month - 1, parsed.day) : undefined
  const size = Math.max(14, Math.min(24, placement.height))
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Choose a date for ${props.field.name}`}
          data-pdf-form-date-picker={props.field.name}
          // The input keeps the focus, so the editor stays open.
          onPointerDown={(event) => {
            event.preventDefault()
            event.stopPropagation()
          }}
          onMouseDown={(event) => event.preventDefault()}
          style={{
            position: 'absolute',
            left: '100%',
            top: '50%',
            marginLeft: 2,
            marginTop: -size / 2,
            width: size,
            height: size,
            pointerEvents: 'auto',
            display: 'grid',
            placeItems: 'center',
            borderRadius: 4,
            background: EDITOR_FILL,
            outline: `1px solid ${SELECTION}`,
            color: '#000',
          }}
        >
          <CalendarDays size={Math.round(size * 0.7)} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto p-1"
        data-pdf-form-calendar={props.field.name}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <Calendar
          mode="single"
          captionLayout="dropdown"
          fixedWeeks
          keepFocus
          selected={selected}
          onSelect={(date) => {
            setOpen(false)
            props.onPick(
              formatDateParts(
                {
                  year: date.getFullYear(),
                  month: date.getMonth() + 1,
                  day: date.getDate(),
                  // A time already typed is kept.
                  hour: parsed?.hour ?? 0,
                  minute: parsed?.minute ?? 0,
                  second: parsed?.second ?? 0,
                },
                props.pattern,
              ),
            )
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** The value a choice is committed as. */
const MULTI_DONE = '__pdf-form-done'

/** A dropdown's or list box's list in the app's popover, anchored on the widget. */
function FieldChoiceEditor(props: {
  field: PdfFormField
  placement: WidgetPlacement
  value: PdfFormValue | null
  commitRef: { current: (() => void) | null }
  onEnd(value: PdfFormValue | null, how: EditorEnd): void
}) {
  const { field } = props
  const multi = field.kind === 'listbox' && !!field.multiSelect
  const options = field.options ?? []
  const current = formValueText(props.value)
  const [ticks, setTicks] = useState<string[]>(() => formValueChoices(props.value))
  const [search, setSearch] = useState('')
  // A multi-select list commits its ticks when it closes; others commit on a choice.
  const pending = multi ? (ticks as PdfFormValue) : null
  const finish = useEditorEnd<PdfFormValue | null>(pending, props.commitRef, props.onEnd)
  const choose = (value: string) => {
    if (multi) {
      setTicks((list) =>
        list.includes(value) ? list.filter((v) => v !== value) : [...list, value],
      )
      return
    }
    finish('enter', field.kind === 'listbox' ? [value] : value)
  }
  const chosen = (value: string) =>
    multi
      ? ticks.includes(value)
      : field.kind === 'listbox'
        ? formValueChoices(props.value).includes(value)
        : current === value
  const typed = search.trim()
  const typedNew =
    field.kind === 'dropdown' &&
    !!field.editable &&
    !!typed &&
    !options.some((option) => option.label === typed || option.exportValue === typed)
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) finish(multi ? 'enter' : 'cancel')
      }}
    >
      <PopoverTrigger asChild>
        <div
          aria-hidden
          data-pdf-form-anchor={field.name}
          style={{ ...boxStyle(props.placement), pointerEvents: 'none' }}
        />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="min-w-56 p-0"
        data-pdf-form-choices={field.name}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <Command
          defaultValue={multi ? undefined : current}
          onKeyDown={(event) => {
            if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
              event.preventDefault()
              event.stopPropagation()
              finish(event.shiftKey ? 'previous' : 'next')
            } else if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              finish(multi ? 'enter' : 'cancel')
            }
          }}
        >
          <CommandInput
            aria-label={`${field.name} choices`}
            placeholder={field.editable ? 'Type or choose…' : 'Search…'}
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            {!typedNew && <CommandEmpty>No choices found</CommandEmpty>}
            <CommandGroup>
              {typedNew && (
                <CommandItem value={typed} onSelect={() => finish('enter', typed)}>
                  Use “{typed}”
                </CommandItem>
              )}
              {options.map((option) => (
                <CommandDetailItem
                  key={option.exportValue}
                  value={option.exportValue}
                  keywords={[option.label]}
                  data-option-value={option.exportValue}
                  title={option.label || option.exportValue}
                  selected={chosen(option.exportValue)}
                  selectionMode={multi ? 'checkbox' : 'check'}
                  onSelect={() => choose(option.exportValue)}
                />
              ))}
            </CommandGroup>
          </CommandList>
          {multi && (
            <CommandGroup forceMount className={COMMAND_FOOTER_CLASS}>
              <CommandItem forceMount value={MULTI_DONE} onSelect={() => finish('enter')}>
                Done
              </CommandItem>
            </CommandGroup>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  )
}
