import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFRef,
  PDFString,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import {
  colorHex,
  type PdfRawAnnotation,
  type PdfRawAnnotationFile,
  pdfDateToIso,
  readPdfAnnotations,
} from './annotations'
import {
  browserJobRunner,
  JobRegistry,
  type JobWorkerPort,
  type JobWorkerScope,
  serveJobs,
} from '../../jobs'
import type { JobRequest, JobResponse } from '../../jobs/protocol'
import { annotationsJob } from './annotations-job'
import { readPdfAnnotationsInWorker } from './annotations-worker'

const MM = 25.4 / 72
const close = (value: number | null | undefined, expected: number, digits = 6) =>
  expect(value).toBeCloseTo(expected, digits)

/**
 * A synthetic Bluebeam-style file (keys as the PDF-4 plan lists them; no owner data): page 1 is
 * 11 × 17 in with a measured line, a pattern polygon, a callout, ink, a highlight, a reply with a
 * status and a popup, a nested named group, an ISO group and a snapshot stamp; page 2 has a crop
 * box and `UserUnit` 2 with one square; the catalog has custom columns.
 */
async function bluebeamFixture(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const { context } = doc
  const text = (value: string) => PDFHexString.fromText(value)
  const page = doc.addPage([1224, 792])
  const form = (bbox: number[]) =>
    context.register(
      context.flateStream('0 0 m 10 10 l S', { Type: 'XObject', Subtype: 'Form', BBox: bbox }),
    )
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
      // 1/8" = 1': 1 pt of paper is 8/72 ft real.
      X: [context.obj({ Type: 'NumberFormat', U: text('ft'), C: 8 / 72, F: 'D', D: 100 })],
      D: [
        context.obj({ Type: 'NumberFormat', U: text('ft'), C: 1, F: 'D', D: 1 }),
        context.obj({
          Type: 'NumberFormat',
          U: text('in'),
          C: 12,
          F: 'F',
          D: 8,
          FD: PDFBool.True,
          SS: text('-'),
        }),
      ],
      V: [context.obj({ Type: 'NumberFormat', U: text('cu ft'), C: 1 })],
      TargetUnitConversion: 1,
    }),
  )
  // Line: 72 pt from (72, 72) to (144, 72).
  const line = add({
    Subtype: 'Line',
    IT: 'LineDimension',
    Rect: [70, 60, 146, 80],
    L: [72, 72, 144, 72],
    LE: ['OpenArrow', 'None'],
    LL: 10,
    LLE: 2,
    NM: PDFString.of('LINE00000000AAAA'),
    Subj: text('Length Measurement'),
    T: text('Reviewer'),
    Contents: text('8\'-0"'),
    CreationDate: PDFString.of("D:20200102030405-05'00'"),
    M: PDFString.of('D:2021'),
    C: [1, 0, 0],
    IC: [0.5],
    CA: 0.8,
    BS: { Type: 'Border', W: 2, S: 'D', D: [6, 3] },
    Measure: measure,
    MeasurementTypes: 130,
    Label: text('REBAR D-1'),
    Depth: 4,
    DepthUnit: text('in'),
    BSIColumnData: [text('A'), text('12')],
  })
  const patternStream = context.register(
    context.stream('', { Type: 'Pattern', PatternType: 1, BBox: [0, 0, 4, 4] }),
  )
  add({
    Subtype: 'Polygon',
    Rect: [200, 200, 300, 300],
    Vertices: [200, 200, 300, 200, 300, 300],
    BE: { S: 'C', I: 1 },
    IC: [0, 0, 0, 0.5],
    FillOpacity: 0.3,
    BM: 'Multiply',
    Pattern: patternStream,
    PatternName: text('Concrete'),
    NM: PDFString.of('POLY'),
    Border: [0, 0, 1.5],
  })
  const rc = context.register(context.stream('<body><p>Callout</p></body>', {}))
  add({
    Subtype: 'FreeText',
    IT: 'FreeTextCallout',
    Rect: [400, 400, 500, 450],
    CL: [380, 380, 390, 420, 400, 420],
    LE: 'OpenArrow',
    DA: PDFString.of('0 0 0 rg /Helv 12 Tf'),
    DS: PDFString.of('font: Helvetica 12pt'),
    Q: 1,
    RC: rc,
    RD: [2, 2, 2, 2],
    Contents: text('Callout'),
    NM: PDFString.of('CALL'),
  })
  add({
    Subtype: 'Ink',
    Rect: [10, 10, 50, 50],
    InkList: [
      [10, 10, 20, 20, 30, 10],
      [40, 40, 50, 50],
    ],
    NM: PDFString.of('INK'),
    C: [],
  })
  add({
    Subtype: 'Highlight',
    Rect: [500, 500, 600, 520],
    QuadPoints: [500, 520, 600, 520, 500, 500, 600, 500],
    NM: PDFString.of('HL'),
  })
  const popup = context.register(
    context.obj({ Type: 'Annot', Subtype: 'Popup', Rect: [0, 0, 10, 10], Parent: line }),
  )
  refs.push(popup)
  context.lookup(line, PDFDict).set(PDFName.of('Popup'), popup)
  add({
    Subtype: 'Text',
    Rect: [70, 80, 70, 80],
    IRT: line,
    State: text('Accepted'),
    StateModel: text('Review'),
    NM: PDFString.of('STATUS'),
    AP: { N: { Comment: form([0, 0, 1, 1]), Other: form([0, 0, 2, 2]) } },
    AS: 'Comment',
  })
  // A named group "Symbol 1/8\" SCALE": a nested group "Inner" holding the head and one member,
  // and two direct members; one /NM in the nesting is not on the page.
  const head = add({
    Subtype: 'Square',
    Rect: [700, 100, 800, 200],
    RD: [1, 1, 1, 1],
    NM: PDFString.of('HEAD'),
    Rotation: 90,
    GroupRotation: 45,
    OC: context.register(context.obj({ Type: 'OCG', Name: text('1/8" Scale') })),
    GroupNesting: [
      text('Symbol 1/8" SCALE'),
      [text('Inner'), PDFName.of('HEAD'), PDFName.of('M1')],
      PDFName.of('M2'),
      PDFName.of('M3'),
      PDFName.of('GONE'),
    ],
  })
  for (const nm of ['M1', 'M2', 'M3'])
    add({
      Subtype: 'Line',
      Rect: [700, 100, 800, 200],
      L: [700, 100, 800, 200],
      NM: PDFString.of(nm),
      IRT: head,
      RT: 'Group',
    })
  // An ISO group (no /GroupNesting): a circle head and two replies.
  const iso = add({ Subtype: 'Circle', Rect: [900, 100, 910, 110], NM: PDFString.of('C1') })
  for (const nm of ['C2', 'C3'])
    add({
      Subtype: 'Circle',
      Rect: [920, 100, 930, 110],
      NM: PDFString.of(nm),
      IRT: iso,
      RT: 'Group',
    })
  add({
    Subtype: 'Stamp',
    IT: 'StampSnapshot',
    Rect: [1000, 600, 1100, 700],
    NM: PDFString.of('SNAP'),
  })
  const annots = context.obj([...refs, context.obj(5)])
  page.node.set(PDFName.of('Annots'), annots)
  page.node.set(
    PDFName.of('VP'),
    context.obj([
      context.obj({
        Type: 'Viewport',
        BBox: [0, 0, 600, 400],
        Name: text('Plan'),
        Measure: measure,
      }),
    ]),
  )

  const second = doc.addPage([612, 792])
  second.node.set(PDFName.of('CropBox'), context.obj([36, 72, 576, 720]))
  second.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
  second.node.set(PDFName.of('Rotate'), PDFNumber.of(90))
  second.node.set(
    PDFName.of('Annots'),
    context.obj([
      context.register(
        context.obj({
          Type: 'Annot',
          Subtype: 'Square',
          Rect: [36, 72, 72, 108],
          NM: PDFString.of('SQ2'),
        }),
      ),
    ]),
  )
  doc.addPage([612, 792])

  doc.catalog.set(
    PDFName.of('BSIAnnotColumns'),
    context.obj([
      context.obj({
        Subtype: 'Formula',
        Name: text('Perimeter'),
        DisplayOrder: 0,
        Format: 'Number',
        Precision: 2,
        Expression: text('[Length]'),
      }),
      context.obj({
        Subtype: 'Text',
        Name: text('Type'),
        DisplayOrder: 1,
        Multiline: PDFBool.False,
      }),
    ]),
  )
  doc.catalog.set(PDFName.of('BSISequences'), context.obj([context.obj({ IID: 1 })]))
  return doc.save({ useObjectStreams: true })
}

