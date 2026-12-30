/**
 * Hide similar, the pointer tool beside Inspect: the same gestures (IN2) on the PDF's own drawing.
 * A click takes what lies under it, a drag a window: left to right what is wholly inside, right to
 * left what the window crosses. Shift-click leaves one match out of the group and takes it back. It
 * commits nothing: what it finds goes to the tab's hidden set through `HH` and `HI`, which are
 * session only.
 *
 * Pointer moves change no state, so a hover renders nothing (`toolStepUnchanged`): the overlay
 * answers it on its own canvas.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { PdfBox } from '../../../integrations/pdf'
import { PDF_HIDE_SIMILAR } from '../../../config/pdf-policy'
import { NO_TOUCH_KEYS } from '../../../shell/tools/hosted-tool-traits'
import type { DrawingPreset } from '../../drawing/similar-types'
import { stackToPageMm } from '../../view/page-layout'
import {
  PDF_DRAWING_TRAITS,
  type PdfHostedTool,
  type PdfToolStatusField,
  pageUnderPoint,
} from '../common'
import { inspectBox, windowGuides } from '../inspect/inspect-tool'

export const PDF_HIDE_SIMILAR_TOOL_ID = 'pdf-hide-similar'

/** Typed input of the card and the app: see `reduce`. */
export const HIDE_SIMILAR_CLEAR_FIELD = 'similar.clear'
export const HIDE_SIMILAR_SEED_FIELD = 'similar.seed'
export const HIDE_SIMILAR_BOX_FIELD = 'similar.box'
const HIDE_SIMILAR_PRESET_FIELD = 'similar.preset:'
/** The app, when the hidden set or the page changed: the host reads the bar again on a new state. */
export const HIDE_SIMILAR_PRESETS_CHANGED_FIELD = 'similar.presets'

/** A preset's button in the action bar, for the current page. */
export interface HideSimilarPresetButton {
  preset: DrawingPreset
  label: string
  /** It hides on this page now. */
  on: boolean
  disabledReason?: string
}

/** What the action bar's preset buttons read and do, from the app. */
export interface HideSimilarPresets {
  buttons(): readonly HideSimilarPresetButton[]
  toggle(preset: DrawingPreset): void
}

let run = 0

/** What a click or a window took. */
export interface HideSimilarGesture {
  id: string
  pageId: string
  boxMm: PdfBox
  /** A click's point; a window has none. */
  point?: Point2
  /** How far from a click's point counts, page mm. */
  reachMm: number
  crossing: boolean
}

/** A gesture from outside the tool: Hide similar on an Inspect card. */
export type HideSimilarSeed = Omit<HideSimilarGesture, 'id'>

export interface PdfHideSimilarToolState {
  gesture: HideSimilarGesture | null
  drag: { pageId: string; from: Point2; to: Point2; fromStackX: number } | null
  /** The last Shift-click on a gesture: one match to leave out or take back. */
  toggle: { serial: number; pageId: string; point: Point2; reachMm: number } | null
  serial: number
}

const withGesture = (
  state: PdfHideSimilarToolState,
  gesture: Omit<HideSimilarGesture, 'id'>,
): PdfHideSimilarToolState => {
  const serial = state.serial + 1
  return { ...state, serial, drag: null, gesture: { ...gesture, id: `similar-${serial}` } }
}

