import { plainNoteGeometry } from './note'
import { describe, expect, it } from 'vitest'
import { type PdfDocument } from './document'
import { createPdfDocument } from './factory'
import {
  plainTextFrame,
  DEFAULT_MARKUP_STYLE,
  defaultLineEnds,
  defaultMarkupStyle,
  defaultMarkupSubject,
  markupBlendsMultiply,
  PDF_MARKUP_KINDS,
  type PdfLeaderBranch,
  type PdfMarkup,
  type PdfMarkupKind,
  type PdfNoteGeometry,
  type PdfTextFrameGeometry,
  type Point2,
  roundMarkupPoints,
} from './markup'
import { isMeasurementKind, PDF_DIMENSION_MEASUREMENT_KINDS } from './measurement'
import { defaultMeasurementTypeId } from './measurement-type'
import { parsePdfDocument, readPdfDocument, serializePdfDocument } from './serialization'
import { testChoiceField } from '../test-support/takeoff-fields-fixture'
import { pdfDocumentErrors } from './validation'

const ASSET = 'b'.repeat(64)
const AT = '2026-10-11T10:00:00.000Z'
const box = { center: { x: 100, y: 80 }, widthMm: 40, heightMm: 20, rotationDeg: 30 }

function base(): PdfDocument {
  let n = 0
  return createPdfDocument(
    {
      assetId: ASSET,
      fileName: 'Set.pdf',
      byteLength: 10,
      pageCount: 2,
      pages: [0, 1].map((sourceIndex) => ({
        sourceIndex,
        widthMm: 420,
        heightMm: 297,
        rotation: 0,
      })),
    },
    () => `id-${++n}`,
  )
}

const GEOMETRY: { [K in PdfMarkupKind]: Extract<PdfMarkup, { kind: K }>['geometry'] } = {
  pen: {
    strokes: [
      [
        { x: 1, y: 2 },
        { x: 3, y: 4 },
        { x: 5, y: 3 },
      ],
    ],
  },
  highlighter: {
    strokes: [
      [
        { x: 10, y: 20 },
        { x: 60, y: 20 },
      ],
    ],
  },
  'text-markup': {
    variant: 'underline',
    quads: [
      [
        { x: 10, y: 10 },
        { x: 50, y: 10 },
        { x: 50, y: 14 },
        { x: 10, y: 14 },
      ],
    ],
    text: 'General notes',
    note: null,
  },
  line: { start: { x: 0, y: 0 }, end: { x: 100, y: 50 }, lineEnds: defaultLineEnds('line') },
  arrow: { start: { x: 5, y: 5 }, end: { x: 50, y: 5 }, lineEnds: defaultLineEnds('arrow') },
  polyline: {
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ],
  },
  polygon: {
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 5, y: 9 },
    ],
  },
  cloud: {
    points: [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 30 },
      { x: 0, y: 30 },
    ],
    arcLengthMm: 8,
  },
  rectangle: { box, cloudy: false, arcLengthMm: 10 },
  ellipse: { box: { ...box, rotationDeg: 0 }, cloudy: true, arcLengthMm: 6 },
  'text-box': { box, ...plainTextFrame('Verify on site'), leaders: [] },
  callout: {
    box,
    ...plainTextFrame('See detail 3'),
    leaders: [{ side: 'right', knee: { x: 70, y: 70 }, tips: [{ x: 50, y: 50 }] }],
  },
  note: plainNoteGeometry({ x: 200, y: 150 }, 'Check clearance'),
  stamp: {
    box: { center: { x: 300, y: 200 }, widthMm: 60, heightMm: 20, rotationDeg: 15 },
    source: { kind: 'standard', standardId: 'approved' },
  },
  image: {
    box: { center: { x: 320, y: 220 }, widthMm: 40, heightMm: 30, rotationDeg: 0 },
    assetId: 'b'.repeat(64),
    mediaType: 'image/png',
    pixelWidth: 400,
    pixelHeight: 300,
  },
  link: {
    shape: 'rectangle',
    box: { center: { x: 100, y: 250 }, widthMm: 30, heightMm: 8, rotationDeg: 0 },
    action: { kind: 'url', url: 'https://auxx-lift.com/' },
    appearance: 'outline',
    hover: 'invert',
  },
  zone: {
    loops: [
      [
        { x: 400, y: 10 },
        { x: 500, y: 10 },
        { x: 500, y: 100 },
        { x: 400, y: 100 },
      ],
    ],
  },
  'measure-length': { a: { x: 10, y: 10 }, b: { x: 160.4, y: 10 }, offsetMm: 8, stringId: 's1' },
  'measure-polylength': {
    points: [
      { x: 10, y: 10, bulge: 0.5 },
      { x: 50, y: 10 },
      { x: 50, y: 60 },
    ],
  },
  'measure-area': {
    loops: [
      [
        { x: 100, y: 100 },
        { x: 220, y: 100 },
        { x: 220, y: 280 },
        { x: 100, y: 280 },
      ],
      [
        { x: 120, y: 120 },
        { x: 144, y: 120 },
        { x: 144, y: 156 },
        { x: 120, y: 156 },
      ],
    ],
  },
  'measure-perimeter': {
    loops: [
      [
        { x: 10, y: 10 },
        { x: 60, y: 10, bulge: 0.4 },
        { x: 60, y: 60 },
      ],
    ],
  },
  'measure-count': {
    points: [
      { x: 30, y: 30 },
      { x: 40, y: 35 },
    ],
  },
  'measure-angle': {
    vertex: { x: 50, y: 50 },
    a: { x: 90, y: 50 },
    b: { x: 50, y: 90 },
    radiusMm: 20,
  },
  'measure-radius': { center: { x: 100, y: 100 }, radiusMm: 25, angleDeg: 45 },
  'measure-diameter': { center: { x: 100, y: 100 }, radiusMm: 25, angleDeg: 300 },
  'measure-arc-length': {
    center: { x: 150, y: 150 },
    radiusMm: 30,
    startDeg: 10,
    sweepDeg: -90,
    offsetMm: 5,
  },
}

