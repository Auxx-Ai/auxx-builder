import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { SketchChain } from '../../../geometry/sketch'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup } from '../../model/markup'
import type { PdfMeasureVertex } from '../../model/measurement'
import {
  edgeTagChipValue,
  memoryMarkupStyleDefaults,
  type PdfEdgeTagsStatusField,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from '../../tools/common'
import { clearStickyEdgeTags, stickyEdgeTags } from '../../tools/measure/chain/measure-tool-common'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  emptyPdfSketchSides,
  pdfSketchSegmentTags,
  pdfSketchSides,
  withDrawnSegmentTags,
  withSketchLoopSides,
  withSketchSegmentTags,
} from './chains'
import {
  createPdfEditSketchTool,
  type EditSketchState,
  editSketchStatusRow,
} from './edit-sketch-tool'
import {
  PDF_SKETCH_HOVER_DRAFT,
  pdfSketchEdgeTagsField,
  SKETCH_EDGE_TAGS_FIELD,
  SKETCH_MODE_FIELD,
} from './sketch-session'

/*
 * Edge tags inside Edit sketch: the values per segment a tag edit writes (`withSketchSegmentTags`),
 * the segments a drawing tool draws (`withDrawnSegmentTags`), and the session's picks, chip, undo,
 * Finish and Cancel.
 */

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }
const room = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]
const EXT = { edge: ['Exterior'] }

const square = (id: string, points = room): SketchChain => ({
  id,
  closed: true,
  vertices: points.map((p, i) => ({ id: `${id}${i}`, x: p.x, y: p.y })),
})

describe('tags of session segments (pure)', () => {
  it('tags picked segments, keeps the others, and Finish puts them on their start vertices', () => {
    const chains = [square('a')]
    const sides = withSketchSegmentTags(
      null,
      chains,
      [{ chainId: 'a', startVertexId: 'a1' }],
      () => EXT,
    )!
    expect(pdfSketchSegmentTags(sides, chains, { chainId: 'a', startVertexId: 'a1' })).toEqual(EXT)
    expect(
      pdfSketchSegmentTags(sides, chains, { chainId: 'a', startVertexId: 'a0' }),
    ).toBeUndefined()
    const loops = withSketchLoopSides({ loops: [room] }, chains, sides).loops[0]
    expect(loops.map((v) => v.fields)).toEqual([undefined, EXT, undefined, undefined])
    // Nothing changes: null.
    expect(
      withSketchSegmentTags(sides, chains, [{ chainId: 'a', startVertexId: 'a1' }], () => EXT),
    ).toBeNull()
    // Taken off again.
    const off = withSketchSegmentTags(
      sides,
      chains,
      [{ chainId: 'a', startVertexId: 'a1' }],
      () => undefined,
    )!
    expect(pdfSketchSegmentTags(off, chains, { chainId: 'a', startVertexId: 'a1' })).toBeUndefined()
  })

  it('a tagged segment split later gives both halves its tags (ET6)', () => {
    const chains = [square('a')]
    const sides = withSketchSegmentTags(
      emptyPdfSketchSides(),
      chains,
      [{ chainId: 'a', startVertexId: 'a0' }],
      () => EXT,
    )!
    const split: SketchChain = {
      ...chains[0],
      vertices: [chains[0].vertices[0], { id: 'n', x: 60, y: 10 }, ...chains[0].vertices.slice(1)],
    }
    const loop = withSketchLoopSides(
      { loops: [[room[0], { x: 60, y: 10 }, ...room.slice(1)]] },
      [split],
      sides,
    ).loops[0]
    expect(loop.map((v) => v.fields)).toEqual([EXT, EXT, undefined, undefined, undefined])
  })

  it('keeps the segments of a measurement that began with tags, and a Linear’s justification', () => {
    const points: PdfMeasureVertex[] = [
      { x: 0, y: 0, justification: 'left' },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ]
    const chain: SketchChain = {
      id: 'l',
      closed: false,
      vertices: points.map((p, i) => ({ id: `l${i}`, x: p.x, y: p.y })),
    }
    const markup = { kind: 'measure-polylength', geometry: { points } } as unknown as PdfMarkup
    const began = pdfSketchSides(markup, [chain], 'center')!
    const sides = withSketchSegmentTags(
      began,
      [chain],
      [{ chainId: 'l', startVertexId: 'l0' }],
      () => EXT,
    )!
    expect(sides.segments[0]).toMatchObject({ start: 'l0', end: 'l1', justification: 'left' })
    expect(sides.segments.filter((s) => s.start === 'l0')).toHaveLength(1)
  })

  it('segments a drawing tool drew take the chip’s tags; old ones and split pieces do not', () => {
    const before = [square('a')]
    const after = [
      square('a'),
      square('b', [
        { x: 30, y: 30 },
        { x: 50, y: 30 },
        { x: 50, y: 50 },
      ]),
    ]
    const sides = withDrawnSegmentTags(null, before, after, EXT)!
    for (const v of ['b0', 'b1', 'b2'])
      expect(pdfSketchSegmentTags(sides, after, { chainId: 'b', startVertexId: v })).toEqual(EXT)
    expect(
      pdfSketchSegmentTags(sides, after, { chainId: 'a', startVertexId: 'a0' }),
    ).toBeUndefined()
    // No tags, or nothing drawn: null.
    expect(withDrawnSegmentTags(null, before, after, undefined)).toBeNull()
    expect(withDrawnSegmentTags(null, before, before, EXT)).toBeNull()
  })
})

