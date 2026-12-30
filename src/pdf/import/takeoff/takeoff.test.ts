import { conditionSizes } from '../../model/measurement-type'
import { degrees, PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import {
  type PkgCondition,
  type PkgQuantitySlot,
  type TakeoffPackage,
  emptyTakeoffPackage,
  takeoffPackageErrors,
  takeoffQuantities,
} from '../../../import/takeoff-package'
import { MM_PER_POINT } from '../../../units/paper'
import { isMeasurementMarkup } from '../../measure/scale'
import { pdfDocumentErrors } from '../../model/validation'
import { templateDocumentErrors } from '../../template/model'
import {
  assembleTakeoffImport,
  calibrationRatio,
  OST_ANNOTATIONS_LAYER_NAME,
  planTakeoffImport,
  planTakeoffTemplate,
  reconcileTakeoffImport,
  TakeoffAssemblyError,
  type TakeoffMatches,
  takeoffPageTransform,
  UNMATCHED_DOCUMENT_KEY,
} from './index'
import { cleanLoop } from './plan'

const slot = (measure: PkgQuantitySlot['measure']): PkgQuantitySlot => ({
  measure,
  dimension: null,
  displayUnit: null,
  basis: 'verified',
})

/** The sample's PDF page: 2160 × 3024 pt with /Rotate 90 (shown 42 × 30 in). */
const ROTATED = {
  widthMm: 2160 * MM_PER_POINT,
  heightMm: 3024 * MM_PER_POINT,
  rotation: 90 as const,
}

function sequence(prefix = 'id') {
  let n = 0
  return () => `${prefix}-${++n}`
}

const condition = (
  key: string,
  name: string,
  kind: PkgCondition['kind'],
  more: Partial<PkgCondition> = {},
): PkgCondition => ({
  key,
  name,
  kind,
  folderKey: 'type:1',
  layerKey: 'layer:1',
  color: '#3366cc',
  countShape: null,
  widthIn: 0,
  depthIn: 0,
  thicknessIn: 0,
  heightIn: 0,
  quantities: [null, null, null],
  ...more,
})

/** A small bid: two pages (one matched, one not), every kind, two areas, stated totals. */
function bid(): TakeoffPackage {
  const pkg = emptyTakeoffPackage(
    { id: 'ost', vendor: 'ConstructConnect' },
    [{ name: 'Bid.mdb' }],
    { key: 'bid:1', name: 'Block Test' },
  )
  pkg.drawings.push({ key: 'drawing:1', path: 'X:\\Struct.pdf', fileName: 'Struct.pdf' })
  const page = (key: string, name: string, index: number) => ({
    key,
    name,
    drawingKey: 'drawing:1',
    drawingPageIndex: index,
    sizeIn: { width: 42, height: 30 },
    rotation: 0,
    deskew: 0,
    calibration: { realPerPaper: 192, scaleText: '1/16" = 1\'-0"' },
  })
  pkg.pages.push(page('page:1', 'S201', 0), page('page:2', 'A201', 1))
  pkg.folders.push({ key: 'type:1', name: '34 - CIP Walls' }, { key: 'type:2', name: 'Slabs' })
  pkg.categorySets.push({
    key: 'area',
    name: 'Area',
    values: [
      { key: 'area:1', name: 'L1' },
      { key: 'area:2', name: 'L2' },
    ],
  })
  pkg.layers.push(
    { key: 'layer:1', name: 'Walls', visible: true, locked: false },
    { key: 'layer:2', name: 'Unused', visible: true, locked: true },
  )
  pkg.conditions.push(
    condition('c:wall', 'Wall 12"', 'linear', {
      heightIn: 36,
      thicknessIn: 12,
      quantities: [slot('length'), slot('both-faces-area'), slot('volume')],
    }),
    condition('c:wall2', 'wall 12"', 'linear', { quantities: [slot('length'), null, null] }),
    condition('c:slab', 'Slab 8"', 'area', {
      folderKey: 'type:2',
      thicknessIn: 8,
      quantities: [slot('area'), slot('perimeter'), slot('volume')],
    }),
    condition('c:pier', 'Pier', 'count', {
      countShape: 'round',
      widthIn: 24,
      heightIn: 120,
      quantities: [slot('count'), slot('volume'), slot('contact-area')],
      prices: { material: 10, labor: 0, sub: 0 },
    }),
    condition('c:mark', 'Mark', 'count', {
      folderKey: null,
      countShape: 'rectangular',
      widthIn: 12,
      quantities: [slot('count'), slot('unknown:13'), null],
    }),
  )
  const area = (value: string) => ({ area: value })
  pkg.markups.push(
    {
      key: 'm:1',
      conditionKey: 'c:wall',
      pageKey: 'page:1',
      layerKey: null,
      categories: area('area:1'),
      negative: false,
      geometry: {
        kind: 'polyline',
        points: [
          [2, 3],
          [12, 3],
        ],
      },
    },
    {
      key: 'm:2',
      conditionKey: 'c:wall',
      pageKey: 'page:1',
      layerKey: null,
      categories: area('area:2'),
      negative: false,
      geometry: {
        kind: 'polyline',
        points: [
          [2, 5],
          [2, 9],
        ],
      },
    },
    {
      key: 'm:3',
      conditionKey: 'c:slab',
      pageKey: 'page:1',
      layerKey: null,
      categories: area('area:1'),
      negative: false,
      geometry: {
        kind: 'polygon',
        loops: [
          [
            [20, 10],
            [30, 10],
            [30, 20],
            [20, 20],
          ],
          [
            [22, 12],
            [24, 12],
            [24, 14],
          ],
        ],
      },
    },
    ...[
      [5, 20],
      [6, 20],
      [7, 21],
    ].map(([x, y], i) => ({
      key: `m:p${i}`,
      conditionKey: 'c:pier',
      pageKey: 'page:1',
      layerKey: null,
      categories: area('area:1'),
      negative: false,
      geometry: {
        kind: 'point' as const,
        at: [x, y] as const,
        rotation: i === 2 ? -Math.PI / 2 : 0,
        count: 1,
      },
    })),
    {
      key: 'm:4',
      conditionKey: 'c:wall2',
      pageKey: 'page:2',
      layerKey: null,
      categories: area('area:2'),
      negative: false,
      geometry: {
        kind: 'polyline',
        points: [
          [1, 1],
          [4, 5],
        ],
      },
    },
  )
  pkg.annotations.push(
    {
      kind: 'text',
      key: 'text:1',
      pageKey: 'page:1',
      layerKey: null,
      text: 'Size?',
      box: { x: 30, y: 25, width: 2, height: 0.5 },
      fontSizePt: 10,
      color: '#ff0000',
      bold: false,
      italic: false,
      underline: false,
    },
    {
      kind: 'dimension',
      key: 'dim:1',
      pageKey: 'page:1',
      layerKey: null,
      from: [2, 25],
      to: [10, 25],
      fontSizePt: 9,
      color: null,
    },
  )
  // Stated totals measured from the package, so they agree; then one made wrong.
  const conditions = new Map(pkg.conditions.map((c) => [c.key, c]))
  const cells = new Map<string, typeof pkg.markups>()
  for (const markup of pkg.markups) {
    const key = `${markup.conditionKey}|${markup.pageKey}|${markup.categories.area}`
    cells.set(key, [...(cells.get(key) ?? []), markup])
  }
  for (const [key, markups] of cells) {
    const [conditionKey, pageKey, value] = key.split('|') as [string, string, string]
    const values = takeoffQuantities(pkg, conditions.get(conditionKey) as PkgCondition, markups)
    pkg.statedTotals.push({
      conditionKey,
      pageKey,
      categories: { area: value },
      values: values.map((v, i) =>
        v === null && conditions.get(conditionKey)?.quantities[i] ? 7 : v,
      ) as [number | null, number | null, number | null],
    })
  }
  return pkg
}

const matchesOf = (pageIndex = 0): TakeoffMatches =>
  new Map([['page:1', { fileId: 'struct', pageIndex, ...ROTATED }]])

async function rotatedPdf(pages = 2): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  for (let i = 0; i < pages; i++) pdf.addPage([2160, 3024]).setRotation(degrees(90))
  return pdf.save()
}

