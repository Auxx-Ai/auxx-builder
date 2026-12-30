import { describe, expect, it } from 'vitest'
import {
  createProjectDocument,
  projectDocumentErrors,
  type ProjectDocument,
} from '../../persistence/project-document'
import { applyVolumeSplit } from './apply'
import { isDrawingSheetNumber, recognizeIssue, revisionBaseName, splitFamilies } from './reissue'

/* Re-issued volumes. */

const split = (): ProjectDocument => {
  const project = createProjectDocument({
    name: 'Tower',
    documentId: 'project-1',
    members: [
      { documentId: 'vol-1', fileName: 'Vol 1.pdf' },
      { documentId: 'vol-2', fileName: 'Vol 2.pdf', folderId: 'f1', phase: 'CD50' },
    ],
  })
  const done = applyVolumeSplit({ ...project, folders: [{ id: 'f1', name: 'MEP' }] }, 'vol-2', [
    {
      documentId: 'm',
      fileName: 'Vol 2 – Mechanical.pdf',
      discipline: 'mechanical',
      sourceIndexes: [0, 1],
    },
    {
      documentId: 'e',
      fileName: 'Vol 2 – Electrical.pdf',
      discipline: 'electrical',
      sourceIndexes: [2, 3],
    },
    {
      documentId: 'p',
      fileName: 'Vol 2 – Plumbing.pdf',
      discipline: 'plumbing',
      sourceIndexes: [4],
    },
  ])
  if (typeof done === 'string') throw new Error(done)
  return done
}

const SHEETS: Record<string, string[]> = {
  m: ['M-101', 'M-102'],
  e: ['E-101', 'E-102'],
  p: ['P-101'],
}
const sheetsOf = (id: string) => SHEETS[id]

const withDropped = (project: ProjectDocument, fileName: string): ProjectDocument => ({
  ...project,
  members: [...project.members, { documentId: 'new', fileName }],
})

describe('revision names', () => {
  it('takes a revision suffix off', () => {
    for (const name of [
      'Vol 2 Rev B.pdf',
      'Vol 2 rev. 3.pdf',
      'Vol 2_rev3.pdf',
      'Vol 2 - R2.pdf',
      'Vol 2 (Rev C).pdf',
      'Vol 2 Addendum 1.pdf',
      'Vol 2 Revision 2.pdf',
    ])
      expect(revisionBaseName(name)).toEqual({ base: 'vol 2', revised: true })
    expect(revisionBaseName('Vol 2.pdf')).toEqual({ base: 'vol 2', revised: false })
    // Not a revision: a word that starts like one, or letters stuck to the name.
    expect(revisionBaseName('Design Review.pdf').revised).toBe(false)
    expect(revisionBaseName('Floor2.pdf').revised).toBe(false)
  })
})

describe('recognising a re-issue', () => {
  it('finds the split family and its files', () => {
    expect(splitFamilies(split())).toEqual([{ sourceIds: ['vol-2'], memberIds: ['m', 'e', 'p'] }])
  })

  it('by most of its sheet numbers', () => {
    const project = withDropped(split(), 'Issued for construction.pdf')
    const candidate = {
      documentId: 'new',
      fileName: 'Issued for construction.pdf',
      sheetNumbers: ['M-101', 'm-102 ', 'E-101', 'FA-101', null],
    }
    // 3 of 4 sheets known, covering 3 of the volume's 5 sheets (under 0.7): a partial issue.
    expect(recognizeIssue(project, candidate, sheetsOf)).toEqual({
      kind: 'partial',
      by: 'sheets',
      memberIds: ['m', 'e'],
      sheets: 4,
      matched: 3,
    })
    // Most of the volume's sheets: a full re-issue of it, over all its split files.
    const most = { ...candidate, sheetNumbers: ['M-101', 'M-102', 'E-101', 'E-102'] }
    expect(recognizeIssue(project, most, sheetsOf)).toEqual({
      kind: 'full',
      by: 'sheets',
      sourceId: 'vol-2',
      memberIds: ['m', 'e', 'p'],
      sheets: 4,
      matched: 4,
    })
    // Under the share (2 of 4): not a re-issue, the name does not match either.
    const few = { ...candidate, sheetNumbers: ['M-101', 'E-101', 'A-1', 'A-2'] }
    expect(recognizeIssue(project, few, sheetsOf)).toBeNull()
  })

  it('by its file name with a revision suffix', () => {
    const project = withDropped(split(), 'Vol 2 Rev B.pdf')
    const candidate = { documentId: 'new', fileName: 'Vol 2 Rev B.pdf', sheetNumbers: [null] }
    expect(recognizeIssue(project, candidate, sheetsOf)).toMatchObject({
      kind: 'full',
      by: 'name',
      sourceId: 'vol-2',
    })
    // The same name again is not a re-issue; nor is a project without a split.
    expect(recognizeIssue(project, { ...candidate, fileName: 'Vol 2.pdf' }, sheetsOf)).toBeNull()
    expect(
      recognizeIssue(
        createProjectDocument({ name: 'P', documentId: 'p1', members: [] }),
        candidate,
        sheetsOf,
      ),
    ).toBeNull()
  })
})

