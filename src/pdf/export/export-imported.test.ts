/**
 * Export of imported markups (`P4-e`): a synthetic Bluebeam-style file (keys from the plan's
 * tables, no owner data) imported with the import's own path, then exported. Untouched markups come
 * back as the same dictionaries; edits, deletions, status, lock, groups, custom columns, stamps and
 * images are written as the brief says; an export imports again to the same groups and values.
 */
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFRef,
  PDFStream,
  PDFString,
  type PDFContext,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { exportTestFonts as fonts } from './test-fixtures'
import {
  type PdfRawAnnotation,
  type PdfRawAnnotationFile,
  readPdfAnnotations,
} from '../../integrations/pdf/annotations'
import { testMarkup } from '../commands/test-fixtures'
import { importPdfAnnotations } from '../import'
import { importDocument, sequentialIds } from '../import/test-fixtures'
import type { PdfDocument } from '../model/document'
import { type PdfMarkup, type PdfMeasurementMarkup, plainTextFrame } from '../model/markup'
import { measureValue } from '../measure/scale'
import { exportPdfWithMarkups } from './export-pdf'
import type { PdfMarkupExportOptions } from './options'

const text = (value: string) => PDFString.of(value)
const AT = 'D:20261012100000Z'

/** A 1 × 1 PNG. */
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)

/** Registers an annotation with a small appearance form on `page`. */
function annot(
  context: PDFContext,
  page: { node: { addAnnot(ref: PDFRef): void }; ref: PDFRef },
  fields: Record<string, unknown>,
): PDFRef {
  const rect = fields.Rect as number[]
  const form = context.formXObject([], { BBox: context.obj(rect) })
  const ref = context.register(
    context.obj({
      Type: 'Annot',
      P: page.ref,
      F: 4,
      T: text('Ann'),
      CreationDate: text(AT),
      M: text(AT),
      C: [1, 0, 0],
      BS: { W: 1, S: 'S' },
      AP: { N: context.register(form) },
      ...fields,
    } as never),
  )
  page.node.addAnnot(ref)
  return ref
}

/** Two 11 × 17 in pages of Bluebeam-style annotations, a link, a reply, a popup and columns. */
async function bluebeamStyleSource(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const { context } = pdf
  const one = pdf.addPage([1224, 792])
  const square = annot(context, one, {
    Subtype: 'Square',
    Rect: [100, 100, 200, 160],
    NM: text('sq-1'),
    Subj: text('Rectangle'),
    BSIColumnData: [text('Slab'), text('')],
    Sequence: { IID: 1, Index: 3 },
  })
  const popup = context.register(
    context.obj({
      Type: 'Annot',
      Subtype: 'Popup',
      Rect: [200, 160, 300, 220],
      Parent: square,
      P: one.ref,
    }),
  )
  one.node.addAnnot(popup)
  ;(context.lookup(square) as PDFDict).set(PDFName.of('Popup'), popup)
  annot(context, one, {
    Subtype: 'Text',
    Rect: [100, 160, 120, 180],
    NM: text('reply-1'),
    IRT: square,
    RT: 'R',
    Contents: text('Check the slab'),
  })
  const head = annot(context, one, {
    Subtype: 'Line',
    Rect: [100, 300, 400, 310],
    L: [100, 305, 400, 305],
    NM: text('ln-1'),
    Subj: text('Line'),
    GroupNesting: [text('Walls'), text('ln-1'), text('pl-1')],
  })
  annot(context, one, {
    Subtype: 'PolyLine',
    Rect: [100, 400, 400, 500],
    Vertices: [100, 400, 250, 500, 400, 400],
    NM: text('pl-1'),
    Subj: text('Polyline'),
    IRT: head,
    RT: 'Group',
  })
  annot(context, one, {
    Subtype: 'FreeText',
    Rect: [500, 500, 700, 540],
    NM: text('ft-1'),
    Subj: text('Text Box'),
    Contents: text('Pour Monday'),
    RC: text('<body><p>Pour Monday</p></body>'),
    DA: text('0 0 0 rg /Helv 12 Tf'),
    IT: 'FreeText',
  })
  annot(context, one, {
    Subtype: 'Link',
    Rect: [800, 100, 900, 120],
    NM: text('link-1'),
    A: { S: 'URI', URI: text('https://example.com') },
  })
  const two = pdf.addPage([1224, 792])
  annot(context, two, {
    Subtype: 'Circle',
    Rect: [300, 300, 400, 400],
    NM: text('ci-1'),
    Subj: text('Ellipse'),
    LineStyleName: text('Tracks'),
  })
  pdf.catalog.set(
    PDFName.of('BSIAnnotColumns'),
    context.obj([
      context.obj({ Subtype: 'Text', Name: text('Type'), DisplayOrder: 0 }),
      context.obj({
        Subtype: 'Formula',
        Name: text('Perimeter'),
        DisplayOrder: 1,
        Expression: text('[Length]'),
      }),
    ]),
  )
  return pdf.save()
}

