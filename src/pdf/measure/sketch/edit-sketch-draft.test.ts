/**
 * The Inspector's draft during Edit sketch: Finish's geometry and the bar's values over the saved
 * document, unmoved by a running drag; the blanks of SI5 when invalid with values typed by hand
 * kept; and risk 3, a seam area's draft reading as its saved result.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { setMarkupGeometriesMutation } from '../../commands/markups'
import { markupHistory } from '../../commands/test-fixtures'
import { createMeasurementMarkup } from '../../model/factory'
import {
  blankDrawnFieldRows,
  type PdfFieldRow,
  type PdfFieldRows,
} from '../../inspector/field-rows'
import { blankEdgeLengths, type PdfEdgeFieldStates } from '../../inspector/edge-fields'
import {
  blankMeasurementFieldStates,
  measurementFieldStates,
} from '../../inspector/measurement-fields'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../../model/markup'
import {
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
} from '../../tools/common'
import { MEASURE_TYPE_FIELD } from '../../tools/measure/chain/measure-tool-common'
import { pageToStack, stackPages } from '../../view/page-layout'
import { editSketchDraft } from './edit-sketch-draft'
import {
  beginEditSketch,
  editSketchSettledGeometry,
  type EditSketchState,
  reduceEditSketch,
} from './edit-sketch-tool'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }
const room = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]

function setup(geometry: unknown = { loops: [room] }) {
  const document = structuredClone(markupHistory().document) as PdfDocument
  const markup = createMeasurementMarkup(
    document,
    { kind: 'measure-area', pageId: 'page-1', geometry, author: 'Ann' } as never,
    () => 'a1',
  ) as PdfMarkup
  document.records.markups.push(markup)
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `t${++n}`,
  }
  const pointer = (p: Point2) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
  })
  const begun = beginEditSketch('a1', context, null)
  const after = (state: EditSketchState, events: PdfToolEvent[]) =>
    events.reduce(
      (now, event) =>
        reduceEditSketch(now, event, context, { detectMemory: null, detect: null, follow: null })
          .state,
      state,
    )
  const shownOf = (draft: ReturnType<typeof editSketchDraft>) =>
    draft!.document.records.markups.find((each) => each.id === 'a1') as PdfMeasurementMarkup
  return { document, context, pointer, begun, after, shownOf }
}

const outerOf = (markup: PdfMarkup) => (markup.geometry as { loops: Point2[][] }).loops[0]

describe('editSketchDraft', () => {
  it('reads the saved markup until the session changes, and leaves the saved document alone', () => {
    const { document, begun, shownOf } = setup()
    const draft = editSketchDraft(document, begun)!
    expect(draft.markupId).toBe('a1')
    expect(draft.invalid).toBe(false)
    expect(outerOf(shownOf(draft))).toEqual(room)
    expect(draft.document).not.toBe(document)
    expect(document.records.markups).toHaveLength(draft.document.records.markups.length)
  })

  it('takes a commit, not a running drag', () => {
    const { document, begun, after, pointer, shownOf } = setup()
    const dragging = after(begun, [
      { type: 'drag-start', pointer: pointer({ x: 110, y: 110 }) },
      { type: 'drag', pointer: pointer({ x: 130, y: 120 }) },
    ])
    expect(outerOf(shownOf(editSketchDraft(document, dragging)))).toEqual(room)
    const dropped = after(dragging, [{ type: 'drag-end', pointer: pointer({ x: 130, y: 120 }) }])
    expect(outerOf(shownOf(editSketchDraft(document, dropped)))).toContainEqual({ x: 130, y: 120 })
    expect(document.records.markups.find((each) => each.id === 'a1')?.geometry).toEqual({
      loops: [room],
    })
  })

  it('overlays the bar’s condition and values, which the 3D preview leaves out', () => {
    const { document, begun, after, shownOf } = setup()
    const other = {
      ...structuredClone(document.records.measurementTypes.find((t) => t.kind === 'measure-area')!),
      id: 'other',
      name: 'Other',
    }
    document.records.measurementTypes.push(other)
    const picked = after(begun, [
      { type: 'typed', input: { field: MEASURE_TYPE_FIELD, value: 'other' } },
    ])
    expect(shownOf(editSketchDraft(document, picked)).typeId).toBe('other')
    expect(document.records.markups.find((each) => each.id === 'a1')).not.toMatchObject({
      typeId: 'other',
    })
  })

  it('holds typed values on an invalid sketch, and says it is invalid', () => {
    const { document, begun, shownOf } = setup()
    const invalid: EditSketchState = {
      ...begun,
      values: {
        kind: 'measurement',
        typeId: (begun.markup as PdfMeasurementMarkup).typeId,
        fields: { note: 'by hand' },
      },
      sketch: {
        ...begun.sketch!,
        machine: {
          ...begun.sketch!.machine,
          // An outline of two points: no area.
          session: {
            ...begun.sketch!.machine.session!,
            chains: begun.sketch!.machine.session!.chains.map((chain) => ({
              ...chain,
              closed: false,
              vertices: chain.vertices.slice(0, 2),
            })),
          },
        },
      },
    }
    expect(editSketchSettledGeometry(invalid)).toBeNull()
    const draft = editSketchDraft(document, invalid)!
    expect(draft.invalid).toBe(true)
    expect(outerOf(shownOf(draft))).toEqual(room)
    expect(shownOf(draft).fields).toEqual({ note: 'by hand' })
  })

  it('is null when the document does not hold the markup, or the session did not open', () => {
    const { document, begun } = setup()
    const other = { ...document, records: { ...document.records, markups: [] } }
    expect(editSketchDraft(other, begun)).toBeNull()
    expect(editSketchDraft(document, { ...begun, sketch: null })).toBeNull()
  })

  it('reads a seam area as its saved result: a cut stays a cut (risk 3)', () => {
    const cut = [{ ...room[0], seamEdge: true }, room[1], room[2], room[3]]
    const { document, begun, after, pointer, shownOf } = setup({ loops: [cut] })
    const moved = after(begun, [
      { type: 'drag-start', pointer: pointer({ x: 110, y: 110 }) },
      { type: 'drag', pointer: pointer({ x: 130, y: 120 }) },
      { type: 'drag-end', pointer: pointer({ x: 130, y: 120 }) },
    ])
    const geometry = editSketchSettledGeometry(moved)!
    // What the session itself gives has lost the flag: the command puts it back.
    expect(JSON.stringify(geometry)).not.toContain('seamEdge')
    const saved = structuredClone(document)
    setMarkupGeometriesMutation([{ id: 'a1', geometry }])(saved, document)
    const savedArea = saved.records.markups.find((each) => each.id === 'a1')!
    const draftArea = shownOf(editSketchDraft(document, moved))
    expect(draftArea.geometry).toEqual(savedArea.geometry)
    expect(JSON.stringify(draftArea.geometry)).toContain('seamEdge')
  })
})

describe('the blanks of SI5', () => {
  it('blanks Measurement and keeps the condition and its quantities’ typed rows', () => {
    const { document, shownOf, begun } = setup()
    const area = shownOf(editSketchDraft(document, begun))
    const fields = measurementFieldStates(document, [area])!
    const blank = blankMeasurementFieldStates(fields)
    expect(blank.labelText.value).toBe('')
    expect(blank.value.value).toBe('')
    expect(blank.scale.value).toBe('')
    expect(blank.scaleSource.value).toBe('')
    expect(blank.warning).toBeNull()
    expect(blank.notCalibrated).toBe(false)
    expect(blank.quantities.every((row) => row.value === '')).toBe(true)
    expect(blank.typeId).toEqual(fields.typeId)
    expect(blank.strokeColor).toEqual(fields.strokeColor)
    expect(blank.depthMm).toEqual(fields.depthMm)
  })

  const row = (over: Partial<PdfFieldRow>): PdfFieldRow =>
    ({
      group: 'value',
      text: '3.00 m',
      state: { value: 3000, mixed: false },
      own: 'none',
      calculated: false,
      mixedBy: null,
      ...over,
    }) as PdfFieldRow

  it('blanks the measures and a formula’s result under Fields; typed values keep showing', () => {
    const rows = {
      rows: [
        row({ group: 'measure', note: '6 m + 3 m', mixedBy: 'parts' }),
        row({ calculated: true, error: 'Cycle' }),
        row({ own: 'all' }),
        row({ calculated: true, own: 'all', text: '9.00 m' }),
        row({ group: 'choice', text: 'Tower' }),
      ],
    } as PdfFieldRows
    const [measure, formula, typed, overFormula, choice] = blankDrawnFieldRows(rows).rows
    expect(measure).toMatchObject({ text: '', mixedBy: null, state: { value: null, mixed: false } })
    expect(measure.note).toBeUndefined()
    expect(formula.text).toBe('')
    expect(formula.error).toBeUndefined()
    expect(typed.text).toBe('3.00 m')
    expect(overFormula.text).toBe('9.00 m')
    expect(choice.text).toBe('Tower')
  })

  it('blanks the Edges section’s lengths', () => {
    const summary: PdfEdgeFieldStates = {
      mode: 'summary',
      locked: false,
      hasSets: true,
      lines: [{ set: 'Side', label: 'Wall', length: '12 m', color: '#000000' }],
    } as PdfEdgeFieldStates
    expect(blankEdgeLengths(summary)).toMatchObject({ lines: [{ label: 'Wall', length: '' }] })
  })
})
