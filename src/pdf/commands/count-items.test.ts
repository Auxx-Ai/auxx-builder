/**
 * The commands on a count's items, and what rewrites a count carrying its item groups: modify
 * tools, zone and seam cuts, the reconcile step.
 */
import { oldModel } from '../test-support/takeoff-fields-fixture'
import { describe, expect, it } from 'vitest'
import { mirrorAxisTransform } from '../../editor/actions/tools/mirror'
import { FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import { rotationAbout, translation } from '../../editor/actions/transform'
import type { HistoryMutation } from '../../shell/history/document-history'
import { countGeometry, countPointValues } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMeasurementMarkup } from '../model/markup'
import type { PdfCountItemGroup, PdfMeasureCountGeometry } from '../model/measurement'
import { defaultMeasurementTypeId, type PdfConditionInputField } from '../model/measurement-type'
import { SUPERSEDED_PAGE_MESSAGE, supersededPageIds } from '../model/page-versions'
import { moveOntoFields } from '../test-support/takeoff-fields-fixture'
import { pdfDocumentErrors } from '../model/validation'
import { cutSeamCount, recutSeamCount, type SeamCell, type SeamFrame } from '../takeoff/seam-cut'
import {
  COUNT_ITEM_HEIGHT_MESSAGE,
  COUNT_ITEM_NO_HEIGHT_MESSAGE,
  COUNT_ITEM_NOT_COUNT_MESSAGE,
  COUNT_ITEM_NOTHING_MESSAGE,
  COUNT_ITEM_WASTE_MESSAGE,
  type PdfCountItemPatch,
  resetCountItemValuesMutation,
  setCountItemValuesMutation,
  setCountPointValuesMutation,
  turnCountPointsMutation,
} from './count-points'
import { cutMarkupAtZonesMutation } from './cut-markup'
import { deleteFieldMutation, editFieldMutation } from './field-list'
import { fieldOneValueMessage, setFieldValueMutation } from './fields'
import { runPdfCommand } from './history'
import { copyMarkupsMutation, LOCKED_MARKUP_MESSAGE, transformMarkupsMutation } from './markups'
import { setMarkupInputsMutation } from './inputs'
import { setMeasurementOverridesMutation } from './measurement-types'
import { moveRowsMutation } from './takeoff'
import { refuseSupersededEdits } from './reconcile'
import { markupHistory, T0, testMarkup } from './test-fixtures'
import { addZoneMutation } from './zones'

const COUNT = defaultMeasurementTypeId('measure-count')
const MIX: PdfConditionInputField = {
  id: 'mix',
  name: 'Mix',
  kind: 'choice',
  choices: ['A', 'B', 'C'],
  default: 'A',
}
const LINE = () =>
  testMarkup(
    'polyline',
    {
      points: [
        { x: 1, y: 1 },
        { x: 5, y: 5 },
      ],
    },
    'r',
  )
const BARS: PdfConditionInputField = { id: 'bars', name: 'Bars', kind: 'number' }

interface Job {
  sized?: boolean
  rectangular?: boolean
  formulas?: boolean
  fields?: PdfConditionInputField[]
  markup?: (markup: PdfMeasurementMarkup) => void
  geometry?: Partial<PdfMeasureCountGeometry>
  points?: number
}