interface Imported {
  source: Uint8Array
  document: PdfDocument
  assets: Map<string, Uint8Array>
}

async function imported(): Promise<Imported> {
  const source = await bluebeamStyleSource()
  const raw = await readPdfAnnotations(source)
  const outcome = await importPdfAnnotations(importDocument(2), source, raw, {
    now: new Date('2026-10-12T10:00:00.000Z'),
    newId: sequentialIds('imp'),
  })
  return {
    source,
    document: outcome.document,
    assets: new Map(outcome.assets.map((a) => [a.assetId, a.bytes])),
  }
}

const options = (overrides: Partial<PdfMarkupExportOptions> = {}): PdfMarkupExportOptions => ({
  mode: 'annotations',
  fonts,
  now: new Date('2026-10-12T12:00:00.000Z'),
  ...overrides,
})

const byNm = (document: PdfDocument, nm: string): PdfMarkup => {
  const found = document.records.markups.find((m) => m.imported?.nm === nm)
  if (!found) throw new Error(nm)
  return found
}

const withMarkup = (
  document: PdfDocument,
  id: string,
  change: (markup: PdfMarkup) => PdfMarkup,
): PdfDocument => ({
  ...document,
  records: {
    ...document.records,
    markups: document.records.markups.map((m) => (m.id === id ? change(m) : m)),
  },
})

const edited = (markup: PdfMarkup): PdfMarkup =>
  markup.imported
    ? { ...markup, imported: { ...markup.imported, editedSinceImport: true } }
    : markup

const annotations = (file: PdfRawAnnotationFile): PdfRawAnnotation[] =>
  file.pages.flatMap((p) => p.annotations)

const rawByNm = (file: PdfRawAnnotationFile, nm: string): PdfRawAnnotation[] =>
  annotations(file).filter((a) => a.nm === nm)

/** The single annotation with `/NM` `nm`. */
const one = (file: PdfRawAnnotationFile, nm: string): PdfRawAnnotation => {
  const list = rawByNm(file, nm)
  expect(list, nm).toHaveLength(1)
  return list[0]
}