// ── The session ─────────────────────────────────────────────────────────────────────────────

function areaMarkup(loop: PdfMeasureVertex[] = room): PdfMarkup {
  return createMeasurementMarkup(
    markupHistory().document,
    { kind: 'measure-area', pageId: 'page-1', geometry: { loops: [loop] }, author: 'Ann' },
    () => 'a1',
  ) as PdfMarkup
}

function setup(markup: PdfMarkup = areaMarkup()) {
  // The history refuses tags of a set it lacks: the tags are put on after the set.
  const loops = (markup.geometry as { loops: PdfMeasureVertex[][] }).loops
  const plain = {
    ...markup,
    geometry: { loops: loops.map((l) => l.map(({ edgeTags: _, fields: _f, ...v }) => v)) },
  }
  const document: PdfDocument = markupHistory([plain as PdfMarkup]).document
  ;(document.records.markups[0].geometry as { loops: PdfMeasureVertex[][] }).loops = loops
  // takeoff-fields.md F10, F11, M5: edge tags are a tags field's values on the edge.
  document.records.fields = [
    {
      id: 'edge',
      name: 'Edge type',
      kind: 'choice',
      order: 0,
      several: 'tags',
      appliesTo: 'edges',
      choices: [
        { id: 'v-ext', name: 'Exterior', color: '#e8590c' },
        { id: 'v-gl', name: 'Glazing', color: '#1971c2' },
      ],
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
  const pointer = (p: Point2, shift = false) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
    ...(shift ? { shift } : {}),
  })
  const run = (events: PdfToolEvent[]) => {
    let state: EditSketchState = tool.begin(context)
    const steps: PdfToolStep<EditSketchState>[] = []
    for (const event of events) {
      const step = tool.reduce(state, event, context)
      steps.push(step)
      state = step.state
      if (step.done) break
    }
    return {
      state,
      edits: steps.flatMap((s) => s.edits ?? []),
      preview: tool.preview(state, context),
      chip: pdfSketchEdgeTagsField(state.sketch!, document).find(
        (field) => field.kind === 'edge-tags',
      ) as PdfEdgeTagsStatusField | undefined,
    }
  }
  return { document, pointer, run }
}

const click = (pointer: ReturnType<ReturnType<typeof setup>['pointer']>): PdfToolEvent => ({
  type: 'click',
  pointer,
})
const chip = (op: 'add' | 'remove', name: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: SKETCH_EDGE_TAGS_FIELD, value: edgeTagChipValue('edge', op, name) },
})
const command = (value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: 'sketch.command', value },
})
const tagsOf = (geometry: unknown) =>
  (geometry as { loops: PdfMeasureVertex[][] }).loops[0].map((v) => v.fields)

