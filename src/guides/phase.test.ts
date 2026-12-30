import { describe, expect, it } from 'vitest'
import { phaseOfIssueText } from './phase'

describe('the phase an issue names (RY14)', () => {
  it('maps title block issue lines and register issue names to the project’s phases', () => {
    const cases: [string, string | null][] = [
      ['ISSUE 1 10/20/26 100% DD', 'DD'],
      ['100SD', 'SD'],
      ['100% SD', 'SD'],
      ['50% CD', 'CD50'],
      ['80% CDS', 'CD80'],
      ['100CD', 'CD100'],
      ['CONSTRUCTION DOCUMENTS', 'CD100'],
      ['SCHEMATIC DESIGN', 'SD'],
      ['DESIGN DEVELOPMENT SET', 'DD'],
      ['ISSUED FOR CONSTRUCTION', 'IFC'],
      ['IFC 12/01/26', 'IFC'],
      ['ADDENDUM 2', 'Addendum'],
      ['ASI-04', null],
      ['NOT FOR CONSTRUCTION', null],
      ['PERMIT SET', null],
      ['', null],
    ]
    for (const [text, phase] of cases) expect(phaseOfIssueText(text), text).toBe(phase)
    expect(phaseOfIssueText(null)).toBeNull()
  })
})