describe('export of imported markups', () => {
  it('writes untouched imported markups back as their source dictionaries, once', async () => {
    const { source, document } = await imported()
    expect(document.records.markups.map((m) => m.imported?.nm).sort()).toEqual([
      'ci-1',
      'ft-1',
      'link-1',
      'ln-1',
      'pl-1',
      'sq-1',
    ])
    const bytes = await exportPdfWithMarkups(document, source, options())
    const before = await readPdfAnnotations(source)
    const after = await readPdfAnnotations(bytes)
    for (const nm of ['sq-1', 'ln-1', 'pl-1', 'ft-1', 'ci-1', 'reply-1'])
      expect(one(after, nm).serialized, nm).toEqual(one(before, nm).serialized)
    // An imported link is written as ours, once, with the same action.
    expect(one(after, 'link-1').link).toEqual(one(before, 'link-1').link)
    // The popup came back with its markup; nothing else was added.
    expect(
      annotations(after)
        .map((a) => a.subtype)
        .sort(),
    ).toEqual(
      annotations(before)
        .map((a) => a.subtype)
        .sort(),
    )
    expect(after.columns.map((c) => c.name)).toEqual(['Type', 'Perimeter'])
  })

  it('copies untouched annotations into a page subset without links back into the source', async () => {
    const { source, document } = await imported()
    const bytes = await exportPdfWithMarkups(
      document,
      source,
      options({ pageIds: [document.pages[1].id] }),
    )
    const before = one(await readPdfAnnotations(source), 'ci-1')
    const after = await readPdfAnnotations(bytes)
    expect(after.pageCount).toBe(1)
    const copy = one(after, 'ci-1')
    expect(copy.keys).toEqual(before.keys)
    for (const key of before.keys.filter((k) => k !== 'P' && k !== 'AP'))
      expect(copy.serialized[key], key).toEqual(before.serialized[key])
    expect(copy.appearance?.normal).not.toBeNull()
    const pdf = await PDFDocument.load(bytes)
    expect(pdf.getPageCount()).toBe(1)
  })

  it('writes an edited markup as ours with its /NM and kept keys', async () => {
    const { source, document } = await imported()
    const square = byNm(document, 'sq-1')
    expect(square.kind).toBe('rectangle')
    const next = withMarkup(document, square.id, (m) => {
      if (m.kind !== 'rectangle') return m
      const box = { ...m.geometry.box, center: { x: m.geometry.box.center.x + 20, y: 50 } }
      return edited({ ...m, geometry: { ...m.geometry, box } })
    })
    const after = await readPdfAnnotations(await exportPdfWithMarkups(next, source, options()))
    const written = one(after, 'sq-1')
    const original = one(await readPdfAnnotations(source), 'sq-1')
    expect(written.rect).not.toEqual(original.rect)
    expect(written.serialized.Sequence).toBe(original.serialized.Sequence)
    // Comments and status as imported, but the source reply belongs to the source annotation:
    // ours are written instead.
    const replies = annotations(after).filter((a) => a.inReplyTo === written.index)
    expect(replies.map((r) => r.contents)).toEqual(['Check the slab'])
    expect(rawByNm(after, 'reply-1')).toHaveLength(0)
  })

  it('writes its own /RC for an edited text box, never the file one', async () => {
    const { source, document } = await imported()
    const box = byNm(document, 'ft-1')
    expect(box.kind).toBe('text-box')
    const fileRc = one(await readPdfAnnotations(source), 'ft-1').richText
    const styled = withMarkup(document, box.id, (m) =>
      edited({ ...m, style: { ...m.style, strokeColor: '#00ff00' } }),
    )
    const retexted = withMarkup(document, box.id, (m) =>
      m.kind === 'text-box'
        ? edited({ ...m, geometry: { ...m.geometry, ...plainTextFrame('Pour Tuesday') } })
        : m,
    )
    const restyled = one(
      await readPdfAnnotations(await exportPdfWithMarkups(styled, source, options())),
      'ft-1',
    )
    expect(restyled.richText).toContain('Pour Monday')
    expect(restyled.richText).not.toBe(fileRc)
    const written = one(
      await readPdfAnnotations(await exportPdfWithMarkups(retexted, source, options())),
      'ft-1',
    )
    expect(written.richText).toContain('Pour Tuesday')
    expect(written.richText).not.toContain('Pour Monday')
    expect(written.contents).toBe('Pour Tuesday')
  })

  it('writes status, lock and layer changes into an untouched dictionary', async () => {
    const { source, document } = await imported()
    const square = byNm(document, 'sq-1')
    const next = withMarkup(document, square.id, (m) => ({
      ...m,
      statusId: 'accepted',
      locked: true,
    }))
    const after = await readPdfAnnotations(await exportPdfWithMarkups(next, source, options()))
    const written = one(after, 'sq-1')
    const original = one(await readPdfAnnotations(source), 'sq-1')
    expect(written.flags).toBe(original.flags | 128)
    const replies = annotations(after).filter((a) => a.inReplyTo === written.index)
    expect(replies.map((r) => r.state)).toContain('Accepted')
    expect(replies.map((r) => r.contents)).toContain('Check the slab')
    expect(rawByNm(after, 'reply-1')).toHaveLength(0)
    // Everything but the flags as the source wrote it.
    for (const key of original.keys.filter((k) => k !== 'F'))
      expect(written.serialized[key], key).toBe(original.serialized[key])
  })

  it('leaves deleted markups out and regroups what is left', async () => {
    const { source, document } = await imported()
    const head = byNm(document, 'ln-1')
    expect(head.groupId).toBeDefined()
    const next: PdfDocument = {
      ...document,
      records: {
        ...document.records,
        markups: document.records.markups.filter((m) => m.id !== head.id),
      },
    }
    const after = await readPdfAnnotations(await exportPdfWithMarkups(next, source, options()))
    expect(rawByNm(after, 'ln-1')).toHaveLength(0)
    const member = one(after, 'pl-1')
    expect(member.replyType).toBeNull()
    expect(member.bluebeam.keys.GroupNesting).toEqual(['Walls', 'pl-1'])
    expect(after.pages[0].groups).toHaveLength(1)
  })

  it('writes groups of new markups that import again as the same group', async () => {
    const { source, document } = await imported()
    const page = document.pages[0].id
    const a = testMarkup(
      'line',
      {
        start: { x: 20, y: 20 },
        end: { x: 80, y: 20 },
        lineEnds: ['none', 'none'],
      },
      'new-a',
      page,
    )
    const b = testMarkup(
      'rectangle',
      {
        box: { center: { x: 50, y: 60 }, widthMm: 30, heightMm: 10, rotationDeg: 0 },
        cloudy: false,
        arcLengthMm: 5,
      } as never,
      'new-b',
      page,
    )
    const next: PdfDocument = {
      ...document,
      records: {
        ...document.records,
        markups: [
          ...document.records.markups,
          { ...a, groupId: 'g-new' },
          { ...b, groupId: 'g-in' },
        ],
        groups: [
          ...document.records.groups,
          { id: 'g-new', pageId: page, name: 'Formwork', rotationDeg: 0 },
          { id: 'g-in', pageId: page, name: 'Panel', parentGroupId: 'g-new', rotationDeg: 0 },
        ],
      },
    }
    const bytes = await exportPdfWithMarkups(next, source, options())
    const raw = await readPdfAnnotations(bytes)
    const headRaw = one(raw, 'new-a')
    expect(headRaw.bluebeam.keys.GroupNesting).toEqual(['Formwork', ['Panel', 'new-b'], 'new-a'])
    expect(one(raw, 'new-b').replyType).toBe('Group')
    const again = await importPdfAnnotations(importDocument(2), bytes, raw, {
      newId: sequentialIds('again'),
    })
    const groups = again.document.records.groups
    expect(groups.map((g) => g.name).sort()).toEqual(['Formwork', 'Panel', 'Walls'])
    const inner = groups.find((g) => g.name === 'Panel')
    const outer = groups.find((g) => g.name === 'Formwork')
    expect(inner?.parentGroupId).toBe(outer?.id)
    const markups = again.document.records.markups
    expect(markups.find((m) => m.imported?.nm === 'new-b')?.groupId).toBe(inner?.id)
    expect(markups.find((m) => m.imported?.nm === 'new-a')?.groupId).toBe(outer?.id)
  })

  it('writes custom values of untouched markups and keeps unchanged ones', async () => {
    const { source, document } = await imported()
    const columns = document.records.markupsList.customColumns
    expect(columns.map((c) => c.name)).toEqual(['Type', 'Perimeter'])
    const square = byNm(document, 'sq-1')
    expect(square.customValues).toEqual({ [columns[0].id]: 'Slab' })
    const next = withMarkup(document, byNm(document, 'ci-1').id, (m) => ({
      ...m,
      customValues: { [columns[0].id]: 'Footing' },
    }))
    const after = await readPdfAnnotations(await exportPdfWithMarkups(next, source, options()))
    const before = await readPdfAnnotations(source)
    expect(one(after, 'ci-1').bluebeam.columnData).toEqual(['Footing', ''])
    expect(one(after, 'sq-1').serialized.BSIColumnData).toBe(
      one(before, 'sq-1').serialized.BSIColumnData,
    )
    expect(after.columns.map((c) => [c.name, c.subtype, c.expression])).toEqual([
      ['Type', 'Text', null],
      ['Perimeter', 'Formula', '[Length]'],
    ])
  })

  it('flattens untouched markups from their own appearance and leaves no imported annotation', async () => {
    const { source, document } = await imported()
    const bytes = await exportPdfWithMarkups(document, source, options({ mode: 'flattened' }))
    const after = await readPdfAnnotations(bytes)
    // The imported link left with the others; a flattened export writes no link.
    expect(annotations(after).map((a) => a.nm)).toEqual([])
    const pdf = await PDFDocument.load(bytes)
    const resources = pdf.getPage(0).node.Resources()
    const xobjects = resources?.lookup(PDFName.of('XObject'), PDFDict)
    expect(xobjects?.keys().length).toBe(4)
  })
})

