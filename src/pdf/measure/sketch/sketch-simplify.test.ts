import { describe, expect, it } from 'vitest'
import { markupHistory } from '../../commands/test-fixtures'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup } from '../../model/markup'
import type { PdfMeasureVertex } from '../../model/measurement'
import {
  memoryMarkupStyleDefaults,
  type PdfSimplifyStatusField,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from '../../tools/common'
import { stackPages } from '../../view/page-layout'
import { sketchSimplifyEvent } from '../../app/sketch-routing'
import { PDF_SIMPLIFY_CHORD } from '../../edit/simplify-meta'
import {
  SIMPLIFY_NO_SPIKES_MESSAGE,
  SKETCH_SIMPLIFY_CHORD,
} from '../../../editor/sketch/core/simplify-meta'
import {
  createPdfEditSketchTool,
  type EditSketchState,
  editSketchStatusRow,
} from './edit-sketch-tool'
import { SKETCH_COMMAND_FIELD } from './sketch-session'
import {
  parsePdfSketchSimplifyValue,
  pdfSketchSimplifyPlan,
  pdfSketchSimplifyTool,
  pdfSketchSimplifyValue,
  SKETCH_SIMPLIFY_FIELD,
} from './sketch-simplify'
import { pdfLengthScale } from '../length-scale'

/*
 * Simplify in the PDF's Edit sketch: the builder's session cleanup on the shared session, with the
 * PDF's edge tags as a keep rule.
 */

const EXT = { edge: ['Exterior'] }

/** A 100 × 100 room with a node on its bottom edge (60, 10.02) and a doubled corner (110.1, 10). */
const room: PdfMeasureVertex[] = [
  { x: 10, y: 10 },
  { x: 60, y: 10.02 },
  { x: 110, y: 10 },
  { x: 110.1, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]

function setup(loop: PdfMeasureVertex[] = room) {
  const markup = createMeasurementMarkup(
    markupHistory().document,
    { kind: 'measure-area', pageId: 'page-1', geometry: { loops: [loop] }, author: 'Ann' },
    () => 'a1',
  ) as PdfMarkup
  // The history refuses tags of a set it lacks: the tags are put on after the set.
  const plain = {
    ...markup,
    geometry: { loops: [loop.map(({ edgeTags: _, fields: _f, ...v }) => v)] },
  }
  const document: PdfDocument = markupHistory([plain as PdfMarkup]).document
  ;(document.records.markups[0].geometry as { loops: PdfMeasureVertex[][] }).loops = [loop]
  document.records.fields = [
    {
      id: 'edge',
      name: 'Edge type',
      kind: 'choice',
      order: 0,
      several: 'tags',
      appliesTo: 'edges',
      choices: [{ id: 'v-ext', name: 'Exterior', color: '#e8590c' }],
    },
  ]
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `t${++n}`,
  }
  const tool = createPdfEditSketchTool(markup.id)
  const run = (events: PdfToolEvent[]) => {
    let state: EditSketchState = tool.begin(context)
    const steps: PdfToolStep<EditSketchState>[] = []
    for (const event of events) {
      const step = tool.reduce(state, event, context)
      steps.push(step)
      state = step.state
      if (step.done) break
    }
    const field = (editSketchStatusRow(state, document).row?.fields ?? []).find(
      (entry) => entry.kind === 'simplify',
    ) as PdfSimplifyStatusField | undefined
    return { state, steps, field, edits: steps.flatMap((step) => step.edits ?? []) }
  }
  return { run }
}

const simplify: PdfToolEvent = {
  type: 'typed',
  input: { field: SKETCH_SIMPLIFY_FIELD, value: 'run' },
}
const command = (value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: SKETCH_COMMAND_FIELD, value },
})
const loopOf = (geometry: unknown) => (geometry as { loops: PdfMeasureVertex[][] }).loops[0]

