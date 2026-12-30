import { describe, expect, it } from 'vitest'
import {
  ownLabel,
  planSlipSheet,
  type SlipSheetFile,
  type SlipSheetMember,
  slipSheetMemberPlans,
  slipSheetNewFiles,
  slipSheetPlanErrors,
  slipSheetUntouchedMembers,
  withRowAction,
} from './slip-sheet-plan'
import { volumeKeyOf } from '../volume-split/detect'
import { applySlipSheet, pickSlipSheetFiles } from './slip-sheet-run'

const member = (documentId: string, labels: string[]): SlipSheetMember => ({
  documentId,
  name: documentId,
  pages: labels.map((label, i) => ({ id: `${documentId}-p${i + 1}`, label })),
})

const file = (fileId: string, labels: (string | null)[]): SlipSheetFile => ({
  fileId,
  fileName: `${fileId}.pdf`,
  pages: labels.map((label) => ({ label })),
})

const arch = member('arch', ['A-101', 'A-102', 'A-103'])
const struct = member('struct', ['S-101', 'S-102'])

describe('slip sheet planning', () => {
  it('reads a page number as no label of its own', () => {
    expect(ownLabel('A-101', 0)).toBe('A-101')
    expect(ownLabel('1', 0)).toBeNull()
    expect(ownLabel(' ', 3)).toBeNull()
    expect(ownLabel(null, 3)).toBeNull()
    expect(ownLabel('3', 0)).toBe('3')
  })

  it('matches by label across the set, case and spaces aside', () => {
    const rows = planSlipSheet([arch, struct], [file('rev', [' a-102', 'S-101'])])
    expect(rows.map((row) => [row.label, row.by, row.action])).toEqual([
      ['a-102', 'label', { kind: 'replace', documentId: 'arch', pageId: 'arch-p2' }],
      ['S-101', 'label', { kind: 'replace', documentId: 'struct', pageId: 'struct-p1' }],
    ])
  })

  it('matches pages without labels by order within the home member', () => {
    // No labeled page: the member with as many sheets as the file has pages.
    const rows = planSlipSheet([arch, struct], [file('rev', [null, '2'])])
    expect(rows.map((row) => [row.label, row.by, row.action])).toEqual([
      ['1', 'order', { kind: 'replace', documentId: 'struct', pageId: 'struct-p1' }],
      ['2', 'order', { kind: 'replace', documentId: 'struct', pageId: 'struct-p2' }],
    ])
    // A labeled match makes the home member; the rest take its free sheets in order.
    const mixed = planSlipSheet([arch, struct], [file('rev', ['A-102', null, null])])
    expect(mixed.map((row) => row.action)).toEqual([
      { kind: 'replace', documentId: 'arch', pageId: 'arch-p2' },
      { kind: 'replace', documentId: 'arch', pageId: 'arch-p1' },
      { kind: 'replace', documentId: 'arch', pageId: 'arch-p3' },
    ])
  })

  it('adds unmatched pages as new sheets beside their neighbors', () => {
    const rows = planSlipSheet([arch, struct], [file('rev', ['A-101', 'A-101A', 'A-999'])])
    expect(rows.map((row) => [row.by, row.action])).toEqual([
      ['label', { kind: 'replace', documentId: 'arch', pageId: 'arch-p1' }],
      [null, { kind: 'add', documentId: 'arch', afterPageId: 'arch-p1' }],
      [null, { kind: 'add', documentId: 'arch', afterPageId: 'arch-p1' }],
    ])
    // Past the home member's last sheet, pages without labels are added at its end.
    const longer = planSlipSheet([struct], [file('rev', [null, null, null])])
    expect(longer[2].action).toEqual({
      kind: 'add',
      documentId: 'struct',
      afterPageId: 'struct-p2',
    })
  })

  it('does not match a sheet twice, and two files share the set', () => {
    const rows = planSlipSheet(
      [arch, struct],
      [file('one', ['A-101', 'A-101']), file('two', ['S-102'])],
    )
    expect(rows.map((row) => row.action.kind)).toEqual(['replace', 'add', 'replace'])
    expect(rows[2]).toMatchObject({ fileId: 'two', pageIndex: 0 })
  })

  it('lets the user change, skip and add, and checks the plan', () => {
    const files = [file('rev', ['A-101', 'A-102'])]
    let rows = planSlipSheet([arch], files)
    expect(slipSheetPlanErrors(rows, [arch])).toEqual([])
    // Change: both pages on A-101.
    rows = withRowAction(rows, 1, { kind: 'replace', documentId: 'arch', pageId: 'arch-p1' })
    expect(slipSheetPlanErrors(rows, [arch])).toEqual([
      'Sheet A-101 is replaced by more than one page.',
    ])
    rows = withRowAction(rows, 1, { kind: 'add', documentId: 'arch', afterPageId: null })
    expect(rows[1].action).toEqual({ kind: 'add', documentId: 'arch', afterPageId: 'arch-p1' })
    rows = withRowAction(rows, 0, { kind: 'skip' })
    rows = withRowAction(rows, 1, { kind: 'skip' })
    expect(slipSheetPlanErrors(rows, [arch])).toEqual(['Every page is skipped.'])
    expect(
      slipSheetPlanErrors(
        [{ ...rows[0], action: { kind: 'replace', documentId: 'arch', pageId: 'gone' } }],
        [arch],
      ),
    ).toEqual(['Page A-101 replaces a sheet that is no longer there.'])
  })

  it('splits the plan per member in set order', () => {
    const files = [file('rev', ['S-101', 'A-101', 'A-150'])]
    const rows = planSlipSheet([arch, struct], files)
    expect(slipSheetMemberPlans(rows, [arch, struct], files)).toEqual([
      {
        documentId: 'arch',
        replacements: [{ fileId: 'rev', pageIndex: 1, oldPageId: 'arch-p1' }],
        additions: [{ fileId: 'rev', pageIndex: 2, afterPageId: 'arch-p1', label: 'A-150' }],
      },
      {
        documentId: 'struct',
        replacements: [{ fileId: 'rev', pageIndex: 0, oldPageId: 'struct-p1' }],
        additions: [],
      },
    ])
  })
})