let fixture: PdfRawAnnotationFile | undefined
async function read(): Promise<PdfRawAnnotationFile> {
  fixture ??= await readPdfAnnotations(await bluebeamFixture())
  return fixture
}
const byNm = (file: PdfRawAnnotationFile, nm: string): PdfRawAnnotation => {
  const found = file.pages.flatMap((p) => p.annotations).find((a) => a.nm === nm)
  if (!found) throw new Error(nm)
  return found
}

describe('pdfDateToIso and colorHex', () => {
  it('reads PDF dates with and without offsets', () => {
    expect(pdfDateToIso("D:20200102030405-05'00'")).toBe('2020-01-02T08:04:05.000Z')
    expect(pdfDateToIso("D:20200102030405+01'30")).toBe('2020-01-02T01:34:05.000Z')
    expect(pdfDateToIso('D:20261012120000Z')).toBe('2026-10-12T12:00:00.000Z')
    expect(pdfDateToIso('D:2021')).toBe('2021-01-01T00:00:00.000Z')
    expect(pdfDateToIso('yesterday')).toBeNull()
  })

  it('converts gray, RGB and CMYK', () => {
    expect(colorHex([0.5])).toBe('#808080')
    expect(colorHex([1, 0, 0])).toBe('#ff0000')
    expect(colorHex([0, 0, 0, 0.5])).toBe('#808080')
    expect(colorHex([])).toBeNull()
    expect(colorHex([1, 2])).toBeNull()
  })
})

