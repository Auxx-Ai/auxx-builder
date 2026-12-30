/**
 * Levels and repeating markups, on the real port and the real row model, made-up numbers: one wall
 * on three levels gives three rows and three times the quantities, only the first level carries the
 * wall template, and a markup with one level reads exactly as before.
 */
import { describe, expect, it } from 'vitest'
import type { AgentMarkupPart } from '../../agent/core/quantities'
import { takeoffRowId } from '../../takeoff/contract/row'
import { workbookGrid } from '../../takeoff/element-grid'
import { elementSetup, measuredRow, rowLevel } from '../../takeoff/row-model'
import { isPartOfMarkup } from '../../takeoff/move-family'
import { createPdfDocumentReader } from '../agent/document-reader'
import { createPdfQuantitySource } from '../agent/quantity-source'
import { takeoffReport } from '../agent/takeoff-report'
import { rowOut } from '../agent/takeoff-row-tools'
import { editFieldMutation } from '../commands/field-list'
import { fieldOneValueMessage, setFieldValueMutation } from '../commands/fields'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import { fieldRowsForSelection } from '../inspector/field-rows'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import { type PdfField, REPEAT_FIELD_ID } from '../model/field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { serializePdfDocument } from '../model/serialization'
import { pdfDocumentErrors } from '../model/validation'
import { fileSheetQuery } from '../store/file-query'
import { cellMutation } from './workbook-writes'
import { edgeLengthMeasures, objectEdgeLengths } from './edge-lengths'
import { portionsMultiplier } from './multiplier'
import { conditionTotalsInDocument } from './quantities-scan'

const FOOT = 304.8
const LENGTH = 100 * FOOT
const SCOPE = { id: 'pdf-1', kind: 'document' as const }
const TEMPLATE_MEASURE = 'Edge length · Edge type: Wall template'
let n = 0
const id = () => `l-${++n}`

/**
 * Levels as a field: a choice field of several values in copies mode, each value bringing its Floor
 * height and Deduct above (F7).
 */
const LEVELS: PdfField = {
  id: 'input-levels',
  name: 'Levels',
  kind: 'choice',
  order: 0,
  several: 'copies',
  splitRows: true,
  choices: [
    { id: 'v1', name: 'L1', brings: { floor: 12 * FOOT, deduct: FOOT } },
    { id: 'v2', name: 'L2', brings: { floor: 10 * FOOT, deduct: 0.5 * FOOT } },
    { id: 'v3', name: 'L3', brings: { floor: 10 * FOOT, deduct: 0.5 * FOOT } },
  ],
}
const FLOOR: PdfField = {
  id: 'floor',
  name: 'Floor height',
  kind: 'length',
  order: 1,
}
const DEDUCT: PdfField = {
  id: 'deduct',
  name: 'Deduct above',
  kind: 'length',
  order: 2,
}
/** Edge tags as a field (M5): several values in tags mode, applying to edges. */
const EDGE: PdfField = {
  id: 'edge',
  name: 'Edge type',
  kind: 'choice',
  order: 3,
  several: 'tags',
  appliesTo: 'edges',
  choices: [{ id: 'wt', name: 'Wall template' }],
}

/** A 100 ft Linear at 1:1, its one edge tagged Wall template; `edit` before it is read. */
function wall(
  edit: (markup: PdfMeasurementMarkup) => void = () => {},
  fields: PdfField[] = [LEVELS, EDGE],
) {
  const history = markupHistory()
  let typeId = ''
  runPdfCommand(
    history,
    addConditionMutation(
      { kind: 'measure-polylength', name: 'Wall', folderId: null },
      { onAdded: (value) => (typeId = value) },
    ),
  )
  const document: PdfDocument = structuredClone(history.document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 1,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
  )
  document.records.fields.push(...structuredClone([FLOOR, DEDUCT, ...fields]))
  const markup = createMeasurementMarkup(
    document,
    {
      kind: 'measure-polylength',
      pageId: 'page-1',
      typeId,
      geometry: {
        points: [
          { x: 0, y: 0, fields: { edge: ['Wall template'] } },
          { x: LENGTH, y: 0 },
        ],
      },
      author: 'Ann',
      at: T0,
    },
    id,
  ) as PdfMeasurementMarkup
  edit(markup)
  document.records.markups.push(markup as PdfMarkup)
  return { document, typeId, markupId: markup.id }
}

