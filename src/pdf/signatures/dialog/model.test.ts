import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../geometry/vec2'
import { importConflicts } from '../file'
import { drawnArt, signaturePenWidthPx } from '../make/draw'
import {
  SIGNATURE_IMAGE_DEFAULT_THRESHOLD,
  SIGNATURE_IMAGE_THRESHOLD_MAX,
  SIGNATURE_IMAGE_THRESHOLD_MIN,
} from '../make/image'
import type { SignatureFont } from '../make/type'
import {
  DEFAULT_SIGNATURE_COLOR,
  emptySignatureBook,
  type PdfFillArt,
  type PdfSignature,
  type PdfSignatureMark,
  signatureErrors,
} from '../model'
import {
  addStroke,
  artFieldStrokes,
  clearStrokes,
  draftFromSignature,
  draftRefusal,
  draftSignature,
  importReplaceQuestion,
  importSummary,
  needsSignatureFonts,
  newSignatureDraft,
  removeInitials,
  renameDraft,
  SIGNATURE_FIELD,
  SIGNATURE_NAME_NEEDED,
  setDraftColor,
  setImageMark,
  setPenWidth,
  setTypeFont,
  setTypeText,
  settleTypedMarks,
  showMethod,
  shownMark,
  shownSignatureRow,
  signatureAfterDelete,
  signatureSidebarRows,
  sliderThreshold,
  strokesSvgPath,
  typeText,
  undoStroke,
} from './model'

const stroke = (...points: [number, number][]): Point2[] => points.map(([x, y]) => ({ x, y }))
const WAVE = stroke([100, 120], [140, 60], [180, 130], [240, 70], [300, 120])
const BAR = stroke([120, 150], [320, 150])

/** A font stand-in: the settle step only hands it to `makeArt`. */
const FONT = {} as SignatureFont
const fontOf = () => FONT
/** Art whose width tells the text it was made from. */
const fakeArt = (_font: SignatureFont, text: string): PdfFillArt => ({
  paint: 'fill',
  width: text.length * 10,
  height: 100,
  shapes: [[[0, 0, text.length * 10, 0, text.length * 10, 100]]],
})

/** The width a drawn mark's art is stroked with. */
const penOf = (mark: PdfSignatureMark | null): number =>
  mark?.kind === 'drawn' ? mark.art.strokeWidth : Number.NaN

const IMAGE: Extract<PdfSignatureMark, { kind: 'image' }> = {
  kind: 'image',
  png: 'AAAA',
  pixelWidth: 4,
  pixelHeight: 2,
}

const typedMark = (text: string, fontId = 'caveat'): PdfSignatureMark => ({
  kind: 'typed',
  art: fakeArt(FONT, text),
  fontId,
  text,
})

const saved = (over: Partial<PdfSignature> = {}): PdfSignature => ({
  id: 'sig-1',
  name: 'Ada Lovelace',
  color: '#0000ff',
  signature: typedMark('Ada Lovelace'),
  initials: null,
  ...over,
})

describe('a new signature draft', () => {
  it('starts as the PDF author name, black, with nothing made', () => {
    const draft = newSignatureDraft('new-1', '  Ada Lovelace ')
    expect(draft.name).toBe('Ada Lovelace')
    expect(draft.color).toBe(DEFAULT_SIGNATURE_COLOR)
    expect(shownMark(draft.marks.signature)).toBeNull()
    expect(shownMark(draft.marks.initials)).toBeNull()
    expect(newSignatureDraft('new-2', null).name).toBe('')
  })

  it('is saved once it has a name and a mark, and not before', () => {
    const unnamed = newSignatureDraft('new-1', null)
    expect(draftSignature(unnamed)).toBeNull()
    const drawn = addStroke(unnamed, 'signature', WAVE)
    expect(draftSignature(drawn)).toBeNull()
    const named = renameDraft(drawn, ' Ada ')
    const signature = draftSignature(named)
    expect(signature).toMatchObject({ id: 'new-1', name: 'Ada', initials: null })
    expect(signature?.signature.kind).toBe('drawn')
    expect(signatureErrors(signature)).toEqual([])
    // A name alone is not a signature.
    expect(draftSignature(renameDraft(unnamed, 'Ada'))).toBeNull()
  })

  it('keeps Done from closing only while work waits for a name', () => {
    const unnamed = newSignatureDraft('new-1', null)
    expect(draftRefusal(unnamed, null)).toBeNull()
    const drawn = addStroke(unnamed, 'signature', WAVE)
    expect(draftRefusal(drawn, null)).toBe(SIGNATURE_NAME_NEEDED)
    expect(draftRefusal(renameDraft(drawn, 'Ada'), null)).toBeNull()
    // A saved signature whose name was emptied is not saved either.
    const emptied = renameDraft(draftFromSignature(saved()), ' ')
    expect(draftSignature(emptied, saved())).toBeNull()
    expect(draftRefusal(emptied, saved())).toBe(SIGNATURE_NAME_NEEDED)
  })
})