describe('readPdfAnnotations', () => {
  it('reads pages, frames and counts', async () => {
    const file = await read()
    expect(file.pageCount).toBe(3)
    expect(file.annotationCount).toBe(file.pages.reduce((n, p) => n + p.annotations.length, 0))
    const [first, second, third] = file.pages
    close(first.widthMm, 1224 * MM)
    close(first.heightMm, 792 * MM)
    expect(first.skipped).toEqual([first.annotations.length])
    expect(first.unreadable).toBe(false)
    expect(first.viewports).toHaveLength(1)
    expect(first.viewports[0].name).toBe('Plan')
    // Crop box clipped to the media box, UserUnit 2, /Rotate 90.
    expect(second.frame).toEqual({ view: [36, 72, 576, 720], userUnit: 2 })
    expect(second.rotation).toBe(90)
    close(second.widthMm, 540 * MM * 2)
    const square = second.annotations[0]
    close(square.rect?.minX, 0)
    close(square.rect?.maxX, 36 * MM * 2)
    close(square.rect?.maxY, 36 * MM * 2)
    expect(third.annotations).toEqual([])
  })

  it('reads review keys, style and geometry in page mm', async () => {
    const file = await read()
    const line = byNm(file, 'LINE00000000AAAA')
    expect(line.index).toBe(0)
    expect(line.ref).toMatch(/^\d+ 0 R$/)
    expect(line).toMatchObject({
      subtype: 'Line',
      intent: 'LineDimension',
      subject: 'Length Measurement',
      author: 'Reviewer',
      contents: '8\'-0"',
      createdAt: '2020-01-02T08:04:05.000Z',
      modifiedAt: '2021-01-01T00:00:00.000Z',
      flags: 4,
      strokeColor: '#ff0000',
      interiorColor: '#808080',
      opacity: 0.8,
      lineEnds: ['OpenArrow', 'None'],
    })
    close(line.line?.[0].x, 72 * MM)
    close(line.line?.[1].x, 144 * MM)
    close(line.line?.[1].y, 72 * MM)
    close(line.border?.widthMm, 2 * MM)
    expect(line.border?.style).toBe('D')
    close(line.border?.dashMm?.[0], 6 * MM)
    close(line.leaderMm?.length, 10 * MM)
    close(line.leaderMm?.extension, 2 * MM)
    expect(line.keys).toContain('Measure')
    expect(line.serialized.Measure).toMatch(/^\d+ 0 R$/)
    expect(line.serialized.LE).toBe('[ /OpenArrow /None ]')
    expect(line.appearance?.normal).toMatch(/^\d+ 0 R$/)
    expect(line.appearance?.bbox).toEqual([0, 0, 10, 10])

    const polygon = byNm(file, 'POLY')
    expect(polygon.vertices).toHaveLength(3)
    close(polygon.vertices?.[2].y, 300 * MM)
    expect(polygon.borderEffect).toEqual({ style: 'C', intensity: 1 })
    expect(polygon.interiorColor).toBe('#808080')
    expect(polygon.fillOpacity).toBe(0.3)
    expect(polygon.blendMode).toBe('Multiply')
    expect(polygon.border).toEqual({ widthMm: 1.5 * MM, style: 'S', dashMm: null })
    expect(polygon.bluebeam.patternName).toBe('Concrete')
    expect(polygon.bluebeam.keys.Pattern).toMatchObject({ stream: { PatternType: 1 } })

    const callout = byNm(file, 'CALL')
    expect(callout).toMatchObject({
      intent: 'FreeTextCallout',
      lineEnds: ['OpenArrow'],
      defaultAppearance: '0 0 0 rg /Helv 12 Tf',
      defaultStyle: 'font: Helvetica 12pt',
      quadding: 1,
      richText: '<body><p>Callout</p></body>',
    })
    expect(callout.calloutLine).toHaveLength(3)
    close(callout.rectDifferencesMm?.[0], 2 * MM)

    const ink = byNm(file, 'INK')
    expect(ink.inkList?.map((s) => s.length)).toEqual([3, 2])
    expect(ink.strokeColor).toBeNull()

    const highlight = byNm(file, 'HL')
    expect(highlight.quadPoints).toHaveLength(1)
    expect(highlight.quadPoints?.[0]).toHaveLength(4)
    close(highlight.quadPoints?.[0][0].y, 520 * MM)

    const snapshot = byNm(file, 'SNAP')
    expect(snapshot).toMatchObject({ subtype: 'Stamp', intent: 'StampSnapshot' })
  })

  it('reads /Measure with its scale and formats', async () => {
    const line = byNm(await read(), 'LINE00000000AAAA')
    const measure = line.measure
    expect(measure?.subtype).toBe('RL')
    expect(measure?.ratioText).toBe('1/8 in = 1 ft')
    // 1/8" = 1': 96 real per paper.
    close(measure?.realMmPerPaperMm, 96, 9)
    expect(measure?.formats.D?.map((f) => f.unit)).toEqual(['ft', 'in'])
    expect(measure?.formats.D?.[1]).toMatchObject({
      display: 'F',
      precision: 8,
      fractionDisplay: true,
      suffix: '-',
    })
    expect(measure?.formats.V?.[0].unit).toBe('cu ft')
    expect(measure?.formats.A).toBeUndefined()
    expect(measure?.extra).toEqual({ TargetUnitConversion: 1 })
    expect(measure?.ref).toMatch(/^\d+ 0 R$/)
    expect(line.bluebeam).toMatchObject({
      measurementTypes: 130,
      label: 'REBAR D-1',
      depth: 4,
      depthUnit: 'in',
      columnData: ['A', '12'],
    })
  })

  it('resolves replies, states and popups', async () => {
    const file = await read()
    const line = byNm(file, 'LINE00000000AAAA')
    const status = byNm(file, 'STATUS')
    expect(status).toMatchObject({
      inReplyTo: line.index,
      inReplyToRef: line.ref,
      replyType: 'R',
      state: 'Accepted',
      stateModel: 'Review',
    })
    expect(status.appearance).toMatchObject({ states: ['Comment', 'Other'], state: 'Comment' })
    expect(status.appearance?.bbox).toEqual([0, 0, 1, 1])
    const popup = file.pages[0].annotations.find((a) => a.subtype === 'Popup')
    expect(popup?.parent).toBe(line.index)
    expect(line.popup).toBe(popup?.index)
    expect(line.replyType).toBeNull()
  })

  it('resolves Bluebeam group nesting and ISO groups', async () => {
    const file = await read()
    const index = (nm: string) => byNm(file, nm).index
    const head = byNm(file, 'HEAD')
    expect(head.rotationDeg).toBe(90)
    expect(head.groupRotationDeg).toBe(45)
    expect(head.optionalContent).toMatchObject({ name: '1/8" Scale' })
    expect(head.optionalContent?.ref).toMatch(/^\d+ 0 R$/)
    expect(byNm(file, 'M1')).toMatchObject({ replyType: 'Group', inReplyTo: head.index })
    const groups = file.pages[0].groups
    expect(groups).toEqual([
      {
        name: 'Symbol 1/8" SCALE',
        headIndex: head.index,
        memberIndexes: [index('M2'), index('M3')],
        memberNms: ['M2', 'M3', 'GONE'],
        groups: [
          {
            name: 'Inner',
            headIndex: head.index,
            memberIndexes: [head.index, index('M1')],
            memberNms: ['HEAD', 'M1'],
            groups: [],
            rotationDeg: null,
          },
        ],
        rotationDeg: 45,
      },
      {
        name: null,
        headIndex: index('C1'),
        memberIndexes: [index('C1'), index('C2'), index('C3')],
        memberNms: ['C1', 'C2', 'C3'],
        groups: [],
        rotationDeg: null,
      },
    ])
    expect(head.bluebeam.keys.GroupNesting).toEqual([
      'Symbol 1/8" SCALE',
      ['Inner', { name: 'HEAD' }, { name: 'M1' }],
      { name: 'M2' },
      { name: 'M3' },
      { name: 'GONE' },
    ])
  })

  it('reads the custom columns and sequences of the catalog', async () => {
    const file = await read()
    expect(file.columns).toHaveLength(2)
    expect(file.columns[0]).toMatchObject({
      subtype: 'Formula',
      name: 'Perimeter',
      displayOrder: 0,
      format: 'Number',
      precision: 2,
      expression: '[Length]',
      multiline: null,
    })
    expect(file.columns[1]).toMatchObject({ subtype: 'Text', name: 'Type', multiline: false })
    expect(file.sequences).toEqual([{ dict: { IID: 1 } }])
  })

  it('returns plain data that survives JSON and structured cloning', async () => {
    const file = await read()
    expect(JSON.parse(JSON.stringify(file))).toEqual(file)
    expect(structuredClone(file)).toEqual(file)
  })

  it('reports progress per page and refuses unreadable bytes', async () => {
    const progress: number[][] = []
    await readPdfAnnotations(await bluebeamFixture(), {
      onProgress: (done, total) => progress.push([done, total]),
    })
    expect(progress).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ])
    await expect(readPdfAnnotations(new TextEncoder().encode('not a pdf'))).rejects.toThrow(
      'could not be read',
    )
  })

  it('reads a file without annotations or catalog keys', async () => {
    const doc = await PDFDocument.create()
    doc.addPage()
    const file = await readPdfAnnotations(await doc.save())
    expect(file).toMatchObject({ pageCount: 1, annotationCount: 0, columns: [], sequences: null })
    expect(file.pages[0]).toMatchObject({ annotations: [], groups: [], viewports: [], skipped: [] })
  })

  it('keeps reading past an annotation dictionary that fails', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage()
    const bad = doc.context.obj({ Type: 'Annot', Subtype: 'Square', Rect: [0, 0, 1, 1] })
    // A /Measure /X that is not an array of dictionaries still reads; an /Annots entry that is
    // no dictionary is skipped.
    bad.set(PDFName.of('Measure'), doc.context.obj({ Type: 'Measure', X: [1] }))
    page.node.set(PDFName.of('Annots'), PDFArray.withContext(doc.context))
    const annots = page.node.lookup(PDFName.of('Annots')) as PDFArray
    annots.push(doc.context.register(bad))
    annots.push(PDFName.of('Junk'))
    const file = await readPdfAnnotations(await doc.save())
    expect(file.pages[0].annotations).toHaveLength(1)
    expect(file.pages[0].annotations[0].measure).toMatchObject({
      formats: {},
      realMmPerPaperMm: null,
    })
    expect(file.pages[0].skipped).toEqual([1])
  })
})