const threeLevels = (markup: PdfMeasurementMarkup) => {
  markup.fields = { 'input-levels': ['L1', 'L2', 'L3'] }
}

const portOf = (document: PdfDocument) =>
  createPdfQuantitySource(
    createPdfDocumentReader({
      library: {
        entries: async () => [{ id: document.documentId, kind: 'pdf', trashed: false }],
        readPdf: async () => JSON.parse(serializePdfDocument(document)),
        bytes: async () => null,
      },
      openPdfs: () => null,
    }),
  )

async function partsOf(
  document: PdfDocument,
  markupId: string,
  fieldIds?: string[],
): Promise<AgentMarkupPart[]> {
  const answer = await portOf(document).markupParts!(null, {
    documentId: document.documentId,
    markupIds: [markupId],
    ...(fieldIds ? { fieldIds } : {}),
  })
  if ('refusal' in answer) throw new Error(answer.refusal)
  return answer.parts
}

const measure = (part: AgentMarkupPart, name: string) =>
  part.measures?.find((entry) => entry.name === name)?.value

const info = (type: string) => ({
  id: type,
  name: 'Wall',
  kind: 'length' as const,
  folders: [],
  markupIds: [],
})

const rowsOf = (parts: readonly AgentMarkupPart[], type: string, corrections = []) =>
  parts.map((part) => measuredRow('project', SCOPE, part, info(type), corrections))

const report = (document: PdfDocument, input = {}) => {
  const out = takeoffReport(fileSheetQuery(document), document, input)
  if (typeof out === 'string') throw new Error(out)
  return out as {
    conditions: {
      name: string
      quantities: { number: number; value: number | null }[]
      breakdown?: { label: string; quantities: { value: number | null }[] }[]
      parts?: { repeat?: number }[]
    }[]
  }
}

const levelOf = (row: { fields?: Readonly<Record<string, { value?: unknown }>> }) => {
  const value = row.fields?.['input-levels']?.value
  return Array.isArray(value) ? value.join(', ') : (value ?? null)
}
const fieldOfPart = (part: AgentMarkupPart, fieldId: string) =>
  part.fields?.find((entry) => entry.fieldId === fieldId)?.value

