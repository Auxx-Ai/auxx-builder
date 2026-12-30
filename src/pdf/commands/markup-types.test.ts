import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MARKUP_STYLE,
  type PdfMarkup,
  type PdfTextFrameGeometry,
  plainTextFrame,
} from '../model/markup'
import { richTextBoxHeightMm } from '../markups/geometry/text'
import { markupTypeStyle } from '../model/markup-type'
import { CONDITION_SWATCHES } from '../takeoff/swatches'
import { setMarkupsLabelFontMutation } from './label'
import { addMarkupsMutation, updateMarkupsMutation } from './markups'
import { runPdfCommand } from './history'
import {
  adoptMarkupTypes,
  addPdfMarkupType,
  deletePdfMarkupType,
  duplicatePdfMarkupType,
  editPdfMarkupType,
  ensureMarkupTypeMutation,
  makePdfMarkupTypeFromSelection,
  markupStyleForType,
  markupTypesOfKind,
  otherMarkupTypeFollowers,
  renamePdfMarkupType,
  resetPdfMarkupsToType,
  setPdfMarkupsType,
  updateMarkupTypeFromSelectionMutation,
  usedMarkupTypes,
} from './markup-types'
import {
  markupHistory,
  T1,
  testId,
  testLine,
  testMarkup,
  testRectangle,
  testTextBox,
} from './test-fixtures'

const at = { now: T1, newId: testId }

describe('New type swatches (TD19)', () => {
  it('starts a fresh New type on the next unused swatch of its kind; values and Duplicate keep theirs', () => {
    const history = markupHistory([testLine('l')])
    const typeOf = (id: string | null) =>
      history.document.records.markupTypes!.find((t) => t.id === id)!
    const a = typeOf(addPdfMarkupType(history, 'line', 'A', undefined, at).typeId)
    const b = typeOf(addPdfMarkupType(history, 'line', 'B', undefined, at).typeId)
    expect(a.style.strokeColor).toBe(CONDITION_SWATCHES[0].stroke)
    expect(b.style.strokeColor).toBe(CONDITION_SWATCHES[1].stroke)
    // Another kind starts over; a text box takes the text color, its fill (none) stays none.
    const box = typeOf(addPdfMarkupType(history, 'text-box', 'Note', undefined, at).typeId)
    expect(box.style.strokeColor).toBe(CONDITION_SWATCHES[0].stroke)
    expect(box.style.font?.color).toBe(CONDITION_SWATCHES[0].text)
    expect(box.style.fillColor).toBeNull()
    const given = typeOf(
      addPdfMarkupType(history, 'line', 'Given', { style: { strokeColor: '#000000' } }, at).typeId,
    )
    expect(given.style.strokeColor).toBe('#000000')
    const copy = typeOf(duplicatePdfMarkupType(history, a.id, undefined, at).typeId)
    expect(copy.style.strokeColor).toBe(a.style.strokeColor)
  })
})

const cloud = (id: string, stroke = '#ff0000'): PdfMarkup => {
  const markup = testMarkup(
    'cloud',
    {
      points: [
        { x: 10, y: 10 },
        { x: 60, y: 10 },
        { x: 60, y: 60 },
      ],
      arcLengthMm: 8,
    },
    id,
  )
  markup.style.strokeColor = stroke
  return markup
}

const byId = (history: ReturnType<typeof markupHistory>, id: string) =>
  history.document.records.markups.find((markup) => markup.id === id)!

