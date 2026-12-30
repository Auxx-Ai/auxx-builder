import { PDFDocument, PDFHexString, PDFName, type PDFRef } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { readPdfAnnotations } from '../../integrations/pdf/annotations'
import { stampAssetId } from '../model/stamp'
import { pdfDocumentErrors } from '../model/validation'
import { importPdfAnnotations } from './index'
import { applyPdfImport, finishPdfImport, type PdfImportAsset, planPdfImport } from './import'
import { PENDING_ASSET_ID } from './markups'
import {
  AT,
  imperialMeasure,
  importDocument,
  rawAnnotation,
  rawFile,
  rawPage,
  sequentialIds,
} from './test-fixtures'

const p = (x: number, y: number) => ({ x, y })
const NOW = new Date('2026-10-12T12:00:00.000Z')

describe('planPdfImport', () => {
  it('imports markups with replies, groups, layers, columns and calibrations into a valid document', () => {
    const document = importDocument()
    const measure = imperialMeasure(96, '1/8 in = 1 ft')
    const head = rawAnnotation({
      subtype: 'Square',
      subject: '12" EF',
      nm: 'HEAD',
      groupRotationDeg: 90,
      optionalContent: { ref: '70 0 R', name: '1/8" Scale' },
      bluebeam: { ...rawAnnotation().bluebeam, columnData: ['Wall', '3'] },
    })
    const member = rawAnnotation({
      subtype: 'Line',
      line: [p(0, 0), p(10, 0)],
      nm: 'M1',
      inReplyTo: 0,
      inReplyToRef: head.ref,
      replyType: 'Group',
    })
    const length = rawAnnotation({
      subtype: 'Line',
      intent: 'LineDimension',
      subject: 'Length Measurement',
      contents: '8\'-0"',
      line: [p(50, 50), p(75.4, 50)],
      measure,
    })
    const comment = rawAnnotation({
      subtype: 'Text',
      contents: 'Check this',
      author: 'Bo',
      inReplyTo: 0,
      replyType: 'R',
    })
    const status = rawAnnotation({
      subtype: 'Text',
      state: 'Accepted',
      stateModel: 'Review',
      inReplyTo: 0,
      replyType: 'R',
    })
    const popup = rawAnnotation({ subtype: 'Popup', parent: 0 })
    const link = rawAnnotation({ subtype: 'Link' })
    const orphanReply = rawAnnotation({
      subtype: 'Text',
      contents: 'on a link',
      inReplyTo: 6,
      replyType: 'R',
    })
    const direct = rawAnnotation({ subtype: 'Square', ref: null })
    const page = rawPage([head, member, length, comment, status, popup, link, orphanReply, direct])
    page.groups = [
      {
        name: 'Tower',
        headIndex: 0,
        memberIndexes: [0, 1],
        memberNms: ['HEAD', 'M1'],
        groups: [],
        rotationDeg: 90,
      },
    ]
    const raw = rawFile([page], {
      columns: [
        {
          subtype: 'Text',
          name: 'Type',
          displayOrder: 0,
          format: null,
          precision: null,
          expression: null,
          multiline: null,
          keys: {},
        },
        {
          subtype: 'Number',
          name: 'Qty',
          displayOrder: 1,
          format: null,
          precision: null,
          expression: null,
          multiline: null,
          keys: {},
        },
      ],
    })
    const plan = planPdfImport(document, raw, { now: NOW, newId: sequentialIds() })
    expect(plan.importedAt).toBe(NOW.toISOString())
    expect(plan.markups.map((m) => m.kind)).toEqual(['rectangle', 'line', 'measure-length'])
    const [rectangle, line, measurement] = plan.markups
    expect(rectangle).toMatchObject({
      subject: '12" EF',
      author: 'Ann',
      statusId: 'accepted',
      comments: [{ author: 'Bo', text: 'Check this' }],
      createdAt: AT,
      imported: { annotationRef: head.ref, nm: 'HEAD', extra: '<<>>', editedSinceImport: false },
    })
    expect(rectangle.groupId).toBeDefined()
    expect(line.groupId).toBe(rectangle.groupId)
    expect(plan.groups).toEqual([
      { id: rectangle.groupId, pageId: 'page-1', name: 'Tower', rotationDeg: 90 },
    ])
    // The /OC group became a markup layer.
    const layer = plan.layers.find((l) => l.name === '1/8" Scale')
    expect(layer).toBeDefined()
    expect(rectangle.layerId).toBe(layer?.id)
    // Custom columns and values.
    const [type, qty] = plan.customColumns
    expect(rectangle.customValues).toEqual({ [type.id]: 'Wall', [qty.id]: 3 })
    // The measurement: Default type, its subject as an override, value text, page scale.
    expect(measurement).toMatchObject({
      typeId: 'default-measure-length',
      overrides: { subject: 'Length Measurement' },
      imported: { valueText: '8\'-0"' },
    })
    expect(plan.calibrations).toMatchObject([{ pageId: 'page-1', region: null, ratio: 96 }])
    expect(plan.summary).toMatchObject({
      annotations: 9,
      markups: 3,
      comments: 1,
      statuses: 1,
      groups: 1,
      calibrations: 1,
      ownScales: 0,
      customColumns: 2,
      byKind: { rectangle: 1, line: 1, 'measure-length': 1 },
    })
    expect(plan.summary.kept).toEqual([
      { reason: 'unsupported', subtype: 'Link', count: 1 },
      { reason: 'direct', subtype: 'Square', count: 1 },
      { reason: 'reply', subtype: 'Text', count: 1 },
    ])
    expect(plan.assetNeeds).toEqual([])

    const next = applyPdfImport(document, finishPdfImport(plan, new Map()))
    expect(pdfDocumentErrors(next)).toEqual([])
    expect(next.importedAt).toBe(NOW.toISOString())
    expect(next.records.markups).toHaveLength(3)
    expect(document.records.markups).toHaveLength(0)
  })

  it('skips pages the document no longer has and keeps invalid annotations drawn', () => {
    const document = importDocument()
    const raw = rawFile([
      rawPage([rawAnnotation({ subtype: 'Polygon', vertices: [p(0, 0), p(1, 0)] })]),
      rawPage([rawAnnotation({ subtype: 'Square' })], { pageIndex: 1 }),
    ])
    const plan = planPdfImport(document, raw, { now: NOW, newId: sequentialIds() })
    expect(plan.markups).toEqual([])
    expect(plan.summary.kept).toEqual([{ reason: 'invalid', subtype: 'Polygon', count: 1 }])
  })

  it('names stamp, image and appearance assets and fills them in when finished', () => {
    const document = importDocument()
    const stamp = rawAnnotation({ subtype: 'Stamp', intent: 'StampSnapshot' })
    const image = rawAnnotation({
      subtype: 'Square',
      intent: 'SquareImage',
      serialized: { Image: '30 0 R' },
    })
    const imageAsStamp = rawAnnotation({ subtype: 'Square', intent: 'SquareImage' })
    const styled = rawAnnotation({
      subtype: 'PolyLine',
      vertices: [p(0, 0), p(10, 10)],
      keys: ['Subtype', 'LineStyleName'],
      serialized: { LineStyleName: '(Tracks)' },
    })
    const lost = rawAnnotation({ subtype: 'Stamp' })
    const plan = planPdfImport(
      document,
      rawFile([rawPage([stamp, image, imageAsStamp, styled, lost])]),
      {
        now: NOW,
        newId: sequentialIds(),
      },
    )
    expect(plan.assetNeeds.map((n) => n.need.kind)).toEqual([
      'stamp-pdf',
      'image',
      'image',
      'appearance-pdf',
      'stamp-pdf',
    ])
    const appearanceNeed = plan.assetNeeds[3].need
    expect(appearanceNeed).toMatchObject({ view: [0, 0, 1224, 792], userUnit: 1 })
    const [m0, m1, m2, m3] = plan.markups
    const asset = (
      fill: string,
      mediaType: PdfImportAsset['mediaType'],
      size?: number,
    ): PdfImportAsset => ({
      assetId: fill.repeat(64),
      bytes: new Uint8Array([1]),
      mediaType,
      ...(size ? { pixelWidth: size, pixelHeight: size } : {}),
    })
    const result = finishPdfImport(
      plan,
      new Map([
        [m0.id, asset('1', 'application/pdf')],
        [m1.id, asset('2', 'image/jpeg', 40)],
        [m2.id, asset('3', 'application/pdf')],
        [m3.id, asset('4', 'application/pdf')],
      ]),
    )
    expect(result.markups.map((m) => m.kind)).toEqual(['stamp', 'image', 'stamp', 'polyline'])
    expect(result.markups[0].geometry).toMatchObject({
      source: { kind: 'snapshot', assetId: '1'.repeat(64) },
    })
    expect(result.markups[1].geometry).toMatchObject({
      assetId: '2'.repeat(64),
      pixelWidth: 40,
      mediaType: 'image/jpeg',
    })
    expect(result.markups[2].geometry).toMatchObject({
      source: { kind: 'custom', name: 'Image', assetId: '3'.repeat(64) },
    })
    expect(result.markups[3].imported?.appearanceAssetId).toBe('4'.repeat(64))
    expect(JSON.stringify(result.markups)).not.toContain(PENDING_ASSET_ID)
    expect(result.assets.map((a) => a.assetId[0])).toEqual(['1', '2', '3', '4'])
    expect(result.summary.kept).toEqual([{ reason: 'asset', subtype: 'Stamp', count: 1 }])
    expect(pdfDocumentErrors(applyPdfImport(document, result))).toEqual([])
  })

  it('imports into a document that already has markups and a page scale', () => {
    const document = importDocument()
    document.records.calibrations.push({
      id: 'mine',
      pageId: 'page-1',
      region: null,
      ratio: 48,
      source: { kind: 'preset', presetId: 'imperial-1/4' },
      format: {
        length: { units: 'imperial', imperialDenominator: 16 },
        areaUnit: 'ft2',
        areaDecimals: 2,
        volumeUnit: 'ft3',
        volumeDecimals: 2,
        angleDecimals: 1,
        slopeFormat: 'rise-12',
      },
    })
    const raw = rawFile([
      rawPage([
        rawAnnotation({
          subtype: 'Line',
          intent: 'LineDimension',
          line: [p(0, 0), p(10, 0)],
          measure: imperialMeasure(96),
        }),
        rawAnnotation({
          subtype: 'Line',
          intent: 'LineDimension',
          line: [p(0, 5), p(10, 5)],
          measure: imperialMeasure(96),
        }),
        rawAnnotation({
          subtype: 'Line',
          intent: 'LineDimension',
          line: [p(5, -2), p(5, 8)],
          measure: imperialMeasure(48),
        }),
      ]),
    ])
    const plan = planPdfImport(document, raw, { now: NOW, newId: sequentialIds() })
    // No second page scale; the 1/8" measurements cross the 1/4" one: own scales.
    expect(plan.calibrations).toEqual([])
    expect(
      plan.markups.map((m) => (m as { ownScale?: { ratio: number } }).ownScale?.ratio),
    ).toEqual([96, 96, undefined])
    expect(plan.summary.ownScales).toBe(2)
    expect(pdfDocumentErrors(applyPdfImport(document, finishPdfImport(plan, new Map())))).toEqual(
      [],
    )
  })
})