describe('the draft of a saved signature', () => {
  it('gives the saved signature back unchanged', () => {
    const drawnMark: PdfSignatureMark = {
      kind: 'drawn',
      art: drawnArt([WAVE], signaturePenWidthPx('bold', SIGNATURE_FIELD.height))!,
      strokeWidth: 'bold',
    }
    const signature = saved({ signature: drawnMark, initials: typedMark('AL') })
    const draft = draftFromSignature(signature)
    expect(draft.marks.signature).toMatchObject({ method: 'draw', penWidth: 'bold' })
    expect(draft.marks.initials).toMatchObject({ method: 'type', text: 'AL', fontId: 'caveat' })
    expect(draftSignature(draft, signature)).toEqual(signature)
  })

  it('sets the color in lowercase and ignores what is no color', () => {
    const draft = draftFromSignature(saved())
    expect(setDraftColor(draft, '#AB12EF').color).toBe('#ab12ef')
    expect(setDraftColor(draft, 'red')).toBe(draft)
  })
})

describe('switching the way a mark is made', () => {
  it('keeps the other ways and saves the shown one', () => {
    let draft = renameDraft(newSignatureDraft('new-1', null), 'Ada')
    draft = addStroke(draft, 'signature', WAVE)
    const drawn = shownMark(draft.marks.signature)
    draft = setImageMark(showMethod(draft, 'signature', 'image'), 'signature', IMAGE)
    expect(draftSignature(draft)?.signature).toEqual(IMAGE)
    draft = settleTypedMarks(showMethod(draft, 'signature', 'type'), fontOf, fakeArt)
    expect(draftSignature(draft)?.signature).toMatchObject({ kind: 'typed', text: 'Ada' })
    // Back to Draw: the strokes and their mark are still there.
    draft = showMethod(draft, 'signature', 'draw')
    expect(draft.marks.signature.strokes).toEqual([WAVE])
    expect(draftSignature(draft)?.signature).toEqual(drawn)
    expect(draft.marks.signature.image).toEqual(IMAGE)
  })

  it('leaves the saved signature mark while the shown way is empty', () => {
    const signature = saved()
    const draft = showMethod(draftFromSignature(signature), 'signature', 'draw')
    expect(shownMark(draft.marks.signature)).toBeNull()
    expect(draftSignature(draft, signature)?.signature).toEqual(signature.signature)
  })

  it('saves no initials for an empty way, and gives them back when shown again', () => {
    const signature = saved({ initials: typedMark('AL') })
    const empty = showMethod(draftFromSignature(signature), 'initials', 'image')
    expect(draftSignature(empty, signature)?.initials).toBeNull()
    const again = showMethod(empty, 'initials', 'type')
    expect(draftSignature(again, signature)?.initials).toEqual(signature.initials)
  })

  it('removes the initials with all their work', () => {
    const signature = saved({ initials: typedMark('AL') })
    const draft = removeInitials(draftFromSignature(signature))
    expect(draft.marks.initials).toMatchObject({ method: 'draw', typed: null, text: null })
    expect(draftSignature(draft, signature)?.initials).toBeNull()
  })
})

