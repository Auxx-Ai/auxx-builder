/**
 * Draw zone (`ZN`; in the Area tool's sketch session; zones set fields). The fields offered are
 * `fieldsInContext`'s for a zone (stream H).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import { DrawnPage } from '../../drawing/test-fixtures'
import type { PdfDocument } from '../../model/document'
import type { PdfField, PdfFieldValues } from '../../model/field'
import { defaultMarkupStyle, type PdfMarkup } from '../../model/markup'
import { ZONES_OVERLAP_MESSAGE } from '../../model/zone'
import { SKETCH_COMMAND_FIELD, SKETCH_MODE_FIELD } from '../../measure/sketch/sketch-session'
import type { PdfSnapContent } from '../../snap/content'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  categoryChipValue,
  memoryMarkupStyleDefaults,
  PDF_MOD_KEY_FIELD,
  PDF_TAB_FIELD,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolEvent,
} from '../common'
import { LINEAR_DETECT_FIELD, PDF_LOOK_AHEAD_DRAFT } from '../detect'
import { followOf } from '../measure/chain/line-follow-fixtures'
import { appLinearDetectMemory } from '../measure/chain/linear-detect'
import { clearStickyCategories, setStickyCategory } from '../measure/chain/measure-tool-common'
import {
  createDrawZoneTool,
  drawnZone,
  drawZoneChoices,
  drawZonePreview,
  drawZoneStartingOn,
  drawZoneStatusRow,
  type PdfDrawZoneState,
  ZONE_COLOR_FIELD,
  ZONE_VALUE_FIELD,
} from './draw-zone-tool'
import { ZONE_NEW_SET_ID, ZONE_TINT_FIELD, zoneValueField } from '../../inspector/zone-fields'
import { FILL_PATTERN_BAR_FIELDS } from '../../model/fill-pattern-edit'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }

function setup(document: PdfDocument = markupHistory().document) {
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
  }
  const click = (p: Point2, shift = false): PdfToolEvent => ({
    type: 'click',
    pointer: {
      stack: pageToStack(context.stack.byId.get('page-1')!, p),
      mmPerPixel: 0.1,
      snap: FREE,
      ...(shift ? { shift: true } : {}),
    },
  })
  return { context, click }
}

const typed = (field: string, value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field, value },
})
/** A pick in the Fields chip: the field and the choice (D1). */
const pick = (setId: string, name: string) =>
  typed(ZONE_VALUE_FIELD, categoryChipValue(setId, name))

const PDF_DRAW_ZONE_TOOL = createDrawZoneTool()
const chainsOf = (state: PdfDrawZoneState) => state.inner.sketch?.machine.session?.chains ?? []

/** A zone giving `zoneFields` on `page-1`. */
const fieldZone = (id: string, zoneFields: PdfFieldValues): PdfMarkup =>
  ({
    id,
    pageId: 'page-1',
    kind: 'zone',
    geometry: {
      loops: [
        [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
          { x: 50, y: 50 },
          { x: 0, y: 50 },
        ],
      ],
    },
    subject: '',
    author: 'Ann',
    statusId: 'none',
    layerId: 'zones',
    comments: [],
    createdAt: '',
    modifiedAt: '',
    locked: false,
    style: { ...defaultMarkupStyle('zone'), strokeColor: null, fillColor: null },
    zoneFields,
  }) as unknown as PdfMarkup

/** A choice field with choices `names`. */
const choiceField = (id: string, name: string, order: number, ...names: string[]): PdfField => ({
  id,
  name,
  kind: 'choice',
  order,
  choices: names.map((choice) => ({ id: choice, name: choice, color: '#112233' })),
})

/** Field Zones (`s`) with Bay 1, and a zone of Bay 1 on page 1. */
const zonesDocument = () => {
  const doc = structuredClone(markupHistory().document)
  doc.records.fields = [{ ...choiceField('s', 'Zones', 0), choices: [{ id: 'b1', name: 'Bay 1' }] }]
  doc.records.markups = [fieldZone('z', { s: 'Bay 1' })]
  return doc
}
const fieldsOf = (doc: PdfDocument) => doc.records.fields!

