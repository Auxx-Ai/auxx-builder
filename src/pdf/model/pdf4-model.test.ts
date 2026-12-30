import { describe, expect, it } from 'vitest'
import { pdfDocumentAssetIds } from './assets'
import { type PdfDocument } from './document'
import { createMeasurementMarkup, createPdfDocument, defaultMeasureFormat } from './factory'
import {
  emptyGroupIds,
  groupAncestry,
  groupMarkupIds,
  type PdfMarkupGroup,
  pruneEmptyGroups,
  topGroupOf,
} from './group'
import {
  EMPTY_IMPORTED_EXTRA,
  formatAnnotationRef,
  isUntouchedImport,
  markEditedSinceImport,
  parseAnnotationRef,
  withoutImported,
} from './imported'
import { defaultMarkupStyle, defaultMarkupSubject, type PdfMarkup } from './markup'
import { customColumnKey } from './markups-list'
import { parsePdfDocument, readPdfDocument, serializePdfDocument } from './serialization'
import { pdfDocumentErrors } from './validation'

const ASSET = 'a'.repeat(64)
const IMAGE = 'b'.repeat(64)
const STAMP = 'c'.repeat(64)
const APPEARANCE = 'd'.repeat(64)
const DRAWING = 'e'.repeat(64)
const AT = '2026-10-12T10:00:00.000Z'

function base(): PdfDocument {
  let n = 0
  return createPdfDocument(
    {
      assetId: ASSET,
      fileName: 'Formwork.pdf',
      byteLength: 10,
      pageCount: 2,
      pages: [0, 1].map((sourceIndex) => ({
        sourceIndex,
        widthMm: 431.8,
        heightMm: 279.4,
        rotation: 0,
      })),
    },
    () => `id-${++n}`,
  )
}

function rectangle(document: PdfDocument, id: string, pageIndex = 0): PdfMarkup {
  return {
    id,
    pageId: document.pages[pageIndex].id,
    kind: 'rectangle',
    geometry: {
      box: { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 0 },
      cloudy: false,
      arcLengthMm: 10,
    },
    subject: defaultMarkupSubject('rectangle'),
    author: 'Ann',
    statusId: 'none',
    layerId: 'markups',
    comments: [],
    createdAt: AT,
    modifiedAt: AT,
    locked: false,
    style: defaultMarkupStyle('rectangle'),
  }
}