describe('markup types (MT-2)', () => {
  it('makes a type from a selection; the selection follows it with no own values', () => {
    const history = markupHistory([cloud('a', '#0000ff'), cloud('b')])
    const { result, typeId } = makePdfMarkupTypeFromSelection(history, ['a', 'b'], 'Wet area', at)
    expect(result.status).toBe('committed')
    const type = history.document.records.markupTypes![0]!
    expect(type).toMatchObject({
      id: typeId,
      kind: 'cloud',
      name: 'Wet area',
      style: { strokeColor: '#0000ff' },
      kindStyle: { arcLengthMm: 8 },
    })
    expect(type.subject).toBeUndefined()
    for (const id of ['a', 'b']) {
      const markup = byId(history, id)
      expect(markup).toMatchObject({ markupTypeId: typeId, subject: 'Wet area' })
      expect(markup.style.strokeColor).toBe('#0000ff')
      expect(markup.ownStyle).toBeUndefined()
    }
  })

  it('a type edit updates every follower; own values are kept', () => {
    const history = markupHistory([cloud('a'), cloud('b')])
    const { typeId } = makePdfMarkupTypeFromSelection(history, ['a', 'b'], 'Wet', at)
    // Overriding through the ordinary style edit makes the field the markup's own (the funnel).
    runPdfCommand(history, updateMarkupsMutation(['b'], { style: { strokeColor: '#00ff00' } }, at))
    expect(byId(history, 'b').ownStyle).toEqual(['strokeColor'])
    expect(
      editPdfMarkupType(history, typeId!, { style: { strokeColor: '#123456', opacity: 0.4 } }, at)
        .status,
    ).toBe('committed')
    expect(byId(history, 'a').style).toMatchObject({ strokeColor: '#123456', opacity: 0.4 })
    expect(byId(history, 'a').modifiedAt).toBe(T1)
    expect(byId(history, 'b').style).toMatchObject({ strokeColor: '#00ff00', opacity: 0.4 })
    // A kind field on the geometry follows too.
    editPdfMarkupType(history, typeId!, { kindStyle: { arcLengthMm: 12 } }, at)
    expect(byId(history, 'a').geometry).toMatchObject({ arcLengthMm: 12 })
    // Reset to type: the own color follows the type again.
    expect(resetPdfMarkupsToType(history, ['b'], 'all', at).status).toBe('committed')
    expect(byId(history, 'b').style.strokeColor).toBe('#123456')
    expect(byId(history, 'b').ownStyle).toBeUndefined()
  })

  it('setting a value equal to the type does not make it own; clear falls to the system default', () => {
    const history = markupHistory([cloud('a', '#0000ff')])
    const { typeId } = makePdfMarkupTypeFromSelection(history, ['a'], 'Blue', at)
    runPdfCommand(history, updateMarkupsMutation(['a'], { style: { strokeColor: '#0000ff' } }, at))
    expect(byId(history, 'a').ownStyle).toBeUndefined()
    editPdfMarkupType(history, typeId!, { clear: ['strokeColor'] }, at)
    expect(byId(history, 'a').style.strokeColor).toBe(DEFAULT_MARKUP_STYLE.cloud.strokeColor)
  })

  it('delete leaves the followers untyped with their look', () => {
    const history = markupHistory([cloud('a', '#0000ff')])
    const { typeId } = makePdfMarkupTypeFromSelection(history, ['a'], 'Blue', at)
    expect(deletePdfMarkupType(history, typeId!).status).toBe('committed')
    const markup = byId(history, 'a')
    expect(markup.markupTypeId).toBeUndefined()
    expect(markup.style.strokeColor).toBe('#0000ff')
    expect(history.document.records.markupTypes).toBeUndefined()
  })

  it('adds, duplicates, renames, sets and unsets types; names are unique per kind', () => {
    const history = markupHistory([testLine('l'), testRectangle('r')])
    const { typeId } = addPdfMarkupType(
      history,
      'line',
      'Dashed',
      { style: { linePattern: 'dashed' } },
      at,
    )
    expect(typeId).not.toBeNull()
    expect(addPdfMarkupType(history, 'line', ' dashed ', undefined, at).result.status).toBe(
      'rejected',
    )
    expect(addPdfMarkupType(history, 'rectangle', 'Dashed', undefined, at).typeId).not.toBeNull()
    const copy = duplicatePdfMarkupType(history, typeId!, undefined, at)
    expect(history.document.records.markupTypes!.find((t) => t.id === copy.typeId)!.name).toBe(
      'Dashed 2',
    )
    expect(markupTypesOfKind(history.document.records, 'line').map((t) => t.name)).toEqual([
      'Dashed',
      'Dashed 2',
    ])
    // A rectangle refuses a line type.
    expect(setPdfMarkupsType(history, ['r'], typeId!, at).status).toBe('rejected')
    expect(setPdfMarkupsType(history, ['l'], typeId!, at).status).toBe('committed')
    expect(byId(history, 'l')).toMatchObject({ markupTypeId: typeId, subject: 'Dashed' })
    expect(byId(history, 'l').style.linePattern).toBe('dashed')
    renamePdfMarkupType(history, typeId!, 'Hidden')
    expect(byId(history, 'l').subject).toBe('Hidden')
    expect(setPdfMarkupsType(history, ['l'], null, at).status).toBe('committed')
    expect(byId(history, 'l').markupTypeId).toBeUndefined()
    expect(byId(history, 'l').style.linePattern).toBe('dashed')
  })

  it('a new markup added with a type takes its values; the bucket style resolves the same', () => {
    const history = markupHistory([cloud('a', '#0000ff')])
    const { typeId } = makePdfMarkupTypeFromSelection(history, ['a'], 'Blue', at)
    const fresh = { ...cloud('b'), markupTypeId: typeId! }
    runPdfCommand(history, addMarkupsMutation([fresh]))
    expect(byId(history, 'b').style.strokeColor).toBe('#0000ff')
    const type = history.document.records.markupTypes![0]!
    expect(
      markupStyleForType(history.document, 'cloud', typeId, DEFAULT_MARKUP_STYLE.cloud),
    ).toEqual(markupTypeStyle(type, 'cloud', DEFAULT_MARKUP_STYLE.cloud))
    expect(markupStyleForType(history.document, 'cloud', 'gone', DEFAULT_MARKUP_STYLE.cloud)).toBe(
      DEFAULT_MARKUP_STYLE.cloud,
    )
  })

  it('carries types with pasted markups by kind and name (skip, replace, rename)', () => {
    const source = markupHistory([cloud('a', '#0000ff')])
    const { typeId } = makePdfMarkupTypeFromSelection(source, ['a'], 'Wet', at)
    const carried = usedMarkupTypes(source.document, source.document.records.markups)
    expect(carried.map((type) => type.id)).toEqual([typeId])
    const run = (conflict: 'skip' | 'replace' | 'rename') => {
      const target = markupHistory([cloud('t', '#00ff00')])
      makePdfMarkupTypeFromSelection(target, ['t'], 'Wet', { now: T1, newId: () => 'target-type' })
      const copy = { ...structuredClone(byId(source, 'a')), id: 'pasted' }
      runPdfCommand(target, (candidate) => {
        adoptMarkupTypes(candidate, [copy], carried, conflict)
        candidate.records.markups.push(copy)
      })
      return target
    }
    const skip = run('skip')
    expect(byId(skip, 'pasted')).toMatchObject({ markupTypeId: 'target-type' })
    expect(byId(skip, 'pasted').style.strokeColor).toBe('#00ff00')
    const replace = run('replace')
    expect(byId(replace, 't').style.strokeColor).toBe('#0000ff')
    const rename = run('rename')
    expect(rename.document.records.markupTypes!.map((type) => type.name).sort()).toEqual([
      'Wet',
      'Wet 2',
    ])
    expect(byId(rename, 'pasted').markupTypeId).toBe(typeId)
  })

  it('a font edit reaches a text box follower', () => {
    const box = testMarkup(
      'text-box',
      {
        box: { center: { x: 50, y: 50 }, widthMm: 40, heightMm: 20, rotationDeg: 0 },
        ...plainTextFrame('Hello'),
        leaders: [],
      },
      'tb',
    )
    const history = markupHistory([box])
    const { typeId } = makePdfMarkupTypeFromSelection(history, ['tb'], 'Note text', at)
    const font = {
      ...history.document.records.markupTypes![0]!.style.font!,
      sizePt: 18,
      bold: true,
    }
    expect(editPdfMarkupType(history, typeId!, { style: { font } }, at).status).toBe('committed')
    expect(byId(history, 'tb').style.font).toMatchObject({ sizePt: 18, bold: true })
  })
})

