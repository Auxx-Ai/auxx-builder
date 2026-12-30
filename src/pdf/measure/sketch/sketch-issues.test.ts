/**
 * Loops that do not close in the PDF's region sessions: the session's wiring of the core's fixes
 * (`src/editor/sketch/core/fix-plan.test.ts` holds the geometry). Show issue and Fix only after a
 * refused Finish and until the next edit, Fix as one session step with plain new lines and pinned
 * nodes kept, Finish's auto-close under 1 mm, and Simplify ▾'s Close gaps & clean up at any time.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { SketchChain } from '../../../geometry/sketch'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup } from '../../model/markup'
import type { PdfMeasureVertex } from '../../model/measurement'
import {
  memoryMarkupStyleDefaults,
  PDF_FINISH_FIELD,
  PDF_TAB_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from '../../tools/common'
import { pageToStack, stackPages } from '../../view/page-layout'
import { createPdfEditSketchTool, type EditSketchState } from './edit-sketch-tool'
import {
  beginPdfSketch,
  PDF_SKETCH_POINTS_DRAFT,
  pdfSketchCheck,
  pdfSketchPreview,
  pdfSketchStatusFields,
  reducePdfSketch,
  type PdfSketchState,
} from './sketch-session'
import {
  pdfSketchRefusalOf,
  SKETCH_CLEAN_UP_VALUE,
  SKETCH_FIX_FIELD,
  SKETCH_FIX_HOVER_FIELD,
  SKETCH_ISSUE_FIELD,
  withPdfSketchCleanUp,
} from './sketch-issues'
import { SKETCH_SIMPLIFY_FIELD } from './sketch-simplify'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }
const room = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]
const EXT = { edge: ['Exterior'] }

const typed = (field: string, value: string | number | boolean | null): PdfToolEvent => ({
  type: 'typed',
  input: { field, value },
})
const command = (value: string) => typed('sketch.command', value)

function contextOf(document: PdfDocument): PdfToolContext {
  let n = 0
  return {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `t${++n}`,
  }
}

/** Edit sketch on a square area whose top edge carries the Exterior tag; `opened` deletes it. */
function editArea() {
  const loop: PdfMeasureVertex[] = [{ ...room[0], fields: EXT }, room[1], room[2], room[3]]
  const markup = createMeasurementMarkup(
    markupHistory().document,
    { kind: 'measure-area', pageId: 'page-1', geometry: { loops: [room] }, author: 'Ann' },
    () => 'a1',
  ) as PdfMarkup
  const document: PdfDocument = markupHistory([markup]).document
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
  const context = contextOf(document)
  const tool = createPdfEditSketchTool(markup.id)
  const run = (events: PdfToolEvent[], from: EditSketchState = tool.begin(context)) => {
    let state = from
    const steps: PdfToolStep<EditSketchState>[] = []
    for (const event of events) {
      const step = tool.reduce(state, event, context)
      steps.push(step)
      state = step.state
      if (step.done) break
    }
    return { state, steps, edits: steps.flatMap((s) => s.edits ?? []) }
  }
  const click = (p: Point2): PdfToolEvent => ({
    type: 'click',
    pointer: {
      stack: pageToStack(context.stack.byId.get('page-1')!, p),
      mmPerPixel: 0.1,
      snap: FREE,
    },
  })
  const opened = [click({ x: 60, y: 10 }), command('delete')]
  return { document, context, run, click, opened, tool }
}

const fieldKinds = (state: PdfSketchState, document: PdfDocument) =>
  pdfSketchStatusFields(state, document).map((field) => field.kind)

/** A plain area session of `chains` on page-1. */
function session(chains: SketchChain[]) {
  const document = markupHistory().document
  const context = contextOf(document)
  const begun = beginPdfSketch({
    kind: 'measure-area',
    markupId: 'm',
    pageId: 'page-1',
    original: null,
    style: null,
    chains,
  })
  const step = (event: PdfToolEvent, from: PdfSketchState) => reducePdfSketch(from, event, context)
  return { begun, step, context, document }
}

const open = (id: string, vertices: Point2[]): SketchChain => ({
  id,
  closed: false,
  vertices: vertices.map((p, i) => ({ id: `${id}${i}`, ...p })),
})

/** A square from two open chains whose ends meet at (100,100) and (0,0), one `gap` mm apart. */
const nearlyClosed = (gap: number) => [
  open('a', [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
  ]),
  open('b', [
    { x: 100 + gap, y: 100 },
    { x: 0, y: 100 },
    { x: 0, y: 0 },
  ]),
]

