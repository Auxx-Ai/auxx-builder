/**
 * The Repeat factor against a resolver stand-in: the factor of a part is the Repeat value the one
 * order gives it, 1 without one, and Levels copies multiply it, each copy at its own Repeat. The
 * scenarios through the real resolver, the Summary and the port are `repeat-scenarios.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { markupHistory, testMarkup } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import {
  type PdfField,
  type PdfFieldPart,
  type PdfFieldResolved,
  type PdfFieldValue,
  REPEAT_FIELD_ID,
} from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { fieldSplit, fieldValue } from './field-values'
import { markupMultiplier, multiplierFactor, portionsMultiplier } from './multiplier'
import {
  copiesOf,
  partCountFactor,
  repeatFactorOf,
  repeatFactorOfValue,
  repeatsAtAll,
  repeatText,
} from './repeat'

vi.mock('./field-values', () => ({
  fieldValue: vi.fn(),
  fieldSplit: vi.fn(),
  fieldCopyOf: () => undefined,
  markupAsFieldCopy: (markup: unknown) => markup,
}))

/** What the stand-in resolver answers: per field id, by the part's first zone id ('' outside). */
let answers: Record<string, Record<string, Partial<PdfFieldResolved>>> = {}

const resolved = (fieldId: string, part?: PdfFieldPart): PdfFieldResolved => {
  const byZone = answers[fieldId] ?? {}
  const zone = part?.zoneIds?.[0] ?? ''
  const answer = byZone[zone] ?? byZone[''] ?? {}
  return { fieldId, value: null, origin: null, ...answer }
}

const LEVELS: PdfField = {
  id: 'input-levels',
  name: 'Levels',
  kind: 'choice',
  order: 1,
  several: 'copies',
  choices: [
    { id: 'l2', name: 'L2' },
    { id: 'l3', name: 'L3' },
    { id: 'l4', name: 'L4' },
    { id: 'typ', name: 'Typical', brings: { [REPEAT_FIELD_ID]: 9 } },
  ],
}

const GROUP: PdfField = {
  id: 'group',
  name: 'Floor group',
  kind: 'choice',
  order: 0,
  choices: [{ id: 'typical', name: 'Typical L3–L11', brings: { [REPEAT_FIELD_ID]: 9 } }],
}

/** A document with `fields`, an area markup, and `extra` markups. */
function sample(fields: PdfField[], extra: PdfMarkup[] = []) {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.fields = fields
  const slab = {
    ...testMarkup('measure-area', {
      loops: [
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
          { x: 0, y: 100 },
        ],
      ],
    }),
    typeId: 'slab',
  } as PdfMarkup
  document.records.markups.push(slab, ...extra)
  return { document, slab }
}

/** A zone that sets `values` (F12). */
const zoneSetting = (values: Record<string, PdfFieldValue>) =>
  ({
    ...testMarkup('zone', { loops: [] }),
    zoneFields: values,
  }) as unknown as PdfMarkup

beforeEach(() => {
  answers = {}
  vi.mocked(fieldValue).mockReset()
  vi.mocked(fieldValue).mockImplementation((_document, _markup, fieldId, part) =>
    resolved(fieldId, part),
  )
  vi.mocked(fieldSplit).mockReset()
  vi.mocked(fieldSplit).mockImplementation(() => [])
})

describe('repeatText', () => {
  it('writes ×N, nothing for 1', () => {
    expect(repeatText(9)).toBe('×9')
    expect(repeatText(2.5)).toBe('×2.5')
    expect(repeatText(1 / 3)).toBe('×0.3333')
    expect(repeatText(0)).toBe('×0')
    expect(repeatText(1)).toBe('')
    expect(repeatText(Number.NaN)).toBe('')
  })
})

describe('repeatFactorOfValue', () => {
  it('reads a finite number of at least 0; anything else counts once', () => {
    expect(repeatFactorOfValue({ value: 9 })).toBe(9)
    expect(repeatFactorOfValue({ value: 0 })).toBe(0)
    expect(repeatFactorOfValue({ value: null })).toBe(1)
    expect(repeatFactorOfValue({ value: -2 })).toBe(1)
    expect(repeatFactorOfValue({ value: '9' })).toBe(1)
    expect(repeatFactorOfValue({ value: Number.POSITIVE_INFINITY })).toBe(1)
    // U5: a field that does not reach the object counts once.
    expect(repeatFactorOfValue({ value: 9, notUsed: true })).toBe(1)
  })
})