describe('Simplify in Edit sketch (SG-3)', () => {
  it('takes SN, the chord of both apps, as a session event', () => {
    expect(PDF_SIMPLIFY_CHORD).toBe(SKETCH_SIMPLIFY_CHORD)
    expect(sketchSimplifyEvent()).toEqual(simplify)
  })

  it('counts in the bar, removes the nodes as one session step, says so, and Finish saves it', () => {
    const { run } = setup()
    const opened = run([])
    expect(opened.field?.count).toBe(2)
    expect(opened.field?.hint?.counts).toEqual(['1 node on straight edges', '1 doubled node'])
    expect(opened.field?.preview?.removed).toHaveLength(2)
    const done = run([simplify])
    expect(done.state.sketch?.machine.session?.chains[0].vertices).toHaveLength(4)
    expect(done.state.sketch?.machine.session?.past).toHaveLength(1)
    expect(done.steps[0].notice).toMatch(/^Simplified: removed 2 nodes · area unchanged/)
    expect(done.field?.count).toBe(0)
    // An uncalibrated page: the special tools' lengths open in page mm.
    expect(opened.field?.paper).toBe(true)
    const finished = run([simplify, { type: 'enter' }])
    expect(loopOf(finished.edits[0].geometry)).toHaveLength(4)
  })

  it('the session’s Undo takes it back; Cancel keeps the markup as it was', () => {
    const { run } = setup()
    const undone = run([simplify, command('undo')])
    expect(undone.state.sketch?.machine.session?.chains[0].vertices).toHaveLength(6)
    expect(run([simplify, { type: 'cancel' }]).edits).toEqual([])
  })

  it('keeps a node whose edges carry different edge tags', () => {
    const tagged: PdfMeasureVertex[] = [{ ...room[0], fields: EXT }, ...room.slice(1)]
    const { run } = setup(tagged)
    const plan = pdfSketchSimplifyPlan(run([]).state.sketch!)!
    expect(plan.kept).toContainEqual(
      expect.objectContaining({ x: 60, y: 10.02, reason: 'edge-data' }),
    )
    const opened = run([])
    expect(opened.field?.count).toBe(1)
    expect(opened.field?.preview?.kept).toEqual([{ x: 60, y: 10.02 }])
    const { edits } = run([simplify, { type: 'enter' }])
    const saved = loopOf(edits[0].geometry)
    expect(saved).toHaveLength(5)
    expect(saved[0].fields).toEqual(EXT)
  })

  it('with nothing to remove, says so and changes nothing', () => {
    const { run } = setup([room[0], room[2], room[4], room[5]])
    const done = run([simplify])
    expect(done.state.sketch?.machine.session?.past).toHaveLength(0)
    expect(done.steps[0].notice).toMatch(/^Nothing to simplify/)
  })
})

/** A 100 × 102 room whose top edge steps down 2 at x = 70 (page mm). */
const stepped: PdfMeasureVertex[] = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 70, y: 110 },
  { x: 70, y: 112 },
  { x: 10, y: 112 },
]
const tool = (value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: SKETCH_SIMPLIFY_FIELD, value },
})

describe('the special tools in Edit sketch (SG-4)', () => {
  it('reads the field’s values: the safe cleanup, Remove spikes, a tool at a page length', () => {
    expect(parsePdfSketchSimplifyValue('run')).toBeNull()
    expect(parsePdfSketchSimplifyValue('spikes')).toEqual({ tool: 'spikes', value: 0 })
    expect(
      parsePdfSketchSimplifyValue(pdfSketchSimplifyValue({ tool: 'steps', value: 5 })),
    ).toEqual({ tool: 'steps', value: 5 })
    expect(parsePdfSketchSimplifyValue('steps:-1')).toBeNull()
    expect(sketchSimplifyEvent('steps:5')).toEqual(tool('steps:5'))
  })

  it('Straighten steps: the bar follows the value, Apply is one session step, Undo and Cancel restore', () => {
    const { run } = setup(stepped)
    const sketch = run([]).state.sketch!
    const scale = pdfLengthScale(null, 'mm')
    const small = pdfSketchSimplifyTool(sketch, scale, { tool: 'steps', value: 1 })!
    expect(small.summary.count).toBe(0)
    expect(small.summary.lead).toBe('Nothing to change at this value')
    const bar = pdfSketchSimplifyTool(sketch, scale, { tool: 'steps', value: 5 })!
    expect(bar.summary.lead).toMatch(/\b1 step\b.*\b2 of 6\b/)
    expect(bar.preview?.removed).toHaveLength(2)
    expect(bar.preview?.moved).toEqual([{ x: 110, y: 112 }])
    expect(bar.preview?.outlines?.[0].points).toHaveLength(4)
    const done = run([tool('steps:5')])
    expect(done.state.sketch?.machine.session?.chains[0].vertices).toHaveLength(4)
    expect(done.state.sketch?.machine.session?.past).toHaveLength(1)
    expect(done.steps[0].notice).toMatch(/^Straighten steps: removed 2 nodes · /)
    const undone = run([tool('steps:5'), command('undo')])
    expect(undone.state.sketch?.machine.session?.chains[0].vertices).toHaveLength(6)
    expect(run([tool('steps:5'), { type: 'cancel' }]).edits).toEqual([])
    const finished = run([tool('steps:5'), { type: 'enter' }])
    expect(loopOf(finished.edits[0].geometry)).toHaveLength(4)
  })

  it('Remove spikes applies at once; with none it says so', () => {
    // (An area with a spike is refused by the document, so only the none case is set up here;
    // the spike itself is covered on the selection, `simplify-tool.test.ts`.)
    expect(setup(stepped).run([tool('spikes')]).steps[0].notice).toBe(SIMPLIFY_NO_SPIKES_MESSAGE)
  })
})