describe('type values with a label (pdf-markup-type-fonts.md, TF-4)', () => {
  const labelled = (id: string) => ({ ...testLine(id), labelText: 'Fence' })

  it('a type added with values keeps its label and leader; a kind without labels drops them', () => {
    const history = markupHistory([])
    const values = { labelText: 'Fence', labelLeader: 'never' as const }
    const line = addPdfMarkupType(history, 'line', 'Fence', values, at)
    expect(markupTypesOfKind(history.document.records, 'line')[0]).toMatchObject({
      id: line.typeId,
      ...values,
    })
    addPdfMarkupType(history, 'text-box', 'Note', values, at)
    const note = markupTypesOfKind(history.document.records, 'text-box')[0]!
    expect(note.labelText).toBeUndefined()
    expect(note.labelLeader).toBeUndefined()
  })

  it('a Tool Chest tool’s type is made with its markup’s label', () => {
    const history = markupHistory([])
    let typeId: string | null = null
    runPdfCommand(
      history,
      ensureMarkupTypeMutation('line', 'Fence', labelled('sample'), {
        ...at,
        onType: (id) => (typeId = id),
      }),
    )
    expect(history.document.records.markupTypes).toEqual([
      expect.objectContaining({ id: typeId, name: 'Fence', labelText: 'Fence' }),
    ])
  })

  it('pasting with Replace a type without a label clears the target type’s label and leader', () => {
    const source = markupHistory([testLine('a')])
    makePdfMarkupTypeFromSelection(source, ['a'], 'Fence', at)
    const carried = usedMarkupTypes(source.document, source.document.records.markups)
    expect(carried[0]!.labelText).toBeUndefined()
    const target = markupHistory([labelled('t')])
    makePdfMarkupTypeFromSelection(target, ['t'], 'Fence', { now: T1, newId: () => 'target' })
    runPdfCommand(target, (candidate) => {
      candidate.records.markupTypes![0]!.labelLeader = 'never'
    })
    expect(target.document.records.markupTypes![0]).toMatchObject({
      labelText: 'Fence',
      labelLeader: 'never',
    })
    const copy = { ...structuredClone(byId(source, 'a')), id: 'pasted' }
    runPdfCommand(target, (candidate) => {
      adoptMarkupTypes(candidate, [copy], carried, 'replace')
      candidate.records.markups.push(copy)
    })
    const type = target.document.records.markupTypes![0]!
    expect(type.labelText).toBeUndefined()
    expect(type.labelLeader).toBeUndefined()
    expect(byId(target, 't').labelText).toBeUndefined()
  })
})