/** A small Bluebeam-style file written with pdf-lib (no owner data). */
async function bluebeamPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const { context } = doc
  const text = (value: string) => PDFHexString.fromText(value)
  const page = doc.addPage([1224, 792])
  const form = (bbox: number[], ops = '0 0 m 10 10 l S') =>
    context.register(context.flateStream(ops, { Type: 'XObject', Subtype: 'Form', BBox: bbox }))
  const refs: PDFRef[] = []
  const add = (fields: Record<string, unknown>): PDFRef => {
    const ref = context.register(
      context.obj({
        Type: 'Annot',
        P: page.ref,
        F: 4,
        AP: { N: form([0, 0, 10, 10]) },
        ...fields,
      } as never),
    )
    refs.push(ref)
    return ref
  }
  const measure = context.register(
    context.obj({
      Type: 'Measure',
      Subtype: 'RL',
      R: text('1/8 in = 1 ft'),
      X: [context.obj({ Type: 'NumberFormat', U: text('ft'), C: 8 / 72, F: 'D', D: 100 })],
    }),
  )
  const head = add({
    Subtype: 'Square',
    Rect: [100, 100, 200, 150],
    NM: text('HEAD'),
    Subj: text('Tower'),
    T: text('Ann'),
    C: [1, 0, 0],
    GroupNesting: [text('Tower - 1/8" SCALE'), text('HEAD'), text('MEMBER')],
    BSIColumnData: [text('Wall')],
  })
  add({
    Subtype: 'PolyLine',
    Rect: [100, 100, 220, 160],
    Vertices: [100, 100, 220, 160],
    NM: text('MEMBER'),
    IRT: head,
    RT: 'Group',
    LineStyleName: text('Tracks'),
  })
  add({
    Subtype: 'Line',
    IT: 'LineDimension',
    Rect: [300, 300, 400, 320],
    L: [300, 310, 372, 310],
    NM: text('LEN'),
    Contents: text('8\'-0"'),
    Measure: measure,
    MeasurementTypes: 130,
  })
  add({
    Subtype: 'Stamp',
    IT: 'StampSnapshot',
    Rect: [500, 500, 600, 550],
    NM: text('SNAP'),
    AP: { N: form([0, 0, 100, 50], '0 0 100 50 re S') },
  })
  add({
    Subtype: 'Text',
    IRT: head,
    RT: 'R',
    Rect: [0, 0, 0, 0],
    Contents: text('Looks good'),
    T: text('Bo'),
  })
  add({ Subtype: 'Link', Rect: [0, 0, 20, 20] })
  page.node.set(PDFName.of('Annots'), context.obj(refs))
  doc.catalog.set(
    PDFName.of('BSIAnnotColumns'),
    context.obj([context.obj({ Subtype: 'Text', Name: text('Type'), DisplayOrder: 0 })]),
  )
  return doc.save({ useObjectStreams: false })
}