/** A document with every PDF-4 record: groups, imported markups, a stamp, an image, columns. */
function full(): PdfDocument {
  const doc = base()
  const page = doc.pages[0].id
  doc.importedAt = AT
  doc.source.drawingAssetId = DRAWING
  doc.records.groups = [
    { id: 'g-outer', pageId: page, name: 'Post - Drophead - 1/8" SCALE', rotationDeg: 0 },
    { id: 'g-inner', pageId: page, name: 'Group', parentGroupId: 'g-outer', rotationDeg: 90 },
  ]
  doc.records.markupsList.customColumns = [
    { id: 'col-type', name: 'Type', kind: 'text' },
    { id: 'col-qty', name: 'Qty', kind: 'number', decimals: 0 },
    { id: 'col-grade', name: 'Grade', kind: 'choice', choices: ['A', 'B'] },
    {
      id: 'col-perimeter',
      name: 'Perimeter',
      kind: 'formula',
      expression: '[Length]',
      extra: '<< /DisplayOrder 3 >>',
    },
  ]
  doc.records.markupsList.columns.push({ id: customColumnKey('col-type'), widthPx: 120 })
  doc.records.markupsList.sort = { columnId: customColumnKey('col-qty'), direction: 'ascending' }
  const imported: PdfMarkup = {
    ...rectangle(doc, 'm-imported'),
    groupId: 'g-inner',
    imported: {
      annotationRef: '12 0 R',
      nm: 'ABCDEF',
      extra: '<< /BSIColumnData [(Wall) (2)] /GroupNesting [(Group) (XYZ)] >>',
      appearanceAssetId: APPEARANCE,
      editedSinceImport: false,
    },
    customValues: { 'col-type': 'Wall', 'col-qty': 2, 'col-grade': 'A' },
  }
  const stamp: PdfMarkup = {
    ...rectangle(doc, 'm-stamp'),
    kind: 'stamp',
    subject: 'Stamp',
    style: defaultMarkupStyle('stamp'),
    groupId: 'g-outer',
    geometry: {
      box: { center: { x: 100, y: 100 }, widthMm: 60, heightMm: 20, rotationDeg: 0 },
      source: { kind: 'custom', name: 'Checked', assetId: STAMP, mediaType: 'application/pdf' },
    },
  }
  const image: PdfMarkup = {
    ...rectangle(doc, 'm-image'),
    kind: 'image',
    subject: 'Image',
    style: defaultMarkupStyle('image'),
    geometry: {
      box: { center: { x: 200, y: 100 }, widthMm: 40, heightMm: 30, rotationDeg: 0 },
      assetId: IMAGE,
      mediaType: 'image/jpeg',
      pixelWidth: 800,
      pixelHeight: 600,
    },
  }
  const snapshot: PdfMarkup = {
    ...stamp,
    id: 'm-snapshot',
    subject: 'Snapshot',
    groupId: undefined,
    geometry: {
      box: { center: { x: 300, y: 100 }, widthMm: 50, heightMm: 30, rotationDeg: 0 },
      source: { kind: 'snapshot', assetId: STAMP, mediaType: 'image/png' },
    },
  }
  delete snapshot.groupId
  const length = createMeasurementMarkup(
    doc,
    {
      kind: 'measure-length',
      pageId: page,
      geometry: { a: { x: 10, y: 10 }, b: { x: 110, y: 10 }, offsetMm: 5 },
      author: 'Ann',
      at: AT,
    },
    () => 'm-length',
  )
  length.ownScale = {
    ratio: 96,
    source: { kind: 'file', text: '1 in = 8 ft' },
    format: defaultMeasureFormat('imperial'),
  }
  length.imported = {
    annotationRef: formatAnnotationRef(40),
    nm: null,
    extra: EMPTY_IMPORTED_EXTRA,
    editedSinceImport: true,
    valueText: '8\' 0"',
  }
  doc.records.markups = [imported, stamp, image, snapshot, length]
  return doc
}

const changed = (change: (doc: Record<string, any>) => void): unknown => {
  const doc = structuredClone(full()) as Record<string, any>
  change(doc)
  return doc
}
const markup = (doc: Record<string, any>, id: string): Record<string, any> =>
  doc.records.markups.find((m: PdfMarkup) => m.id === id)