describe('stamps and images on export', () => {
  const stampPdf = async () => {
    const pdf = await PDFDocument.create()
    pdf.addPage([100, 50]).drawRectangle({ x: 10, y: 10, width: 80, height: 30 })
    return pdf.save()
  }

  it('draws the files of stamps and images and names standard stamps', async () => {
    const target = await PDFDocument.create()
    target.addPage([1224, 792])
    const source = await target.save()
    const document = importDocument(1)
    const page = document.pages[0].id
    const box = { center: { x: 100, y: 100 }, widthMm: 40, heightMm: 20, rotationDeg: 30 }
    const stampBytes = await stampPdf()
    const assets = new Map([
      ['png', PNG],
      ['stamp', stampBytes],
    ])
    document.records.markups = [
      testMarkup(
        'image',
        { box, assetId: 'png', mediaType: 'image/png', pixelWidth: 1, pixelHeight: 1 },
        'img',
        page,
      ),
      testMarkup(
        'stamp',
        {
          box,
          source: { kind: 'custom', name: 'Logo', assetId: 'stamp', mediaType: 'application/pdf' },
        },
        'custom',
        page,
      ),
      testMarkup(
        'stamp',
        { box, source: { kind: 'standard', standardId: 'for-construction' } },
        'std',
        page,
      ),
      testMarkup(
        'stamp',
        { box, source: { kind: 'snapshot', assetId: 'missing', mediaType: 'application/pdf' } },
        'snap',
        page,
      ),
    ]
    const bytes = await exportPdfWithMarkups(
      document,
      source,
      options({ assetBytes: async (id) => assets.get(id) ?? null }),
    )
    const pdf = await PDFDocument.load(bytes)
    const dicts = pdf
      .getPage(0)
      .node.Annots()
      ?.asArray()
      .map((ref) => pdf.context.lookup(ref, PDFDict)) as PDFDict[]
    const of = (nm: string) =>
      dicts.find((d) => (d.lookup(PDFName.of('NM')) as PDFString).decodeText() === nm) as PDFDict
    const xobjectsOf = (dict: PDFDict) => {
      const ap = dict.lookup(PDFName.of('AP'), PDFDict).lookup(PDFName.of('N'), PDFStream)
      const resources = ap.dict.lookup(PDFName.of('Resources'))
      const xobjects = resources instanceof PDFDict ? resources.lookup(PDFName.of('XObject')) : null
      return xobjects instanceof PDFDict ? xobjects : undefined
    }
    const image = of('img')
    expect(image.lookup(PDFName.of('Subtype'))).toBe(PDFName.of('Square'))
    expect(image.lookup(PDFName.of('IT'))).toBe(PDFName.of('SquareImage'))
    const imageStream = image.lookup(PDFName.of('Image'), PDFStream)
    expect(imageStream.dict.lookup(PDFName.of('Subtype'))).toBe(PDFName.of('Image'))
    expect(xobjectsOf(image)?.keys().length).toBe(1)
    const custom = xobjectsOf(of('custom'))?.lookup(PDFName.of('Pic0'), PDFStream)
    expect(custom?.dict.lookup(PDFName.of('Subtype'))).toBe(PDFName.of('Form'))
    expect(of('std').lookup(PDFName.of('Name'))).toBe(PDFName.of('ForConstruction'))
    expect(of('snap').lookup(PDFName.of('IT'))).toBe(PDFName.of('StampSnapshot'))
    expect(xobjectsOf(of('snap'))).toBeUndefined()
    const flags = of('std').lookup(PDFName.of('F'), PDFNumber).asNumber()
    expect(flags & 128).toBe(0)
  })
})

