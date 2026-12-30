/**
 * WE41: a template tab's example rows read, in the workbook's grid, what a project made from the
 * template gives for hand rows with the same values: a template with two families whose work item
 * formulas differ, one value typed over a family's default.
 */
import { describe, expect, it } from 'vitest'
import { createProjectDocument } from '../../persistence/project-document'
import type { ProjectHandRow } from '../../project-records/takeoff-rows'
import type { TakeoffTemplate } from '../../takeoff/contract/template'
import type { TakeoffRow } from '../../takeoff/contract/row'
import { takeoffWorkItemRows } from '../../takeoff/contract/work-items'
import { workbookGrid, workItemColumnId } from '../../takeoff/element-grid'
import { handRowAsk } from '../../takeoff/row-formula-asks'
import {
  EXAMPLE_BAND,
  EXAMPLE_SOURCE,
  templateExampleAsks,
  templateExampleRows,
  templateExampleSetup,
  templateExampleSpecs,
  type TemplateExampleTyped,
} from '../../takeoff/template-example-rows'
import { applyConditionFamilies } from '../model/condition-family'
import { applyDrawFrom, applySimplePreset } from '../model/condition-inputs'
import { createPdfDocument } from '../model/factory'
import { defaultMeasurementType, type PdfMeasurementType } from '../model/measurement-type'
import { planTakeoffTemplate } from '../project/apply-takeoff-template'
import { resolveTakeoffSetup } from '../project/takeoff-setup'
import { rowFormulaMeasures } from './row-formulas'
import { templateExampleFormulas } from './template-examples'

const BOOK = { bookId: 'book-1', bookName: 'Book' }

const template: TakeoffTemplate = {
  groups: [
    {
      id: 'tab',
      name: 'Tab',
      columns: { order: [], hidden: [] },
      summaryBlock: {},
      families: [
        {
          id: 'fam-a',
          name: 'Alpha',
          drawnAs: 'area',
          fieldDefaults: { rate: { kind: 'constant', value: 2 } },
          families: [],
        },
        {
          id: 'fam-b',
          name: 'Beta',
          drawnAs: 'linear',
          fieldDefaults: { qty: { kind: 'formula', text: '[Length] * 3 + [Rate]' } },
          families: [],
        },
      ],
    },
  ],
  fields: [
    { id: 'rate', name: 'Rate', kind: 'number', default: { kind: 'constant', value: 1 } },
    {
      id: 'qty',
      name: 'Qty',
      kind: 'number',
      default: { kind: 'formula', text: '[Area] * [Rate]' },
      workItem: { pricedBy: { kind: 'item', item: { id: 'item-1', name: 'I-1' } } },
    },
  ],
  tables: [],
  summary: {},
}

/** The project Apply makes of `template`, on a PDF, with a condition per family: the project's way. */
function projectSheet() {
  let n = 0
  const plan = planTakeoffTemplate(createProjectDocument({ name: 'Job', documentId: 'job' }), {
    book: { ...BOOK, revision: 'r', template },
    labels: null,
    picked: [],
    newId: () => `job-${n++}`,
  })
  expect(plan.refusal).toBeNull()
  const document = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: 'job.pdf',
    byteLength: 10,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 841, heightMm: 594, rotation: 0 }],
    documentId: 'job-pdf',
  })
  document.records = resolveTakeoffSetup(document, plan.next).records
  const condition = (id: string, familyId: string, kind: PdfMeasurementType['kind']) => {
    const folder = document.records.takeoffFolders.find(
      (entry) => entry.templateLink?.templateId === familyId,
    )!
    const type = {
      ...defaultMeasurementType(kind),
      id,
      name: id,
      folderId: folder.id,
    } as PdfMeasurementType
    applySimplePreset(type, document.records, folder.id)
    document.records.measurementTypes.push(type)
    applyConditionFamilies({ records: { ...document.records, measurementTypes: [] } }, document)
    applyDrawFrom(document.records, type)
    return type
  }
  const copyOf = (templateId: string) =>
    document.records.fields!.find((field) => field.templateLink?.templateId === templateId)!
  return {
    document,
    copyOf,
    alpha: condition('c-alpha', 'fam-a', 'measure-area'),
    beta: condition('c-beta', 'fam-b', 'measure-polylength'),
  }
}