describe('typed marks', () => {
  it('start as the name, and as its initials for the initials', () => {
    const draft = newSignatureDraft('new-1', 'Ada Lovelace')
    expect(typeText(draft, 'signature')).toBe('Ada Lovelace')
    expect(typeText(draft, 'initials')).toBe('AL')
  })

  it('follow a new name while their text is still the old one', () => {
    let draft = draftFromSignature(saved({ initials: typedMark('AL') }))
    draft = renameDraft(draft, 'Grace Hopper')
    expect(typeText(draft, 'signature')).toBe('Grace Hopper')
    expect(typeText(draft, 'initials')).toBe('GH')
    // The outlines are the old ones until the settle step makes them again.
    expect(shownMark(draft.marks.signature)).toMatchObject({ text: 'Ada Lovelace' })
    draft = settleTypedMarks(draft, fontOf, fakeArt)
    expect(shownMark(draft.marks.signature)).toEqual(typedMark('Grace Hopper'))
    expect(shownMark(draft.marks.initials)).toEqual(typedMark('GH'))
    expect(settleTypedMarks(draft, fontOf, fakeArt)).toBe(draft)
  })

  it('keep text the user changed', () => {
    let draft = draftFromSignature(saved({ initials: typedMark('A.L.') }))
    draft = setTypeText(draft, 'signature', 'A. Lovelace')
    draft = renameDraft(draft, 'Grace Hopper')
    expect(typeText(draft, 'signature')).toBe('A. Lovelace')
    expect(typeText(draft, 'initials')).toBe('A.L.')
  })

  it('follow again once the text is typed back to the name', () => {
    let draft = setTypeText(draftFromSignature(saved()), 'signature', 'Ada')
    draft = setTypeText(draft, 'signature', 'Ada  Lovelace ')
    expect(typeText(renameDraft(draft, 'Grace'), 'signature')).toBe('Grace')
  })

  it('wait for their font, and are made again for another font', () => {
    let draft = showMethod(
      renameDraft(newSignatureDraft('new-1', null), 'Ada'),
      'signature',
      'type',
    )
    expect(needsSignatureFonts(draft, 'signature')).toBe(true)
    expect(settleTypedMarks(draft, () => null, fakeArt)).toBe(draft)
    draft = settleTypedMarks(draft, fontOf, fakeArt)
    expect(shownMark(draft.marks.signature)).toMatchObject({
      text: 'Ada',
      fontId: 'dancing-script',
    })
    draft = settleTypedMarks(setTypeFont(draft, 'signature', 'caveat'), fontOf, fakeArt)
    expect(shownMark(draft.marks.signature)).toMatchObject({ text: 'Ada', fontId: 'caveat' })
  })

  it('are none for blank text or text without ink', () => {
    let draft = settleTypedMarks(draftFromSignature(saved()), fontOf, fakeArt)
    draft = settleTypedMarks(setTypeText(draft, 'signature', '   '), () => null, fakeArt)
    expect(shownMark(draft.marks.signature)).toBeNull()
    draft = settleTypedMarks(setTypeText(draft, 'signature', '??'), fontOf, () => null)
    expect(shownMark(draft.marks.signature)).toBeNull()
    expect(settleTypedMarks(draft, fontOf, () => null)).toBe(draft)
  })

  it('ask for the fonts only when a Type tab is shown or a shown typed mark is stale', () => {
    const drawn = newSignatureDraft('new-1', 'Ada')
    expect(needsSignatureFonts(drawn, 'signature')).toBe(false)
    // Typed initials that are current, while the drawn signature is on show: nothing to load.
    const mixed = draftFromSignature(
      saved({
        signature: {
          kind: 'drawn',
          art: drawnArt([WAVE], 4)!,
          strokeWidth: 'medium',
        },
        initials: typedMark('AL'),
      }),
    )
    expect(needsSignatureFonts(mixed, 'signature')).toBe(false)
    expect(needsSignatureFonts(mixed, 'initials')).toBe(true)
    expect(needsSignatureFonts(renameDraft(mixed, 'Grace Hopper'), 'signature')).toBe(true)
  })
})