describe('the label font on types (pdf-markup-type-fonts.md, TF-2)', () => {
  const SERIF = { family: 'serif' as const, sizePt: 14, bold: true, italic: false }
  const labelled = (id: string) => ({ ...cloud(id), labelText: 'WET' }) as PdfMarkup

  it('a type’s label font redraws its followers; one with its own color keeps it; Reset to type', () => {
    const history = markupHistory([labelled('a'), labelled('b')])
    const { typeId } = makePdfMarkupTypeFromSelection(history, ['a', 'b'], 'Wet', at)
    expect(history.document.records.markupTypes![0]!.labelFont).toBeUndefined()
    // b's own label color, over the type's (MT3).
    runPdfCommand(history, setMarkupsLabelFontMutation(['b'], { color: '#0000ff' }, at))
    expect(byId(history, 'b').ownStyle).toEqual(['labelFont'])
    const edit = editPdfMarkupType(
      history,
      typeId!,
      { labelFont: { ...SERIF, color: '#ff0000' } },
      at,
    )
    expect(edit.status).toBe('committed')
    expect(byId(history, 'a').labelFont).toEqual({ ...SERIF, color: '#ff0000' })
    expect(byId(history, 'a').ownStyle).toBeUndefined()
    expect(byId(history, 'b').labelFont).toEqual({
      family: 'inter',
      sizePt: 18,
      bold: false,
      italic: false,
      color: '#0000ff',
    })
    // One part edited keeps the others; null is the default again.
    editPdfMarkupType(history, typeId!, { labelFont: { color: null } }, at)
    expect(byId(history, 'a').labelFont).toEqual(SERIF)
    resetPdfMarkupsToType(history, ['b'], ['labelFont'], at)
    expect(byId(history, 'b').labelFont).toEqual(SERIF)
    expect(byId(history, 'b').ownStyle).toBeUndefined()
    editPdfMarkupType(history, typeId!, { labelFont: null }, at)
    expect(byId(history, 'a').labelFont).toBeUndefined()
    expect(history.document.records.markupTypes![0]!.labelFont).toBeUndefined()
    // Kinds without a label have no label font.
    const box = addPdfMarkupType(history, 'text-box', 'Note', undefined, at)
    expect(editPdfMarkupType(history, box.typeId!, { labelFont: SERIF }, at).status).toBe(
      'rejected',
    )
  })

  it('Make type from selection, values and the Tool Chest keep the label font; Replace clears it', () => {
    const source = markupHistory([{ ...labelled('a'), labelFont: SERIF } as PdfMarkup])
    makePdfMarkupTypeFromSelection(source, ['a'], 'Wet', at)
    expect(source.document.records.markupTypes![0]!.labelFont).toEqual(SERIF)
    const added = markupHistory([])
    addPdfMarkupType(added, 'cloud', 'Wet', { labelFont: SERIF }, at)
    addPdfMarkupType(added, 'text-box', 'Note', { labelFont: SERIF }, at)
    expect(markupTypesOfKind(added.document.records, 'cloud')[0]!.labelFont).toEqual(SERIF)
    expect(markupTypesOfKind(added.document.records, 'text-box')[0]!.labelFont).toBeUndefined()

    const plain = markupHistory([cloud('p')])
    makePdfMarkupTypeFromSelection(plain, ['p'], 'Wet', at)
    const carried = usedMarkupTypes(plain.document, plain.document.records.markups)
    const copy = { ...structuredClone(byId(plain, 'p')), id: 'pasted' }
    runPdfCommand(source, (candidate) => {
      adoptMarkupTypes(candidate, [copy], carried, 'replace')
      candidate.records.markups.push(copy)
    })
    expect(source.document.records.markupTypes![0]!.labelFont).toBeUndefined()
    expect(byId(source, 'a').labelFont).toBeUndefined()
  })

  it('refuses a label font on markups without a label', () => {
    const history = markupHistory([
      testMarkup(
        'pen',
        {
          strokes: [
            [
              { x: 0, y: 0 },
              { x: 1, y: 1 },
            ],
          ],
        },
        'p',
      ),
    ])
    const result = runPdfCommand(history, setMarkupsLabelFontMutation(['p'], { bold: true }, at))
    expect(result.status).toBe('rejected')
  })
})