describe('takeoffPageTransform', () => {
  it('places paper inches on a page turned 90° as the sample PDFs (x = 72·Y, y = 72·X pt)', () => {
    const t = takeoffPageTransform({ sizeIn: { width: 42, height: 30 } }, ROTATED)
    expect(t.scale).toBe(1)
    expect(t.aspectOff).toBe(false)
    const p = t.point([1, 2])
    expect(p.x).toBeCloseTo(2 * 72 * MM_PER_POINT, 9)
    expect(p.y).toBeCloseTo(1 * 72 * MM_PER_POINT, 9)
  })

  it('places paper inches on an unturned page from its top-left (y = H − 72·Y)', () => {
    const page = { widthMm: 42 * 25.4, heightMm: 30 * 25.4, rotation: 0 as const }
    const t = takeoffPageTransform({ sizeIn: { width: 42, height: 30 } }, page)
    const p = t.point([1, 2])
    expect(p.x).toBeCloseTo(25.4, 9)
    expect(p.y).toBeCloseTo(30 * 25.4 - 50.8, 9)
    // A direction along +x (y down) stays along +x; +y (down) turns to −y (page y up).
    expect(t.angle(0, [1, 2])).toBeCloseTo(0, 9)
    expect(t.angle(Math.PI / 2, [1, 2])).toBeCloseTo((3 * Math.PI) / 2, 9)
  })

  it('scales uniformly from the top-left onto a page of another size and keeps real values', () => {
    const page = { widthMm: 84 * 25.4, heightMm: 66 * 25.4, rotation: 0 as const }
    const t = takeoffPageTransform({ sizeIn: { width: 42, height: 30 } }, page)
    expect(t.scale).toBe(2)
    expect(t.aspectOff).toBe(true)
    expect(t.point([0, 0])).toEqual({ x: 0, y: 66 * 25.4 })
    expect(t.point([1, 0]).x).toBeCloseTo(50.8, 9)
    // 1 paper inch now spans 2 inches of the page: the ratio halves, real lengths stay.
    expect(calibrationRatio(192, t.scale)).toBe(96)
  })
})