describe('Edit sketch: edge tags (ET-6)', () => {
  beforeEach(() => clearStickyEdgeTags())

  it('puts the chip before the drawing tools on the bar', () => {
    const { document, run } = setup()
    const fields = editSketchStatusRow(run([]).state, document, 'mm').row?.fields ?? []
    const ids = fields.map((field) => ('field' in field ? field.field : field.kind))
    expect(ids.indexOf(SKETCH_EDGE_TAGS_FIELD)).toBeGreaterThan(-1)
    expect(ids.indexOf(SKETCH_EDGE_TAGS_FIELD)).toBeLessThan(ids.indexOf(SKETCH_MODE_FIELD))
  })

  it('tags a clicked segment from the chip; Finish saves it, Cancel drops it', () => {
    const { pointer, run } = setup()
    const tagged = run([click(pointer({ x: 60, y: 10 })), chip('add', 'Exterior')])
    expect(tagged.chip?.summary).toBe('Exterior')
    const { edits } = run([
      click(pointer({ x: 60, y: 10 })),
      chip('add', 'Exterior'),
      { type: 'enter' },
    ])
    expect(tagsOf(edits[0].geometry)).toEqual([EXT, undefined, undefined, undefined])
    expect(
      run([click(pointer({ x: 60, y: 10 })), chip('add', 'Exterior'), { type: 'cancel' }]).edits,
    ).toEqual([])
  })

  it('takes a tag edit back with the session’s Undo and gives it again with Redo', () => {
    const { pointer, run } = setup()
    const undone = run([
      click(pointer({ x: 60, y: 10 })),
      chip('add', 'Exterior'),
      command('undo'),
      { type: 'enter' },
    ])
    expect(undone.edits).toEqual([])
    const redone = run([
      click(pointer({ x: 60, y: 10 })),
      chip('add', 'Exterior'),
      command('undo'),
      command('redo'),
      { type: 'enter' },
    ])
    expect(tagsOf(redone.edits[0].geometry)).toEqual([EXT, undefined, undefined, undefined])
  })

  it('⇧ click adds and removes segments; the chip reads Mixed where their tags differ', () => {
    const { pointer, run } = setup(
      areaMarkup([{ ...room[0], fields: EXT }, room[1], room[2], room[3]]),
    )
    const both = run([click(pointer({ x: 60, y: 10 })), click(pointer({ x: 110, y: 60 }, true))])
    expect(both.chip?.summary).toBe('Mixed')
    expect(both.chip?.sets[0].values).toEqual([{ name: 'Exterior', color: '#e8590c', on: 'some' }])
    const one = run([
      click(pointer({ x: 60, y: 10 })),
      click(pointer({ x: 110, y: 60 }, true)),
      click(pointer({ x: 60, y: 10 }, true)),
    ])
    expect(one.chip?.summary).toBe('Edge tags')
    // A Mixed value given to all.
    const { edits } = run([
      click(pointer({ x: 60, y: 10 })),
      click(pointer({ x: 110, y: 60 }, true)),
      chip('add', 'Exterior'),
      { type: 'enter' },
    ])
    expect(tagsOf(edits[0].geometry)).toEqual([EXT, EXT, undefined, undefined])
  })

  it('a double-click on a segment selects its whole outline', () => {
    const { pointer, run } = setup()
    const at = pointer({ x: 60, y: 10 })
    const { edits, state } = run([
      click(at),
      click(at),
      { type: 'double-click' },
      chip('add', 'Glazing'),
      { type: 'enter' },
    ])
    expect(state.sketch).not.toBeNull()
    expect(tagsOf(edits[0].geometry)).toEqual(Array(4).fill({ edge: ['Glazing'] }))
  })

  it('segments drawn in the session take the chip’s tags, which are sticky', () => {
    const { document, pointer, run } = setup()
    const { edits } = run([
      chip('add', 'Glazing'),
      { type: 'typed', input: { field: SKETCH_MODE_FIELD, value: 'rectangle' } },
      click(pointer({ x: 30, y: 30 })),
      click(pointer({ x: 50, y: 50 })),
      { type: 'enter' },
    ])
    const [outer, cutout] = (edits[0].geometry as { loops: PdfMeasureVertex[][] }).loops
    expect(outer.map((v) => v.fields)).toEqual(Array(4).fill(undefined))
    expect(cutout.map((v) => v.fields)).toEqual(Array(4).fill({ edge: ['Glazing'] }))
    expect(stickyEdgeTags(document)).toEqual({ edge: ['Glazing'] })
  })

  it('highlights the hovered segment with its length and tags as the title', () => {
    const { pointer, run } = setup(
      areaMarkup([{ ...room[0], fields: EXT }, room[1], room[2], room[3]]),
    )
    const { preview } = run([{ type: 'move', pointer: pointer({ x: 30, y: 10.2 }) }])
    expect(preview?.drafts.some((draft) => draft.id === PDF_SKETCH_HOVER_DRAFT)).toBe(true)
    // TODO(takeoff-fields:F→D) the title (`edgeHoverTitle`) reads the edge's tags fields.
    expect(preview?.title).toMatch(/^Edge .* · Edge type: Exterior$/)
    // The live measurement carries the tags (its stripes).
    const measure = preview?.drafts.find((draft) => draft.id === 'pdf-tool-draft-measure')
    expect(tagsOf(measure?.geometry)).toEqual([EXT, undefined, undefined, undefined])
  })
})