/** Transient: `HH` and `HI` write to the tab's hidden set, and never to the document. */
export const pdfHideSimilarTool: PdfHostedTool<PdfHideSimilarToolState> = {
  id: PDF_HIDE_SIMILAR_TOOL_ID,
  label: 'Hide similar',
  toolCursor: () => 'hide-similar',
  traits: { ...PDF_DRAWING_TRAITS, touch: NO_TOUCH_KEYS, keys: { ...PDF_DRAWING_TRAITS.keys } },
  begin: () => ({ gesture: null, drag: null, toggle: null, serial: ++run * 1000000 }),
  reduce(state, event, context) {
    if (event.type === 'typed') {
      const { field, value } = event.input
      if (field === HIDE_SIMILAR_CLEAR_FIELD) return { state: { ...state, gesture: null } }
      if (field === HIDE_SIMILAR_SEED_FIELD && typeof value === 'string')
        return { state: withGesture(state, JSON.parse(value) as HideSimilarSeed) }
      if (field === HIDE_SIMILAR_BOX_FIELD && typeof value === 'string' && state.gesture)
        return {
          state: { ...state, gesture: { ...state.gesture, boxMm: JSON.parse(value) as PdfBox } },
        }
      return { state }
    }
    if (event.type === 'escape')
      return state.drag || state.gesture
        ? { state: { ...state, gesture: null, drag: null } }
        : { state, done: true }
    if (event.type === 'finish' || event.type === 'cancel') return { state, done: true }
    if (!('pointer' in event) || event.type === 'move') return { state }
    const slot = state.drag ? context.stack.byId.get(state.drag.pageId) : null
    const page = slot ?? pageUnderPoint(context.stack, event.pointer.stack)?.slot
    if (!page) return { state }
    const point = stackToPageMm(page, event.pointer.stack)
    const pageId = page.pageId
    if (event.type === 'drag-start')
      return {
        state: {
          ...state,
          drag: { pageId, from: point, to: point, fromStackX: event.pointer.stack.x },
        },
      }
    if (event.type === 'drag' && state.drag)
      return { state: { ...state, drag: { ...state.drag, to: point } } }
    const reachMm = event.pointer.mmPerPixel * PDF_HIDE_SIMILAR.pickPx
    if (event.type === 'click') {
      const serial = state.serial + 1
      if (event.pointer.shift && state.gesture?.pageId === pageId)
        return { state: { ...state, serial, toggle: { serial, pageId, point, reachMm } } }
      const boxMm = inspectBox(
        { x: point.x - reachMm, y: point.y - reachMm },
        { x: point.x + reachMm, y: point.y + reachMm },
      )
      return { state: withGesture(state, { pageId, boxMm, point, reachMm, crossing: false }) }
    }
    if (event.type === 'drag-end' && state.drag) {
      const { drag } = state
      const crossing = event.pointer.stack.x < drag.fromStackX
      const boxMm = inspectBox(drag.from, point)
      return { state: withGesture(state, { pageId: drag.pageId, boxMm, reachMm, crossing }) }
    }
    return { state }
  },
  preview(state) {
    const { drag } = state
    if (!drag) return null
    return {
      pageId: drag.pageId,
      drafts: [],
      markers: [],
      measurements: [],
      guides: windowGuides(drag.from, drag.to),
    }
  },
  statusRow: () => ({
    label: 'Hide similar',
    className: 'pdf-inspect-status',
    slot: 'stack',
    title: 'Hide similar',
    keys: 'HS',
    prompt: 'Click a line or label, or draw a window. Shift-click leaves one out. Escape clears.',
    cancel: { label: 'End Hide similar', command: { run: 'end' } },
  }),
  busy: (state) => !!state.drag,
}

/** The tool with its preset buttons, which need no gesture: a preset takes the whole page. */
export function createPdfHideSimilarTool(
  presets: HideSimilarPresets,
): PdfHostedTool<PdfHideSimilarToolState> {
  const base = pdfHideSimilarTool
  return {
    ...base,
    reduce(state, event, context) {
      const field = event.type === 'typed' ? event.input.field : null
      if (field === HIDE_SIMILAR_PRESETS_CHANGED_FIELD) return { state: { ...state } }
      if (field?.startsWith(HIDE_SIMILAR_PRESET_FIELD)) {
        presets.toggle(field.slice(HIDE_SIMILAR_PRESET_FIELD.length) as DrawingPreset)
        return { state }
      }
      return base.reduce(state, event, context)
    },
    statusRow(state, context, preview) {
      const fields = presets.buttons().map(
        ({ preset, label, on, disabledReason }): PdfToolStatusField => ({
          kind: 'toggle',
          as: 'button',
          field: `${HIDE_SIMILAR_PRESET_FIELD}${preset}`,
          label,
          tooltip: `${on ? 'Show' : 'Hide'} ${label.toLowerCase()} on this sheet`,
          on,
          ...(disabledReason ? { disabledReason } : {}),
        }),
      )
      return { ...base.statusRow!(state, context, preview), row: { fields } }
    },
  }
}