function markupOf(kind: PdfMarkupKind, document: PdfDocument, index = 0): PdfMarkup {
  return {
    id: `m-${kind}-${index}`,
    pageId: document.pages[index % document.pages.length].id,
    kind,
    geometry: structuredClone(GEOMETRY[kind]),
    subject: defaultMarkupSubject(kind),
    author: 'Maria',
    statusId: 'none',
    layerId: 'markups',
    comments: kind === 'cloud' ? [{ id: 'c1', author: 'Ann', text: 'Agreed', createdAt: AT }] : [],
    createdAt: AT,
    modifiedAt: AT,
    locked: false,
    style: defaultMarkupStyle(kind),
    ...(isMeasurementKind(kind)
      ? {
          typeId: defaultMeasurementTypeId(kind),
          // An own label.
          overrides: {},
          labelText: (PDF_DIMENSION_MEASUREMENT_KINDS as readonly string[]).includes(kind)
            ? 'Wall: [value]'
            : 'Wall: [q:1]',
        }
      : {}),
    ...(kind === 'zone' ? { zoneFields: { phases: 'Phase 1' } } : {}),
  } as PdfMarkup
}

function withEveryKind(): PdfDocument {
  const document = base()
  document.records.fields = [testChoiceField('phases', 'Phases', ['Phase 1'])]
  document.records.markups = PDF_MARKUP_KINDS.map((kind, index) => markupOf(kind, document, index))
  return document
}

const changed = (change: (doc: Record<string, any>) => void): unknown => {
  const doc = structuredClone(withEveryKind()) as Record<string, any>
  change(doc)
  return doc
}
const markupOfKind = (doc: Record<string, any>, kind: PdfMarkupKind): Record<string, any> =>
  doc.records.markups.find((markup: PdfMarkup) => markup.kind === kind)

