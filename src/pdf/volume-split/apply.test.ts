import { describe, expect, it } from 'vitest'
import {
  createProjectDocument,
  pdfMembers,
  projectDocumentErrors,
  type ProjectDocument,
} from '../../persistence/project-document'
import { setMemberGroups } from '../../persistence/set-edits'
import {
  applyVolumeSplit,
  groupDisciplines,
  splitFromText,
  splitMembersOf,
  undoVolumeSplit,
  type VolumeSplitFile,
  volumeSplitLabel,
} from './apply'

/* The project edit of a volume split and its inverse. */

const project = (): ProjectDocument => {
  const set = createProjectDocument({
    name: 'Tower',
    documentId: 'project-1',
    members: [
      { documentId: 'vol-1', fileName: 'Vol 1.pdf', discipline: 'architectural' },
      {
        documentId: 'vol-2',
        fileName: 'Vol 2.pdf',
        discipline: 'mechanical',
        disciplines: ['mechanical', 'electrical', 'general'],
        folderId: 'f1',
        phase: 'CD50',
      },
      { documentId: 'vol-3', fileName: 'Vol 3.pdf' },
    ],
  })
  return { ...set, folders: [{ id: 'f1', name: 'MEP' }] }
}

const files: VolumeSplitFile[] = [
  {
    documentId: 'g',
    fileName: 'Vol 2 – General.pdf',
    discipline: 'general',
    sourceIndexes: [0, 1, 2],
  },
  {
    documentId: 'm',
    fileName: 'Vol 2 – Mechanical.pdf',
    discipline: 'mechanical',
    sourceIndexes: [3, 4],
  },
  {
    documentId: 'e',
    fileName: 'Vol 2 – Electrical.pdf',
    discipline: 'electrical',
    disciplines: ['electrical', 'architectural'],
    sourceIndexes: [5, 6, 7],
  },
]

describe('applyVolumeSplit', () => {
  it('puts the files in the volume’s place and folder, in order, and keeps the volume as source', () => {
    const before = project()
    const next = applyVolumeSplit(before, 'vol-2', files)
    if (typeof next === 'string') throw new Error(next)
    expect(projectDocumentErrors(next)).toEqual([])
    expect(next.revisionId).not.toBe(before.revisionId)
    expect(next.members.map((member) => member.documentId)).toEqual([
      'vol-1',
      'g',
      'm',
      'e',
      'vol-2',
      'vol-3',
    ])
    expect(next.members[1]).toEqual({
      documentId: 'g',
      fileName: 'Vol 2 – General.pdf',
      discipline: 'general',
      phase: 'CD50',
      folderId: 'f1',
      splitFrom: { documentId: 'vol-2', sourceIndexes: [0, 1, 2] },
    })
    expect(next.members[3]?.disciplines).toEqual(['electrical', 'architectural'])
    expect(next.members[2]?.disciplines).toBeUndefined()
    expect(next.members[4]).toMatchObject({ documentId: 'vol-2', role: 'source', folderId: 'f1' })
    // The source is left out of every visible list.
    expect(pdfMembers(next).map((member) => member.documentId)).not.toContain('vol-2')
    expect(setMemberGroups(next)[1]?.members.map((member) => member.documentId)).toEqual([
      'g',
      'm',
      'e',
    ])
    expect(splitMembersOf(next, 'vol-2').map((member) => member.documentId)).toEqual([
      'g',
      'm',
      'e',
    ])
  })

  it('refuses a missing, split, reference or non-PDF volume and files already in the project', () => {
    const base = project()
    expect(applyVolumeSplit(base, 'nope', files)).toBe('This PDF is not in the project.')
    const split = applyVolumeSplit(base, 'vol-2', files) as ProjectDocument
    expect(applyVolumeSplit(split, 'vol-2', files)).toBe('This PDF is already split.')
    const reference: ProjectDocument = {
      ...base,
      members: base.members.map((member) =>
        member.documentId === 'vol-2' ? { ...member, role: 'reference' as const } : member,
      ),
    }
    expect(applyVolumeSplit(reference, 'vol-2', files)).toMatch(/another project/)
    expect(applyVolumeSplit(base, 'vol-2', [{ ...files[0]!, documentId: 'vol-1' }])).toBe(
      'A file of the split is already in the project.',
    )
    expect(applyVolumeSplit(base, 'vol-2', [{ ...files[0]!, documentId: 'vol-2' }])).toBe(
      'A file of the split is the PDF itself.',
    )
  })
})

describe('undoVolumeSplit', () => {
  it('takes the split files out and lists the volume again, as it was', () => {
    const before = project()
    const split = applyVolumeSplit(before, 'vol-2', files) as ProjectDocument
    const undone = undoVolumeSplit(split, 'vol-2')
    if (typeof undone === 'string') throw new Error(undone)
    expect(undone.removedIds).toEqual(['g', 'm', 'e'])
    expect(undone.project.members).toEqual(before.members)
    expect(projectDocumentErrors(undone.project)).toEqual([])
    expect(undoVolumeSplit(before, 'vol-2')).toBe('This PDF is not split in the project.')
  })
})

describe('groupDisciplines and labels', () => {
  it('lists the group’s discipline first, then strays; none for one discipline', () => {
    expect(groupDisciplines('electrical', ['E-101', 'E-102', 'A-501'])).toEqual([
      'electrical',
      'architectural',
    ])
    expect(groupDisciplines('electrical', ['E-101', 'EP-201', null])).toEqual([])
    // A prefix outside the UDS table is Other on a member, as detection keys it `prefix:AV`.
    expect(groupDisciplines('other', ['AV-101', 'AV-102'])).toEqual([])
    expect(volumeSplitLabel('Vol 2', 5)).toBe('Split Vol 2 into 5 files')
  })
})

describe('splitFromText', () => {
  it('names the source and its pages from 1', () => {
    expect(splitFromText('Vol 2', [3, 4, 5, 60])).toBe('Vol 2 (pages 4–6, 61)')
    expect(splitFromText('Vol 2', [0])).toBe('Vol 2 (page 1)')
  })
})
