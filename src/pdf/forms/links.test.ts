import { describe, expect, it } from 'vitest'
import { runPdfCommand } from '../commands/history'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import {
  normalizedTabOrder,
  type PdfFieldFormat,
  type PdfFieldLink,
  type PdfFormFieldRecord,
  type PdfFormWidgetRecord,
} from '../model/owned-form'
import { defaultTakeoffSummarySetup } from '../model/takeoff'
import { documentForm } from './document-form'
import {
  formatAcrobatDate,
  formLinkExport,
  formLinkLabel,
  type FormLinkContext,
  linkTextAsValue,
  resolveFormLinks,
} from './links'

const FOOT = 304.8
let n = 0
const id = () => `l-${++n}`

const widget = (wid: string, pageId = 'page-1'): PdfFormWidgetRecord => ({
  id: wid,
  pageId,
  box: { minX: 10, minY: 10, maxX: 60, maxY: 16 },
  rotation: 0,
  style: {
    font: 'helvetica',
    fontSize: 'auto',
    textColor: '#000000',
    borderWidth: 1,
    borderStyle: 'solid',
  },
})

const field = (
  name: string,
  link: PdfFieldLink | undefined,
  extra: Partial<PdfFormFieldRecord> = {},
  pages: string[] = ['page-1'],
): PdfFormFieldRecord => ({
  id: `f-${name}`,
  name,
  kind: 'text',
  text: { align: 'left' },
  ...(link && { link }),
  widgets: pages.map((pageId, i) => widget(`w-${name}-${i}`, pageId)),
  ...extra,
})

/** "Slab" with 1, 4 (page 1) and 1 ft² (page 2) in feet; "Phase 1" zones; a Summary view. */
function sample(fields: PdfFormFieldRecord[]): { document: PdfDocument; slab: string } {
  const history = markupHistory()
  let slab = ''
  runPdfCommand(
    history,
    addConditionMutation(
      { kind: 'measure-area', name: 'Slab', folderId: null, values: {} },
      { onAdded: (v) => (slab = v) },
    ),
  )
  const document: PdfDocument = structuredClone(history.document)
  document.name = 'Tower permits'
  document.pages[0].label = 'A-101'
  document.pages[1].label = 'A-102'
  for (const pageId of ['page-1', 'page-2'])
    document.records.calibrations.push(
      createCalibration(
        {
          pageId,
          ratio: 1,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('imperial'),
        },
        id,
      ),
    )
  const square = (size: number) => [
    { x: 0, y: 0 },
    { x: size, y: 0 },
    { x: size, y: size },
    { x: 0, y: size },
  ]
  for (const [pageId, size] of [
    ['page-1', FOOT],
    ['page-1', 2 * FOOT],
    ['page-2', FOOT],
  ] as const)
    document.records.markups.push(
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-area',
          pageId,
          typeId: slab,
          geometry: { loops: [square(size)] },
          author: 'Ann',
          at: T0,
        },
        id,
      ) as PdfMarkup,
    )
  document.records.fields = [
    {
      id: 'phases',
      name: 'Phases',
      kind: 'choice',
      order: 0,
      choices: [{ id: 'p1', name: 'Phase 1' }],
    },
  ]
  for (const pageId of ['page-1', 'page-2'])
    document.records.markups.unshift({
      ...testZone({
        id: `zone-${pageId}`,
        setId: 'phases',
        pageId,
        name: 'Phase 1',
        outline: [
          { x: 0, y: 0 },
          { x: FOOT, y: 0 },
          { x: FOOT, y: 3 * FOOT },
          { x: 0, y: 3 * FOOT },
        ],
      }),
      zoneFields: { phases: 'Phase 1' },
    })
  document.records.takeoffViews.push({
    id: 'view-areas',
    name: 'Areas',
    setup: defaultTakeoffSummarySetup(),
  })
  const resolvedFields = fields.map((f) =>
    f.link?.source === 'takeoff' ? { ...f, link: { ...f.link, measurementTypeId: slab } } : f,
  )
  const form = { fields: resolvedFields, tabOrder: {} }
  document.records.form = { ...form, tabOrder: normalizedTabOrder(form) }
  return { document, slab }
}

const NOW = new Date(2026, 9, 15, 14, 30)
const context = (extra: Partial<FormLinkContext> = {}): FormLinkContext => ({ now: NOW, ...extra })

function resolve(fields: PdfFormFieldRecord[], extra: Partial<FormLinkContext> = {}) {
  const { document, slab } = sample(fields)
  const form = documentForm(document, null)
  const resolution = resolveFormLinks(document, form, context(extra))
  const valueOf = (name: string) => resolution.fieldValue(form.byName.get(name)!)
  return { document, slab, form, resolution, valueOf }
}

const NUMBER: PdfFieldFormat = {
  kind: 'number',
  decimals: 2,
  separator: 'comma-dot',
  negative: 'minus',
} as PdfFieldFormat