describe('drawn marks', () => {
  it('are made from the strokes at the pen of the Width', () => {
    let draft = addStroke(newSignatureDraft('new-1', 'Ada'), 'signature', WAVE)
    draft = addStroke(draft, 'signature', BAR)
    const mark = shownMark(draft.marks.signature)
    expect(mark).toEqual({
      kind: 'drawn',
      strokeWidth: 'medium',
      art: drawnArt([WAVE, BAR], signaturePenWidthPx('medium', SIGNATURE_FIELD.height)),
    })
    const bold = shownMark(setPenWidth(draft, 'signature', 'bold').marks.signature)
    expect(bold).toMatchObject({ kind: 'drawn', strokeWidth: 'bold' })
    expect(penOf(bold)).toBeGreaterThan(penOf(mark))
  })

  it('lose the last stroke by Undo stroke and all by Clear', () => {
    let draft = addStroke(newSignatureDraft('new-1', 'Ada'), 'signature', WAVE)
    draft = addStroke(draft, 'signature', BAR)
    draft = undoStroke(draft, 'signature')
    expect(draft.marks.signature.strokes).toEqual([WAVE])
    expect(shownMark(draft.marks.signature)).not.toBeNull()
    expect(shownMark(undoStroke(draft, 'signature').marks.signature)).toBeNull()
    const cleared = clearStrokes(addStroke(draft, 'signature', BAR), 'signature')
    expect(cleared.marks.signature.strokes).toEqual([])
    expect(shownMark(cleared.marks.signature)).toBeNull()
    expect(undoStroke(cleared, 'signature')).toBe(cleared)
  })

  it('come back from saved art as strokes that make the same art', () => {
    const pen = signaturePenWidthPx('medium', SIGNATURE_FIELD.height)
    const dot = stroke([400, 90])
    const art = drawnArt([WAVE, BAR, dot], pen)!
    const strokes = artFieldStrokes(art, 'medium')
    expect(strokes).toHaveLength(3)
    // The dot is one point again.
    expect(strokes[2]).toHaveLength(1)
    for (const each of strokes)
      for (const p of each) {
        expect(p.x).toBeGreaterThanOrEqual(0)
        expect(p.x).toBeLessThanOrEqual(SIGNATURE_FIELD.width)
        expect(p.y).toBeGreaterThanOrEqual(0)
        expect(p.y).toBeLessThanOrEqual(SIGNATURE_FIELD.height)
      }
    const again = drawnArt(strokes, pen)!
    expect(again.width).toBeCloseTo(art.width, 0)
    expect(again.strokeWidth).toBeCloseTo(art.strokeWidth, 1)
    // The sharp corners of the saved wave are still corners: the top of the art is still reached.
    const top = (paths: number[][]) =>
      Math.max(...paths.flatMap((path) => path.filter((_, i) => i % 2 === 1)))
    expect(top(again.paths)).toBeCloseTo(top(art.paths), 0)
  })

  it('open a saved drawn mark with its strokes, so Undo stroke works on it', () => {
    const pen = signaturePenWidthPx('fine', SIGNATURE_FIELD.height)
    const signature = saved({
      signature: { kind: 'drawn', art: drawnArt([WAVE, BAR], pen)!, strokeWidth: 'fine' },
    })
    const draft = draftFromSignature(signature)
    expect(draft.marks.signature.strokes).toHaveLength(2)
    const undone = undoStroke(draft, 'signature')
    expect(undone.marks.signature.strokes).toHaveLength(1)
    expect(draftSignature(undone, signature)?.signature).toMatchObject({
      kind: 'drawn',
      strokeWidth: 'fine',
    })
  })

  it('draw strokes as an SVG path, a tap as a dot', () => {
    expect(strokesSvgPath([stroke([1, 2], [3.456, 4])])).toBe('M1 2L3.46 4')
    expect(strokesSvgPath([stroke([5, 6])])).toBe('M5 6L5 6')
    expect(strokesSvgPath([[], stroke([1, 1], [2, 2]), stroke([9, 9])])).toBe('M1 1L2 2M9 9L9 9')
  })
})

