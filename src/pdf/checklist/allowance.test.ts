/**
 * Allowance formulas on the PDF takeoff: the plan's window-system embeds example, category filters
 * on zone sets, zone parts where zones clip, untagged markups, units, inputs and refusals.
 */
import { describe, expect, it } from 'vitest'
import { CONCRETE_STARTER, type GuideEntry } from '../../guides'
import {
  allowanceResult,
  evaluateAllowance,
  fileAllowanceTakeoff,
  parseUnitText,
  sameAllowance,
} from './allowance'
import { checklistTakeoff, MM_PER_FT } from './test-fixtures'

const CON6 = CONCRETE_STARTER.entries.find((entry) => entry.id === 'CON-6')!
/** CON-6 with its inputs' default values taken out. */
const CON6_UNSET: GuideEntry = {
  ...CON6,
  inputs: CON6.inputs!.map(({ value: _value, ...input }) => input),
}
const withValues = (entry: GuideEntry, values: Record<string, number>): GuideEntry => ({
  ...entry,
  inputs: (entry.inputs ?? []).map((input) => ({ ...input, value: values[input.name] })),
})
const assumption = (formula: string, extra: Partial<GuideEntry> = {}): GuideEntry => ({
  id: 'T-1',
  kind: 'assumption',
  title: 'Test',
  summary: 'Test',
  body: '',
  allowance: { formula },
  ...extra,
})

describe('evaluateAllowance', () => {
  it('evaluates the plan’s window-system embeds formula (CON-6)', () => {
    const { document } = checklistTakeoff({ stairs: 2 })
    const entry = withValues(CON6, { embedsPerLF: 2, embedsPerStair: 4 })
    const result = evaluateAllowance(entry, undefined, [document].map(fileAllowanceTakeoff))
    // The decks' edges tagged Glazing system above grade: deck-1's top edge only (30 mm), read
    // through the group Suspended decks (RY3); the stairs: 2 × 4.
    expect(result.error).toBeUndefined()
    expect(result.quantity).toBeCloseTo((30 / MM_PER_FT) * 2 + 2 * 4, 9)
    expect(result.unit).toBe('ea')
    expect(result.untagged).toEqual([])
    expect(result.emptyGroups).toEqual([])
    const mild = result.reads.find((read) => read.group)!
    expect(mild).toMatchObject({
      measure: 'edgeLength',
      condition: 'Suspended decks',
      matched: ['12" Mild deck'],
      objects: 1,
    })
    expect(mild.value).toBeCloseTo(30 / MM_PER_FT, 9)
    expect(result.reads.at(-1)).toMatchObject({ measure: 'count', value: 2 })
  })

  it('takes the project’s input values over the guide’s', () => {
    const { document } = checklistTakeoff({ stairs: 1 })
    const entry = withValues(CON6, { embedsPerLF: 2, embedsPerStair: 4 })
    const result = evaluateAllowance(
      entry,
      { inputs: { embedsPerStair: 10 } },
      [document].map(fileAllowanceTakeoff),
    )
    expect(result.quantity).toBeCloseTo((30 / MM_PER_FT) * 2 + 10, 9)
    expect(result.inputs).toEqual([
      { name: 'embedsPerLF', value: 2, unit: 'ea/LF' },
      { name: 'embedsPerStair', value: 10, unit: 'ea' },
    ])
  })

  it('refuses while an input has no value', () => {
    const { document } = checklistTakeoff()
    const result = evaluateAllowance(CON6_UNSET, undefined, [document].map(fileAllowanceTakeoff))
    expect(result.quantity).toBeUndefined()
    expect(result.missingInputs).toEqual(['embedsPerLF', 'embedsPerStair'])
    expect(result.error).toContain('embedsPerLF has no value')
  })

  it('clips by zones: an edge across two edge types counts only its glazing part', () => {
    const { document } = checklistTakeoff({ edges: [[20, 20, 80]], levels: false })
    const result = evaluateAllowance(
      assumption('length("Slab edge", EdgeType = "Glazing system")'),
      undefined,
      [document].map(fileAllowanceTakeoff),
    )
    expect(result.quantity).toBeCloseTo(30 / MM_PER_FT, 9)
    expect(result.unit).toBe('lf')
    const other = evaluateAllowance(
      assumption('length("Slab edge", [Edge type] != "Glazing system")'),
      undefined,
      [document].map(fileAllowanceTakeoff),
    )
    expect(other.quantity).toBeCloseTo(30 / MM_PER_FT, 9)
  })

  it('reports untagged markups and leaves them out', () => {
    // edge-2 runs outside every Edge type zone (x 120 to 150).
    const { document } = checklistTakeoff({
      edges: [
        [10, 20, 40],
        [120, 20, 150],
      ],
      levels: false,
    })
    const result = evaluateAllowance(
      assumption('length("Slab edge", EdgeType = "Glazing system")'),
      undefined,
      [document].map(fileAllowanceTakeoff),
    )
    expect(result.quantity).toBeCloseTo(30 / MM_PER_FT, 9)
    expect(result.untagged).toEqual([{ documentId: document.documentId, markupId: 'edge-2' }])
  })

  it('reports a missing field (every object untagged) and a missing condition (0)', () => {
    const { document } = checklistTakeoff({ levels: false })
    const result = evaluateAllowance(
      assumption('length("Slab edge", Level != "Below grade") + count("Metal stair")'),
      undefined,
      [document].map(fileAllowanceTakeoff),
    )
    expect(result.quantity).toBe(0)
    expect(result.untagged.map((ref) => ref.markupId)).toEqual(['edge-1', 'edge-2', 'edge-3'])
    expect(result.warnings).toEqual([
      expect.stringContaining('No field “Level”'),
      // Metal stair exists but has no objects: no warning; a missing condition warns.
    ])
    const missing = evaluateAllowance(
      assumption('count("Nothing")'),
      undefined,
      [document].map(fileAllowanceTakeoff),
    )
    expect(missing.quantity).toBe(0)
    expect(missing.warnings[0]).toContain('No condition “Nothing”')
  })

  it('sums over several documents (a Set)', () => {
    const one = checklistTakeoff({ levels: false }).document
    const two = structuredClone(one)
    two.documentId = 'doc-2'
    const result = evaluateAllowance(
      assumption('length("Slab edge")'),
      undefined,
      [one, two].map(fileAllowanceTakeoff),
    )
    expect(result.quantity).toBeCloseTo((2 * 80) / MM_PER_FT, 9)
  })

  it('reads metric units when the allowance or an input names one', () => {
    const { document } = checklistTakeoff({ levels: false })
    const result = evaluateAllowance(
      assumption('length("Slab edge") * perM', {
        allowance: { formula: 'length("Slab edge") * perM', unit: 'ea' },
        inputs: [{ name: 'perM', value: 1, unit: 'ea/m' }],
      }),
      undefined,
      [document].map(fileAllowanceTakeoff),
    )
    expect(result.quantity).toBeCloseTo(0.08, 9)
    expect(result.unit).toBe('ea')
    expect(result.warnings).toEqual([])
  })

  it('warns when the result’s unit is not the allowance’s', () => {
    const { document } = checklistTakeoff({ levels: false })
    const result = evaluateAllowance(
      assumption('length("Slab edge")', {
        allowance: { formula: 'length("Slab edge")', unit: 'ea' },
      }),
      undefined,
      [document].map(fileAllowanceTakeoff),
    )
    expect(result.warnings).toEqual(['The formula gives lf, the allowance says ea.'])
  })

  it('refuses parse errors, unknown names and entries without a formula', () => {
    const { document } = checklistTakeoff()
    expect(
      evaluateAllowance(assumption('length(Slab)'), undefined, [document].map(fileAllowanceTakeoff))
        .error,
    ).toContain('condition in quotes')
    expect(
      evaluateAllowance(
        assumption('count("A") * nope'),
        undefined,
        [document].map(fileAllowanceTakeoff),
      ).error,
    ).toBe('Unknown parameter nope: not an input of this assumption.')
    const plain = { ...assumption('1'), allowance: undefined }
    expect(
      evaluateAllowance(plain, undefined, [document].map(fileAllowanceTakeoff)).error,
    ).toContain('no allowance')
  })
})