function job({ sized = true, formulas = false, fields = [MIX, BARS], ...rest }: Job = {}) {
  const history = markupHistory()
  let n = 0
  const opts = { now: T0, newId: () => `id-${++n}` }
  const run = (mutate: HistoryMutation<PdfDocument>) => runPdfCommand(history, mutate)
  const ok = (mutate: HistoryMutation<PdfDocument>) => {
    const result = run(mutate)
    expect(result.status, JSON.stringify(result)).toBe('committed')
  }
  const refused = (mutate: HistoryMutation<PdfDocument>, message: string) =>
    expect(run(mutate)).toEqual({ status: 'rejected', errors: [message] })
  ok((candidate) => {
    const type = candidate.records.measurementTypes.find((entry) => entry.id === COUNT)!
    if (rest.rectangular) {
      type.countShape = 'rectangular'
      type.countWidthMm = 450
      type.countLengthMm = 450
    } else if (sized) {
      type.countShape = 'round'
      type.countDiameterMm = 450
    }
    if (formulas) oldModel(type).formulas = []
    else delete oldModel(type).formulas
    oldModel(type).inputFields = fields
    // takeoff-fields.md M5: Levels (several values, copies) and Phases as choice fields.
    ;(candidate.records.fields ??= []).push(
      {
        id: 'input-levels',
        name: 'Levels',
        kind: 'choice',
        order: 0,
        several: 'copies',
        choices: [
          { id: 'l1', name: 'L1' },
          { id: 'l2', name: 'L2' },
        ],
      },
      {
        id: 'phases',
        name: 'Phases',
        kind: 'choice',
        order: 1,
        choices: [
          { id: 'e', name: 'East' },
          { id: 'w', name: 'West' },
        ],
      },
    )
    const markup = createMeasurementMarkup(
      candidate,
      {
        kind: 'measure-count',
        pageId: 'page-1',
        typeId: COUNT,
        author: 'Ann',
        at: T0,
        geometry: {
          points: Array.from({ length: rest.points ?? 4 }, (_, i) => ({ x: 10 + i * 10, y: 10 })),
        },
      },
      () => 'c',
    ) as PdfMeasurementMarkup & { geometry: PdfMeasureCountGeometry }
    Object.assign(markup.geometry, rest.geometry)
    rest.markup?.(markup)
    candidate.records.markups.push(markup)
    moveOntoFields(candidate.records)
  })
  const count = (id = 'c') =>
    history.document.records.markups.find((markup) => markup.id === id) as PdfMeasurementMarkup & {
      geometry: PdfMeasureCountGeometry
    }
  const set = (indexes: number[], patch: PdfCountItemPatch) =>
    ok(setCountItemValuesMutation({ markupId: 'c', indexes }, patch, opts))
  return { history, opts, ok, run, refused, count, set }
}

// takeoff-fields.md F17: an item's Height is its group's value of the fixed Height field.
const HEIGHT = FIXED_INPUT_IDS.heightMm
const tall: PdfCountItemGroup = { id: 'tall', fields: { [HEIGHT]: 4000 } }
const low: PdfCountItemGroup = { id: 'low', fields: { [HEIGHT]: 2000 } }
const grouped = { itemGroupIds: ['tall', 'tall', 'low', ''], itemGroups: [tall, low] }