describe('Show issue and Fix only after a refused Finish (SLP5, SLP11)', () => {
  it('offers nothing while drawing, both beside the refusal, and drops them at the next edit', () => {
    const { run, opened, document, click } = editArea()
    const before = run(opened).state.sketch!
    expect(pdfSketchCheck(before).valid).toBe(false)
    expect(fieldKinds(before, document)).not.toContain('sketch-fix')
    expect(fieldKinds(before, document)).not.toContain('sketch-issues')
    const refused = run([...opened, { type: 'enter' }])
    expect(refused.steps.at(-1)?.error).toBeTruthy()
    const sketch = refused.state.sketch!
    expect(fieldKinds(sketch, document)).toEqual(
      expect.arrayContaining(['sketch-issues', 'sketch-fix']),
    )
    const fix = pdfSketchStatusFields(sketch, document).find((f) => f.kind === 'sketch-fix')
    expect(fix).toMatchObject({ count: 1, kinds: [expect.objectContaining({ kind: 'gap' })] })
    // The problems highlighted, the rest dimmed, a ring on each loose end (SLP1, SLP2).
    const preview = pdfSketchPreview(sketch, editArea().context, () => null)!
    expect(preview.warningRings).toHaveLength(2)
    // The next edit (a node moved away by a delete of another edge) ends it all.
    const edited = run([click({ x: 110, y: 60 }), command('delete')], refused.state).state.sketch!
    expect(pdfSketchRefusalOf(edited)).toBeNull()
    expect(fieldKinds(edited, document)).not.toContain('sketch-fix')
    expect(pdfSketchPreview(edited, editArea().context, () => null)?.warningRings).toBeUndefined()
  })

  it('Show issue steps with Tab and Shift+Tab, framing the problem; Esc ends it', () => {
    const { run, opened } = editArea()
    const refused = run([...opened, { type: 'enter' }]).state
    const first = run([typed(SKETCH_ISSUE_FIELD, 1)], refused)
    expect(pdfSketchRefusalOf(first.state.sketch!)?.index).toBe(0)
    const frame = first.steps[0].frame!
    expect(frame.pageId).toBe('page-1')
    // A 1 mm gap is visible: the view never zooms past the cap.
    expect(frame.maxPxPerMm).toBeGreaterThan(0)
    expect(frame.box.maxX).toBeGreaterThan(frame.box.minX)
    const back = run([typed(PDF_TAB_FIELD, -1)], first.state).state.sketch!
    // Two loose ends: back from the first wraps to the second.
    expect(pdfSketchRefusalOf(back)?.index).toBe(1)
    const ended = run([{ type: 'escape' }], first.state)
    expect(ended.steps[0].done).toBeFalsy()
    expect(pdfSketchRefusalOf(ended.state.sketch!)).toBeNull()
  })
})

describe('Fix n issues (SLP7, SLP17, SLP18)', () => {
  it('previews on hover, fixes as one session step with a plain new line, and Undo reopens', () => {
    const { run, opened, context } = editArea()
    const refused = run([...opened, { type: 'enter' }]).state
    const hovered = run([typed(SKETCH_FIX_HOVER_FIELD, 'all')], refused).state.sketch!
    const drafts = pdfSketchPreview(hovered, context, () => null)?.drafts ?? []
    const dashed = drafts.filter((draft) => draft.id.startsWith(PDF_SKETCH_POINTS_DRAFT))
    expect(dashed).toHaveLength(1)
    expect(dashed[0].style.linePattern).toBe('dashed')
    const past = refused.sketch!.machine.session!.past.length
    const fixed = run([typed(SKETCH_FIX_FIELD, 'all')], refused).state
    const after = fixed.sketch!
    expect(after.fixHover ?? null).toBeNull()
    expect(pdfSketchCheck(after).valid).toBe(true)
    expect(after.machine.session!.past).toHaveLength(past + 1)
    // The gap's line runs where the tagged edge ran and carries no tag.
    const { edits } = run([{ type: 'enter' }], fixed)
    const loops = (edits[0].geometry as { loops: PdfMeasureVertex[][] }).loops
    expect(loops.flat().map((v) => v.fields)).toEqual(Array(4).fill(undefined))
    const undone = run([command('undo')], fixed).state.sketch!
    expect(pdfSketchCheck(undone).valid).toBe(false)
  })

  it('leaves a node a varying area holds where it is', () => {
    const { begun, step } = session(nearlyClosed(0.5))
    const pinned: PdfSketchState = {
      ...begun,
      surface: { points: { b0: { depth: 1 } } } as unknown as PdfSketchState['surface'],
    }
    const fixed = step(typed(SKETCH_FIX_FIELD, 'gap'), pinned).state
    expect(pdfSketchCheck(fixed).valid).toBe(true)
    const vertices = fixed.machine.session!.chains.flatMap((chain) => chain.vertices)
    expect(vertices.find((v) => v.id === 'b0')).toMatchObject({ x: 100.5, y: 100 })
    expect(vertices.some((v) => v.id !== 'b0' && v.x === 100 && v.y === 100)).toBe(false)
  })

  it('Simplify ▾ offers Close gaps & clean up at any time and runs the same fixes', () => {
    const { begun, step } = session(nearlyClosed(5))
    const [field] = withPdfSketchCleanUp(
      [
        {
          kind: 'simplify',
          field: SKETCH_SIMPLIFY_FIELD,
          label: 'Simplify',
          count: 0,
          hint: null,
          preview: null,
        },
      ],
      begun,
    )
    expect(field.cleanUp?.count).toBe(1)
    const cleaned = step(typed(SKETCH_SIMPLIFY_FIELD, SKETCH_CLEAN_UP_VALUE), begun).state
    expect(pdfSketchCheck(cleaned).valid).toBe(true)
    expect(cleaned.machine.session!.past).toHaveLength(1)
  })
})

describe('Finish closes gaps under 1 mm by itself (SLP8)', () => {
  it('closes them, finishes, and says so with Undo', () => {
    const { begun, step } = session(nearlyClosed(0.5))
    const finished = step(typed(PDF_FINISH_FIELD, true), begun)
    expect(finished.finished).toBeTruthy()
    expect(finished.done).toBe(true)
    expect(finished.notice).toMatch(/1 gap/)
    expect(finished.noticeUndo).toBe(true)
  })

  it('refuses as before when a gap is 1 mm or more', () => {
    const { begun, step } = session(nearlyClosed(1.5))
    const refused = step(typed(PDF_FINISH_FIELD, true), begun)
    expect(refused.finished).toBeUndefined()
    expect(refused.error).toBeTruthy()
    expect(pdfSketchRefusalOf(refused.state)).not.toBeNull()
  })
})