describe('importPdfAnnotations (pdf-lib file)', () => {
  it('reads, imports and extracts the stamp and kept appearance', async () => {
    const bytes = await bluebeamPdf()
    const raw = await readPdfAnnotations(bytes.slice())
    const document = importDocument()
    const outcome = await importPdfAnnotations(document, bytes, raw, {
      now: NOW,
      newId: sequentialIds(),
    })
    expect(pdfDocumentErrors(outcome.document)).toEqual([])
    const markups = outcome.document.records.markups
    expect(markups.map((m) => m.kind)).toEqual(['rectangle', 'polyline', 'measure-length', 'stamp'])
    expect(outcome.summary.kept).toEqual([{ reason: 'unsupported', subtype: 'Link', count: 1 }])
    expect(outcome.document.records.groups).toMatchObject([{ name: 'Tower - 1/8" SCALE' }])
    expect(markups[0].comments).toMatchObject([{ author: 'Bo', text: 'Looks good' }])
    const [column] = outcome.document.records.markupsList.customColumns
    expect(markups[0].customValues).toEqual({ [column.id]: 'Wall' })
    // The file's column shows in the list.
    expect(outcome.document.records.markupsList.columns.map((c) => c.id)).toContain(
      `custom:${column.id}`,
    )
    expect(outcome.document.records.calibrations[0].ratio).toBeCloseTo(96, 6)
    // Kept as the file writes it (a hex string here).
    expect(markups[1].imported?.extra).toBe('<< /LineStyleName <FEFF0054007200610063006B0073> >>')

    // Assets: the snapshot at its box, the kept appearance on a page-sized PDF.
    const stamp = markups[3]
    const appearanceId = markups[1].imported?.appearanceAssetId
    expect(appearanceId).toMatch(/^[0-9a-f]{64}$/)
    expect(outcome.assets).toHaveLength(2)
    const stampId = (stamp.kind === 'stamp' && stampAssetId(stamp.geometry.source)) || ''
    const stampAsset = outcome.assets.find((a) => a.assetId === stampId)
    const appearanceAsset = outcome.assets.find((a) => a.assetId === appearanceId)
    const stampPdf = await PDFDocument.load(stampAsset!.bytes)
    expect(stampPdf.getPage(0).getSize()).toEqual({ width: 100, height: 50 })
    const appearancePdf = await PDFDocument.load(appearanceAsset!.bytes)
    expect(appearancePdf.getPage(0).getSize()).toEqual({ width: 1224, height: 792 })
    // The same file imports to the same asset ids (no metadata in the asset PDFs).
    const again = await importPdfAnnotations(importDocument(), bytes, raw, {
      now: NOW,
      newId: sequentialIds(),
    })
    expect(again.assets.map((a) => a.assetId).sort()).toEqual(
      outcome.assets.map((a) => a.assetId).sort(),
    )
  })
})

