import { describe, expect, it } from 'vitest'
import { intakeJournalErrors } from '../../persistence/intake-journal'
import {
  createProjectDocument,
  type ProjectDocument,
  projectDocumentErrors,
} from '../../persistence/project-document'
import { newIntakeJournal } from '../intake/journal'
import { applyIntake } from './intake-register'
import { recordIntakeSource } from './intake-sources'

const sha = (c: string) => c.repeat(64)
const origin = {
  folderId: 'folder-1',
  relativePath: 'Addendum 2/A2.1.pdf',
  size: 120,
  mtimeMs: 1_761_000_000_000,
  sha256: sha('f'),
}
const intake = (project: ProjectDocument, issue: string) =>
  applyIntake(project, {
    volume: { documentId: `volume-${issue}`, fileName: 'A2.1.pdf' },
    files: [{ sha256: sha('a'), kind: 'drawing', number: 'A2.1', sourceIndexes: [0] }],
    issue: { id: issue, name: issue, date: '2026-10-28' },
    newId: () => 'sheet-1',
  })

describe('the source record intake writes (PF7, PF-3)', () => {
  it('records the file, its issue and the revisions it became, in a valid project', () => {
    const applied = intake(createProjectDocument({ name: 'P', documentId: 'p' }), 'issue-1')
    const next = recordIntakeSource(applied.project, origin, applied.results, applied.issue.id, {
      newId: () => 'source-1',
    })
    expect(projectDocumentErrors(next)).toEqual([])
    expect(next.sourceFiles).toEqual([
      {
        id: 'source-1',
        folderId: 'folder-1',
        relativePath: 'Addendum 2/A2.1.pdf',
        size: 120,
        mtimeMs: 1_761_000_000_000,
        sha256: sha('f'),
        issueId: 'issue-1',
        revisions: [{ sheetId: 'sheet-1', documentId: `sf-${sha('a')}` }],
        addedAt: expect.any(String),
      },
    ])
  })

  it('records a file whose sheets were all there already, with their revision’s issue', () => {
    const first = intake(createProjectDocument({ name: 'P', documentId: 'p' }), 'issue-1')
    // The same file again from the folder: unchanged, no new issue.
    const again = intake(first.project, 'issue-2')
    expect(again.results.map((result) => result.action)).toEqual(['unchanged'])
    const next = recordIntakeSource(again.project, origin, again.results, again.issue.id)
    expect(projectDocumentErrors(next)).toEqual([])
    expect(next.sourceFiles?.[0]).toMatchObject({ issueId: 'issue-1' })
  })

  it('keeps the origin in the intake journal entry, and refuses a malformed one', () => {
    const { sha256: _, ...kept } = origin
    const entry = {
      ...newIntakeJournal('p', [
        { fileName: 'A2.1.pdf', sourceSha256: sha('f'), byteLength: 120, origin: kept },
      ]),
      revision: 1,
    }
    expect(entry.pdfs[0]!.origin).toEqual(kept)
    expect(intakeJournalErrors(entry)).toEqual([])
    entry.pdfs[0]!.origin = { ...kept, size: -1 }
    expect(intakeJournalErrors(entry)).not.toEqual([])
  })

  it('PF8 (PF-4): a changed file taken in again updates its record to the new file and revision', () => {
    const first = intake(createProjectDocument({ name: 'P', documentId: 'p' }), 'issue-1')
    const recorded = recordIntakeSource(first.project, origin, first.results, first.issue.id, {
      newId: () => 'source-1',
    })
    // The file went missing, then was replaced by the architect: new bytes, a new revision.
    const gone: ProjectDocument = {
      ...recorded,
      sourceFiles: [{ ...recorded.sourceFiles![0]!, removedAt: '2026-10-27T00:00:00.000Z' }],
    }
    const changed = applyIntake(gone, {
      volume: { documentId: 'volume-issue-2', fileName: 'A2.1.pdf' },
      files: [{ sha256: sha('b'), kind: 'drawing', number: 'A2.1', sourceIndexes: [0] }],
      issue: { id: 'issue-2', name: 'Addendum 3', date: '2026-11-04' },
      newId: () => 'sheet-2',
    })
    expect(changed.results.map((result) => [result.action, result.sheetId])).toEqual([
      ['revised', 'sheet-1'],
    ])
    const replaced = { ...origin, size: 140, mtimeMs: 1_762_000_000_000, sha256: sha('e') }
    const next = recordIntakeSource(changed.project, replaced, changed.results, changed.issue.id, {
      newId: () => 'source-2',
    })
    expect(projectDocumentErrors(next)).toEqual([])
    expect(next.sourceFiles).toEqual([
      {
        id: 'source-1',
        folderId: 'folder-1',
        relativePath: 'Addendum 2/A2.1.pdf',
        size: 140,
        mtimeMs: 1_762_000_000_000,
        sha256: sha('e'),
        issueId: 'issue-2',
        revisions: [{ sheetId: 'sheet-1', documentId: `sf-${sha('b')}` }],
        addedAt: expect.any(String),
      },
    ])
    // The sheet keeps both revisions; the record names the current one.
    expect(next.sheets?.[0]?.revisions.map((revision) => revision.documentId)).toEqual([
      `sf-${sha('a')}`,
      `sf-${sha('b')}`,
    ])
  })
})
