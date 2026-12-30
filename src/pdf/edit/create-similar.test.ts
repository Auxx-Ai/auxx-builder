import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS } from '../../editor/snap/settings'
import type { Point2 } from '../../geometry/vec2'
import { createSimilarRun } from '../app/measure-wiring'
import { markupHistory, testLine, testMarkup, testRectangle } from '../commands/test-fixtures'
import { createMeasurementMarkup } from '../model/factory'
import { plainTextFrame, type PdfMarkup } from '../model/markup'
import { defaultMeasurementTypeId } from '../model/measurement-type'
import type { PdfVectorArt } from '../model/stamp'
import {
  memoryMarkupStyleDefaults,
  type PdfMarkupStyleDefaults,
  type PdfToolContext,
} from '../tools/common'
import { PDF_SHAPE_TOOLS } from '../tools/shapes'
import { pageToStack, stackPages } from '../view/page-layout'
import {
  CREATE_SIMILAR_MIXED_KINDS,
  CREATE_SIMILAR_MIXED_TYPES,
  CREATE_SIMILAR_NOTHING,
  createSimilarRefusal,
  createSimilarSource,
} from './create-similar'

const document = markupHistory().document
document.records.measurementTypes.push({
  ...structuredClone(document.records.measurementTypes[0]),
  id: 'wall',
  name: 'Wall',
})
const length = (id: string, typeId?: string): PdfMarkup =>
  createMeasurementMarkup(
    document,
    {
      kind: 'measure-length',
      pageId: 'page-1',
      geometry: { a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, offsetMm: 2 },
      author: 'Ann',
      typeId,
      overrides: { textSizePt: 12 },
      label: 'Wall',
    },
    () => id,
  )
const textMarkup = (variant: 'highlight' | 'underline') =>
  testMarkup('text-markup', {
    variant,
    quads: [
      [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
    ],
    text: '',
    note: null,
  })

/** What the Line tool commits for one line drawn with `styles`, as a run hands them to the tool. */
function drawnLine(styles: PdfMarkupStyleDefaults) {
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles,
  }
  const click = (point: Point2) => ({
    type: 'click' as const,
    pointer: {
      stack: pageToStack(context.stack.byId.get('page-1')!, point),
      mmPerPixel: 0.1,
      snap: { ...DEFAULT_SNAP_SETTINGS, master: false },
    },
  })
  const tool = PDF_SHAPE_TOOLS.line
  let state = tool.begin(context)
  const commits = [click({ x: 20, y: 20 }), click({ x: 80, y: 20 })].flatMap((event) => {
    const step = tool.reduce(state, event, context)
    state = step.state
    return step.commit ?? []
  })
  return commits[0]
}