describe('allowance results', () => {
  it('saves a result and compares it with a new evaluation', () => {
    const { document } = checklistTakeoff({ stairs: 1 })
    const entry = withValues(CON6, { embedsPerLF: 2, embedsPerStair: 4 })
    const evaluation = evaluateAllowance(entry, undefined, [document].map(fileAllowanceTakeoff))
    const saved = allowanceResult(evaluation, new Date('2026-10-16T00:00:00Z'))!
    expect(saved).toMatchObject({ unit: 'ea', evaluatedAt: '2026-10-16T00:00:00.000Z' })
    expect(sameAllowance(saved, evaluation)).toBe(true)
    const more = checklistTakeoff({ stairs: 3 }).document
    expect(
      sameAllowance(saved, evaluateAllowance(entry, undefined, [more].map(fileAllowanceTakeoff))),
    ).toBe(false)
    expect(
      allowanceResult(
        evaluateAllowance(CON6_UNSET, undefined, [document].map(fileAllowanceTakeoff)),
      ),
    ).toBeNull()
  })

  it('parses unit texts of the registry', () => {
    expect(parseUnitText('ea/LF')).toEqual({ ea: 1, lf: -1 })
    expect(parseUnitText('ea')).toEqual({ ea: 1 })
    expect(parseUnitText('widgets/LF')).toBeNull()
    expect(parseUnitText('')).toBeNull()
  })
})