/**
 * A `pdf.annotations` job worker joined to the page in memory (`serveJobs` over the job's handler),
 * run by a browser job runner that ends idle workers at once.
 */
function memoryWorker() {
  let terminated = false
  const page: ((event: { data: JobResponse }) => void)[] = []
  const worker: ((event: { data: JobRequest }) => void)[] = []
  const scope: JobWorkerScope = {
    addEventListener: (_type, listener) => worker.push(listener),
    postMessage(message, transfer) {
      const data = structuredClone(message, { transfer })
      queueMicrotask(() => {
        if (!terminated) for (const listener of page) listener({ data })
      })
    },
  }
  serveJobs({ 'pdf.annotations': annotationsJob }, scope)
  const port: JobWorkerPort = {
    postMessage(message, transfer) {
      const data = structuredClone(message, { transfer })
      queueMicrotask(() => {
        for (const listener of worker) listener({ data })
      })
    },
    addEventListener(type: 'message' | 'error', listener: (event: never) => void) {
      if (type === 'message') page.push(listener as (event: { data: JobResponse }) => void)
    },
    terminate() {
      terminated = true
    },
  }
  return { runner: runnerOver(() => port), terminated: () => terminated }
}

/** A browser job runner whose only kind is `pdf.annotations` on `worker`; idle workers end at once. */
function runnerOver(worker: () => JobWorkerPort) {
  const registry = new JobRegistry()
  registry.register('pdf.annotations', { worker })
  return browserJobRunner({
    registry,
    capabilities: { worker: true, offscreenCanvas: false },
    idleMs: 0,
    abortGraceMs: 0,
  })
}