describe('Create Similar', () => {
  it('refuses nothing selected, mixed kinds, mixed variants and mixed types', () => {
    expect(createSimilarRefusal([])).toBe(CREATE_SIMILAR_NOTHING)
    expect(createSimilarSource([testLine(), testRectangle()])).toBeNull()
    expect(createSimilarRefusal([testLine(), testRectangle()])).toBe(CREATE_SIMILAR_MIXED_KINDS)
    expect(createSimilarRefusal([textMarkup('highlight'), textMarkup('underline')])).toBe(
      CREATE_SIMILAR_MIXED_KINDS,
    )
    expect(createSimilarRefusal([length('a'), length('b', 'wall')])).toBe(
      CREATE_SIMILAR_MIXED_TYPES,
    )
    expect(createSimilarSource([length('a'), length('b', 'wall')])).toBeNull()
  })

  it('takes the first markup’s style and tool options for PDF-2 kinds', () => {
    const first = testLine()
    first.style.strokeColor = '#0000ff'
    if (first.kind === 'line') first.geometry.lineEnds = ['circle', 'open']
    const source = createSimilarSource([first, testLine()])
    expect(source).toEqual({
      kind: 'line',
      style: first.style,
      lineEnds: ['circle', 'open'],
      endSizesMm: [null, null],
    })
    expect(source?.style).not.toBe(first.style)
    expect(createSimilarSource([testRectangle()])).toMatchObject({
      kind: 'rectangle',
      cloudy: false,
      arcLengthMm: 10,
    })
    expect(createSimilarSource([textMarkup('underline')])).toMatchObject({
      kind: 'text-markup',
      variant: 'underline',
    })
  })

  it('draws the next line with the source’s custom ends (pdf-tool-bar-parity.md, BP6)', () => {
    const first = testLine()
    if (first.kind === 'line') first.geometry.lineEnds = ['circle', 'open']
    const run = createSimilarRun(createSimilarSource([first])!, memoryMarkupStyleDefaults())
    const draft = drawnLine(run!.styles!)
    expect(draft.kind === 'line' && draft.geometry.lineEnds).toEqual(['circle', 'open'])
  })

  it('draws the next arrow and callout with the source’s end sizes (pdf-line-end-size.md, ES10)', () => {
    const fallback = memoryMarkupStyleDefaults()
    fallback.writeLineEndSizes!('line', [9, 9])
    const first = testLine()
    if (first.kind === 'line') first.geometry.endSizesMm = [null, 3]
    const run = createSimilarRun(createSimilarSource([first])!, fallback)
    expect(drawnLine(run!.styles!).geometry).toMatchObject({ endSizesMm: [null, 3] })
    expect(run!.styles!.writeLineEndSizes).toBeUndefined()
    // An Auto source draws Auto, not the remembered sizes.
    const auto = createSimilarRun(createSimilarSource([testLine()])!, fallback)
    expect(drawnLine(auto!.styles!).geometry).not.toHaveProperty('endSizesMm')
    const callout = testMarkup('callout', {
      box: { center: { x: 50, y: 50 }, widthMm: 40, heightMm: 10, rotationDeg: 0 },
      ...plainTextFrame('Callout'),
      leaders: [{ side: 'left', knee: { x: 25, y: 50 }, tips: [{ x: 10, y: 40 }] }],
      leaderEndSizeMm: 2.5,
    })
    const source = createSimilarSource([callout])!
    expect(source.leaderEndSizeMm).toBe(2.5)
    expect(createSimilarRun(source, fallback)!.styles!.readLeaderEndSize!('callout')).toBe(2.5)
  })

  it('keeps the remembered ends out of a run, and the run’s ends out of them (BP6)', () => {
    const fallback = memoryMarkupStyleDefaults()
    fallback.writeLineEnds!('line', ['slash', 'slash'])
    const first = testLine()
    if (first.kind === 'line') first.geometry.lineEnds = ['circle', 'open']
    const styles = createSimilarRun(createSimilarSource([first])!, fallback)!.styles!
    expect(styles.readLineEnds!('line')).toEqual(['circle', 'open'])
    expect(styles.readLineEnds!('arrow')).toEqual(fallback.readLineEnds!('arrow'))
    expect(styles.writeLineEnds).toBeUndefined()
    // A run of another kind reads the remembered ends.
    const box = createSimilarRun(createSimilarSource([testRectangle()])!, fallback)!.styles!
    expect(box.readLineEnds!('line')).toEqual(['slash', 'slash'])
  })

  it('keeps a callout’s leader end for its run, the remembered one untouched (BP6, BP9)', () => {
    const fallback = memoryMarkupStyleDefaults()
    fallback.writeLeaderEnd!('callout', 'slash')
    const first = testMarkup('callout', {
      box: { center: { x: 50, y: 50 }, widthMm: 40, heightMm: 10, rotationDeg: 0 },
      ...plainTextFrame('Callout'),
      leaders: [{ side: 'left', knee: { x: 25, y: 50 }, tips: [{ x: 10, y: 40 }] }],
      leaderEnd: 'circle',
    })
    const source = createSimilarSource([first])!
    expect(source.leaderEnd).toBe('circle')
    const styles = createSimilarRun(source, fallback)!.styles!
    expect(styles.readLeaderEnd!('callout')).toBe('circle')
    expect(styles.writeLeaderEnd).toBeUndefined()
    // A run of another kind reads the remembered end.
    const line = createSimilarRun(createSimilarSource([testLine()])!, fallback)!.styles!
    expect(line.readLeaderEnd!('callout')).toBe('slash')
  })

  it('takes a labelled markup’s label and label font (pdf-markup-type-fonts.md, TF2)', () => {
    const font = { family: 'serif' as const, sizePt: 14, bold: true, italic: false }
    const first = { ...testRectangle(), labelText: 'WET', labelFont: font } as PdfMarkup
    const source = createSimilarSource([first])
    expect(source).toMatchObject({ label: 'WET', labelFont: font })
    expect(source?.labelFont).not.toBe(first.labelFont)
    expect(createSimilarSource([testRectangle()])).not.toHaveProperty('labelFont')
  })

  it('takes a placed signature’s source and aspect, and nothing more of other stamps', () => {
    const box = { center: { x: 50, y: 50 }, widthMm: 60, heightMm: 20, rotationDeg: 0 }
    const art: PdfVectorArt = {
      paint: 'stroke',
      width: 30,
      height: 10,
      strokeWidth: 1,
      paths: [[0, 0, 30, 10]],
    }
    const signed = testMarkup('stamp', {
      box,
      source: { kind: 'signature', name: 'Ann Lee', mark: 'initials', art } as const,
    })
    signed.style = { ...signed.style, strokeColor: '#0000ff', opacity: 0.5 }
    const source = createSimilarSource([signed])
    expect(source).toEqual({
      kind: 'stamp',
      style: signed.style,
      signature: {
        source: { kind: 'signature', name: 'Ann Lee', mark: 'initials', art },
        aspect: 3,
      },
    })
    expect(source?.signature?.source.art).not.toBe(art)
    const standard = testMarkup('stamp', {
      box,
      source: { kind: 'standard', standardId: 'approved' },
    })
    expect(createSimilarSource([standard])).toEqual({ kind: 'stamp', style: standard.style })
  })

  it('takes the type, own values and label of measurements of one type', () => {
    const source = createSimilarSource([length('a', 'wall'), length('b', 'wall')])
    expect(source).toMatchObject({
      kind: 'measure-length',
      typeId: 'wall',
      overrides: { textSizePt: 12 },
      label: 'Wall',
    })
    expect(createSimilarSource([length('a')])?.typeId).toBe(
      defaultMeasurementTypeId('measure-length'),
    )
  })
})