describe('one wall on three levels (the acceptance)', () => {
  it('gives three rows and three times the quantities', async () => {
    const { document, typeId, markupId } = wall(threeLevels)
    expect(pdfDocumentErrors(document)).toEqual([])
    const parts = await partsOf(document, markupId)
    const rows = rowsOf(parts, typeId)
    expect(rows).toHaveLength(3)
    expect(new Set(rows.map((row) => row.id)).size).toBe(3)
    expect(rows.map(levelOf)).toEqual(['L1', 'L2', 'L3'])
    for (const row of rows) expect(row.measures.Length.value).toBeCloseTo(LENGTH, 6)
    const sum = rows.reduce((total, row) => total + row.measures.Length.value!, 0)
    expect(sum).toBeCloseTo(3 * LENGTH, 6)
    // The whole condition, as the Summary and the panel read it.
    const totals = conditionTotalsInDocument(document, typeId)
    expect(totals?.quantities[1]?.value).toBeCloseTo(3 * LENGTH, 6)
    expect(totals?.objectCount).toBe(1)
    expect(
      report(document).conditions.find((c) => c.name === 'Wall')?.quantities[0].value,
    ).toBeCloseTo(3 * LENGTH, 6)
  })

  it('reads the level’s own values on each row', async () => {
    const { document, markupId } = wall(threeLevels)
    const parts = await partsOf(document, markupId)
    expect(parts.map((part) => measure(part, 'Floor height'))).toEqual([
      12 * FOOT,
      10 * FOOT,
      10 * FOOT,
    ])
    expect(parts.map((part) => measure(part, 'Deduct above'))).toEqual([
      FOOT,
      0.5 * FOOT,
      0.5 * FOOT,
    ])
    // F7: what a level brings is the level's own, from it.
    const floor = parts[1].fields?.find((entry) => entry.fieldId === 'floor')
    expect(floor).toMatchObject({
      value: 10 * FOOT,
      broughtBy: { field: 'Levels', choice: 'L2' },
    })
    expect(fieldOfPart(parts[1], 'input-levels')).toEqual(['L2'])
  })

  it('only the first level carries the wall template, once', async () => {
    const { document, markupId } = wall(threeLevels)
    const parts = await partsOf(document, markupId)
    expect(parts.map((part) => measure(part, TEMPLATE_MEASURE))).toEqual([
      expect.closeTo(LENGTH, 6),
      undefined,
      undefined,
    ])
    const object = fileSheetQuery(document).objects()[0]
    const whole = objectEdgeLengths(document, object)!
    expect(whole.totalMm).toBeCloseTo(3 * LENGTH, 6)
    expect(whole.bySet.edge.values['Wall template']).toBeCloseTo(LENGTH, 6)
    expect(whole.untaggedMm).toBeCloseTo(2 * LENGTH, 6)
  })

  it('takes the first level by the field’s order, whichever was tagged first', async () => {
    const { document, markupId } = wall((markup) => {
      markup.fields = { 'input-levels': ['L3', 'L1'] }
    })
    const parts = await partsOf(document, markupId)
    expect(parts.map((part) => part.zones[0].name)).toEqual(['L1', 'L3'])
    expect(measure(parts[0], TEMPLATE_MEASURE)).toBeCloseTo(LENGTH, 6)
    expect(measure(parts[1], TEMPLATE_MEASURE)).toBeUndefined()
    // PLV18: every copy by its choice, so none moves when another level leaves.
    expect(parts.map((part) => part.zones[0].zoneId)).toEqual(['level:v1', 'level:v3'])
  })

  it('counts a level’s Repeat: a typical level brought ×9 is nine (F18, F11)', async () => {
    const typical: PdfField = structuredClone(LEVELS)
    typical.choices![1].brings = {
      ...typical.choices![1].brings,
      [REPEAT_FIELD_ID]: 9,
    }
    const { document, typeId, markupId } = wall(threeLevels, [typical, EDGE])
    const total = conditionTotalsInDocument(document, typeId)?.quantities[1]?.value
    expect(total).toBeCloseTo(11 * LENGTH, 6)
    const parts = await partsOf(document, markupId)
    expect(parts.map((part) => measure(part, 'Length'))).toEqual([
      expect.closeTo(LENGTH, 6),
      expect.closeTo(9 * LENGTH, 6),
      expect.closeTo(LENGTH, 6),
    ])
    // The template stays one wall's, whatever a level multiplies.
    expect(measure(parts[0], TEMPLATE_MEASURE)).toBeCloseTo(LENGTH, 6)
  })

  it('splits by Levels in the Summary’s breakdown, adding to the whole', () => {
    const { document } = wall(threeLevels)
    const wallReport = report(document, {
      breakdown: [{ fieldId: 'input-levels' }],
    }).conditions.find((condition) => condition.name === 'Wall')
    expect(wallReport?.breakdown?.map((line) => line.label)).toEqual(['L1', 'L2', 'L3'])
    for (const line of wallReport?.breakdown ?? [])
      expect(line.quantities[0].value).toBeCloseTo(LENGTH, 6)
  })

  it('crosses another field’s zones: each level is cut, and the rows still add up', async () => {
    const pours: PdfField = {
      id: 'pours',
      name: 'Pours',
      kind: 'choice',
      order: 4,
    }
    const { document, typeId, markupId } = wall(threeLevels, [LEVELS, EDGE, pours])
    document.records.markups.unshift(
      testZone({
        setId: 'pours',
        name: 'A',
        outline: [
          { x: -10, y: -10 },
          { x: LENGTH / 2, y: -10 },
          { x: LENGTH / 2, y: 10 },
          { x: -10, y: 10 },
        ],
      }),
    )
    const parts = await partsOf(document, markupId, ['pours'])
    expect(parts).toHaveLength(6)
    const sum = parts.reduce((total, part) => total + measure(part, 'Length')!, 0)
    expect(sum).toBeCloseTo(3 * LENGTH, 6)
    expect(new Set(rowsOf(parts, typeId).map((row) => row.id)).size).toBe(6)
  })

  it('asks for Levels by id and gives the same rows (added to Lines by)', async () => {
    const { document, typeId, markupId } = wall(threeLevels)
    const asked = rowsOf(await partsOf(document, markupId, ['input-levels']), typeId)
    const plain = rowsOf(await partsOf(document, markupId), typeId)
    expect(asked.map((row) => row.id)).toEqual(plain.map((row) => row.id))
  })
})