describe('own scale of an imported measurement', () => {
  it('wins over the page scale', () => {
    const document = importDocument(1)
    const page = document.pages[0].id
    const format = {
      length: {},
      areaUnit: 'ft2' as const,
      areaDecimals: 2,
      volumeUnit: 'ft3' as const,
      volumeDecimals: 2,
      angleDecimals: 1,
      slopeFormat: 'rise-12' as const,
    }
    document.records.calibrations = [
      {
        id: 'c',
        pageId: page,
        region: null,
        ratio: 48,
        source: { kind: 'preset', presetId: 'x' },
        format,
      },
    ]
    const base = testMarkup(
      'measure-length',
      { a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, offsetMm: 0 } as never,
      'm',
      page,
    ) as PdfMeasurementMarkup
    const markup = {
      ...base,
      typeId: 'default-measure-length',
      overrides: {},
    } as PdfMeasurementMarkup
    expect(measureValue(document, markup).scale?.ratio).toBe(48)
    const own = {
      ...markup,
      ownScale: { ratio: 96, source: { kind: 'file' as const, text: '1/8 in = 1 ft' }, format },
    }
    const value = measureValue(document, own)
    expect(value.scale?.ratio).toBe(96)
    expect(value.ownScale).toBe(true)
    expect(value.quantities?.lengthMm).toBeCloseTo(960)
  })
})

