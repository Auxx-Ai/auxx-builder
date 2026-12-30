/** How it is measured, in words, and what a formula can read. */
import { describe, expect, it } from 'vitest'
import { isBareFormulaName } from '../formula/formula'
import {
  bareNameIsReference,
  formulaSegments,
  segmentsText,
} from '../ui/formula-field/formula-field-model'
import { docFromText, textOfDoc } from '../ui/formula-field/formula-schema'
import { FORMULA_MEASURES } from './formula-measures'
import { FORMULA_SYNTAX, type SetupDraft, setupFormulaTokens, setupSentences } from './setup-model'

const draft = (over: Partial<SetupDraft> = {}): SetupDraft => ({
  inputs: [
    { id: 'thick', name: 'Thickness', kind: 'length' },
    { id: 'wide', name: 'Wide', kind: 'length' },
    { id: 'long', name: 'Long', kind: 'length' },
  ],
  formulas: [{ id: 'f', name: 'Net', formula: '[Thickness] * 2' }],
  rules: {},
  ...over,
})

describe('how it is measured', () => {
  it('reads as sentences', () => {
    expect(setupSentences(draft({ rules: { measureTo: 'centerline' } }), 'area')).toEqual([
      'Drawn as an area.',
      'Measure to the centerline.',
    ])
    expect(setupSentences(draft({ rules: { band: 'thick' } }), 'linear')).toEqual([
      'Drawn as a line.',
      'Draw the band from: Thickness.',
    ])
    expect(
      setupSentences(draft({ rules: { countWidth: 'wide', countLength: 'long' } }), 'count'),
    ).toEqual(['Drawn as a count.', 'Draw W × L from: Wide × Long.'])
    expect(setupSentences(draft({ rules: { perimeterReads: 'inner' } }), 'perimeter')).toContain(
      'Perimeter reads the hole perimeter.',
    )
  })
})

describe('a formula on the shared field', () => {
  const tokens = setupFormulaTokens(draft(), FORMULA_MEASURES, 1)

  it('offers the inputs, the formulas before it and the measures, each name once', () => {
    const groups = setupFormulaTokens(
      draft({
        formulas: [
          { id: 'a', name: 'First', formula: '1' },
          { id: 'b', name: 'Second', formula: '[First]' },
          { id: 'c', name: 'Third', formula: '2' },
        ],
      }),
      ['Length', 'Thickness'],
      1,
    ).map((token) => [token.kind, token.group, token.name])
    expect(groups).toEqual([
      ['variable', 'Inputs', 'Thickness'],
      ['variable', 'Inputs', 'Wide'],
      ['variable', 'Inputs', 'Long'],
      ['formula', 'Formulas', 'First'],
      ['field', 'Measures', 'Length'],
    ])
  })

  it('writes a picked name in brackets, which is all this syntax reads', () => {
    expect(isBareFormulaName('Length', FORMULA_SYNTAX)).toBe(false)
  })

  it('opening and saving %j leaves the text as it was', () => {
    for (const text of [
      '[Area] * [Depth]',
      '[Length] * [Width] * max(0, [Height] - [Deduct])',
      '[Count] * max(0, [Section perimeter] - [Attached length]) * max(0, [Height] - [Deduct])',
      'ceil([Count] * (1 + [Waste] / 100) - 0.000000001)',
      '[ Area ]*[depth]',
      '[Thickness]  *  2 ',
      ' [Net]',
      '[Nothing] * 2',
      '[Area] +',
      '[Area',
      'Area * 2',
      '12" + [Length]',
      'if([Area] > 1, 2, 3)',
      '"text" + [Area]',
      'a\nb [Length]',
      '\t[Length]\t',
      '',
    ]) {
      const isReference = bareNameIsReference(tokens)
      expect(textOfDoc(docFromText(text, FORMULA_SYNTAX, isReference))).toBe(text)
      expect(segmentsText(formulaSegments(text, FORMULA_SYNTAX, isReference))).toBe(text)
    }
  })
})