describe('form data links: document sources (FA35)', () => {
  it('resolves every document item', () => {
    const items = ['file-name', 'document-title', 'page-count', 'date', 'project', 'user'] as const
    const { valueOf } = resolve(
      items.map((item) => field(item, { source: 'document', item })),
      { project: 'Tower', user: 'Ann Lee' },
    )
    expect(valueOf('file-name')).toBe('Sheet.pdf')
    expect(valueOf('document-title')).toBe('Tower permits')
    expect(valueOf('page-count')).toBe('2')
    expect(valueOf('date')).toBe('10/15/2026')
    expect(valueOf('project')).toBe('Tower')
    expect(valueOf('user')).toBe('Ann Lee')
    // Without a project or user: empty, not a placeholder; a title from the file wins.
    const bare = resolve([field('title', { source: 'document', item: 'document-title' })], {
      documentTitle: 'Permit set',
    })
    expect(bare.valueOf('title')).toBe('Permit set')
  })

  it('gives page-dependent items per widget, the field taking its first page (FA35)', () => {
    const { form, resolution, valueOf } = resolve(
      [
        field('label', { source: 'document', item: 'page-label' }, {}, ['page-2', 'page-1']),
        field('number', { source: 'document', item: 'page-number' }, {}, ['page-2']),
        field('sheet', { source: 'document', item: 'sheet-number' }, {}, ['page-1', 'page-2']),
        field('sheet_name', { source: 'document', item: 'sheet-name' }, {}, ['page-1', 'page-2']),
      ],
      { sheets: new Map([['page-1', { number: 'S-1', title: 'Foundation plan' }]]) },
    )
    const label = form.byName.get('label')!
    expect(valueOf('label')).toBe('A-101')
    expect(resolution.widgetValue(label, 'w-label-0')).toBe('A-102')
    expect(resolution.widgetValue(label, 'w-label-1')).toBe('A-101')
    expect(valueOf('number')).toBe('2')
    // An indexed sheet's number and title; a page without one reads its label for the number.
    const sheet = form.byName.get('sheet')!
    expect(resolution.widgetValue(sheet, 'w-sheet-0')).toBe('S-1')
    expect(resolution.widgetValue(sheet, 'w-sheet-1')).toBe('A-102')
    const name = form.byName.get('sheet_name')!
    expect(resolution.widgetValue(name, 'w-sheet_name-0')).toBe('Foundation plan')
    expect(resolution.widgetValue(name, 'w-sheet_name-1')).toBe('')
    // Linked to the document: read-only in fill.
    expect(resolution.fillable(label)).toBe(false)
    expect(resolution.byName.get('label')!.writesTo).toBeNull()
  })

  it('writes today in the field date format', () => {
    const { valueOf } = resolve([
      field(
        'd',
        { source: 'document', item: 'date' },
        { format: { kind: 'date', pattern: 'yyyy-mm-dd' } },
      ),
      field(
        'e',
        { source: 'document', item: 'date' },
        { format: { kind: 'date', pattern: 'mmmm d, yy' } },
      ),
    ])
    expect(valueOf('d')).toBe('2026-10-15')
    expect(valueOf('e')).toBe('October 15, 26')
    expect(formatAcrobatDate(NOW, 'ddd dd/mmm')).toBe('Thu 15/Oct')
  })

  it('turns text into the value shape of the field kind', () => {
    expect(linkTextAsValue('checkbox', 'Yes')).toBe(true)
    expect(linkTextAsValue('checkbox', ' 0 ')).toBe(false)
    expect(linkTextAsValue('listbox', 'a')).toEqual(['a'])
    expect(linkTextAsValue('listbox', '')).toEqual([])
    expect(linkTextAsValue('radio', 'b')).toEqual({ radio: 'b' })
    expect(linkTextAsValue('signature', 'x')).toBeNull()
  })
})