describe('draw order in the file (pdf-draw-order.md, PDO-1)', () => {
  it('imports /Annots order, writes the saved order back and imports it again unchanged', async () => {
    const { source, document } = await imported()
    // Links draw nothing and are written after the page's markups: left out here.
    const known = new Set(
      document.records.markups.filter((m) => m.kind !== 'link').map((m) => m.imported?.nm),
    )
    const fileOrder = (file: Awaited<ReturnType<typeof readPdfAnnotations>>) =>
      file.pages.map((page) => page.annotations.map((a) => a.nm).filter((nm) => known.has(nm)))
    const savedOrder = (d: PdfDocument) =>
      document.pages.map((page) =>
        d.records.markups
          .filter((m) => m.pageId === page.id && m.kind !== 'link')
          .map((m) => m.imported?.nm),
      )
    // The import keeps the file's order.
    expect(savedOrder(document)).toEqual(fileOrder(await readPdfAnnotations(source)))
    // Reverse the stack, whatever the creation times say: the export writes that order.
    const reversed = {
      ...document,
      records: { ...document.records, markups: [...document.records.markups].reverse() },
    }
    const bytes = await exportPdfWithMarkups(reversed, source, options())
    const raw = await readPdfAnnotations(bytes)
    expect(fileOrder(raw)).toEqual(savedOrder(reversed))
    expect(savedOrder(reversed)).not.toEqual(savedOrder(document))
    const again = await importPdfAnnotations(importDocument(2), bytes, raw, {
      newId: sequentialIds('again'),
    })
    expect(savedOrder(again.document)).toEqual(savedOrder(reversed))
  })
})