describe('a markup with one level reads exactly as before', () => {
  it('reads as a hand value did: one row, the same id, the same numbers', async () => {
    const one = wall((markup) => (markup.fields = { 'input-levels': ['L2'] }))
    const parts = await partsOf(one.document, one.markupId)
    expect(parts).toHaveLength(1)
    const [row] = rowsOf(parts, one.typeId)
    expect(row.id).toBe(
      takeoffRowId({
        kind: 'measured',
        scope: SCOPE,
        markupId: one.markupId,
        // PLV18: its level by its choice, as on a markup of several.
        zones: [{ setId: 'input-levels', zoneId: 'level:v2' }],
      }),
    )
    expect(row.measures.Length.value).toBeCloseTo(LENGTH, 6)
    expect(row.measures[TEMPLATE_MEASURE].value).toBeCloseTo(LENGTH, 6)
    expect(conditionTotalsInDocument(one.document, one.typeId)?.quantities[1]?.value).toBeCloseTo(
      LENGTH,
      6,
    )
    expect(portionsMultiplier(one.document, one.document.records.markups.at(-1)!)).toBeNull()
  })

  it('keeps a value by zone as it was: a copies field does not split by itself', async () => {
    const { document, markupId } = wall()
    document.records.markups.unshift(
      testZone({
        setId: 'input-levels',
        name: 'L1',
        outline: [
          { x: -10, y: -10 },
          { x: LENGTH / 2, y: -10 },
          { x: LENGTH / 2, y: 10 },
          { x: -10, y: 10 },
        ],
      }),
    )
    expect(await partsOf(document, markupId)).toHaveLength(1)
  })
})

describe('row ids and corrections', () => {
  it('the first value’s row keeps the markup’s id, so its correction stays', async () => {
    const before = wall((markup) => (markup.fields = { 'input-levels': ['L1'] }))
    const [was] = rowsOf(await partsOf(before.document, before.markupId), before.typeId)
    const after = wall(threeLevels)
    after.document.records.markups.at(-1)!.id = before.markupId
    const rows = rowsOf(await partsOf(after.document, before.markupId), before.typeId)
    expect(rows[0].id).toBe(was.id)
    const correction = {
      rowId: was.id,
      measure: 'Length',
      value: 90 * FOOT,
      at: T0,
    } as never
    const corrected = (await partsOf(after.document, before.markupId)).map((part) =>
      measuredRow('project', SCOPE, part, info(before.typeId), [correction]),
    )
    expect(corrected.map((row) => row.measures.Length.origin)).toEqual([
      'corrected',
      'measured',
      'measured',
    ])
  })

  it('a further level’s id holds across a rename: it is the value’s record', async () => {
    const { document, markupId, typeId } = wall(threeLevels)
    const before = rowsOf(await partsOf(document, markupId), typeId).map((row) => row.id)
    const renamed = structuredClone(document)
    editFieldMutation('input-levels', { choices: renamedChoice('L2', 'Second') })(renamed, renamed)
    expect(pdfDocumentErrors(renamed)).toEqual([])
    const after = await partsOf(renamed, markupId)
    expect(rowsOf(after, typeId).map((row) => row.id)).toEqual(before)
    expect(after[1].zones[0].name).toBe('Second')
  })

  it('a row of one level is one id, and rows of three levels stay apart', async () => {
    const { document, typeId, markupId } = wall(threeLevels)
    const parts = await partsOf(document, markupId)
    // A work-item line's passes key by the row (`rowId`): three levels, three rows.
    expect(parts).toHaveLength(3)
    const sources = parts.map((part) => ({
      markupId: part.markupId,
      split: { zones: part.zones.map(({ setId, zoneId }) => ({ setId, zoneId })) },
    }))
    const rows = rowsOf(parts, typeId)
    sources.forEach((source, at) => {
      const id = takeoffRowId({
        kind: 'measured',
        scope: { id: SCOPE.id },
        markupId,
        zones: source.split?.zones ?? [],
      })
      expect(id).toBe(rows[at].id)
    })
    expect(new Set(rows.map((row) => row.id)).size).toBe(3)
  })

  it('moving a level’s row moves the markup: it needs no cut', async () => {
    const { document, typeId, markupId } = wall(threeLevels)
    for (const row of rowsOf(await partsOf(document, markupId), typeId))
      expect(isPartOfMarkup(row)).toBe(false)
  })
})