describe('planTakeoffImport', () => {
  it('builds one document per matched file and one of blank pages, both valid', () => {
    const pkg = bid()
    expect(takeoffPackageErrors(pkg)).toEqual([])
    const plan = planTakeoffImport(pkg, matchesOf(), {
      newId: sequence(),
      now: '2026-10-21T00:00:00.000Z',
      fileNames: new Map([['struct', 'Struct.pdf']]),
    })
    expect(plan.documents.map((d) => [d.key, d.document.name, d.pageKeys])).toEqual([
      ['struct', 'Block Test - Struct', ['page:1']],
      [UNMATCHED_DOCUMENT_KEY, 'Block Test - Unmatched pages', ['page:2']],
    ])
    for (const { document } of plan.documents) expect(pdfDocumentErrors(document)).toEqual([])
    const [struct, blank] = plan.documents
    expect(struct?.document.pages[0]).toMatchObject({ label: 'S201', rotation: 90 })
    expect(blank?.document.pages[0]).toMatchObject({
      label: 'A201',
      rotation: 0,
      widthMm: 42 * 25.4,
      heightMm: 30 * 25.4,
    })
    expect(blank?.pageSources).toEqual([{ kind: 'blank', widthMm: 42 * 25.4, heightMm: 30 * 25.4 }])
    expect(struct?.pageSources).toEqual([{ kind: 'copy', fileId: 'struct', pageIndex: 0 }])
    // Calibration per page from realPerPaper.
    expect(struct?.document.records.calibrations).toMatchObject([
      { region: null, ratio: 192, source: { kind: 'file', text: '1/16" = 1\'-0"' } },
    ])
    expect(plan.report.counts).toMatchObject({
      documents: 2,
      pages: 2,
      matchedPages: 1,
      blankPages: 1,
      linears: 3,
      areas: 1,
      counts: 1,
      countPoints: 3,
      texts: 1,
      dimensions: 1,
    })
    expect(plan.report.dropped).toEqual([])
  })

  it('applies the same conditions, folders, category set and layers to every document', () => {
    const plan = planTakeoffImport(bid(), matchesOf(), { newId: sequence() })
    const setups = plan.documents.map(({ document }) => ({
      conditions: document.records.measurementTypes
        .filter((t) => t.kind !== 'measure-perimeter' && t.name !== 'Default')
        .map((t) => [t.id, t.name]),
      folders: document.records.takeoffFolders,
      sets: document.records.fields,
      layers: document.layers.map((layer) => layer.name),
    }))
    expect(setups[1]).toEqual(setups[0])
    expect(setups[0]?.layers).toEqual(['Markups', 'Walls', OST_ANNOTATIONS_LAYER_NAME])
    // A field may not take a measure's name: OST's "Area" set is renamed. Beside the built-in size
    // fields a new document starts with.
    expect(setups[0]?.sets.find((field) => field.kind === 'choice')).toMatchObject({
      name: 'Area (2)',
      kind: 'choice',
      choices: [{ name: 'L1' }, { name: 'L2' }],
    })
    expect(setups[0]?.folders.map((f) => f.name)).toEqual(['34 - CIP Walls', 'Slabs'])
    expect(templateDocumentErrors(plan.template)).toEqual([])
    expect(plan.template.sections.conditions?.conditions.map((c) => c.name)).toEqual([
      'Wall 12"',
      'wall 12" (2)',
      'Slab 8"',
      'Pier',
      'Mark',
    ])
    expect(plan.report.renamed).toEqual([
      { what: 'Category set', from: 'Area', to: 'Area (2)' },
      { what: 'Condition', from: 'wall 12"', to: 'wall 12" (2)' },
    ])
    expect(plan.report.notRecoverable).toContain(
      'Layer locks (PDF layers can be hidden, not locked).',
    )
  })

  it('maps conditions to Linear bands, areas with a depth and sized counts', () => {
    const plan = planTakeoffImport(bid(), matchesOf(), { newId: sequence() })
    const types = new Map(
      plan.template.sections.conditions?.conditions.map((type) => [type.name, type]),
    )
    expect(types.get('Wall 12"')).toMatchObject({
      kind: 'measure-polylength',
      drawAs: 'band',
      thicknessMm: 12 * 25.4,
      style: { strokeColor: '#3366cc' },
    })
    expect(conditionSizes(types.get('Wall 12"')!).heightMm).toBe(36 * 25.4)
    expect(types.get('wall 12" (2)')?.drawAs).toBeUndefined()
    expect(types.get('Slab 8"')).toMatchObject({
      kind: 'measure-area',
      style: { fillColor: '#3366cc' },
    })
    expect(types.get('Pier')).toMatchObject({
      kind: 'measure-count',
      countShape: 'round',
      countDiameterMm: 24 * 25.4,
      countQuantities: ['volume', 'contact-area'],
    })
    expect(conditionSizes(types.get('Pier')!).heightMm).toBe(120 * 25.4)
    expect(conditionSizes(types.get('Slab 8"')!).depthMm).toBe(8 * 25.4)
    // A rectangle without its second side is a symbol count.
    expect(types.get('Mark')?.countShape).toBeUndefined()
    expect(plan.report.conditionNotes.map((n) => [n.name, n.message])).toEqual(
      expect.arrayContaining([
        ['Wall 12"', 'OST’s wall area counts both faces: twice the Wall area shown here.'],
        ['Mark', 'A rectangular count without its size is imported as a symbol count.'],
        ['Mark', 'Quantity 2 (OST code 13) is not decoded.'],
      ]),
    )
    expect(plan.report.prices).toMatchObject([{ name: 'Pier', material: 10 }])
    expect(plan.report.warnings.map((w) => w.code)).toContain('prices-not-imported')
  })

  it('gathers count points with their rotations and gives markups their area and layer', () => {
    const plan = planTakeoffImport(bid(), matchesOf(), { newId: sequence() })
    const document = plan.documents[0]?.document
    const area = document?.records.fields.find((field) => field.kind === 'choice')
    const counts = document?.records.markups.filter((m) => m.kind === 'measure-count') ?? []
    expect(counts).toHaveLength(1)
    const count = counts[0]
    if (count?.kind !== 'measure-count') throw new Error('no count')
    expect(count.geometry.points).toHaveLength(3)
    // −π/2 in OST's y-down frame points up the shown page: on a page turned 90°, toward −x.
    expect(count.geometry.rotations?.[2]).toBeCloseTo(Math.PI, 6)
    expect(count.fields).toEqual({ [area?.id as string]: 'L1' })
    expect(count.layerId).toBe(document?.layers.find((l) => l.name === 'Walls')?.id)
    expect(plan.documents[0]?.markupKeys[count.id]).toEqual(['m:p0', 'm:p1', 'm:p2'])
    const text = document?.records.markups.find((m) => m.kind === 'text-box')
    expect(text?.layerId).toBe(
      document?.layers.find((l) => l.name === OST_ANNOTATIONS_LAYER_NAME)?.id,
    )
    if (text?.kind !== 'text-box') throw new Error('no text')
    expect(text.geometry.box.rotationDeg).toBe(90)
  })

  it('leaves out an unmatched page with nothing on it', () => {
    const pkg = bid()
    pkg.pages.push({
      ...(pkg.pages[1] as TakeoffPackage['pages'][number]),
      key: 'page:3',
      name: 'Empty',
    })
    const plan = planTakeoffImport(pkg, matchesOf(), { newId: sequence() })
    expect(plan.report.counts.pages).toBe(2)
    expect(plan.report.warnings.find((w) => w.code === 'pages-skipped')?.detail).toBe('Empty')
  })
})