describe('kind fields on types (pdf-markup-type-fonts.md, TF-3)', () => {
  const quads = [
    [
      { x: 10, y: 10 },
      { x: 30, y: 10 },
      { x: 30, y: 14 },
      { x: 10, y: 14 },
    ],
  ] as never
  const highlight = (id: string) =>
    testMarkup('text-markup', { variant: 'highlight', quads, text: 'x', note: null }, id)
  const geometryOf = (history: ReturnType<typeof markupHistory>, id: string) =>
    byId(history, id).geometry as unknown as Record<string, unknown>

  it('end sizes on a type reach its followers; Auto is not stored (pdf-line-end-size.md, ES10)', () => {
    const history = markupHistory([testLine('a'), testLine('b')])
    const { typeId } = makePdfMarkupTypeFromSelection(history, ['a', 'b'], 'Leader', at)
    const type = () => history.document.records.markupTypes![0]!
    expect(type().kindStyle ?? {}).not.toHaveProperty('endSizesMm')
    editPdfMarkupType(history, typeId!, { kindStyle: { endSizesMm: [null, 3] } }, at)
    expect(geometryOf(history, 'a').endSizesMm).toEqual([null, 3])
    editPdfMarkupType(history, typeId!, { kindStyle: { endSizesMm: [null, null] } }, at)
    expect(type().kindStyle ?? {}).not.toHaveProperty('endSizesMm')
    expect(geometryOf(history, 'b')).not.toHaveProperty('endSizesMm')
    // A callout made a type keeps an Auto leader end size unsaved.
    const callout = testMarkup('callout', { ...testTextBox().geometry, leaders: [] } as never, 'c')
    const boxes = markupHistory([callout])
    makePdfMarkupTypeFromSelection(boxes, ['c'], 'Note', at)
    expect(boxes.document.records.markupTypes![0]!.kindStyle ?? {}).not.toHaveProperty(
      'leaderEndSizeMm',
    )
  })

  it('a rectangle type made cloudy turns its followers cloudy; an own value stays; Reset to type', () => {
    const history = markupHistory([testRectangle('a'), testRectangle('b')])
    const { typeId } = makePdfMarkupTypeFromSelection(history, ['a', 'b'], 'Area', at)
    expect(history.document.records.markupTypes![0]!.kindStyle).toMatchObject({ cloudy: false })
    runPdfCommand(history, updateMarkupsMutation(['b'], { geometry: { arcLengthMm: 4 } }, at))
    editPdfMarkupType(history, typeId!, { kindStyle: { cloudy: true } }, at)
    expect(geometryOf(history, 'a').cloudy).toBe(true)
    expect(geometryOf(history, 'b').cloudy).toBe(true)
    // b owns not being cloudy (MT3).
    runPdfCommand(history, updateMarkupsMutation(['b'], { geometry: { cloudy: false } }, at))
    expect(byId(history, 'b').ownStyle).toEqual(['cloudy', 'arcLengthMm'])
    editPdfMarkupType(history, typeId!, { kindStyle: { arcLengthMm: 6 } }, at)
    expect(geometryOf(history, 'b').cloudy).toBe(false)
    resetPdfMarkupsToType(history, ['b'], ['cloudy'], at)
    expect(geometryOf(history, 'b').cloudy).toBe(true)
    expect(byId(history, 'b').ownStyle).toEqual(['arcLengthMm'])
    history.undo()
    expect(geometryOf(history, 'b').cloudy).toBe(false)
  })

  it('a text markup type set to strikeout turns its followers to strikeouts; the subject stays the chain’s', () => {
    const history = markupHistory([highlight('a'), highlight('b')])
    const { typeId } = makePdfMarkupTypeFromSelection(history, ['a', 'b'], 'Removed', at)
    editPdfMarkupType(history, typeId!, { kindStyle: { variant: 'strikeout' } }, at)
    expect(geometryOf(history, 'a').variant).toBe('strikeout')
    expect(byId(history, 'a').subject).toBe('Removed')
    // A type without a variant gives highlight.
    editPdfMarkupType(history, typeId!, { clear: ['variant'] }, at)
    expect(geometryOf(history, 'b').variant).toBe('highlight')
  })

  it('a text box type’s padding and vertical alignment apply; a fitted Grow box follows its padding', () => {
    const box = testTextBox('a')
    const font = box.style.font!
    const frame = box.geometry as PdfTextFrameGeometry
    // A Grow box that fits its text.
    frame.box = { ...frame.box, heightMm: richTextBoxHeightMm(frame, font) }
    const fixed = testTextBox('f')
    ;(fixed.geometry as PdfTextFrameGeometry).fit = 'fixed'
    const history = markupHistory([box, fixed])
    const { typeId } = makePdfMarkupTypeFromSelection(history, ['a', 'f'], 'Spec', at)
    const before = (geometryOf(history, 'a').box as { heightMm: number }).heightMm
    const padding = frame.paddingMm
    editPdfMarkupType(
      history,
      typeId!,
      { kindStyle: { paddingMm: padding + 5, verticalAlign: 'middle' } },
      at,
    )
    const a = geometryOf(history, 'a')
    expect(a.paddingMm).toBe(padding + 5)
    expect(a.verticalAlign).toBe('middle')
    expect((a.box as { heightMm: number }).heightMm).toBeCloseTo(before + 10, 6)
    const f = geometryOf(history, 'f')
    expect(f.paddingMm).toBe(padding + 5)
    expect((f.box as { heightMm: number }).heightMm).toBe(20)
    // Back to the default: the fitted box shrinks to its text again.
    editPdfMarkupType(history, typeId!, { clear: ['paddingMm'] }, at)
    expect((geometryOf(history, 'a').box as { heightMm: number }).heightMm).toBeCloseTo(before, 6)
    expect(editPdfMarkupType(history, typeId!, { kindStyle: { paddingMm: -1 } }, at).status).toBe(
      'rejected',
    )
  })

  it('the label leader is a type field: never, then away saves as absent; other kinds refuse it', () => {
    const history = markupHistory([testLine('l')])
    const { typeId } = makePdfMarkupTypeFromSelection(history, ['l'], 'Fence', at)
    editPdfMarkupType(history, typeId!, { labelLeader: 'never' }, at)
    expect(history.document.records.markupTypes![0]!.labelLeader).toBe('never')
    editPdfMarkupType(history, typeId!, { labelLeader: 'away' }, at)
    expect(history.document.records.markupTypes![0]!.labelLeader).toBeUndefined()
    const box = addPdfMarkupType(history, 'text-box', 'Note', undefined, at)
    expect(editPdfMarkupType(history, box.typeId!, { labelLeader: 'never' }, at).status).toBe(
      'rejected',
    )
  })

  it('a Tool Chest tool’s type and pasting with Replace carry the kind fields', () => {
    const sample = testRectangle('sample')
    ;(sample.geometry as { cloudy: boolean }).cloudy = true
    const history = markupHistory([])
    runPdfCommand(
      history,
      ensureMarkupTypeMutation('rectangle', 'Cloudy', sample, { ...at, onType: () => {} }),
    )
    expect(history.document.records.markupTypes![0]!.kindStyle).toMatchObject({ cloudy: true })
    // Replace: the carried type's kind fields replace the target's.
    const target = markupHistory([testRectangle('t')])
    makePdfMarkupTypeFromSelection(target, ['t'], 'Cloudy', { now: T1, newId: () => 'target' })
    const copy = { ...structuredClone(sample), id: 'pasted', markupTypeId: 'carried' }
    const carried = [
      { ...structuredClone(history.document.records.markupTypes![0]!), id: 'carried' },
    ]
    runPdfCommand(target, (candidate) => {
      adoptMarkupTypes(candidate, [copy], carried, 'replace')
      candidate.records.markups.push(copy)
    })
    expect(target.document.records.markupTypes![0]!.kindStyle).toMatchObject({ cloudy: true })
    expect(geometryOf(target, 't').cloudy).toBe(true)
  })
})