describe('setCountItemValuesMutation', () => {
  it('gives picked items a Height in one undo step', () => {
    const { history, count, set } = job()
    set([1], { heightMm: 3000 })
    expect(count().geometry).toMatchObject({
      itemGroupIds: ['', 'id-1', '', ''],
      itemGroups: [{ id: 'id-1', fields: { [HEIGHT]: 3000 } }],
    })
    expect(pdfDocumentErrors(history.document)).toEqual([])
    history.undo()
    expect(count().geometry.itemGroups).toBeUndefined()
  })

  it('keeps a whole group’s id, and gives part of one a new group or an equal one', () => {
    const { count, set } = job({ geometry: grouped })
    set([0, 1], { heightMm: 4500 })
    expect(count().geometry.itemGroupIds).toEqual(grouped.itemGroupIds)
    expect(count().geometry.itemGroups?.[0]).toEqual({ id: 'tall', fields: { [HEIGHT]: 4500 } })
    set([0], { heightMm: 2000 })
    expect(count().geometry.itemGroupIds).toEqual(['low', 'tall', 'low', ''])
    set([1], { heightMm: 1000 })
    expect(count().geometry.itemGroups?.[0]).toEqual({ id: 'tall', fields: { [HEIGHT]: 1000 } })
  })

  it('writes a Height as the count’s own is held, on a condition with formulas too', () => {
    const { count, set } = job({ formulas: true })
    set([0], { heightMm: 3000 })
    expect(count().geometry.itemGroups).toEqual([{ id: 'id-1', fields: { [HEIGHT]: 3000 } }])
  })

  it('removes a value equal to the count’s, down to the count’s own values', () => {
    const { count, set } = job({
      geometry: grouped,
      markup: (markup) => (markup.overrides = { quantities: { heightMm: 4000 } }),
    })
    set([2], { heightMm: 4000 })
    expect(count().geometry.itemGroupIds).toEqual(['tall', 'tall', '', ''])
  })

  it('removes an input equal to the count’s own or the condition’s default', () => {
    const { count, set } = job({ markup: (markup) => (oldModel(markup).inputValues = { bars: 8 }) })
    set([0], { inputValues: { Mix: 'B', bars: 6 } })
    expect(count().geometry.itemGroups).toEqual([{ id: 'id-1', fields: { bars: 6, mix: 'B' } }])
    set([0], { inputValues: { mix: 'A' } })
    expect(count().geometry.itemGroups).toEqual([{ id: 'id-1', fields: { bars: 6 } }])
    set([0], { inputValues: { bars: 8 } })
    expect(count().geometry.itemGroups).toBeUndefined()
  })

  it('clears a field back to the count’s by null, leaving the others', () => {
    const { count, set } = job()
    set([0, 1, 2, 3], { heightMm: 3000, inputValues: { bars: 6 } })
    set([0, 1, 2, 3], { heightMm: null })
    expect(count().geometry.itemGroups).toEqual([{ id: 'id-1', fields: { bars: 6 } }])
    set([1], { inputValues: { bars: null } })
    expect(count().geometry.itemGroupIds).toEqual(['id-1', '', 'id-1', 'id-1'])
  })

  it('holds choices as field values, several of a field of several values (F17, F11)', () => {
    const { history, count, ok, opts } = job()
    const items = { kind: 'items', markupId: 'c', pointIndexes: [0] } as const
    ok(setFieldValueMutation(items, 'input-levels', [' L1 ', 'L2', 'l1', 'L2'], opts))
    expect(count().geometry.itemGroups).toEqual([
      { id: 'id-1', fields: { 'input-levels': ['L1', 'L2'] } },
    ])
    // A name the field lacks becomes its choice (F16), in the same step.
    ok(setFieldValueMutation(items, 'input-levels', ['L9'], opts))
    expect(count().geometry.itemGroups?.[0]).toEqual({
      id: 'id-1',
      fields: { 'input-levels': ['L9'] },
    })
    ok(setFieldValueMutation(items, 'input-levels', null, opts))
    expect(count().geometry.itemGroups).toBeUndefined()
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  it('removes a value equal to the count’s from the item', () => {
    const { count, ok, run, opts } = job({
      markup: (markup) => (markup.fields = { phases: 'East' }),
    })
    const items = { kind: 'items', markupId: 'c', pointIndexes: [0] } as const
    expect(run(setFieldValueMutation(items, 'phases', 'East', opts)).status).toBe('no-change')
    ok(setFieldValueMutation(items, 'phases', 'West', opts))
    expect(count().geometry.itemGroups).toEqual([{ id: 'id-1', fields: { phases: 'West' } }])
  })

  it('changes nothing when an item already holds the value, and ignores unknown indexes', () => {
    const { run, opts } = job({ geometry: grouped })
    const write = (indexes: number[]) =>
      run(setCountItemValuesMutation({ markupId: 'c', indexes }, { heightMm: 4000 }, opts))
    expect(write([0]).status).toBe('no-change')
    expect(write([]).status).toBe('no-change')
    expect(write([9]).status).toBe('no-change')
  })

  it('refuses a locked count and another kind', () => {
    const { refused, opts, ok } = job({ markup: (markup) => (markup.locked = true) })
    const target = { markupId: 'c', indexes: [0] }
    refused(setCountItemValuesMutation(target, { heightMm: 1 }, opts), LOCKED_MARKUP_MESSAGE)
    refused(resetCountItemValuesMutation(target, opts), LOCKED_MARKUP_MESSAGE)
    ok((candidate) => {
      candidate.records.markups.push(LINE())
    })
    const other = { markupId: 'r', indexes: [0] }
    refused(setCountItemValuesMutation(other, { heightMm: 1 }), COUNT_ITEM_NOT_COUNT_MESSAGE)
    refused(resetCountItemValuesMutation(other), COUNT_ITEM_NOT_COUNT_MESSAGE)
  })

  it('refuses a patch of nothing', () => {
    const { refused } = job()
    const target = { markupId: 'c', indexes: [0] }
    refused(setCountItemValuesMutation(target, {}), COUNT_ITEM_NOTHING_MESSAGE)
    refused(setCountItemValuesMutation(target, { inputValues: {} }), COUNT_ITEM_NOTHING_MESSAGE)
  })

  it('refuses a Height on a Symbol count, however it is named, but lets one go', () => {
    const { refused, opts, ok } = job({
      sized: false,
      geometry: { itemGroupIds: ['g', '', '', ''], itemGroups: [{ ...tall, id: 'g' }] },
    })
    const target = { markupId: 'c', indexes: [0] }
    refused(
      setCountItemValuesMutation(target, { heightMm: 3000 }, opts),
      COUNT_ITEM_NO_HEIGHT_MESSAGE,
    )
    refused(
      setCountItemValuesMutation(target, { inputValues: { 'input-height': 3000 } }, opts),
      COUNT_ITEM_NO_HEIGHT_MESSAGE,
    )
    ok(setCountItemValuesMutation(target, { heightMm: null }, opts))
  })

  it('refuses a value its field cannot hold, an unknown input, a Waste and a bad Height', () => {
    const { refused, opts } = job({
      fields: [MIX, { id: 'input-waste', name: 'Waste', kind: 'number' }],
    })
    const target = { markupId: 'c', indexes: [0] }
    const patch = (value: PdfCountItemPatch) => setCountItemValuesMutation(target, value, opts)
    refused(patch({ inputValues: { mix: 'Z' } }), 'Mix needs one of its choices.')
    refused(
      patch({ inputValues: { nope: 1 } }),
      // Schema 75: every project field reaching the count's family is one of its inputs (F2).
      `The condition “Default” has no input “nope” (it has Height, Levels, Deduct, Phases, Wall area, Volume, Depth, Mix, Waste).`,
    )
    refused(patch({ inputValues: { Waste: 5 } }), COUNT_ITEM_WASTE_MESSAGE)
    refused(patch({ heightMm: 0 }), COUNT_ITEM_HEIGHT_MESSAGE)
    refused(patch({ heightMm: Number.NaN }), COUNT_ITEM_HEIGHT_MESSAGE)
    refused(patch({ inputValues: { 'input-height': 'x' as never } }), COUNT_ITEM_HEIGHT_MESSAGE)
  })

  it('refuses on items what a field refuses on objects', () => {
    const { refused, opts } = job()
    const items = { kind: 'items', markupId: 'c', pointIndexes: [0] } as const
    refused(
      setFieldValueMutation(items, 'phases', ['East', 'West'], opts),
      fieldOneValueMessage('Phases'),
    )
  })
})

describe('resetCountItemValuesMutation', () => {
  it('returns picked items to the count, and drops a group left with none', () => {
    const { ok, count, opts } = job({ geometry: grouped })
    ok(resetCountItemValuesMutation({ markupId: 'c', indexes: [0] }, opts))
    expect(count().geometry.itemGroupIds).toEqual(['', 'tall', 'low', ''])
    ok(resetCountItemValuesMutation({ markupId: 'c', indexes: [1, 2] }, opts))
    expect(count().geometry.itemGroupIds).toBeUndefined()
    expect(count().geometry.itemGroups).toBeUndefined()
  })
})

describe('what rewrites a count keeps its item groups', () => {
  const kept = (geometry: PdfMeasureCountGeometry) =>
    expect(geometry).toMatchObject({
      itemGroupIds: grouped.itemGroupIds,
      itemGroups: grouped.itemGroups,
    })

  it('Move, Rotate and Mirror', () => {
    const { ok, count } = job({ geometry: grouped })
    ok(transformMarkupsMutation(['c'], translation({ x: 5, y: 5 })))
    kept(count().geometry)
    ok(transformMarkupsMutation(['c'], rotationAbout({ x: 100, y: 100 }, Math.PI / 2)))
    kept(count().geometry)
    ok(transformMarkupsMutation(['c'], mirrorAxisTransform({ x: 100, y: 0 }, { x: 100, y: 10 })))
    kept(count().geometry)
  })

  it('Copy, which Array repeats, its ids scoped to the copy', () => {
    const { ok, count, opts } = job({ geometry: grouped })
    let copies: string[] = []
    ok(
      copyMarkupsMutation(['c'], translation({ x: 0, y: 30 }), {
        ...opts,
        onCopied: (ids) => (copies = ids),
      }),
    )
    kept(count(copies[0]).geometry)
  })

  it('a turn and a mark on a point', () => {
    const { ok, count } = job({ geometry: grouped, rectangular: true })
    ok(turnCountPointsMutation({ markupId: 'c', indexes: [1] }, Math.PI / 2))
    ok(setCountPointValuesMutation({ markupId: 'c', indexes: [1] }, { mark: 'B-4' }))
    kept(count().geometry)
  })

  it('a zone cut, each side with its items, rotations and marks', () => {
    const { ok, count, history, opts } = job({
      geometry: { ...grouped, marks: ['a', 'b', 'c', 'd'], rotations: [1, 2, 3, 0] },
    })
    ok(
      addZoneMutation(
        {
          zoneFields: { phases: 'East' },
          pageId: 'page-1',
          color: '#ff0000',
          loops: [
            [
              { x: 5, y: 5 },
              { x: 25, y: 5 },
              { x: 25, y: 15 },
              { x: 5, y: 15 },
            ],
          ],
        } as never,
        { ...opts, newId: () => 'z1', author: 'Ann' },
      ),
    )
    let inside: string[] = []
    ok(
      cutMarkupAtZonesMutation('c', [{ setId: 'phases', zoneId: 'z1' }], {
        ...opts,
        onCut: (ids) => (inside = ids),
      }),
    )
    const piece = count(inside[0]).geometry
    expect(piece.points).toHaveLength(2)
    expect(piece).toMatchObject({
      marks: ['a', 'b'],
      rotations: [1, 2],
      itemGroupIds: ['tall', 'tall'],
      itemGroups: [tall],
    })
    expect(count().geometry).toMatchObject({
      marks: ['c', 'd'],
      rotations: [3, 0],
      itemGroupIds: ['low', ''],
      itemGroups: [low],
    })
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  const cell = (key: string, pageId: string, minX: number, maxX: number): SeamCell => ({
    key,
    documentId: 'd',
    pageId,
    sheetNumber: pageId,
    polygon: [
      { x: minX, y: 0 },
      { x: maxX, y: 0 },
      { x: maxX, y: 100 },
      { x: minX, y: 100 },
    ],
    holes: [],
    toGrid: (p) => p,
    toPage: (p) => p,
  })
  const frame: SeamFrame = {
    groupId: 'g',
    activeKey: 'a',
    cells: [cell('a', 's1', 0, 100), cell('b', 's2', 100, 200)],
  }

  it('a seam cut, each piece with its groups', () => {
    const geometry = {
      points: [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
        { x: 150, y: 10 },
      ],
      itemGroupIds: ['tall', 'low', 'tall'],
      itemGroups: [tall, low],
    }
    const [one, two] = cutSeamCount(geometry, (p) => p, frame)
    expect(one.geometry).toMatchObject({ itemGroupIds: ['tall', 'low'], itemGroups: [tall, low] })
    expect(two.geometry).toMatchObject({ itemGroupIds: ['tall'], itemGroups: [tall] })
  })

  it('a seam recut telling apart two pieces’ groups of one id', () => {
    const piece = (x: number, group: PdfCountItemGroup) => ({
      geometry: { points: [{ x, y: 10 }], itemGroupIds: [group.id], itemGroups: [group] },
      toGrid: (p: { x: number; y: number }) => p,
    })
    const [only] = recutSeamCount([piece(10, tall), piece(20, { ...low, id: 'tall' })], {
      ...frame,
      cells: [frame.cells[0]],
    })
    expect(only.geometry).toMatchObject({
      itemGroupIds: ['tall', 'tall-2'],
      itemGroups: [tall, { id: 'tall-2', fields: { [HEIGHT]: 2000 } }],
    })
  })
})

describe('the reconcile step keeps item groups to what stands', () => {
  type CountRecord = Extract<PdfDocument['records']['markups'][number], { kind: 'measure-count' }>
  const values: PdfCountItemGroup[] = [
    { id: 'g', fields: { 'input-levels': ['L1', 'L2'], phases: 'East', bars: 6 } },
    { id: 'h', fields: { phases: 'West' } },
  ]
  const geometry = { itemGroupIds: ['g', 'h', '', ''], itemGroups: values }

  it('lets a value of a group on an earlier page version be renamed or deleted', () => {
    const earlier = structuredClone(job({ geometry }).history.currentDocument)
    earlier.pageVersions = [structuredClone(earlier.pages[0])]
    const changed = structuredClone(earlier)
    const count = changed.records.markups.find((markup) => markup.id === 'c') as CountRecord
    expect(supersededPageIds(earlier).has(count.pageId)).toBe(true)
    count.geometry = countGeometry(count.geometry.points, {
      ...countPointValues(count.geometry),
      itemGroups: [
        { ...values[0], fields: { 'input-levels': ['L9'], phases: 'East', bars: 6 } },
        { id: 'h' },
      ],
    })
    expect(() => refuseSupersededEdits(earlier, changed)).not.toThrow()
    // Schema 75: a group holds only field values, which a rename reaches, so what else changed
    // is the count's own geometry.
    count.geometry.points[0] = { x: 99, y: 99 }
    expect(() => refuseSupersededEdits(earlier, changed)).toThrow(SUPERSEDED_PAGE_MESSAGE)
  })

  it('drops a field the project no longer has (takeoff-fields.md F17)', () => {
    const { ok, count, history } = job({
      geometry: { itemGroupIds: ['g', '', '', ''], itemGroups: [{ id: 'g', fields: { bars: 6 } }] },
    })
    ok((candidate) => {
      candidate.records.fields = [{ id: 'bars', name: 'Bars', kind: 'number', order: 0 }]
    })
    ok(deleteFieldMutation('bars'))
    expect(count().geometry.itemGroups?.[0]?.fields).toBeUndefined()
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  /** Field `fieldId`'s choices passed through `rename` (null: the choice goes), as one edit. */
  const editChoices =
    (
      fieldId: string,
      rename: Readonly<Record<string, string | null>>,
    ): HistoryMutation<PdfDocument> =>
    (candidate, base) => {
      const field = candidate.records.fields!.find((entry) => entry.id === fieldId)!
      const choices = field.choices!.flatMap((choice) => {
        const to = rename[choice.name]
        return to === null ? [] : [{ ...choice, name: to ?? choice.name }]
      })
      editFieldMutation(fieldId, { choices })(candidate, base)
    }

  it('renames a choice on an item with the count’s', () => {
    const { ok, count } = job({ geometry })
    ok(editChoices('phases', { East: 'Eastern' }))
    ok(editChoices('input-levels', { L2: 'Two' }))
    expect(count().geometry.itemGroups?.[0]).toMatchObject({
      fields: { 'input-levels': ['L1', 'Two'], phases: 'Eastern' },
    })
  })

  it('takes a deleted choice from an item, its other values kept', () => {
    const { ok, count, history } = job({ geometry })
    ok(editChoices('input-levels', { L1: null }))
    ok(editChoices('phases', { West: null }))
    expect(count().geometry.itemGroups).toEqual([
      { id: 'g', fields: { 'input-levels': ['L2'], phases: 'East', bars: 6 } },
    ])
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  it('a field made edges-only takes its values off the items', () => {
    const { ok, count } = job({ geometry })
    ok(editFieldMutation('phases', { appliesTo: 'edges' }))
    expect(count().geometry.itemGroups?.[0].fields).toEqual({
      'input-levels': ['L1', 'L2'],
      bars: 6,
    })
    expect(count().geometry.itemGroupIds?.[1]).toBe('')
  })

  it('leaves items alone when the count’s own values change', () => {
    const { ok, count } = job({ geometry: grouped })
    ok(setMarkupInputsMutation(['c'], { bars: 9 }))
    ok(setMeasurementOverridesMutation(['c'], { quantities: { heightMm: 3000 } }))
    expect(count().geometry.itemGroups).toEqual([tall, low])
  })

  it('carries an item’s inputs across a move of rows, as the count’s', () => {
    const { ok, count, opts } = job({
      geometry: {
        itemGroupIds: ['g', '', '', ''],
        itemGroups: [{ id: 'g', fields: { bars: 6 } }],
      },
    })
    let target = ''
    ok((candidate) => {
      const source = candidate.records.measurementTypes.find((type) => type.id === COUNT)!
      target = 'other'
      candidate.records.measurementTypes.push({
        ...structuredClone(source),
        id: target,
        name: 'Other',
      })
    })
    ok(moveRowsMutation([{ markupId: 'c' } as never], { conditionId: target } as never, opts))
    expect(count().typeId).toBe(target)
    // Schema 75: one project field (F2), so the item keeps its value under the same id.
    expect(count().geometry.itemGroups).toEqual([{ id: 'g', fields: { bars: 6 } }])
  })
})