describe('repeatsAtAll', () => {
  it('is false when nothing can set Repeat, so the resolver is not asked', () => {
    // Levels without its Typical, the one value that brings Repeat.
    const plain = {
      ...LEVELS,
      choices: LEVELS.choices!.filter((choice) => !choice.brings),
    }
    const { document, slab } = sample([plain])
    expect(repeatsAtAll(document)).toBe(false)
    expect(repeatFactorOf(document, slab)).toBe(1)
    expect(fieldValue).not.toHaveBeenCalled()
  })

  it('sees a zone, a hand value, a choice that brings it, or a default', () => {
    expect(repeatsAtAll(sample([], [zoneSetting({ [REPEAT_FIELD_ID]: 9 })]).document)).toBe(true)
    expect(repeatsAtAll(sample([GROUP]).document)).toBe(true)
    const byHand = sample([])
    byHand.document.records.markups = byHand.document.records.markups.map((markup) =>
      markup.id === byHand.slab.id
        ? ({ ...markup, fields: { [REPEAT_FIELD_ID]: 3 } } as PdfMarkup)
        : markup,
    )
    expect(repeatsAtAll(byHand.document)).toBe(true)
    const byDefault = sample([])
    byDefault.document.records.measurementTypes[0].fieldDefaults = {
      [REPEAT_FIELD_ID]: { kind: 'constant', value: 2 },
    }
    expect(repeatsAtAll(byDefault.document)).toBe(true)
  })
})

describe('repeatFactorOf', () => {
  it('is the value the one order gives: a zone, what a value brings, a hand value', () => {
    // From a zone.
    const zoned = sample([], [zoneSetting({ [REPEAT_FIELD_ID]: 9 })])
    answers[REPEAT_FIELD_ID] = {
      '': { value: 9, origin: 'zone', zoneId: 'z' },
    }
    expect(repeatFactorOf(zoned.document, zoned.slab)).toBe(9)
    expect(fieldValue).toHaveBeenCalledWith(zoned.document, zoned.slab, REPEAT_FIELD_ID, undefined)
    // From what a zone's value brings ("Typical L3–L11" brings ×9).
    const brought = sample([GROUP])
    answers[REPEAT_FIELD_ID] = {
      '': {
        value: 9,
        origin: 'zone',
        broughtBy: { fieldId: 'group', choice: 'Typical L3–L11' },
      },
    }
    expect(repeatFactorOf(brought.document, brought.slab)).toBe(9)
    // By hand.
    answers[REPEAT_FIELD_ID] = { '': { value: 3, origin: 'hand' } }
    expect(repeatFactorOf(brought.document, brought.slab)).toBe(3)
    // None: once.
    answers[REPEAT_FIELD_ID] = { '': { value: null, origin: null } }
    expect(repeatFactorOf(brought.document, brought.slab)).toBe(1)
  })

  it('asks for the part it is given', () => {
    const { document, slab } = sample([GROUP])
    answers[REPEAT_FIELD_ID] = {
      a: { value: 9, origin: 'zone' },
      b: { value: 2, origin: 'zone' },
    }
    expect(repeatFactorOf(document, slab, { zoneIds: ['a'] })).toBe(9)
    expect(repeatFactorOf(document, slab, { zoneIds: ['b'] })).toBe(2)
    expect(repeatFactorOf(document, slab, { zoneIds: [] })).toBe(1)
  })
})