describe('slip sheets into split files (VS-4)', () => {
  const mech = { ...member('mech', ['M-101', 'M-102']), group: 'mechanical' }
  const elec = { ...member('elec', ['E-101', 'E-102']), group: 'electrical' }
  const plumb = { ...member('plumb', ['P-101']), group: 'plumbing' }
  const split = [mech, elec, plumb]
  const reissue = file('vol2b', ['M-101', 'E-101', 'E-103', 'M-102', 'M-105', 'FA-101', 'FA-102'])
  const rows = planSlipSheet(split, [reissue], { groupOf: volumeKeyOf })

  it("sends a sheet matching no sheet to its group's file, not to one home file", () => {
    expect(rows.map((row) => [row.label, row.action])).toEqual([
      ['M-101', { kind: 'replace', documentId: 'mech', pageId: 'mech-p1' }],
      ['E-101', { kind: 'replace', documentId: 'elec', pageId: 'elec-p1' }],
      ['E-103', { kind: 'add', documentId: 'elec', afterPageId: 'elec-p1' }],
      ['M-102', { kind: 'replace', documentId: 'mech', pageId: 'mech-p2' }],
      ['M-105', { kind: 'add', documentId: 'mech', afterPageId: 'mech-p2' }],
      ['FA-101', { kind: 'new-file', group: 'fire alarm' }],
      ['FA-102', { kind: 'new-file', group: 'fire alarm' }],
    ])
    // Without groups (a set that is not split), the same file has one home member.
    const plain = planSlipSheet(split, [reissue])
    expect(plain[2].action).toEqual({ kind: 'add', documentId: 'mech', afterPageId: 'mech-p1' })
  })

  it('makes a group without a file a new file, and lists the files not in the re-issue', () => {
    expect(slipSheetNewFiles(rows, [reissue])).toEqual([
      {
        group: 'fire alarm',
        pages: [
          { fileId: 'vol2b', pageIndex: 5, label: 'FA-101' },
          { fileId: 'vol2b', pageIndex: 6, label: 'FA-102' },
        ],
      },
    ])
    expect(slipSheetUntouchedMembers(rows, split).map((item) => item.documentId)).toEqual(['plumb'])
    // New-file rows are not a member's plan and are no error.
    expect(slipSheetPlanErrors(rows, split)).toEqual([])
    expect(
      slipSheetMemberPlans(rows, split, [reissue]).map((plan) => [
        plan.documentId,
        plan.replacements.length,
        plan.additions.length,
      ]),
    ).toEqual([
      ['mech', 2, 1],
      ['elec', 1, 1],
    ])
  })
})