describe('template example rows (WE41)', () => {
  it('give each work item cell what a project sheet gives for the same values and defaults', () => {
    const group = template.groups[0]!
    const specs = templateExampleSpecs(template, group)
    expect(specs.map((spec) => [spec.label, spec.drawnAs])).toEqual([
      ['Alpha example 1', 'area'],
      ['Beta example 1', 'linear'],
    ])
    // Beta's Rate typed over its default (1), as a person types on the example row.
    const typed: TemplateExampleTyped = new Map([
      [specs[1]!.id, { measures: { Length: 50 * 304.8 }, values: { rate: 7 } }],
    ])
    const asks = templateExampleAsks(specs, typed)
    const answers = templateExampleFormulas({ ...BOOK, template }, asks)
    expect(answers).not.toBeNull()
    const setup = templateExampleSetup(template, group, specs, { bookId: BOOK.bookId })
    const rows = templateExampleRows(specs, setup, typed, answers, template)
    const grid = workbookGrid({
      rows,
      setup,
      examples: { band: EXAMPLE_BAND, source: EXAMPLE_SOURCE },
    })
    const column = workItemColumnId('qty')
    const cells = grid.rows
      .filter((row) => row.kind === 'line')
      .map((row) => row.values[column] as number)
    const total = grid.rows.find((row) => row.kind === 'grand-total')?.values[column]

    // The project: hand rows with the same measures and values, worked out by the port's question.
    const job = projectSheet()
    const rate = job.copyOf('rate')
    const qty = job.copyOf('qty')
    const hands: ProjectHandRow[] = [
      {
        id: 'h1',
        conditionId: job.alpha.id,
        measures: { Area: { value: asks[0]!.measures.Area! } },
      },
      {
        id: 'h2',
        conditionId: job.beta.id,
        measures: { Length: { value: 50 * 304.8 } },
        fields: { [rate.id]: 7 },
      },
    ] as unknown as ProjectHandRow[]
    const projectRows = hands.map((hand, at): TakeoffRow => {
      const formulas = rowFormulaMeasures(job.document, handRowAsk(hand), null)
      return {
        id: `hand:${hand.id}`,
        projectId: 'job',
        source: { kind: 'hand', handRowId: hand.id, scope: { id: 'job', kind: 'project' } },
        label: hand.id,
        condition: { id: hand.conditionId, name: hand.conditionId, kind: at ? 'linear' : 'area' },
        status: 'hand',
        priced: true,
        categories: {},
        inputs: {},
        measures: Object.fromEntries(
          formulas.map((entry) => [entry.name, { value: entry.value, origin: 'condition' }]),
        ),
      }
    })
    const [read] = takeoffWorkItemRows(
      [{ fieldIds: [qty.id], name: qty.name, quantity: 'number', workItem: {} }],
      projectRows,
      { elementId: '' },
    )
    const expected = projectRows.map(
      (row) => read!.rows.find((entry) => entry.rowId === row.id)?.quantity ?? null,
    )
    expect(expected.every((value) => typeof value === 'number' && value > 0)).toBe(true)
    // The two formulas differ, so the cells do too.
    expect(expected[0]).not.toBeCloseTo(expected[1]!)
    expect(cells[0]).toBeCloseTo(expected[0]!, 9)
    expect(cells[1]).toBeCloseTo(expected[1]!, 9)
    expect(total).toBeCloseTo(read!.total, 9)
    // The family default and the typed value show on the rows.
    const rateColumn = 'fld:rate'
    const lines = grid.rows.filter((row) => row.kind === 'line')
    expect(lines[0]!.values[rateColumn]).toBe(2)
    expect(lines[1]!.values[rateColumn]).toBe(7)
  })

  it('answers nothing for a family the template does not hold', () => {
    const answers = templateExampleFormulas({ ...BOOK, template }, [
      { familyId: 'gone', drawnAs: 'area', measures: { Area: 1 }, values: {} },
    ])
    expect(answers).toEqual([{ formulas: {}, formulasByName: {}, defaults: {} }])
  })
})