describe('form data links: takeoff sources (FA35)', () => {
  it('reads a condition quantity in its format, or a plain number for a Number format', () => {
    const { valueOf } = resolve([
      field('slab', { source: 'takeoff', measurementTypeId: 'x', quantity: 1 }),
      field(
        'slab_n',
        { source: 'takeoff', measurementTypeId: 'x', quantity: 1 },
        { format: NUMBER },
      ),
      field('perimeter', { source: 'takeoff', measurementTypeId: 'x', quantity: 2 }),
    ])
    expect(valueOf('slab')).toBe('6.00 ft²')
    expect(valueOf('slab_n')).toBe('6')
    expect(valueOf('perimeter')).toBe('16′-0″')
  })

  it('reads a quantity in one zone, by zone or by a zone field and value (F12)', () => {
    const { valueOf } = resolve([
      field('by_zone', {
        source: 'takeoff',
        measurementTypeId: 'x',
        quantity: 1,
        zoneId: 'zone-page-2',
      }),
      field('by_value', {
        source: 'takeoff',
        measurementTypeId: 'x',
        quantity: 1,
        zoneField: { fieldId: 'phases', value: 'phase 1' },
      }),
      field('none', {
        source: 'takeoff',
        measurementTypeId: 'x',
        quantity: 1,
        zone: { zoneSetId: 'phases', value: 'Phase 9' },
      }),
    ])
    expect(valueOf('by_zone')).toBe('4.00 ft²')
    expect(valueOf('by_value')).toBe('4.00 ft²')
    expect(valueOf('none')).toBe('')
  })

  it('follows takeoff edits: a new document revision resolves again', () => {
    const { document, form } = resolve([
      field('slab', { source: 'takeoff', measurementTypeId: 'x', quantity: 1 }),
    ])
    const next: PdfDocument = structuredClone(document)
    next.records.markups = next.records.markups.filter(
      (m) => m.pageId !== 'page-2' || m.kind === 'zone',
    )
    const again = resolveFormLinks(next, documentForm(next, null), context())
    expect(again.fieldValue(form.byName.get('slab')!)).toBe('5.00 ft²')
  })

  it('reads a Summary view total', () => {
    const { valueOf, resolution, form } = resolve([
      field('total', { source: 'summary-view', viewId: 'view-areas' }),
      field('total_n', { source: 'summary-view', viewId: 'view-areas' }, { format: NUMBER }),
    ])
    // One Total line per unit, joined; a Number format needs a view of one unit.
    expect(valueOf('total')).toBe('6.00 ft²; 16′-0″')
    expect(resolution.byName.get('total_n')!.unresolved).toMatch(/more than one unit/)
    expect(resolution.fillable(form.byName.get('total')!)).toBe(false)
  })

  it('keeps the field value and says why when the source is gone', () => {
    const { document, resolution, valueOf } = resolve([
      field(
        'gone',
        { source: 'takeoff', measurementTypeId: 'x', quantity: 1 },
        { defaultValue: 'n/a' },
      ),
      field('zone_gone', {
        source: 'takeoff',
        measurementTypeId: 'x',
        quantity: 1,
        zoneId: 'nope',
      }),
      field('view_gone', { source: 'summary-view', viewId: 'nope' }),
    ])
    expect(resolution.byName.get('zone_gone')!.unresolved).toMatch(/zone/)
    expect(resolution.byName.get('view_gone')!.unresolved).toMatch(/Summary view/)
    const without: PdfDocument = structuredClone(document)
    without.records.measurementTypes = without.records.measurementTypes.filter(
      (t) => t.name !== 'Slab',
    )
    const form = documentForm(without, null)
    const again = resolveFormLinks(without, form, context())
    expect(again.byName.get('gone')!.unresolved).toMatch(/condition/)
    expect(again.fieldValue(form.byName.get('gone')!)).toBe('n/a')
    expect(valueOf('view_gone')).toBe('')
    expect(formLinkLabel(without, { source: 'summary-view', viewId: 'nope' })).toBe(
      'Summary · missing view',
    )
  })
})

describe('form data links: Set values (FA36) and export', () => {
  const setFields = () => [
    field('project_no', { source: 'set' }),
    field('approved', { source: 'set' }, { kind: 'checkbox', text: undefined }),
  ]

  it('shows the Set value in the Set and the member own value outside it', () => {
    const inSet = resolve(setFields(), {
      set: { formValues: { project_no: '2026-118', approved: 'yes' } },
    })
    expect(inSet.valueOf('project_no')).toBe('2026-118')
    // A Set value of another shape than the field takes is not used.
    expect(inSet.valueOf('approved')).toBe(false)
    expect(inSet.resolution.byName.get('project_no')!.writesTo).toBe('set')
    expect(inSet.resolution.fillable(inSet.form.byName.get('project_no')!)).toBe(true)

    const { document } = sample(setFields())
    document.records.formValues = { project_no: '2026-100' }
    const form = documentForm(document, null)
    const outside = resolveFormLinks(document, form, context())
    expect(outside.fieldValue(form.byName.get('project_no')!)).toBe('2026-100')
    expect(outside.byName.get('project_no')!.writesTo).toBe('document')
    // In the Set without a value of that name: the member's own.
    const empty = resolveFormLinks(document, form, context({ set: {} }))
    expect(empty.fieldValue(form.byName.get('project_no')!)).toBe('2026-100')
  })

  it('gives export the values, per-widget appearances and the Set values to keep', () => {
    const { resolution, form } = resolve(
      [
        ...setFields(),
        field('label', { source: 'document', item: 'page-label' }, {}, ['page-1', 'page-2']),
        field('typed', undefined),
        field('gone', { source: 'summary-view', viewId: 'nope' }),
      ],
      { set: { formValues: { project_no: '7' } } },
    )
    const out = formLinkExport(resolution)
    expect([...out.values]).toEqual([
      ['project_no', '7'],
      ['approved', false],
      ['label', 'A-101'],
    ])
    expect([...out.widgetAppearances]).toEqual([['w-label-1', 'A-102']])
    expect([...out.exportedSetValues]).toEqual([
      ['project_no', '7'],
      ['approved', false],
    ])
    expect(resolution.fieldValue(form.byName.get('typed')!)).toBe('')
    expect(resolution.byName.has('typed')).toBe(false)
  })
})