/** Levels' choices with `from` renamed `to`, ids kept (a rename in the Fields dialog). */
const renamedChoice = (from: string, to: string) =>
  LEVELS.choices!.map((choice) => (choice.name === from ? { ...choice, name: to } : choice))

describe('the commands: one edit, one undo step', () => {
  const held = (document: PdfDocument, markupId: string) => {
    const markup = document.records.markups.find((entry) => entry.id === markupId)!
    return ('fields' in markup ? markup.fields?.['input-levels'] : undefined) ?? null
  }
  const historyOf = (document: PdfDocument) => new PdfHistory(document)
  const setLevels = (markupId: string, value: string | string[] | null) =>
    setFieldValueMutation({ kind: 'markups', ids: [markupId] }, 'input-levels', value)

  /** Runs `mutate` on a copy, as a command's candidate. */
  const apply = (document: PdfDocument, mutate: (c: PdfDocument, b: PdfDocument) => void) => {
    const next = structuredClone(document)
    mutate(next, document)
    expect(pdfDocumentErrors(next)).toEqual([])
    return next
  }

  it('sets, adds and removes levels', () => {
    const { document, markupId } = wall((markup) => (markup.fields = { 'input-levels': ['L2'] }))
    const three = apply(document, setLevels(markupId, ['L1', 'L2', 'L3']))
    expect(held(three, markupId)).toEqual(['L1', 'L2', 'L3'])
    const one = apply(three, setLevels(markupId, ['L2']))
    expect(held(one, markupId)).toEqual(['L2'])
    const none = apply(three, setLevels(markupId, null))
    expect(held(none, markupId)).toBeNull()
  })

  it('is one undo step', () => {
    const { document, markupId, typeId } = wall()
    const history = historyOf(document)
    expect(runPdfCommand(history, setLevels(markupId, ['L1', 'L2', 'L3']))).toMatchObject({
      status: 'committed',
    })
    expect(conditionTotalsInDocument(history.document, typeId)?.quantities[1]?.value).toBeCloseTo(
      3 * LENGTH,
      6,
    )
    history.undo()
    expect(conditionTotalsInDocument(history.document, typeId)?.quantities[1]?.value).toBeCloseTo(
      LENGTH,
      6,
    )
    expect(held(history.document, markupId)).toBeNull()
  })

  it('refuses several values of a field of one value', () => {
    const plain: PdfField = {
      id: 'phase',
      name: 'Phase',
      kind: 'choice',
      order: 4,
    }
    const { document, markupId } = wall(undefined, [LEVELS, EDGE, plain])
    const next = structuredClone(document)
    expect(() =>
      setFieldValueMutation({ kind: 'markups', ids: [markupId] }, 'phase', ['A', 'B'])(
        next,
        document,
      ),
    ).toThrow(fieldOneValueMessage('Phase'))
  })

  it('one value given leaves only it', () => {
    const { document, markupId } = wall(threeLevels)
    const one = apply(document, setLevels(markupId, ['L3']))
    expect(held(one, markupId)).toEqual(['L3'])
  })

  it('a workbook cell on a further level’s row is refused: the copy is changed on the object', async () => {
    // TODO(takeoff-fields): a copy's row should replace its one value (the plan's open gaps).
    const { document, typeId, markupId } = wall(threeLevels)
    const rows = rowsOf(await partsOf(document, markupId), typeId)
    for (const at of [1, 2]) {
      const mutation = cellMutation({
        row: rows[at],
        field: { kind: 'field', fieldId: 'input-levels' },
        value: 'L9',
      })
      if ('code' in mutation) throw new Error(mutation.message)
      expect(() => mutation(structuredClone(document), document)).toThrow(/one copy/)
    }
  })

  it('a rename and a delete reach the levels; the next takes the first’s place', () => {
    const { document, markupId } = wall(threeLevels)
    const renamed = apply(
      document,
      editFieldMutation('input-levels', { choices: renamedChoice('L2', 'Two') }),
    )
    expect(held(renamed, markupId)).toEqual(['L1', 'Two', 'L3'])
    const gone = apply(
      document,
      editFieldMutation('input-levels', {
        choices: LEVELS.choices!.filter((choice) => choice.name !== 'L1'),
      }),
    )
    expect(held(gone, markupId)).toEqual(['L2', 'L3'])
  })

  it('the Inspector ticks the levels held by hand', () => {
    const { document } = wall()
    // The Levels set as the field the upgrade makes of it (copies).
    document.records.fields = [
      {
        id: 'input-levels',
        name: 'Levels',
        kind: 'choice',
        order: 0,
        several: 'copies',
        choices: ['L1', 'L2', 'L3'].map((name) => ({ id: name, name })),
      },
    ]
    const markup = document.records.markups.at(-1) as PdfMeasurementMarkup
    markup.fields = { 'input-levels': ['L1', 'L2', 'L3'] }
    const rows = fieldRowsForSelection(document, [markup])!.rows
    expect(rows.find((row) => row.field.id === 'input-levels')?.chosen.map((c) => c.name)).toEqual([
      'L1',
      'L2',
      'L3',
    ])
  })
})