describe('assembleTakeoffImport', () => {
  it('writes the used pages of the drawing and blank pages, and finishes valid documents', async () => {
    const plan = planTakeoffImport(bid(), matchesOf(1), { newId: sequence() })
    const assembly = await assembleTakeoffImport(plan, new Map([['struct', await rotatedPdf()]]))
    const [struct, blank] = assembly.documents
    const written = await PDFDocument.load(struct?.bytes as Uint8Array)
    expect(written.getPageCount()).toBe(1)
    expect(written.getPage(0).getRotation().angle).toBe(90)
    expect(struct?.document.source).toMatchObject({
      assetId: struct?.assetId,
      pageCount: 1,
      byteLength: struct?.bytes.byteLength,
    })
    expect(struct?.assetId).toMatch(/^[0-9a-f]{64}$/)
    const blankPdf = await PDFDocument.load(blank?.bytes as Uint8Array)
    expect(blankPdf.getPage(0).getSize().width).toBeCloseTo(42 * 72, 6)
    for (const { document } of assembly.documents) expect(pdfDocumentErrors(document)).toEqual([])
  })

  it('refuses a missing drawing file or page', async () => {
    const plan = planTakeoffImport(bid(), matchesOf(5), { newId: sequence() })
    await expect(assembleTakeoffImport(plan, new Map())).rejects.toBeInstanceOf(
      TakeoffAssemblyError,
    )
    await expect(
      assembleTakeoffImport(plan, new Map([['struct', await rotatedPdf()]])),
    ).rejects.toThrow(/has no page 6/)
  })
})

