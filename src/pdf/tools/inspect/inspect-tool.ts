import type { Point2 } from '../../../geometry/vec2'
import type { PdfBox } from '../../../integrations/pdf'
import { NO_TOUCH_KEYS } from '../../../shell/tools/hosted-tool-traits'
import { stackToPageMm } from '../../view/page-layout'
import { PDF_DRAWING_TRAITS, type PdfHostedTool, pageUnderPoint } from '../common'

let inspectionRun = 0
export const PDF_INSPECT_TOOL_ID = 'pdf-inspect'
export interface InspectWindow {
  id: string
  pageId: string
  boxMm: PdfBox
  point?: Point2
  crossing: boolean
  additive: boolean
}
export interface PdfInspectToolState {
  windows: InspectWindow[]
  drag: { pageId: string; from: Point2; to: Point2; fromStackX: number; additive: boolean } | null
  hover: { pageId: string; point: Point2 } | null
  serial: number
  refinement: { targetId: string; pageId: string; points: Point2[] } | null
  completed: { targetId: string; outline: Point2[]; serial: number } | null
}
export const inspectBox = (a: Point2, b: Point2): PdfBox => ({
  minX: Math.min(a.x, b.x),
  minY: Math.min(a.y, b.y),
  maxX: Math.max(a.x, b.x),
  maxY: Math.max(a.y, b.y),
})

/** A window as tool guides: the box being dragged, in page mm (Inspect's and Hide similar's). */
export const windowGuides = (from: Point2, to: Point2) => {
  const box = inspectBox(from, to)
  const points = [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ]
  return points.map((start, i) => ({ start, end: points[(i + 1) % 4] }))
}

/** Inspection is transient: only a card action can write to document history. */
export const pdfInspectTool: PdfHostedTool<PdfInspectToolState> = {
  id: PDF_INSPECT_TOOL_ID,
  label: 'Inspect',
  toolCursor: () => 'inspect',
  traits: { ...PDF_DRAWING_TRAITS, touch: NO_TOUCH_KEYS, keys: { ...PDF_DRAWING_TRAITS.keys } },
  begin: () => ({
    windows: [],
    drag: null,
    hover: null,
    refinement: null,
    completed: null,
    serial: ++inspectionRun * 1000000,
  }),
  reduce(state, event, context) {
    if (event.type === 'typed' && event.input.field === 'inspect.outline') {
      const target = state.windows.find((window) => window.id === event.input.value)
      return target
        ? {
            state: {
              ...state,
              refinement: { targetId: target.id, pageId: target.pageId, points: [] },
            },
          }
        : { state }
    }
    if (event.type === 'enter' && state.refinement) {
      if (state.refinement.points.length < 3)
        return { state, error: 'Pick at least three outline corners, then press Enter.' }
      return {
        state: {
          ...state,
          refinement: null,
          completed: {
            targetId: state.refinement.targetId,
            outline: state.refinement.points,
            serial: state.serial + 1,
          },
          serial: state.serial + 1,
        },
      }
    }
    if (event.type === 'escape' && state.refinement)
      return { state: { ...state, refinement: null } }
    if (event.type === 'escape')
      return state.drag || state.windows.length
        ? { state: { ...state, windows: [], drag: null } }
        : { state, done: true }
    if (event.type === 'finish' || event.type === 'cancel') return { state, done: true }
    if (event.type === 'typed' && event.input.field === 'inspect.clear')
      return { state: { ...state, windows: [], drag: null } }
    if (!('pointer' in event)) return { state }
    const slot = state.refinement
      ? context.stack.byId.get(state.refinement.pageId)
      : state.drag
        ? context.stack.byId.get(state.drag.pageId)
        : null
    const page = slot ?? pageUnderPoint(context.stack, event.pointer.stack)?.slot
    if (!page) return { state: { ...state, hover: null } }
    const point = stackToPageMm(page, event.pointer.stack)
    const pageId = page.pageId
    if (event.type === 'move')
      return { state: { ...state, hover: event.pointer.left ? null : { pageId, point } } }
    if (state.refinement) {
      if (event.type === 'click')
        return {
          state: {
            ...state,
            refinement: { ...state.refinement, points: [...state.refinement.points, point] },
          },
        }
      return { state }
    }
    if (event.type === 'drag-start')
      return {
        state: {
          ...state,
          drag: {
            pageId,
            from: point,
            to: point,
            fromStackX: event.pointer.stack.x,
            additive: !!event.pointer.shift,
          },
        },
      }
    if (event.type === 'drag' && state.drag)
      return { state: { ...state, drag: { ...state.drag, to: point } } }
    if (event.type === 'click' || event.type === 'drag-end') {
      const drag = state.drag
      const additive = drag?.additive ?? !!event.pointer.shift
      const reach = event.pointer.mmPerPixel * 5
      const boxMm = drag
        ? inspectBox(drag.from, point)
        : inspectBox(
            { x: point.x - reach, y: point.y - reach },
            { x: point.x + reach, y: point.y + reach },
          )
      const serial = state.serial + 1
      const window: InspectWindow = {
        id: `inspection-${serial}`,
        pageId,
        boxMm,
        crossing: !!drag && event.pointer.stack.x < drag.fromStackX,
        additive,
        ...(!drag ? { point } : {}),
      }
      return {
        state: {
          ...state,
          serial,
          drag: null,
          windows: [...(additive ? state.windows : []), window],
        },
      }
    }
    return { state }
  },
  preview(state) {
    if (state.refinement) {
      const points = state.refinement.points
      const last = state.hover?.pageId === state.refinement.pageId ? state.hover.point : null
      const guides = points.slice(1).map((end, i) => ({ start: points[i], end }))
      if (points.length && last) guides.push({ start: points[points.length - 1], end: last })
      return { pageId: state.refinement.pageId, drafts: [], markers: [], measurements: [], guides }
    }
    const drag = state.drag
    if (!drag) return null
    return {
      pageId: drag.pageId,
      drafts: [],
      markers: [],
      measurements: [],
      guides: windowGuides(drag.from, drag.to),
    }
  },
  statusRow: (state) => ({
    label: 'Inspect',
    className: 'pdf-inspect-status',
    slot: 'stack',
    title: 'Inspect',
    keys: 'IN',
    prompt: state.refinement
      ? 'Pick outline corners, then Enter. Escape cancels the outline.'
      : 'Click an item or draw a window. Shift adds a comparison. Escape clears.',
    cancel: { label: 'End Inspect', command: { run: 'end' } },
  }),
  busy: (state) => !!state.drag || !!state.refinement,
}

/** Inspect while Alt is held (`inspect-hold.ts`): the same tool with its own prompt. */
export const pdfInspectHoldTool: PdfHostedTool<PdfInspectToolState> = {
  ...pdfInspectTool,
  statusRow: (state, context, preview) => ({
    ...pdfInspectTool.statusRow!(state, context, preview),
    prompt: 'Click an item or draw a window. Shift adds a comparison. Release Alt to go back.',
  }),
}

/** Inspect started for a card that outlived its run: Outline needs the window back in the tool. */
export const pdfInspectOutlineTool = (
  target: InspectWindow,
): PdfHostedTool<PdfInspectToolState> => ({
  ...pdfInspectTool,
  begin: (context) => ({
    ...pdfInspectTool.begin(context),
    windows: [target],
    refinement: { targetId: target.id, pageId: target.pageId, points: [] },
  }),
})