describe('planPdfImport: notes (pdf-notes.md, N15, N17)', () => {
  it('reads a note’s /Popup and asks for the page text under a text markup', () => {
    const document = importDocument()
    const note = rawAnnotation({
      subtype: 'Text',
      contents: 'Check',
      rect: { minX: 10, minY: 250, maxX: 17, maxY: 257 },
      popup: 1,
    })
    const popup = rawAnnotation({
      index: 1,
      subtype: 'Popup',
      parent: 0,
      rect: { minX: 20, minY: 200, maxX: 80, maxY: 250 },
      serialized: { Open: 'true' },
    })
    const highlight = rawAnnotation({
      index: 2,
      subtype: 'Highlight',
      contents: 'Not this door',
      quadPoints: [[p(0, 10), p(20, 10), p(0, 0), p(20, 0)]],
    })
    const asked: number[] = []
    const plan = planPdfImport(document, rawFile([rawPage([note, popup, highlight])]), {
      now: NOW,
      newId: sequentialIds(),
      coveredText: (pageIndex) => {
        asked.push(pageIndex)
        return 'Door D1'
      },
    })
    expect(plan.markups.map((markup) => markup.kind)).toEqual(['note', 'text-markup'])
    const [read, marked] = plan.markups
    expect(read.kind === 'note' && read.geometry.popup).toEqual({
      box: { x: 20, y: 250, widthMm: 60, heightMm: 50 },
      open: true,
    })
    expect(asked).toEqual([0])
    expect(marked.kind === 'text-markup' && marked.geometry).toMatchObject({
      text: 'Door D1',
      note: { popup: { open: false } },
    })
    expect(pdfDocumentErrors(applyPdfImport(document, finishPdfImport(plan, new Map())))).toEqual(
      [],
    )
  })
})