function run(context: PdfToolContext, events: PdfToolEvent[], state?: PdfDrawZoneState) {
  let current = state ?? PDF_DRAW_ZONE_TOOL.begin(context)
  const steps = events.map((event) => {
    const step = PDF_DRAW_ZONE_TOOL.reduce(current, event, context)
    current = step.state
    return step
  })
  return { state: current, steps, last: steps.at(-1)! }
}

describe('Draw zone', () => {
  it('starts on one value alone from a value’s + in the Zones section (ZS14)', () => {
    const document: PdfDocument = structuredClone(markupHistory().document)
    document.records.fields = [
      {
        id: 'pour',
        name: 'Pour',
        kind: 'choice',
        order: 0,
        choices: [{ id: 'p1', name: 'Pour 1' }],
      },
      {
        id: 'area',
        name: 'Area',
        kind: 'choice',
        order: 1,
        choices: [{ id: 'a1', name: 'Tower', color: '#123456' }],
      },
    ]
    const { context } = setup(document)
    const tool = drawZoneStartingOn(
      PDF_DRAW_ZONE_TOOL as unknown as PdfHostedTool<unknown>,
      'area',
      'Tower',
    )
    const state = tool.begin(context) as PdfDrawZoneState
    expect(state.choices).toEqual({ area: 'Tower' })
    expect(state.name).toBe('Tower')
    expect(state.color).toBe('#123456')
  })

  it('draws a rectangle in the Area session, hands the first zone to the app on close, and stays', () => {
    const { context, click } = setup()
    const begun = PDF_DRAW_ZONE_TOOL.begin(context)
    expect(begun.inner.sketch?.machine.tool).toBe('rectangle')
    const { last, state } = run(context, [
      // No choice field yet: Create makes the choice in a new field, the first zone's.
      pick(ZONE_NEW_SET_ID, 'Bay 1'),
      click({ x: 10, y: 10 }),
      click({ x: 60, y: 60 }),
    ])
    expect(last.request).toMatchObject({
      kind: 'zone',
      zoneFields: {},
      newFieldName: 'Zones',
      pageId: 'page-1',
      name: 'Bay 1',
    })
    if (last.request?.kind !== 'zone') throw new Error('no zone')
    expect(last.request.loops).toHaveLength(1)
    expect(last.request.loops[0]).toHaveLength(4)
    expect(last.commit).toBeUndefined()
    expect(last.done).toBeUndefined()
    expect(state.name).toBe('Bay 2')
    // A fresh session, Rectangle still.
    expect(chainsOf(state)).toEqual([])
    expect(state.inner.sketch?.machine.tool).toBe('rectangle')
  })

  it('draws a Line chain closed on its first point; the preview is the zone', () => {
    const { context, click } = setup()
    const { last, state } = run(context, [
      typed(SKETCH_MODE_FIELD, 'chain'),
      click({ x: 10, y: 10 }),
      click({ x: 80, y: 10 }),
      click({ x: 80, y: 60 }),
    ])
    expect(last.request).toBeUndefined()
    const preview = drawZonePreview({ ...state, inner: { ...state.inner, hover: null } }, context)
    expect(preview?.drafts.every((draft) => draft.kind !== 'measure-area')).toBe(true)
    const closed = run(context, [click({ x: 10, y: 10 })], state).last
    expect(closed.request).toMatchObject({ kind: 'zone', name: 'Zone 1' })
  })

  it('waits for Enter with ⇧ held at the close; the session has its own undo (S6)', () => {
    const { context, click } = setup()
    const tool = PDF_DRAW_ZONE_TOOL
    // Undo and Redo are the session's, never the document's steps of the run.
    expect(tool.steps?.(tool.begin(context))).toEqual({ back: false, forward: false })
    const held = run(context, [click({ x: 10, y: 10 }), click({ x: 60, y: 60 }, true)])
    expect(held.last.request).toBeUndefined()
    expect(chainsOf(held.state)).toHaveLength(1)
    const command = (value: string) => typed(SKETCH_COMMAND_FIELD, value)
    const undone = run(context, [command('undo')], held.state).state
    expect(chainsOf(undone)).toEqual([])
    const redone = run(context, [command('redo'), { type: 'enter' }], undone)
    expect(redone.last.request).toMatchObject({ kind: 'zone', name: 'Zone 1' })
    if (redone.last.request?.kind !== 'zone') throw new Error('no zone')
    expect(redone.last.request.loops[0]).toHaveLength(4)
  })

  it('refuses an overlap with a zone of the same set and a taken name, nothing requested', () => {
    const { context, click } = setup(zonesDocument())
    const { last, state } = run(context, [click({ x: 40, y: 40 }), click({ x: 90, y: 90 })])
    expect(last.error).toBe(ZONES_OVERLAP_MESSAGE)
    expect(last.request).toBeUndefined()
    // The outline whose close was refused stays in the session to be fixed.
    expect(chainsOf(state)).toHaveLength(1)
    expect(state.inner.error).toBe(ZONES_OVERLAP_MESSAGE)
    // A value on the page cannot be picked.
    expect(run(context, [pick('s', 'bay 1')]).state.name).toBe('Zone 1')
  })

  it('always sketches, with the zone fields first, no Sketch switch and no Condition (S5, S8)', () => {
    const { context } = setup(zonesDocument())
    const { state } = run(context, [])
    expect(state.inner.sketch).not.toBeNull()
    const row = PDF_DRAW_ZONE_TOOL.statusRow!(state, context, null)
    const labels = row.row?.fields.map((field) => ('label' in field ? field.label : ''))
    expect(labels).not.toContain('Sketch')
    expect(labels?.slice(0, 5)).toEqual(['Fields', 'Repeat', 'Color', 'Pattern', 'Detect'])
    expect(labels).not.toContain('Condition')
    expect(labels).not.toContain('Categories')
    expect(row.title).toBe('Draw zone')
  })

  it('starts on the set’s first free value and steps through the values (not a new name)', () => {
    const doc = zonesDocument()
    fieldsOf(doc)[0] = choiceField('s', 'Zones', 0, 'Bay 1', 'Bay 2', 'Roof')
    const { context, click } = setup(doc)
    const begun = PDF_DRAW_ZONE_TOOL.begin(context)
    expect(begun.name).toBe('Bay 2')
    const { state, last } = run(context, [click({ x: 60, y: 10 }), click({ x: 100, y: 40 })], begun)
    expect(last.request).toMatchObject({ kind: 'zone', name: 'Bay 2' })
    expect(state.name).toBe('Roof')
  })

  it('adds a value picked under another set’s heading, clears one but never the last (D1, step 2)', () => {
    const doc = zonesDocument()
    fieldsOf(doc).push(choiceField('t', 'Floors', 1, 'Podium'), {
      ...choiceField('e', 'Edges', 2),
      appliesTo: 'edges',
    })
    const { context } = setup(doc)
    const { state } = run(context, [pick('t', 'Podium')])
    expect(drawZoneChoices(state, context)).toEqual({ s: 'Zone 1', t: 'Podium' })
    // Cleared, Floors alone: its swatch is drawn.
    const floors = run(context, [pick('s', '')], state).state
    expect(drawZoneChoices(floors, context)).toEqual({ t: 'Podium' })
    expect(floors).toMatchObject({ name: 'Podium', color: '#112233' })
    expect(drawZoneChoices(run(context, [pick('t', '')], floors).state, context)).toEqual({
      t: 'Podium',
    })
    // A field for edges only is never a zone's (U3).
    expect(drawZoneChoices(run(context, [pick('e', 'X')]).state, context)).toEqual({
      s: 'Zone 1',
    })
  })

  it('offers the set’s values in the Category picker, those on the page unavailable', () => {
    const { context } = setup(zonesDocument())
    const fields = PDF_DRAW_ZONE_TOOL.statusRow!(PDF_DRAW_ZONE_TOOL.begin(context), context, null)
      .row!.fields
    expect(
      fields.find((field) => 'field' in field && field.field === ZONE_VALUE_FIELD),
    ).toMatchObject({
      kind: 'category-value',
      label: 'Fields',
      // Its one value is on the page, so a new name.
      summary: 'Zone 1',
      sets: [
        {
          id: 's',
          name: 'Zones',
          chosen: [{ name: 'Zone 1' }],
          clearable: false,
          options: [{ value: 'Bay 1', unavailable: 'On this page' }],
        },
      ],
    })
  })

  it('reads the first set’s name before any set exists', () => {
    const { context } = setup()
    const fields = PDF_DRAW_ZONE_TOOL.statusRow!(PDF_DRAW_ZONE_TOOL.begin(context), context, null)
      .row!.fields
    expect(
      fields.find((field) => 'field' in field && field.field === ZONE_VALUE_FIELD),
    ).toMatchObject({ summary: 'Zone 1', sets: [] })
  })

  it('takes a picked set and value and a color, handing the color only when chosen (D3)', () => {
    const doc = structuredClone(markupHistory().document)
    doc.records.fields = [choiceField('s', 'Zones', 0), choiceField('t', 'Floors', 1)]
    const { context, click } = setup(doc)
    const plain = run(context, [
      pick('t', 'L1'),
      pick('s', ''),
      click({ x: 10, y: 10 }),
      click({ x: 60, y: 60 }),
    ])
    expect(plain.last.request).toMatchObject({ kind: 'zone', zoneFields: { t: 'L1' } })
    expect(plain.last.request).not.toHaveProperty('color')
    const { state, last } = run(context, [
      pick('t', 'L1'),
      pick('s', ''),
      typed(ZONE_COLOR_FIELD, '#ABCDEF'),
      click({ x: 10, y: 10 }),
      click({ x: 60, y: 60 }),
    ])
    expect(last.request).toMatchObject({ zoneFields: { t: 'L1' }, color: '#abcdef' })
    expect(state).toMatchObject({ choices: { t: 'L2' }, color: '#abcdef', colorChosen: true })
    expect(state.inner.setup.style.strokeColor).toBe('#abcdef')
    const row = PDF_DRAW_ZONE_TOOL.statusRow!(state, context, null)
    expect(
      row.row?.fields.map((field) => ('label' in field ? field.label : '')).slice(0, 5),
    ).toEqual(['Fields', 'Repeat', 'Color', 'Pattern', 'Detect'])
    // The session draws in the zone's color.
    expect(state.inner.sketch?.style?.strokeColor).toBe('#abcdef')
  })

  it('takes the tint from the Color popover, hands it with the zone and keeps it (FO-3)', () => {
    const { context, click } = setup()
    const tintOf = (state: PdfDrawZoneState) => {
      const field = drawZoneStatusRow(state, context).row?.fields.find(
        (each) => 'field' in each && each.field === ZONE_COLOR_FIELD,
      )
      return field && 'opacity' in field ? field.opacity : undefined
    }
    expect(tintOf(PDF_DRAW_ZONE_TOOL.begin(context))).toMatchObject({
      field: ZONE_TINT_FIELD,
      value: 12,
      min: 1,
    })
    const { state, last } = run(context, [
      typed(ZONE_TINT_FIELD, '30'),
      typed(ZONE_TINT_FIELD, '0'),
      click({ x: 10, y: 10 }),
      click({ x: 60, y: 60 }),
    ])
    expect(last.request).toMatchObject({ kind: 'zone', fillOpacity: 0.3 })
    expect(state.fillOpacity).toBe(0.3)
    expect(tintOf(state)).toMatchObject({ value: 30 })
    expect(state.inner.setup.style?.fillOpacity).toBe(0.3)
    // Without a tint chosen a new zone keeps its default: nothing in the request.
    const plain = run(context, [
      pick(ZONE_NEW_SET_ID, 'Bay 1'),
      click({ x: 10, y: 10 }),
      click({ x: 60, y: 60 }),
    ])
    expect(plain.last.request).not.toHaveProperty('fillOpacity')
  })

  it('takes a Pattern from the bar and keeps it for the next zone (FP-2)', () => {
    const { context } = setup(zonesDocument())
    const { state } = run(context, [
      typed(FILL_PATTERN_BAR_FIELDS.pattern, 'diagonal'),
      typed(FILL_PATTERN_BAR_FIELDS.color, '#FF0000'),
      typed(FILL_PATTERN_BAR_FIELDS.spacingMm, 5 as never),
    ])
    expect(state.fillPattern).toEqual({
      pattern: 'diagonal',
      color: '#ff0000',
      spacingMm: 5,
      angleDeg: 45,
      units: 'paper',
    })
    expect(drawnZone(state, { s: 'Bay 2' }, 'p1', []).style.fillPattern).toEqual(state.fillPattern)
    const row = PDF_DRAW_ZONE_TOOL.statusRow!(state, context, null)
    const pattern = row.row?.fields.find(
      (field) => 'kind' in field && field.kind === 'fill-pattern',
    )
    expect(pattern).toMatchObject({ value: { pattern: { value: 'diagonal', mixed: false } } })
    const cleared = run(context, [typed(FILL_PATTERN_BAR_FIELDS.pattern, 'none')], state).state
    expect(cleared.fillPattern).toBeUndefined()
  })
})

