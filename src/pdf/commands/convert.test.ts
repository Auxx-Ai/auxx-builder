/** Convert to and Duplicate as as commands (locked, undo). */
import { describe, expect, it } from 'vitest'
import { createMeasurementMarkup } from '../model/factory'
import { defaultMarkupStyle, type PdfMarkup } from '../model/markup'
import { validatePdfDocument } from '../model/validation'
import type { PdfConvertMode, PdfConvertTarget } from '../edit/convert'
import {
  CONVERT_ALL_LOCKED,
  convertMarkupsMutation,
  convertSkippedMessage,
  type PdfConvertOutcome,
  type PdfConvertSettings,
} from './convert'
import { type PdfHistory, PdfHistory as History, runPdfCommand } from './history'
import { markupHistory, T1, testId, testLine, testRectangle, testTextBox } from './test-fixtures'

const RED = { ...defaultMarkupStyle('polygon'), strokeColor: '#0000ff' }
const settings = (typeId: string | null = null): PdfConvertSettings => ({
  style: () => structuredClone(RED),
  typeId: () => typeId,
})

function run(
  history: PdfHistory,
  ids: string[],
  target: PdfConvertTarget,
  mode: PdfConvertMode,
  options: PdfConvertSettings = settings(),
) {
  let outcome: PdfConvertOutcome | null = null
  const result = runPdfCommand(
    history,
    convertMarkupsMutation(ids, target, mode, options, {
      now: T1,
      newId: testId,
      onDone: (done) => (outcome = done),
    }),
  )
  return { result, outcome: outcome as PdfConvertOutcome | null }
}

const byId = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((m) => m.id === id) as PdfMarkup

/** A rectangle with review data: status, layer, comments, custom values, a group. */
function reviewed(id: string): PdfHistory {
  const document = structuredClone(markupHistory([testRectangle(id), testLine('l')]).document)
  document.records.groups.push({ id: 'G', pageId: 'page-1', name: 'Group', rotationDeg: 0 })
  const [rect, line] = document.records.markups
  rect.groupId = 'G'
  line.groupId = 'G'
  rect.statusId = 'none'
  rect.comments = [{ id: 'c1', author: 'Bo', text: 'Check', createdAt: T1 }]
  rect.subject = 'Slab'
  return new History(document)
}

describe('Convert to', () => {
  it('keeps the id, comments, group and creation; takes the target tool’s style and subject', () => {
    const history = reviewed('r')
    const { result, outcome } = run(history, ['r'], 'polygon', 'convert')
    expect(result.status).toBe('committed')
    expect(outcome).toEqual({ ids: ['r'], skippedLocked: 0 })
    const polygon = byId(history, 'r')
    expect(polygon).toMatchObject({
      kind: 'polygon',
      subject: 'Polygon',
      author: 'Ann',
      groupId: 'G',
      modifiedAt: T1,
      style: { strokeColor: '#0000ff' },
    })
    expect(polygon.createdAt).not.toBe(T1)
    expect(polygon.comments).toHaveLength(1)
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['r', 'l'])
    // One undo step back to the rectangle.
    history.undo()
    expect(byId(history, 'r').kind).toBe('rectangle')
  })

  it('becomes a measurement of the remembered type, else the Default; a valid document', () => {
    const history = markupHistory([testRectangle('r')])
    const document = structuredClone(history.document)
    document.records.measurementTypes.push({
      ...structuredClone(
        document.records.measurementTypes.find((t) => t.id === 'default-measure-area')!,
      ),
      id: 'slab',
      name: 'Slab',
      subject: 'Slab',
    })
    const typed = new History(document)
    run(typed, ['r'], 'measure-area', 'convert', settings('slab'))
    expect(byId(typed, 'r')).toMatchObject({
      kind: 'measure-area',
      typeId: 'slab',
      subject: 'Slab',
      overrides: {},
    })
    expect(validatePdfDocument(typed.document)).toEqual([])
    run(history, ['r'], 'measure-perimeter', 'convert', settings('gone'))
    expect(byId(history, 'r')).toMatchObject({ typeId: 'default-measure-perimeter' })
  })

  it('keeps every loop of an area in the perimeter it becomes (Total by default, A6)', () => {
    const history = markupHistory()
    const area = createMeasurementMarkup(
      history.document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        author: 'Ann',
        geometry: {
          loops: [
            [
              { x: 0, y: 0 },
              { x: 40, y: 0 },
              { x: 40, y: 40 },
              { x: 0, y: 40 },
            ],
            [
              { x: 10, y: 10 },
              { x: 20, y: 10 },
              { x: 20, y: 20 },
            ],
          ],
        },
      },
      () => 'a',
    )
    const withArea = markupHistory([area])
    run(withArea, ['a'], 'measure-perimeter', 'convert')
    expect(byId(withArea, 'a')).toMatchObject({
      kind: 'measure-perimeter',
      overrides: {},
      geometry: { loops: [expect.any(Array), expect.any(Array)] },
    })
  })

  it('skips locked markups and says how many; refuses when all are locked', () => {
    const locked = testRectangle('k')
    locked.locked = true
    const history = markupHistory([testRectangle('r'), locked])
    const { outcome } = run(history, ['r', 'k'], 'cloud', 'convert')
    expect(outcome).toEqual({ ids: ['r', 'k'], skippedLocked: 1 })
    expect(byId(history, 'r').kind).toBe('cloud')
    expect(byId(history, 'k').kind).toBe('rectangle')
    expect(convertSkippedMessage(1)).toBe('1 locked markup was not converted.')
    expect(convertSkippedMessage(2)).toBe('2 locked markups were not converted.')
    const all = run(history, ['k'], 'cloud', 'convert').result
    expect(all).toMatchObject({ status: 'rejected', errors: [CONVERT_ALL_LOCKED] })
  })

  it('refuses a target one of the markups cannot become', () => {
    const history = markupHistory([testRectangle('r'), testLine('l')])
    expect(run(history, ['r', 'l'], 'polygon', 'convert').result.status).toBe('rejected')
    expect(run(history, ['r'], 'polyline', 'convert').result.status).toBe('rejected')
  })

  it('keeps an imported markup’s annotation, without its original look', () => {
    const rectangle = testRectangle('r')
    rectangle.imported = {
      annotationRef: '12 0 R',
      nm: 'NM1',
      extra: '<< /BSIColumnData [] >>',
      appearanceAssetId: 'a'.repeat(64),
      editedSinceImport: false,
    }
    const history = markupHistory([rectangle])
    run(history, ['r'], 'polygon', 'convert')
    expect(byId(history, 'r').imported).toEqual({
      annotationRef: '12 0 R',
      nm: 'NM1',
      extra: '<< /BSIColumnData [] >>',
      editedSinceImport: true,
    })
  })
})