describe('groups, imported markups, stamps, images and columns', () => {
  it('validates and round-trips groups, imported markups, stamps, images and columns', () => {
    const doc = full()
    expect(pdfDocumentErrors(doc)).toEqual([])
    expect(parsePdfDocument(serializePdfDocument(doc))).toEqual({
      status: 'ok',
      document: doc,
      upgraded: false,
    })
  })

  it('refuses every invalid PDF-4 record atomically', () => {
    const cases: Array<[string, (d: Record<string, any>) => void]> = [
      ['no group list', (d) => delete d.records.groups],
      ['group key', (d) => (d.records.groups[0].color = 'red')],
      ['group page', (d) => (d.records.groups[0].pageId = 'nope')],
      ['group name', (d) => (d.records.groups[0].name = 3)],
      ['group rotation', (d) => (d.records.groups[0].rotationDeg = 360)],
      ['group repeat', (d) => (d.records.groups[1].id = 'g-outer')],
      ['missing parent', (d) => (d.records.groups[1].parentGroupId = 'nope')],
      ['self parent', (d) => (d.records.groups[1].parentGroupId = 'g-inner')],
      [
        'parent on another page',
        (d) => {
          d.records.groups[0].pageId = d.pages[1].id
          for (const m of d.records.markups) if (m.groupId === 'g-outer') delete m.groupId
        },
      ],
      ['cycle', (d) => (d.records.groups[0].parentGroupId = 'g-inner')],
      ['markup group missing', (d) => (markup(d, 'm-imported').groupId = 'nope')],
      ['markup group page', (d) => (markup(d, 'm-imported').pageId = d.pages[1].id)],
      ['imported key', (d) => (markup(d, 'm-imported').imported.raw = '')],
      ['imported ref', (d) => (markup(d, 'm-imported').imported.annotationRef = '12 R')],
      ['imported ref zero', (d) => (markup(d, 'm-imported').imported.annotationRef = '0 0 R')],
      ['imported nm', (d) => (markup(d, 'm-imported').imported.nm = 5)],
      ['imported extra', (d) => (markup(d, 'm-imported').imported.extra = '/Foo 1')],
      ['imported asset', (d) => (markup(d, 'm-imported').imported.appearanceAssetId = 'x')],
      ['imported edited', (d) => delete markup(d, 'm-imported').imported.editedSinceImport],
      ['imported value', (d) => (markup(d, 'm-imported').imported.valueText = 1)],
      ['value unknown column', (d) => (markup(d, 'm-imported').customValues.nope = 'x')],
      ['value number', (d) => (markup(d, 'm-imported').customValues['col-qty'] = '2')],
      ['value text', (d) => (markup(d, 'm-imported').customValues['col-type'] = 2)],
      ['value choice', (d) => (markup(d, 'm-imported').customValues['col-grade'] = 'C')],
      ['value formula', (d) => (markup(d, 'm-imported').customValues['col-perimeter'] = 'x')],
      ['stamp source', (d) => (markup(d, 'm-stamp').geometry.source = { kind: 'nope' })],
      [
        'stamp standard id',
        (d) => (markup(d, 'm-stamp').geometry.source = { kind: 'standard', standardId: 'ok' }),
      ],
      ['stamp name', (d) => (markup(d, 'm-stamp').geometry.source.name = ' ')],
      ['stamp asset', (d) => (markup(d, 'm-stamp').geometry.source.assetId = 'x')],
      ['stamp media', (d) => (markup(d, 'm-stamp').geometry.source.mediaType = 'image/gif')],
      ['stamp key', (d) => (markup(d, 'm-snapshot').geometry.source.name = 'Snap')],
      ['stamp font', (d) => (markup(d, 'm-stamp').style.font = { sizePt: 10 })],
      ['image asset', (d) => (markup(d, 'm-image').geometry.assetId = 'x')],
      ['image media', (d) => (markup(d, 'm-image').geometry.mediaType = 'application/pdf')],
      ['image pixels', (d) => (markup(d, 'm-image').geometry.pixelWidth = 0.5)],
      ['image box', (d) => (markup(d, 'm-image').geometry.box.widthMm = 0)],
      ['own scale ratio', (d) => (markup(d, 'm-length').ownScale.ratio = 0)],
      ['own scale source', (d) => (markup(d, 'm-length').ownScale.source = { kind: 'file' })],
      ['own scale key', (d) => (markup(d, 'm-length').ownScale.region = null)],
      ['own scale on a plain markup', (d) => (markup(d, 'm-image').ownScale = {})],
      ['column list', (d) => delete d.records.markupsList.customColumns],
      ['column kind', (d) => (d.records.markupsList.customColumns[0].kind = 'date')],
      ['column name', (d) => (d.records.markupsList.customColumns[1].name = 'type')],
      ['column id', (d) => (d.records.markupsList.customColumns[1].id = 'col-type')],
      ['column choices', (d) => (d.records.markupsList.customColumns[2].choices = [])],
      [
        'column choices twice',
        (d) => (d.records.markupsList.customColumns[2].choices = ['A', 'A']),
      ],
      ['choices on text', (d) => (d.records.markupsList.customColumns[0].choices = ['A'])],
      ['formula', (d) => (d.records.markupsList.customColumns[3].expression = ' ')],
      ['formula on number', (d) => (d.records.markupsList.customColumns[1].expression = '[Area]')],
      ['decimals on text', (d) => (d.records.markupsList.customColumns[0].decimals = 1)],
      ['decimals', (d) => (d.records.markupsList.customColumns[1].decimals = -1)],
      ['column extra', (d) => (d.records.markupsList.customColumns[3].extra = 'x')],
      [
        'shown unknown custom column',
        (d) => d.records.markupsList.columns.push({ id: 'custom:nope', widthPx: null }),
      ],
      [
        'shown custom column twice',
        (d) => d.records.markupsList.columns.push({ id: 'custom:col-type', widthPx: null }),
      ],
      ['sort unknown custom column', (d) => (d.records.markupsList.sort.columnId = 'custom:x')],
      ['drawing asset', (d) => (d.source.drawingAssetId = 'x')],
      ['imported at', (d) => (d.importedAt = 'yesterday')],
      [
        'calibration file source',
        (d) =>
          d.records.calibrations.push({
            id: 'cal',
            pageId: d.pages[0].id,
            region: null,
            ratio: 96,
            source: { kind: 'file', text: 1 },
            format: defaultMeasureFormat('imperial'),
          }),
      ],
    ]
    for (const [name, change] of cases) {
      const doc = changed(change)
      const before = structuredClone(doc)
      expect(pdfDocumentErrors(doc), name).not.toEqual([])
      expect(readPdfDocument(doc).status, name).toBe('refused')
      expect(doc, name).toEqual(before)
    }
  })

  it('accepts a calibration from the file and an empty group', () => {
    const doc = full()
    doc.records.calibrations.push({
      id: 'cal',
      pageId: doc.pages[0].id,
      region: null,
      ratio: 96,
      source: { kind: 'file', text: '1 in = 8 ft' },
      format: defaultMeasureFormat('imperial'),
    })
    doc.records.groups.push({
      id: 'g-empty',
      pageId: doc.pages[1].id,
      name: 'Group',
      rotationDeg: 0,
    })
    expect(pdfDocumentErrors(doc)).toEqual([])
  })
})