describe('Draw zone and the sticky values (takeoff-categories.md, "Zone Category picker")', () => {
  afterEach(clearStickyCategories)

  /** Field s: Bay 1 (on the page), Bay 2, Roof, Deck; field t: Podium, Tower. */
  const stickyDocument = () => {
    const doc = zonesDocument()
    doc.records.fields = [
      choiceField('s', 'Zones', 0, 'Bay 1', 'Bay 2', 'Roof', 'Deck'),
      choiceField('t', 'Floors', 1, 'Podium', 'Tower'),
    ]
    return doc
  }

  it('starts on the sticky value of the set', () => {
    const { context, click } = setup(stickyDocument())
    setStickyCategory(context.document, 's', 'Roof')
    const begun = PDF_DRAW_ZONE_TOOL.begin(context)
    expect(begun.name).toBe('Roof')
    // The next value steps on from it as ever.
    const { state } = run(context, [click({ x: 60, y: 10 }), click({ x: 100, y: 40 })], begun)
    expect(state.name).toBe('Deck')
  })

  it('falls back on the first free value when the sticky one is on the page or is gone', () => {
    const { context } = setup(stickyDocument())
    setStickyCategory(context.document, 's', 'Bay 1')
    expect(PDF_DRAW_ZONE_TOOL.begin(context).name).toBe('Bay 2')
    setStickyCategory(context.document, 's', 'Deleted')
    expect(PDF_DRAW_ZONE_TOOL.begin(context).name).toBe('Bay 2')
  })

  it('takes a clicked value of its set free on the page, its color following', () => {
    const doc = stickyDocument()
    fieldsOf(doc)[0].choices![2].color = '#445566'
    const { context } = setup(doc)
    const { state } = run(context, [pick('s', 'Roof')])
    expect(state).toMatchObject({ choices: { s: 'Roof' }, name: 'Roof', color: '#445566' })
  })

  it('leaves the value for a clicked value on the page; one of another set is added', () => {
    const { context } = setup(stickyDocument())
    expect(run(context, [pick('s', 'Bay 1')]).state.name).toBe('Bay 2')
    expect(run(context, [pick('t', 'Podium')]).state.choices).toEqual({
      s: 'Bay 2',
      t: 'Podium',
    })
  })

  it('draws a zone of two sets and steps on each set’s value', () => {
    const { context, click } = setup(stickyDocument())
    const { state, last } = run(context, [
      pick('t', 'Podium'),
      click({ x: 60, y: 10 }),
      click({ x: 100, y: 40 }),
    ])
    expect(last.request).toMatchObject({ zoneFields: { s: 'Bay 2', t: 'Podium' } })
    expect(state.choices).toEqual({ s: 'Roof', t: 'Tower' })
  })
})