describe('Duplicate as', () => {
  it('adds copies right above the originals with new ids, no group or comments', () => {
    const history = reviewed('r')
    const { result, outcome } = run(history, ['r', 'l'], 'polyline', 'duplicate')
    expect(result.status).toBe('committed')
    const [rCopy, lCopy] = outcome!.ids
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['r', rCopy, 'l', lCopy])
    const copy = byId(history, rCopy)
    expect(copy).toMatchObject({ kind: 'polyline', author: 'Ann', createdAt: T1, comments: [] })
    expect(copy.groupId).toBeUndefined()
    // The closed outline as an open path, back to its first corner.
    if (copy.kind === 'polyline') expect(copy.geometry.points).toHaveLength(5)
    expect(byId(history, 'r').kind).toBe('rectangle')
    history.undo()
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['r', 'l'])
  })

  it('keeps a Linear’s own justification and its segments’ sides as a Linear (B13)', () => {
    const { document } = markupHistory()
    const linear = createMeasurementMarkup(
      document,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        typeId: 'default-measure-polylength',
        geometry: {
          points: [
            { x: 10, y: 10 },
            { x: 60, y: 10, justification: 'right' },
            { x: 60, y: 50 },
          ],
        },
        author: 'Ann',
        at: T1,
      },
      () => 'p',
    )
    if (linear.kind === 'measure-polylength') linear.overrides.justification = 'left'
    const history = markupHistory([linear])
    const { result, outcome } = run(history, ['p'], 'measure-polylength', 'duplicate')
    expect(result.status).toBe('committed')
    const copy = byId(history, outcome!.ids[0])
    expect(copy.id).not.toBe('p')
    expect(copy).toMatchObject({
      kind: 'measure-polylength',
      overrides: { justification: 'left' },
      geometry: byId(history, 'p').geometry,
    })
    expect(validatePdfDocument(history.document)).toEqual([])
  })

  it('duplicates locked markups as unlocked copies', () => {
    const locked = testRectangle('k')
    locked.locked = true
    const history = markupHistory([locked])
    const { outcome } = run(history, ['k'], 'measure-area', 'duplicate')
    expect(outcome?.skippedLocked).toBe(0)
    expect(byId(history, outcome!.ids[0])).toMatchObject({
      kind: 'measure-area',
      locked: false,
      typeId: 'default-measure-area',
    })
  })
})

describe('text box and callout (pdf-callout-leaders.md, L8)', () => {
  it('changes only the kind and subject both ways, leaders and style kept', () => {
    const textBox = testTextBox('t')
    if (textBox.kind !== 'text-box') throw new Error('kind')
    textBox.geometry.leaders = [
      { side: 'right', knee: { x: 86, y: 200 }, tips: [{ x: 120, y: 220 }] },
    ]
    textBox.style.strokeColor = '#123456'
    const history = markupHistory([textBox])
    run(history, ['t'], 'callout', 'convert')
    const callout = byId(history, 't')
    expect(callout).toMatchObject({
      kind: 'callout',
      subject: 'Callout',
      geometry: textBox.geometry,
      style: { strokeColor: '#123456' },
    })
    const { outcome } = run(history, ['t'], 'text-box', 'duplicate')
    expect(byId(history, outcome!.ids[0])).toMatchObject({
      kind: 'text-box',
      subject: 'Text Box',
      geometry: { leaders: textBox.geometry.leaders },
    })
    expect(validatePdfDocument(history.document)).toEqual([])
  })
})