describe('the Threshold slider', () => {
  it('is turned, so moving right removes more', () => {
    expect(sliderThreshold(SIGNATURE_IMAGE_THRESHOLD_MIN)).toBe(SIGNATURE_IMAGE_THRESHOLD_MAX)
    expect(sliderThreshold(SIGNATURE_IMAGE_THRESHOLD_MAX)).toBe(SIGNATURE_IMAGE_THRESHOLD_MIN)
    // A higher slider value is a lower cleanup threshold, which removes more.
    expect(sliderThreshold(80)).toBeLessThan(sliderThreshold(20))
  })

  it('maps back by the same sum and stays in range', () => {
    const slider = sliderThreshold(SIGNATURE_IMAGE_DEFAULT_THRESHOLD)
    expect(sliderThreshold(slider)).toBe(SIGNATURE_IMAGE_DEFAULT_THRESHOLD)
    expect(sliderThreshold(-20)).toBe(SIGNATURE_IMAGE_THRESHOLD_MAX)
    expect(sliderThreshold(500)).toBe(SIGNATURE_IMAGE_THRESHOLD_MIN)
  })
})

describe('the import question', () => {
  const book = {
    ...emptySignatureBook(),
    signatures: [saved(), saved({ id: 'sig-2', name: 'Grace Hopper' })],
  }

  it('lists the saved signatures the file would replace', () => {
    const imported = [
      saved({ color: '#000000' }),
      saved({ id: 'sig-2', name: 'Grace Hopper' }),
      saved({ id: 'sig-3', name: 'Mary Jackson' }),
    ]
    const conflicts = importConflicts(book, imported)
    const question = importReplaceQuestion(conflicts)
    expect(question.title).toBe('Replace Ada Lovelace?')
    expect(question.description).toContain('Ada Lovelace')
    expect(question.description).not.toContain('Grace Hopper')
    expect(question.replaceIds).toEqual(['sig-1'])
    expect(question.alternateText).toBe('Keep the saved one')
  })

  it('names how many when there are several', () => {
    const question = importReplaceQuestion([
      saved({ color: '#000000' }),
      saved({ id: 'sig-2', name: 'Grace H.' }),
    ])
    expect(question.title).toBe('Replace 2 signatures?')
    expect(question.description).toContain('Ada Lovelace, Grace H.')
    expect(question.replaceIds).toEqual(['sig-1', 'sig-2'])
  })

  it('sums up what an import did', () => {
    expect(importSummary(2, 0, 0)).toBe('Added 2 signatures.')
    expect(importSummary(1, 1, 0)).toBe('Added 1 signature, replaced 1 signature.')
    expect(importSummary(0, 0, 2)).toBe('Kept 2 signatures as saved.')
    expect(importSummary(0, 0, 0)).toBe('The file holds nothing new.')
  })
})

describe('the sidebar rows (type-dialogs-sidebar.md, TD5)', () => {
  const book = {
    ...emptySignatureBook(),
    signatures: [
      saved({ id: 'a', name: 'Ann Lee' }),
      saved({ id: 'b', name: 'Bo Kim', initials: typedMark('BK') }),
    ],
  }

  it('lists the saved signatures, marks initials, and the new one last until it is saved', () => {
    expect(signatureSidebarRows(book, null)).toEqual([
      { id: 'a', name: 'Ann Lee', initials: false, unsaved: false },
      { id: 'b', name: 'Bo Kim', initials: true, unsaved: false },
    ])
    expect(signatureSidebarRows(book, 'n').at(-1)).toEqual({
      id: 'n',
      name: 'New signature',
      initials: false,
      unsaved: true,
    })
    // Once saved, the new signature is an ordinary row, listed once.
    expect(signatureSidebarRows(book, 'b')).toHaveLength(2)
  })

  it('shows the checked row, else the first, else none', () => {
    const rows = signatureSidebarRows(book, null)
    expect(shownSignatureRow(rows, 'b')?.id).toBe('b')
    expect(shownSignatureRow(rows, 'gone')?.id).toBe('a')
    expect(shownSignatureRow(rows, null)).toBeNull()
    expect(shownSignatureRow([], 'a')).toBeNull()
  })

  it('checks the next row after a delete, else the one before, else none', () => {
    const rows = signatureSidebarRows(book, null)
    expect(signatureAfterDelete(rows, 'a')).toBe('b')
    expect(signatureAfterDelete(rows, 'b')).toBe('a')
    expect(signatureAfterDelete(rows.slice(0, 1), 'a')).toBeNull()
  })
})