/** A few macrotasks: the runner's idle and grace timers run. */
const settle = async () => {
  for (let index = 0; index < 3; index += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('readPdfAnnotationsInWorker', () => {
  it('reads through the worker protocol with progress, then ends the worker', async () => {
    const worker = memoryWorker()
    const progress: number[] = []
    const file = await readPdfAnnotationsInWorker(await bluebeamFixture(), {
      runner: worker.runner,
      onProgress: (done) => progress.push(done),
    })
    expect(progress).toEqual([1, 2, 3])
    expect(file).toEqual(await read())
    await settle()
    expect(worker.terminated()).toBe(true)
  })

  it('rejects with the refusal for unreadable bytes', async () => {
    const worker = memoryWorker()
    await expect(
      readPdfAnnotationsInWorker(new TextEncoder().encode('nope'), {
        runner: worker.runner,
      }),
    ).rejects.toThrow('could not be read as a PDF')
    await settle()
    expect(worker.terminated()).toBe(true)
  })

  it('stops on abort and on a worker error', async () => {
    const controller = new AbortController()
    const worker = memoryWorker()
    const pending = readPdfAnnotationsInWorker(await bluebeamFixture(), {
      runner: worker.runner,
      signal: controller.signal,
    })
    controller.abort(new Error('closed'))
    await expect(pending).rejects.toThrow('closed')
    await settle()
    expect(worker.terminated()).toBe(true)

    const errors: ((event: unknown) => void)[] = []
    const failing = readPdfAnnotationsInWorker(new Uint8Array([1]), {
      runner: runnerOver(() => ({
        postMessage() {},
        addEventListener(type: 'message' | 'error', listener: (event: never) => void) {
          if (type === 'error') errors.push(listener as (event: unknown) => void)
        },
        terminate() {},
      })),
    })
    await Promise.resolve()
    for (const fail of errors) fail({})
    await expect(failing).rejects.toThrow('could not be read')
  })
})