describe('partCountFactor: Repeat times Levels copies (F11)', () => {
  it('counts ×9 at two levels 18 (scenario 8)', () => {
    const { document, slab } = sample([GROUP, LEVELS])
    answers[REPEAT_FIELD_ID] = {
      '': {
        value: 9,
        origin: 'zone',
        broughtBy: { fieldId: 'group', choice: 'Typical L3–L11' },
      },
    }
    answers['input-levels'] = { '': { value: ['L3', 'L4'], origin: 'hand' } }
    expect(copiesOf(document, slab, 'input-levels')).toEqual(['L3', 'L4'])
    expect(partCountFactor(document, slab)).toBe(18)
    // One copy (a row per level): ×9 each, the two adding up to 18.
    expect(partCountFactor(document, slab, undefined, { 'input-levels': 'L3' })).toBe(9)
    expect(partCountFactor(document, slab, undefined, { 'input-levels': 'L4' })).toBe(9)
  })

  it('counts a copy once per value, the same name twice once, none as one copy', () => {
    const { document, slab } = sample([LEVELS])
    answers['input-levels'] = { '': { value: ['L3', 'l3 ', 'L4'], origin: 'hand' } }
    expect(partCountFactor(document, slab)).toBe(2)
    answers['input-levels'] = { '': { value: [], origin: null } }
    expect(partCountFactor(document, slab)).toBe(1)
    answers['input-levels'] = { '': { value: ['L3'], origin: 'hand', notUsed: true } }
    expect(partCountFactor(document, slab)).toBe(1)
  })

  it('keeps each copy at the Repeat its own value brings', () => {
    // "Typical" brings ×9, L2 nothing: the resolver gives the part ×9 from Typical.
    const { document, slab } = sample([LEVELS])
    answers[REPEAT_FIELD_ID] = {
      '': {
        value: 9,
        origin: 'hand',
        broughtBy: { fieldId: 'input-levels', choice: 'Typical' },
      },
    }
    answers['input-levels'] = { '': { value: ['L2', 'Typical'], origin: 'hand' } }
    expect(partCountFactor(document, slab)).toBe(10)
    expect(partCountFactor(document, slab, undefined, { 'input-levels': 'Typical' })).toBe(9)
    expect(partCountFactor(document, slab, undefined, { 'input-levels': 'L2' })).toBe(1)
  })

  it('takes a part at ×0 out, its copies too', () => {
    const { document, slab } = sample([GROUP, LEVELS])
    answers[REPEAT_FIELD_ID] = { '': { value: 0, origin: 'hand' } }
    answers['input-levels'] = { '': { value: ['L3', 'L4'], origin: 'hand' } }
    expect(partCountFactor(document, slab)).toBe(0)
  })
})

describe('the multiplier reads Repeat (M4)', () => {
  it('is null where nothing counts more than once', () => {
    const { document, slab } = sample([])
    expect(markupMultiplier(document, slab)).toBeNull()
    expect(portionsMultiplier(document, slab)).toBeNull()
  })

  it('weights a markup split by the zones that set Repeat by its parts', () => {
    const { document, slab } = sample([GROUP])
    answers[REPEAT_FIELD_ID] = {
      a: { value: 9, origin: 'zone' },
      b: { value: 1, origin: 'zone' },
    }
    vi.mocked(fieldSplit).mockImplementation(() => [
      {
        part: { zoneIds: ['a'] },
        share: 0.25,
        paper: { kind: 'area' } as never,
        values: {},
      },
      {
        part: { zoneIds: ['b'] },
        share: 0.75,
        paper: { kind: 'area' } as never,
        values: {},
      },
    ])
    const multiplier = portionsMultiplier(document, slab)!
    expect(multiplier.uniform).toBeNull()
    expect(multiplier.factors).toEqual([1, 9])
    expect(multiplier.withoutValue).toBe(false)
    // Without real quantities, by share: 0.25 × 9 + 0.75 × 1.
    expect(
      multiplierFactor({
        ...multiplier,
        pieces: multiplier.pieces.map((p) => ({ ...p, real: null })),
      }),
    ).toBeCloseTo(3)
    expect(fieldSplit).toHaveBeenCalledWith(document, slab, [REPEAT_FIELD_ID])
  })

  it('reads a portion at its own part and copy', () => {
    const { document, slab } = sample([GROUP, LEVELS])
    answers[REPEAT_FIELD_ID] = { a: { value: 9, origin: 'zone' } }
    answers['input-levels'] = { '': { value: ['L3', 'L4'], origin: 'hand' } }
    const both = portionsMultiplier(document, slab, [{ part: { zoneIds: ['a'] } }])
    expect(both?.uniform).toBe(18)
    const one = portionsMultiplier(document, slab, [
      { part: { zoneIds: ['a'] }, copies: { 'input-levels': 'L3' } },
    ])
    expect(one?.uniform).toBe(9)
  })
})