describe('Draw zone with number fields (takeoff-fields.md F12)', () => {
  /** Clear height (length) and Pour (number), set by zone z; Unused, set by none. */
  const withNumbers = () => {
    const doc = zonesDocument()
    fieldsOf(doc).push(
      { id: 'h', name: 'Clear height', kind: 'length', order: 1 },
      { id: 'n', name: 'Pour', kind: 'number', order: 2 },
      { id: 'x', name: 'Unused', kind: 'number', order: 3 },
    )
    doc.records.markups = [fieldZone('z', { s: 'Bay 1', h: 3000, n: 1 })]
    return doc
  }

  it('asks the numbers zones set in the bar and hands them with each zone, kept for the next', () => {
    const { context, click } = setup(withNumbers())
    const { last, state } = run(context, [
      { type: 'typed', input: { field: zoneValueField('h'), value: 3657.6 } },
      typed(zoneValueField('n'), '3'),
      click({ x: 60, y: 10 }),
      click({ x: 100, y: 40 }),
    ])
    expect(last.request).toMatchObject({
      kind: 'zone',
      zoneFields: { s: 'Zone 1', h: 3657.6, n: 3 },
    })
    expect(state.values).toEqual({ h: 3657.6, n: 3 })
    const fields = PDF_DRAW_ZONE_TOOL.statusRow!(state, context, null).row!.fields.flatMap(
      (field) => ('field' in field ? [field.field] : []),
    )
    expect(fields).toEqual(expect.arrayContaining([zoneValueField('h'), zoneValueField('n')]))
    // A number no zone sets yet is set on a zone in the Inspector first.
    expect(fields).not.toContain(zoneValueField('x'))
  })

  it('ignores a value its field cannot hold and clears a blank one', () => {
    const { context } = setup(withNumbers())
    const { state } = run(context, [
      typed(zoneValueField('n'), '3'),
      typed(zoneValueField('n'), 'many'),
      { type: 'typed', input: { field: zoneValueField('h'), value: -1 } },
      typed(zoneValueField('n'), ''),
    ])
    expect(state.values).toEqual({})
  })
})

