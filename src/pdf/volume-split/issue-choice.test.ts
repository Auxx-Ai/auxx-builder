import { describe, expect, it } from 'vitest'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import { issueFileChoices, preselectedIssueFiles } from './issue-choice'

/* Bring in issue's Existing file. */

const project = (): ProjectDocument => ({
  ...createProjectDocument({
    name: 'Tower',
    documentId: 'project-1',
    members: [
      { documentId: 'struct', fileName: 'Structural drawings.pdf' },
      { documentId: 'vol', fileName: 'Vol 2.pdf', role: 'source' },
      { documentId: 'old-issue', fileName: 'Bulletin 1.pdf', role: 'issue' },
      { documentId: 'est', fileName: 'Estimate', kind: 'estimate' },
      { documentId: 'arch', fileName: 'Architectural.pdf' },
      { documentId: 'ref', fileName: 'Site.pdf', role: 'reference' },
      { documentId: 'rev', fileName: 'revised structural drawings (issue).pdf' },
    ],
  }),
})

const SHEETS: Record<string, (string | null)[]> = {
  struct: ['S-101', 'S-102', 'S-103', 'S-104'],
  arch: ['A-101', 'A-102'],
  rev: ['S-102', 'S-103', null],
  'old-issue': ['S-101'],
}
const sheetsOf = (id: string) => SHEETS[id]

describe('the PDFs Bring in issue offers', () => {
  it('lists the project PDFs newest first, issue members after, no source or reference', () => {
    const choices = issueFileChoices(project(), null)
    expect(choices.project.map((choice) => [choice.documentId, choice.place])).toEqual([
      ['rev', 'project'],
      ['arch', 'project'],
      ['struct', 'project'],
      ['old-issue', 'issues'],
    ])
    expect(choices.library).toBeNull()
  })

  it('lists the library PDFs not in the project', () => {
    const choices = issueFileChoices(project(), [
      { id: 'struct', kind: 'pdf', name: 'Structural drawings.pdf', trashed: false },
      { id: 'bulletin', kind: 'pdf', name: 'Bulletin 3.pdf', trashed: false, folderId: 'f' },
      { id: 'gone', kind: 'pdf', name: 'Old.pdf', trashed: true },
      { id: 'design', kind: 'design', name: 'Garage', trashed: false },
    ])
    expect(choices.library).toEqual([
      { documentId: 'bulletin', name: 'Bulletin 3.pdf', place: 'library', folderId: 'f' },
    ])
  })

  it('preselects the newest project PDF recognised as an issue', () => {
    const choices = issueFileChoices(project(), null)
    expect(preselectedIssueFiles(project(), choices.project, sheetsOf)).toEqual(['rev'])
    // Without it: none (the drawings themselves are no issue of each other).
    const without = {
      ...project(),
      members: project().members.filter((member) => member.documentId !== 'rev'),
    }
    expect(
      preselectedIssueFiles(without, issueFileChoices(without, null).project, sheetsOf),
    ).toEqual([])
  })

  it('preselects every PDF of an issue added together, stopping at the drawings', () => {
    const two = {
      ...project(),
      members: [
        ...project().members,
        { documentId: 'rev2', fileName: 'revised structural drawings (part 2).pdf' },
      ],
    }
    const sheets = (id: string) => ({ ...SHEETS, rev: ['S-102'], rev2: ['S-103'] })[id]
    expect(preselectedIssueFiles(two, issueFileChoices(two, null).project, sheets)).toEqual([
      'rev2',
      'rev',
    ])
  })
})