describe('slip sheets of an issue (VS17, `VS-7`)', () => {
  const isDrawing = (label: string) => {
    const key = volumeKeyOf(label)
    return key !== null && key !== 'sketch'
  }
  const structural = {
    ...member('struct', ['S-101', 'S-102', 'S-103', 'S-104']),
    group: 'structural',
  }
  const architectural = { ...arch, group: 'architectural' }

  it('skips pages that are no drawing, kept in the issue', () => {
    const rows = planSlipSheet(
      [structural],
      [file('bulletin', ['S-102', 'S-103', null, 'SK-1', 'Narrative'])],
      { groupOf: volumeKeyOf, isDrawing, newFiles: false },
    )
    expect(rows.map((row) => [row.label, row.action.kind, row.note ?? null])).toEqual([
      ['S-102', 'replace', null],
      ['S-103', 'replace', null],
      ['3', 'skip', 'Kept in the issue'],
      ['SK-1', 'skip', 'Kept in the issue'],
      ['Narrative', 'skip', 'Kept in the issue'],
    ])
    // Without `isDrawing` (Set › Slip sheet…), a page without a label still matches by order.
    const manual = planSlipSheet([structural], [file('bulletin', ['S-102', null])])
    expect(manual[1]).toMatchObject({ by: 'order', action: { kind: 'replace' } })
  })

  it('adds a new sheet to the member of its group, else the member with most matches', () => {
    const rows = planSlipSheet(
      [architectural, structural],
      [file('bulletin', ['S-102', 'S-105', 'A-104', 'M-101'])],
      { groupOf: volumeKeyOf, isDrawing, newFiles: false },
    )
    expect(rows.map((row) => row.action)).toEqual([
      { kind: 'replace', documentId: 'struct', pageId: 'struct-p2' },
      { kind: 'add', documentId: 'struct', afterPageId: 'struct-p2' },
      { kind: 'add', documentId: 'arch', afterPageId: null },
      // No mechanical member and no split volume: the home member (most matches), no new file.
      { kind: 'add', documentId: 'struct', afterPageId: 'struct-p2' },
    ])
  })
})

describe('slip-sheet-run', () => {
  const plan = (documentId: string) => ({
    documentId,
    replacements: [{ fileId: 'file-1', pageIndex: 0, oldPageId: `${documentId}-p1` }],
    additions: [],
  })

  describe('slip sheet run', () => {
    it('applies member by member and stops at the first refusal, naming the PDF', async () => {
      const applied: string[] = []
      const session = {
        readPageLabels: async () => [],
        get: (id: string) => ({ document: { name: id.toUpperCase() } }),
        slipSheet: async (id: string) => {
          applied.push(id)
          return id === 'b'
            ? {
                status: 'rejected' as const,
                errors: ['A page to replace is no longer in the PDF.'],
              }
            : { status: 'committed' as const, document: {} as never }
        },
      }
      const input = {
        plans: [plan('a'), plan('b'), plan('c')],
        files: new Map(),
        carryMarkups: true,
      }
      expect(await applySlipSheet(session, input)).toBe(
        'B: A page to replace is no longer in the PDF.',
      )
      expect(applied).toEqual(['a', 'b'])
      expect(await applySlipSheet(session, { ...input, plans: [plan('a')] })).toBeNull()
    })

    it('reads picked files as plan files, and says which one is not a PDF', async () => {
      const file = (name: string) => new File([new Uint8Array([1, 2])], name)
      const files = { pickFiles: async () => [file('A.pdf'), file('B.pdf')] }
      const picked = await pickSlipSheetFiles(
        { readPageLabels: async () => ['A-101', null] },
        files,
      )
      expect(picked).toEqual([
        {
          file: {
            fileId: 'file-1',
            fileName: 'A.pdf',
            pages: [{ label: 'A-101' }, { label: null }],
          },
          bytes: new Uint8Array([1, 2]),
        },
        {
          file: {
            fileId: 'file-2',
            fileName: 'B.pdf',
            pages: [{ label: 'A-101' }, { label: null }],
          },
          bytes: new Uint8Array([1, 2]),
        },
      ])
      const refused = await pickSlipSheetFiles(
        {
          readPageLabels: async () => {
            throw new Error('no')
          },
        },
        files,
      )
      expect(refused).toBe('A.pdf could not be read as a PDF.')
      expect(
        await pickSlipSheetFiles({ readPageLabels: async () => [] }, { pickFiles: async () => [] }),
      ).toBeNull()
    })
  })
})