describe('PDF-4 model helpers', () => {
  it('walks, collects and prunes markup groups', () => {
    const doc = full()
    const { groups, markups } = doc.records
    expect(groupAncestry(groups, 'g-inner')).toEqual(['g-inner', 'g-outer'])
    expect(topGroupOf(groups, markups[0])).toBe('g-outer')
    expect(topGroupOf(groups, markups[2])).toBeNull()
    expect(groupMarkupIds(doc.records, 'g-outer')).toEqual(['m-imported', 'm-stamp'])
    expect(groupMarkupIds(doc.records, 'g-inner')).toEqual(['m-imported'])
    const cyclic: PdfMarkupGroup[] = [
      { id: 'a', pageId: 'p', name: '', parentGroupId: 'b', rotationDeg: 0 },
      { id: 'b', pageId: 'p', name: '', parentGroupId: 'a', rotationDeg: 0 },
    ]
    expect(groupAncestry(cyclic, 'a')).toEqual(['a', 'b'])
    const without = { groups, markups: markups.filter((m) => m.id !== 'm-imported') }
    expect([...emptyGroupIds(without)]).toEqual(['g-inner'])
    expect(pruneEmptyGroups(without).map((g) => g.id)).toEqual(['g-outer'])
    expect(pruneEmptyGroups(doc.records)).toBe(groups)
  })

  it('marks, tests and strips the import record', () => {
    const [imported, plain] = full().records.markups
    expect(isUntouchedImport(imported)).toBe(true)
    const edited = markEditedSinceImport(imported)
    expect(edited.imported?.editedSinceImport).toBe(true)
    expect(imported.imported?.editedSinceImport).toBe(false)
    expect(isUntouchedImport(edited)).toBe(false)
    expect(markEditedSinceImport(edited)).toBe(edited)
    expect(markEditedSinceImport(plain)).toBe(plain)
    expect('imported' in withoutImported(imported)).toBe(false)
    expect(parseAnnotationRef('12 3 R')).toEqual({ objectNumber: 12, generation: 3 })
    expect(parseAnnotationRef('12 R')).toBeNull()
    expect(formatAnnotationRef(7)).toBe('7 0 R')
  })

  it('lists every asset the document names, once, the source first', () => {
    expect(pdfDocumentAssetIds(full())).toEqual([ASSET, DRAWING, APPEARANCE, STAMP, IMAGE])
    expect(pdfDocumentAssetIds(base())).toEqual([ASSET])
  })
})