describe('reconcileTakeoffImport', () => {
  it('agrees with every decoded total, flags a wrong one and names undecoded measures', () => {
    const pkg = bid()
    const wrong = pkg.statedTotals.find((t) => t.conditionKey === 'c:slab')
    if (!wrong) throw new Error('no slab total')
    wrong.values = [(wrong.values[0] as number) * 1.01, wrong.values[1], wrong.values[2]]
    const plan = planTakeoffImport(pkg, matchesOf(), { newId: sequence() })
    const result = reconcileTakeoffImport(pkg, plan)
    const byKey = new Map(result.rows.map((row) => [`${row.conditionKey} Q${row.slot}`, row]))
    expect(byKey.get('c:slab Q1')).toMatchObject({ status: 'flag', pageName: 'S201' })
    expect(byKey.get('c:slab Q1')?.diffPercent).toBeCloseTo(-0.99, 1)
    expect(byKey.get('c:slab Q2')?.status).toBe('ok')
    expect(byKey.get('c:slab Q3')?.status).toBe('ok')
    expect(byKey.get('c:wall Q2')).toMatchObject({ status: 'ok', relation: 'both-faces' })
    expect(byKey.get('c:wall Q3')?.status).toBe('ok')
    expect(byKey.get('c:pier Q2')?.status).toBe('ok')
    expect(byKey.get('c:pier Q3')?.status).toBe('ok')
    expect(byKey.get('c:mark Q2')).toBeUndefined()
    expect(byKey.get('c:wall2 Q1')).toMatchObject({
      status: 'ok',
      categories: { Area: 'L2' },
      documentKey: UNMATCHED_DOCUMENT_KEY,
    })
    expect(result.flagged).toBe(1)
    expect(result.rows.every((row) => row.status !== 'flag' || row.markupIds.length)).toBe(true)
  })

  it('flags a total with no takeoff and marks an undecoded measure not comparable', () => {
    const pkg = bid()
    pkg.statedTotals.push(
      { conditionKey: 'c:wall', pageKey: 'page:2', categories: {}, values: [843, null, null] },
      { conditionKey: 'c:mark', pageKey: 'page:1', categories: {}, values: [0, 12, null] },
    )
    const plan = planTakeoffImport(pkg, matchesOf(), { newId: sequence() })
    const rows = reconcileTakeoffImport(pkg, plan).rows.slice(-3)
    expect(rows.map((row) => [row.conditionKey, row.slot, row.status])).toEqual([
      ['c:wall', 1, 'flag'],
      ['c:mark', 1, 'ok'],
      ['c:mark', 2, 'not-comparable'],
    ])
    expect(rows[0]?.reason).toMatch(/no takeoff/)
  })

  it('measures what the PDF app measures', () => {
    const plan = planTakeoffImport(bid(), matchesOf(), { newId: sequence() })
    const takeoff = plan.documents[0]?.document.records.markups.filter(isMeasurementMarkup)
    expect(takeoff?.length).toBeGreaterThan(0)
  })
})