describe('rows by level through the agent tools', () => {
  it('names each row’s level, with the whole wall’s quantities', async () => {
    const { document, typeId, markupId } = wall(threeLevels)
    const rows = rowsOf(await partsOf(document, markupId), typeId)
    const setup = {
      sets: [
        {
          key: 'input-levels',
          name: 'Levels',
          ids: ['input-levels'],
          values: [],
          severalValues: true as const,
        },
      ],
      inputs: [],
      conditions: [],
    }
    expect(rows.map((row) => rowLevel(row, setup))).toEqual(['L1', 'L2', 'L3'])
    const out = rows.map((row) => rowOut(row, setup))
    expect(out.map((row) => row.level)).toEqual(['L1', 'L2', 'L3'])
    expect(out[1].measures.Length.value).toBeCloseTo(LENGTH, 6)
    expect(out[0].measures[TEMPLATE_MEASURE].value).toBeCloseTo(LENGTH, 6)
    expect(out[1].measures[TEMPLATE_MEASURE]).toBeUndefined()
  })

  it('shows Deduct above as a length, whatever its name says', async () => {
    const { document, typeId, markupId } = wall(threeLevels)
    const answer = await portOf(document).conditions!(null, {
      documentId: document.documentId,
    })
    if ('refusal' in answer) throw new Error(answer.refusal)
    // takeoff-fields.md F20: Deduct above is a length field, a column of its own.
    const setup = elementSetup([{ scope: SCOPE, condition: info(typeId) }], new Map(), {
      scopes: new Map([[SCOPE.id, { fields: answer.fields ?? [], folders: [] }]]),
    })
    const rows = rowsOf(await partsOf(document, markupId), typeId)
    const deduct = [...workbookGrid({ rows, setup }).specs.values()].find((column) =>
      column.header.startsWith('Deduct above'),
    )
    expect(deduct?.unit).toBe('lf')
  })

  it('says which field is the Levels field in the setup', async () => {
    const { document } = wall()
    const answer = await portOf(document).conditions!(null, {
      documentId: document.documentId,
    })
    if ('refusal' in answer) throw new Error(answer.refusal)
    expect(answer.fields?.find((field) => field.id === 'input-levels')?.several).toBe('copies')
    expect(answer.zoneSets.find((set) => set.id === 'input-levels')?.severalValues).toBe(true)
  })

  it('gives get_takeoff’s parts each level’s Repeat', () => {
    const { document } = wall(threeLevels)
    const wallReport = report(document, {
      zoneParts: true,
      breakdown: [{ fieldId: 'input-levels' }],
    }).conditions.find((condition) => condition.name === 'Wall')
    // F18: a part's Repeat, left out at ×1; a part per level.
    expect(wallReport?.parts?.map((part) => part.repeat ?? 1)).toEqual([1, 1, 1])
  })

  it('cuts edge measures by level through the same read as the row', () => {
    const { document } = wall(threeLevels)
    const object = fileSheetQuery(document).objects()[0]
    const names = edgeLengthMeasures(document, object).map((entry) => entry.name)
    expect(names).toContain(TEMPLATE_MEASURE)
  })
})