/* Issues and bulletins. */

/** A project of ordinary PDFs: architectural, structural, and Vol 2 split. */
const ordinary = (): ProjectDocument => {
  const project = split()
  return {
    ...project,
    members: [
      { documentId: 'arch', fileName: 'Architectural.pdf', discipline: 'architectural' },
      { documentId: 'struct', fileName: 'Structural drawings.pdf', discipline: 'structural' },
      ...project.members,
    ],
  }
}
const ORDINARY: Record<string, string[]> = {
  ...SHEETS,
  arch: ['A-101', 'A-102', 'A-201'],
  struct: ['S-101', 'S-102', 'S-103', 'S-104'],
}
const ordinarySheets = (id: string) => ORDINARY[id]
const dropped = (sheetNumbers: (string | null)[], fileName = 'Bulletin 3.pdf') => ({
  documentId: 'new',
  fileName,
  sheetNumbers,
})

describe('recognising an issue across the project', () => {
  it('finds revised sheets of a member that is not split', () => {
    const project = withDropped(ordinary(), 'revised structural drawings (issue).pdf')
    const match = recognizeIssue(
      project,
      dropped(['S-102', 'S-103', null], 'revised structural drawings (issue).pdf'),
      ordinarySheets,
    )
    expect(match).toEqual({
      kind: 'partial',
      by: 'sheets',
      memberIds: ['struct'],
      sheets: 2,
      matched: 2,
    })
  })

  it('takes a 1-sheet bulletin', () => {
    expect(recognizeIssue(ordinary(), dropped(['S-104']), ordinarySheets)).toMatchObject({
      kind: 'partial',
      memberIds: ['struct'],
      matched: 1,
    })
    // A PDF without one numbered drawing sheet is no issue, nor is a sketch set alone.
    expect(recognizeIssue(ordinary(), dropped([null, 'Narrative']), ordinarySheets)).toBeNull()
    expect(recognizeIssue(ordinary(), dropped(['SK-1', 'SK-2']), ordinarySheets)).toBeNull()
  })

  it('spans several members and volumes', () => {
    const match = recognizeIssue(
      ordinary(),
      dropped(['A-201', 'S-101', 'E-102', 'SK-4', null]),
      ordinarySheets,
    )
    expect(match).toEqual({
      kind: 'partial',
      by: 'sheets',
      memberIds: ['arch', 'struct', 'e'],
      sheets: 3,
      matched: 3,
    })
  })

  it('is a full re-issue of a member it covers', () => {
    expect(
      recognizeIssue(ordinary(), dropped(['S-101', 'S-102', 'S-103', 'S-105']), ordinarySheets),
    ).toMatchObject({ kind: 'full', memberId: 'struct', memberIds: ['struct'], matched: 3 })
  })

  it('leaves out hidden members and the issue itself', () => {
    // An issue kept from before: a hidden `issue` member.
    const project = ordinary()
    const done: ProjectDocument = {
      ...project,
      members: [
        ...project.members,
        { documentId: 'new', fileName: 'Bulletin 3.pdf', role: 'issue' },
      ],
    }
    // The issue member is hidden: not checked again, and its sheets are no drawings of the project.
    expect(recognizeIssue(done, dropped(['S-102']), ordinarySheets)).toBeNull()
    const sheetsWithIssue = (id: string) => (id === 'new' ? ['X-900'] : ordinarySheets(id))
    expect(
      recognizeIssue(done, { ...dropped(['X-900']), documentId: 'other' }, sheetsWithIssue),
    ).toBeNull()
  })

  it('reads drawing sheet numbers', () => {
    expect(isDrawingSheetNumber('S-102')).toBe(true)
    expect(isDrawingSheetNumber('A101')).toBe(true)
    expect(isDrawingSheetNumber('SK-3')).toBe(false)
    expect(isDrawingSheetNumber('Narrative')).toBe(false)
    expect(isDrawingSheetNumber(null)).toBe(false)
  })
})

describe('families by supersededBy (VS19)', () => {
  it('follows chains over several re-issues', () => {
    const project = split()
    const chained: ProjectDocument = {
      ...project,
      members: [
        { documentId: 'c', fileName: 'Package C.pdf', role: 'source' },
        { documentId: 'b', fileName: 'Package B.pdf', role: 'source', supersededBy: 'c' },
        ...project.members.map((member) =>
          member.documentId === 'vol-2' ? { ...member, supersededBy: 'b' } : member,
        ),
      ],
    }
    expect(projectDocumentErrors(chained)).toEqual([])
    expect(splitFamilies(chained)).toEqual([
      { sourceIds: ['c', 'b', 'vol-2'], memberIds: ['m', 'e', 'p'] },
    ])
  })
})