describe('planTakeoffTemplate', () => {
  it('makes a valid template of a package without takeoff', () => {
    const pkg = bid()
    pkg.markups = []
    pkg.annotations = []
    pkg.statedTotals = []
    const { template, setup } = planTakeoffTemplate(pkg, { newId: sequence() })
    expect(templateDocumentErrors(template)).toEqual([])
    expect(template.name).toBe('Block Test (OST conditions)')
    expect(template.sections.conditions?.conditions).toHaveLength(5)
    expect(template.sections.fields?.[0]?.choices).toHaveLength(2)
    // Layers the conditions use; no annotations layer without annotations.
    expect(setup.layers.map((layer) => layer.name)).toEqual(['Walls'])
  })
})

describe('cleanLoop', () => {
  it('removes repeats, the closing point and an outline running back past its start', () => {
    const v = (x: number, y: number) => ({ x, y })
    expect(cleanLoop([v(0, 0), v(0, 10), v(10, 10), v(10, 0), v(12, 0)])).toEqual([
      v(0, 0),
      v(0, 10),
      v(10, 10),
      v(10, 0),
    ])
    expect(cleanLoop([v(0, 0), v(0, 0), v(0, 10), v(10, 10), v(0, 0)])).toEqual([
      v(0, 0),
      v(0, 10),
      v(10, 10),
    ])
    // A spike out and back in the middle of an edge.
    expect(cleanLoop([v(0, 0), v(5, 0), v(5, 3), v(5, 0), v(10, 0), v(10, 10)])).toEqual([
      v(0, 0),
      v(5, 0),
      v(10, 0),
      v(10, 10),
    ])
  })
})