describe('update type from selection (type-update-from-instance.md)', () => {
  it('writes the own values into the type; other followers keep their own', () => {
    const history = markupHistory([cloud('a'), cloud('b'), cloud('c')])
    const { typeId } = makePdfMarkupTypeFromSelection(history, ['a', 'b', 'c'], 'Wet', at)
    runPdfCommand(
      history,
      updateMarkupsMutation(
        ['a'],
        { style: { strokeColor: '#00ff00' }, geometry: { arcLengthMm: 12 } } as never,
        at,
      ),
    )
    runPdfCommand(history, updateMarkupsMutation(['c'], { style: { opacity: 0.4 } }, at))
    expect(byId(history, 'a').ownStyle).toContain('strokeColor')
    expect(runPdfCommand(history, updateMarkupTypeFromSelectionMutation(['a'], at)).status).toBe(
      'committed',
    )
    const type = history.document.records.markupTypes!.find((t) => t.id === typeId)!
    expect(type.style.strokeColor).toBe('#00ff00')
    expect(byId(history, 'a').ownStyle).toBeUndefined()
    expect(byId(history, 'b').style.strokeColor).toBe('#00ff00')
    expect(byId(history, 'c').ownStyle).toEqual(['opacity'])
    expect(otherMarkupTypeFollowers(history.document, typeId!, ['a'])).toBe(2)
  })

  it('refuses own values that differ across the selection', () => {
    const history = markupHistory([cloud('a'), cloud('b')])
    makePdfMarkupTypeFromSelection(history, ['a', 'b'], 'Wet', at)
    runPdfCommand(history, updateMarkupsMutation(['a'], { style: { strokeColor: '#00ff00' } }, at))
    runPdfCommand(history, updateMarkupsMutation(['b'], { style: { strokeColor: '#0000ff' } }, at))
    expect(runPdfCommand(history, updateMarkupTypeFromSelectionMutation(['a', 'b'])).status).toBe(
      'rejected',
    )
  })
})