describe('Detect in Draw zone (pdf-detect-follow.md, DF33, DF37)', () => {
  const RING: [number, number][] = [
    [50, 50],
    [60, 50],
    [60, 60],
    [50, 60],
  ]
  const [NW, NE, SE, SW] = RING.map(([x, y]) => ({ x, y }))
  const ALONG = { x: 55, y: 60 }
  const closedRing = () => new DrawnPage().line(RING, { widthMm: 0.5 }, true).linework()
  /** The same corners, not closed: a walk from `SW` ends at `NW`. */
  const openRun = () =>
    new DrawnPage()
      .line(
        [
          [50, 60],
          [60, 60],
          [60, 50],
          [50, 50],
        ],
        { widthMm: 0.5 },
      )
      .linework()

  function drawing(
    options: { linework?: ReturnType<typeof closedRing>; document?: PdfDocument } = {},
  ) {
    const { index } = followOf(options.linework ?? closedRing())
    const { context: base } = setup(options.document)
    let n = 0
    const context: PdfToolContext = {
      ...base,
      newId: () => `v${++n}`,
      snapContent: {
        linework: () => ({ status: 'ready', index }),
      } as unknown as PdfSnapContent,
    }
    const tool = createDrawZoneTool()
    let state = tool.begin(context)
    const pointer = (p: Point2, mod = false) => ({
      stack: pageToStack(context.stack.byId.get('page-1')!, p),
      mmPerPixel: 0.1,
      snap: FREE,
      ...(mod ? { mod: true } : {}),
    })
    const send = (event: PdfToolEvent) => {
      const step = tool.reduce(state, event, context)
      state = step.state
      return step
    }
    const toolState = () => {
      const held = state.inner.sketch?.machine.toolState
      return held?.tool === 'chain' ? held : null
    }
    return {
      tool,
      context,
      send,
      state: () => state,
      line: () => (toolState()?.vertices ?? []).map(({ x, y }) => ({ x, y })),
      helper: () => state.inner.detection.route?.ahead?.points ?? null,
      inLine: () => send(typed(SKETCH_MODE_FIELD, 'chain')),
      move: (p: Point2, mod = false) => send({ type: 'move', pointer: pointer(p, mod) }),
      click: (p: Point2, mod = false) => {
        send({ type: 'move', pointer: pointer(p, mod) })
        return send({ type: 'click', pointer: pointer(p, mod), detail: 1, presses: 1 })
      },
      sweep: (a: Point2, b: Point2, count = 10) => {
        for (let i = 1; i <= count; i++)
          send({
            type: 'move',
            pointer: pointer({
              x: a.x + ((b.x - a.x) * i) / count,
              y: a.y + ((b.y - a.y) * i) / count,
            }),
          })
      },
      tab: () => send({ type: 'typed', input: { field: PDF_TAB_FIELD, value: true } }),
      modKey: (value: boolean) =>
        send({ type: 'typed', input: { field: PDF_MOD_KEY_FIELD, value } }),
      row: () => drawZoneStatusRow(state, context),
    }
  }

  afterEach(() => appLinearDetectMemory.set(true))

  it('shows the switch; Rectangle stays the default and Detect acts only in the Line', () => {
    const run = drawing()
    const fields = run.row().row!.fields.map((field) => ('field' in field ? field.field : ''))
    expect(fields).toContain(LINEAR_DETECT_FIELD)
    expect(run.state().inner.sketch?.machine.tool).toBe('rectangle')
    run.click(SW)
    run.sweep(SW, ALONG)
    expect(run.helper()).toBeNull()
    expect(run.tool.tab?.(run.state())).toBe(false)
  })

  it('in the Line: the helper, Tab taking one line, its end revealed, drawn in the zone’s color', () => {
    const run = drawing()
    run.inLine()
    run.click(SW)
    run.sweep(SW, ALONG)
    expect(run.helper()).toEqual([SW, SE])
    expect(run.tool.tab?.(run.state())).toBe(true)
    expect(run.tool.modClick?.(run.state())).toBe(true)
    expect(run.row().prompt).toMatch(/^Tab takes the faint line/)
    const drafts = run.tool.preview?.(run.state(), run.context)?.drafts ?? []
    expect(drafts.map((draft) => draft.id)).toContain(PDF_LOOK_AHEAD_DRAFT)
    const step = run.tab()
    expect(step.reveal).toEqual({ pageId: 'page-1', point: SE })
    expect(run.line()).toEqual([SW, SE])
    expect(run.helper()).toEqual([SE, NE])
  })

  it('a ⌘/Ctrl-click that closes saves the zone and goes on to the next value, on a fresh line', () => {
    const run = drawing()
    run.inLine()
    run.send(pick(ZONE_NEW_SET_ID, 'Bay 1'))
    run.click(SW)
    run.sweep(SW, ALONG)
    const step = run.click(ALONG, true)
    expect(step.commit).toBeUndefined()
    if (step.request?.kind !== 'zone') throw new Error('no zone')
    expect(step.request).toMatchObject({ name: 'Bay 1', pageId: 'page-1' })
    expect(step.request.loops[0]?.map(({ x, y }) => ({ x, y }))).toEqual([SW, SE, NE, NW])
    const { name, inner } = run.state()
    expect(name).toBe('Bay 2')
    expect(chainsOf(run.state())).toEqual([])
    expect(inner.sketch?.machine.tool).toBe('chain')
    expect(inner.detection).toMatchObject({ route: null, beam: null, routeCommits: {} })
    expect(inner.setup.style.fillColor).toBe(run.state().color)
  })

  it('a refused close by ⌘/Ctrl-click adds nothing and keeps the outline to fix', () => {
    // A zone of the same field and name, overlapping the ring.
    const document = zonesDocument()
    const taken = document.records.markups.find((markup) => markup.kind === 'zone')!
    taken.geometry = {
      loops: [
        [
          { x: 40, y: 40 },
          { x: 70, y: 40 },
          { x: 70, y: 70 },
          { x: 40, y: 70 },
        ],
      ],
    } as typeof taken.geometry
    const run = drawing({ document })
    run.inLine()
    run.click(SW)
    run.sweep(SW, ALONG)
    const step = run.click(ALONG, true)
    expect(step.request).toBeUndefined()
    expect(step.error).toBe(ZONES_OVERLAP_MESSAGE)
    expect(chainsOf(run.state())).toHaveLength(1)
  })

  it('a step back takes a ⌘/Ctrl-click’s commit whole (DF25), and Cancel clears what it noted', () => {
    const run = drawing({ linework: openRun() })
    run.inLine()
    run.click(SW)
    run.sweep(SW, ALONG)
    run.click(ALONG, true)
    expect(run.line()).toEqual([SW, SE, NE, NW])
    run.send({ type: 'step-back' })
    expect(run.line()).toEqual([SW])
    run.sweep(SW, ALONG)
    run.click(ALONG, true)
    expect(Object.keys(run.state().inner.detection.routeCommits ?? {})).toHaveLength(1)
    expect(run.send({ type: 'cancel' }).done).toBe(true)
    expect(run.state().inner.detection).toMatchObject({ route: null, routeCommits: {} })
  })

  it('the switch is the one shared with the other tools: off here, off at the next start', () => {
    const run = drawing()
    run.inLine()
    run.send({ type: 'typed', input: { field: LINEAR_DETECT_FIELD, value: false } })
    expect(appLinearDetectMemory.get()).toBe(false)
    run.click(SW)
    run.sweep(SW, ALONG)
    expect(run.helper()).toBeNull()
    expect(drawing().state().inner.detection.on).toBe(false)
    appLinearDetectMemory.set(true)
    expect(drawing().state().inner.detection.on).toBe(true)
  })

  it('shows what the click would take while ⌘/Ctrl is held, and asks nothing of the app (DF39)', () => {
    const run = drawing()
    run.inLine()
    run.click(SW)
    run.sweep(SW, ALONG)
    expect(run.tool.modKey?.(run.state())).toBe(true)
    const step = run.modKey(true)
    expect(step.request).toBeUndefined()
    const preview = run.state().inner.detection.loopPreview
    expect(preview?.stop).toBe('closes')
    expect(run.row().prompt).toContain(preview?.text ?? 'none')
    run.modKey(false)
    expect(run.state().inner.detection.loopPreview ?? null).toBeNull()
  })

  it('⌘/Ctrl flips the Mode with no helper showing, and is the helper’s while one shows (DF14)', () => {
    const run = drawing()
    run.inLine()
    // Off the drawn lines: no helper.
    run.click({ x: 150, y: 150 })
    run.move({ x: 170, y: 150 })
    expect(run.helper()).toBeNull()
    expect(run.tool.modClick?.(run.state())).toBe(true)
    run.move({ x: 170, y: 150 }, true)
    expect(run.state().inner.sketch?.machine.regionHeld).toBe(true)
    const on = drawing()
    on.inLine()
    on.click(SW)
    on.sweep(SW, ALONG)
    on.move(ALONG, true)
    expect(on.state().inner.sketch?.machine.regionHeld).toBeFalsy()
  })
})