describe('PDF markups', () => {
  it('round-trips one markup of every kind', () => {
    const doc = withEveryKind()
    expect(pdfDocumentErrors(doc)).toEqual([])
    const json = serializePdfDocument(doc)
    expect(parsePdfDocument(json)).toEqual({ status: 'ok', document: doc, upgraded: false })
  })

  it('has Bluebeam subjects and first default styles', () => {
    expect(defaultMarkupSubject('text-box')).toBe('Text Box')
    expect(defaultMarkupSubject('text-markup', 'strikeout')).toBe('Strikeout')
    expect(DEFAULT_MARKUP_STYLE.line).toMatchObject({
      strokeColor: '#ff0000',
      fillColor: null,
      opacity: 1,
    })
    expect(DEFAULT_MARKUP_STYLE.line.lineWidthMm).toBeCloseTo(0.353, 3)
    expect(DEFAULT_MARKUP_STYLE.highlighter).toMatchObject({
      strokeColor: '#ffff00',
      opacity: 0.5,
    })
    expect(DEFAULT_MARKUP_STYLE.callout.font).toBeDefined()
    expect(DEFAULT_MARKUP_STYLE.line.font).toBeUndefined()
    const style = defaultMarkupStyle('text-box')
    style.font!.sizePt = 30
    expect(DEFAULT_MARKUP_STYLE['text-box'].font!.sizePt).toBe(10)
    const doc = withEveryKind()
    const blends = doc.records.markups.filter(markupBlendsMultiply).map((markup) => markup.kind)
    expect(blends).toEqual(['highlighter'])
  })

  it('rounds saved points to 0.01 mm and keeps the input', () => {
    const doc = withEveryKind()
    const line = markupOfKind(doc, 'line') as Extract<PdfMarkup, { kind: 'line' }>
    line.geometry.start = { x: 1.23456, y: -0.001 }
    const callout = markupOfKind(doc, 'callout') as Extract<PdfMarkup, { kind: 'callout' }>
    callout.geometry.box.center = { x: 10.005001, y: 3.333 }
    callout.geometry.box.widthMm = 12.3456
    const read = parsePdfDocument(serializePdfDocument(doc))
    expect(read.status).toBe('ok')
    if (read.status !== 'ok') return
    const saved = read.document.records.markups
    const savedLine = saved.find((m) => m.kind === 'line')
    const savedCallout = saved.find((m) => m.kind === 'callout')
    expect(savedLine?.kind === 'line' && savedLine.geometry.start).toEqual({ x: 1.23, y: 0 })
    expect(savedCallout?.kind === 'callout' && savedCallout.geometry.box).toMatchObject({
      center: { x: 10.01, y: 3.33 },
      widthMm: 12.3456,
    })
    expect(line.geometry.start.x).toBe(1.23456)
    // Rounding is idempotent.
    const once = roundMarkupPoints(callout)
    expect(roundMarkupPoints(once)).toEqual(once)
  })

  it('rounds measurement points to 0.001 mm, so a snapped length holds to 1/32″ at 1:192', () => {
    const doc = withEveryKind()
    const length = markupOfKind(doc, 'measure-length') as Extract<
      PdfMarkup,
      { kind: 'measure-length' }
    >
    // 10′-0″ at 1/16″ = 1′-0″ between two PDF points (pt × 25.4 / 72): 15.875 mm on paper.
    const ax = (101.237 * 25.4) / 72
    length.geometry.a = { x: ax, y: 50 }
    length.geometry.b = { x: ax + 15.875, y: 50 }
    const saved = roundMarkupPoints(length) as typeof length
    const realMm = (saved.geometry.b.x - saved.geometry.a.x) * 192
    expect(Math.abs(realMm - 3048)).toBeLessThan(25.4 / 32)
    expect(saved.geometry.a.x).toBe(35.714)
  })

  it('refuses every invalid markup atomically', () => {
    const cases: Array<[string, (d: Record<string, any>) => void]> = [
      ['not an object', (d) => d.records.markups.push(7)],
      ['repeated id', (d) => (d.records.markups[1].id = d.records.markups[0].id)],
      ['blank id', (d) => (d.records.markups[0].id = '')],
      ['unknown kind', (d) => (d.records.markups[0].kind = 'stamp')],
      ['unknown page', (d) => (d.records.markups[0].pageId = 'nope')],
      ['unknown status', (d) => (d.records.markups[0].statusId = 'later')],
      ['unknown layer', (d) => (d.records.markups[0].layerId = 'other')],
      ['extra field', (d) => (d.records.markups[0].extra = 1)],
      ['subject', (d) => (d.records.markups[0].subject = 3)],
      ['blank author', (d) => (d.records.markups[0].author = ' ')],
      ['created date', (d) => (d.records.markups[0].createdAt = 'yesterday')],
      ['modified date', (d) => delete d.records.markups[0].modifiedAt],
      ['locked', (d) => (d.records.markups[0].locked = 'no')],
      ['comments', (d) => (d.records.markups[0].comments = {})],
      ['comment text', (d) => (markupOfKind(d, 'cloud').comments[0].text = '')],
      [
        'comment id repeated',
        (d) => markupOfKind(d, 'cloud').comments.push({ ...markupOfKind(d, 'cloud').comments[0] }),
      ],
      ['comment field', (d) => (markupOfKind(d, 'cloud').comments[0].x = 1)],
      ['style', (d) => delete d.records.markups[0].style],
      ['stroke colour', (d) => (d.records.markups[0].style.strokeColor = 'red')],
      ['upper-case colour', (d) => (d.records.markups[0].style.strokeColor = '#FF0000')],
      ['fill colour', (d) => (d.records.markups[0].style.fillColor = '#fff')],
      ['opacity above 1', (d) => (d.records.markups[0].style.opacity = 1.5)],
      ['opacity below 0', (d) => (d.records.markups[0].style.opacity = -0.1)],
      ['line width', (d) => (d.records.markups[0].style.lineWidthMm = -1)],
      ['pattern', (d) => (d.records.markups[0].style.linePattern = 'wavy')],
      ['font on a line', (d) => (markupOfKind(d, 'line').style.font = { sizePt: 10 })],
      ['missing font', (d) => delete markupOfKind(d, 'text-box').style.font],
      ['font size', (d) => (markupOfKind(d, 'callout').style.font.sizePt = 0)],
      ['font colour', (d) => (markupOfKind(d, 'callout').style.font.color = null)],
      ['font align', (d) => (markupOfKind(d, 'callout').style.font.align = 'top')],
      ['font family', (d) => (markupOfKind(d, 'callout').style.font.family = 'comic')],
      ['font underline', (d) => delete markupOfKind(d, 'callout').style.font.underline],
      ['font line spacing', (d) => (markupOfKind(d, 'text-box').style.font.lineSpacing = 0)],
      ['geometry', (d) => delete d.records.markups[0].geometry],
      ['geometry field', (d) => (markupOfKind(d, 'line').geometry.points = [])],
      ['NaN point', (d) => (markupOfKind(d, 'line').geometry.end.x = Number.NaN)],
      ['infinite point', (d) => (markupOfKind(d, 'pen').geometry.strokes[0][0].y = Infinity)],
      ['line ends', (d) => (markupOfKind(d, 'arrow').geometry.lineEnds = ['open'])],
      ['line end name', (d) => (markupOfKind(d, 'arrow').geometry.lineEnds[1] = 'butt')],
      ['one-point polyline', (d) => markupOfKind(d, 'polyline').geometry.points.pop()],
      ['two-point polygon', (d) => markupOfKind(d, 'polygon').geometry.points.pop()],
      ['two-point cloud', (d) => markupOfKind(d, 'cloud').geometry.points.splice(2)],
      ['cloud arc', (d) => (markupOfKind(d, 'cloud').geometry.arcLengthMm = 0)],
      ['no strokes', (d) => (markupOfKind(d, 'pen').geometry.strokes = [])],
      ['one-point stroke', (d) => markupOfKind(d, 'highlighter').geometry.strokes[0].pop()],
      ['variant', (d) => (markupOfKind(d, 'text-markup').geometry.variant = 'squiggly')],
      ['no quads', (d) => (markupOfKind(d, 'text-markup').geometry.quads = [])],
      ['three-point quad', (d) => markupOfKind(d, 'text-markup').geometry.quads[0].pop()],
      ['covered text', (d) => delete markupOfKind(d, 'text-markup').geometry.text],
      ['box width', (d) => (markupOfKind(d, 'rectangle').geometry.box.widthMm = 0)],
      ['box height', (d) => (markupOfKind(d, 'ellipse').geometry.box.heightMm = -2)],
      ['box rotation', (d) => (markupOfKind(d, 'text-box').geometry.box.rotationDeg = 360)],
      ['box centre', (d) => (markupOfKind(d, 'text-box').geometry.box.center = null)],
      ['cloudy', (d) => delete markupOfKind(d, 'rectangle').geometry.cloudy],
      [
        'blank text box',
        (d) => (markupOfKind(d, 'text-box').geometry.content.paragraphs[0].runs[0].text = '  '),
      ],
      [
        'blank callout',
        (d) => (markupOfKind(d, 'callout').geometry.content.paragraphs = [{ runs: [] }]),
      ],
      ['plain text on a text box', (d) => (markupOfKind(d, 'text-box').geometry.text = 'x')],
      ['no content', (d) => delete markupOfKind(d, 'callout').geometry.content],
      ['no paragraphs', (d) => (markupOfKind(d, 'callout').geometry.content.paragraphs = [])],
      [
        'run family',
        (d) => (markupOfKind(d, 'text-box').geometry.content.paragraphs[0].runs[0].family = 'x'),
      ],
      [
        'run size',
        (d) => (markupOfKind(d, 'text-box').geometry.content.paragraphs[0].runs[0].sizePt = 500),
      ],
      [
        'run line break',
        (d) => (markupOfKind(d, 'text-box').geometry.content.paragraphs[0].runs[0].text = 'a\nb'),
      ],
      [
        'list level',
        (d) =>
          (markupOfKind(d, 'text-box').geometry.content.paragraphs[0].list = {
            kind: 'bullet',
            level: 3,
          }),
      ],
      ['fit', (d) => (markupOfKind(d, 'text-box').geometry.fit = 'shrink')],
      ['vertical align', (d) => delete markupOfKind(d, 'callout').geometry.verticalAlign],
      ['padding', (d) => (markupOfKind(d, 'text-box').geometry.paddingMm = -1)],
      [
        'blank note',
        (d) => (markupOfKind(d, 'note').geometry.content = { paragraphs: [{ runs: [] }] }),
      ],
      ['old note text', (d) => Object.assign(markupOfKind(d, 'note').geometry, { text: 'x' })],
      [
        'note popup',
        (d) => delete (markupOfKind(d, 'note').geometry as Partial<PdfNoteGeometry>).popup,
      ],
      ['popup size', (d) => (markupOfKind(d, 'note').geometry.popup.box.widthMm = 0)],
      [
        'popup open',
        (d) => delete (markupOfKind(d, 'note').geometry.popup as { open?: boolean }).open,
      ],
      ['note icon', (d) => (markupOfKind(d, 'note').style.noteIcon = 'pushpin' as never)],
      ['missing note icon', (d) => delete markupOfKind(d, 'note').style.noteIcon],
      ['missing popup color', (d) => delete markupOfKind(d, 'note').style.popupColor],
      ['popup color on a line', (d) => (markupOfKind(d, 'line').style.popupColor = '#ffffff')],
      [
        'note icon on a text markup',
        (d) => (markupOfKind(d, 'text-markup').style.noteIcon = 'key'),
      ],
      [
        'text markup note',
        (d) => delete (markupOfKind(d, 'text-markup').geometry as { note?: null }).note,
      ],
      [
        'text markup note popup',
        (d) =>
          (markupOfKind(d, 'text-markup').geometry.note = {
            content: { paragraphs: [{ runs: [] }] },
          } as never),
      ],
      [
        'leader list',
        (d) =>
          delete (markupOfKind(d, 'text-box').geometry as Partial<PdfTextFrameGeometry>).leaders,
      ],
      ['leader tips', (d) => (markupOfKind(d, 'callout').geometry.leaders[0].tips = [])],
      [
        'leader tip',
        (d) => (markupOfKind(d, 'callout').geometry.leaders[0].tips = [{ x: 1 } as Point2]),
      ],
      [
        'leader knee',
        (d) =>
          delete (markupOfKind(d, 'callout').geometry.leaders[0] as Partial<PdfLeaderBranch>).knee,
      ],
      [
        'leader side',
        (d) => ((markupOfKind(d, 'callout').geometry.leaders[0] as { side: string }).side = 'up'),
      ],
      [
        'two branches on one side',
        (d) => {
          const g = markupOfKind(d, 'callout').geometry
          g.leaders.push(structuredClone(g.leaders[0]))
        },
      ],
      [
        'leader key',
        (d) =>
          Object.assign(markupOfKind(d, 'callout').geometry.leaders[0], { tip: { x: 1, y: 2 } }),
      ],
      ['old leader', (d) => Object.assign(markupOfKind(d, 'callout').geometry, { leader: {} })],
      ['note anchor', (d) => (markupOfKind(d, 'note').geometry.anchor = [1, 2])],
    ]
    for (const [name, change] of cases) {
      const doc = changed(change)
      const before = structuredClone(doc)
      expect(pdfDocumentErrors(doc), name).not.toEqual([])
      expect(readPdfDocument(doc).status, name).toBe('refused')
      expect(() => serializePdfDocument(doc as PdfDocument), name).toThrow()
      expect(doc, name).toEqual(before)
    }
  })

  it('accepts a callout without leaders, a text box with them, empty covered text and a borderless box', () => {
    const doc = changed((d) => {
      const callout = markupOfKind(d, 'callout').geometry
      markupOfKind(d, 'text-box').geometry.leaders = callout.leaders
      markupOfKind(d, 'text-box').geometry.leaderEnd = 'circle'
      callout.leaders = []
      markupOfKind(d, 'text-markup').geometry.text = ''
      markupOfKind(d, 'text-box').style.lineWidthMm = 0
      markupOfKind(d, 'text-box').style.strokeColor = null
    })
    expect(pdfDocumentErrors(doc)).toEqual([])
  })
})
