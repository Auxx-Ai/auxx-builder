import { describe, expect, it } from 'vitest'
import {
  adoptFolderHint,
  folderHintFor,
  folderHintPlaceKey,
  isFolderRelativePath,
  type ProjectFolderHint,
  projectFolderHintsErrors,
  isSourceOf,
  knownSourceKeys,
  markRemovedSourceFiles,
  moveSourceFiles,
  type ProjectSourceFile,
  putSourceFile,
  restampSourceFile,
} from './project-sources'

const sha = (c: string) => c.repeat(64)
const now = new Date('2026-10-28T10:00:00.000Z')

describe('source records (PF7, PF-3)', () => {
  it('knows paths inside a folder', () => {
    expect(isFolderRelativePath('Addendum 2/A2.1.pdf')).toBe(true)
    for (const bad of ['', '/A.pdf', 'C:/A.pdf', 'a\\b.pdf', 'a//b.pdf', '../a.pdf', 'a/./b.pdf'])
      expect(isFolderRelativePath(bad)).toBe(false)
  })

  it('records a file, then replaces the record of the same path keeping its id', () => {
    const draft: { sourceFiles?: ProjectSourceFile[] } = {}
    const first = putSourceFile(
      draft,
      {
        folder: { folderId: 'f1' },
        relativePath: 'A2.1.pdf',
        size: 10,
        mtimeMs: 5,
        sha256: sha('a'),
        issueId: 'issue-1',
        revisions: [{ sheetId: 's1', documentId: `sf-${sha('b')}` }],
      },
      { now, newId: () => 'source-1' },
    )
    expect(first).toEqual({
      id: 'source-1',
      folderId: 'f1',
      relativePath: 'A2.1.pdf',
      size: 10,
      mtimeMs: 5,
      sha256: sha('a'),
      issueId: 'issue-1',
      revisions: [{ sheetId: 's1', documentId: `sf-${sha('b')}` }],
      addedAt: now.toISOString(),
    })
    draft.sourceFiles![0]!.removedAt = now.toISOString()
    const again = putSourceFile(
      draft,
      {
        folder: { folderId: 'f1' },
        relativePath: 'A2.1.pdf',
        size: 11,
        mtimeMs: 6,
        sha256: sha('c'),
      },
      { now, newId: () => 'source-2' },
    )
    expect(again.id).toBe('source-1')
    expect(again.removedAt).toBeUndefined()
    expect(draft.sourceFiles).toHaveLength(1)
    putSourceFile(
      draft,
      { folder: { folderId: 'f1' }, relativePath: 'B.pdf', size: 1, mtimeMs: 1, sha256: sha('d') },
      { now, newId: () => 'source-3' },
    )
    expect(draft.sourceFiles!.map((record) => record.id)).toEqual(['source-1', 'source-3'])
  })

  it('matches a folder by its binding or by its hint', () => {
    const record = { folderId: 'f1', folderHintId: 'h1' }
    expect(isSourceOf(record, { folderId: 'f1' })).toBe(true)
    expect(isSourceOf(record, { folderId: 'f2', hintId: 'h1' })).toBe(true)
    expect(isSourceOf(record, { folderId: 'f2' })).toBe(false)
    expect(isSourceOf({ folderId: 'f1' }, { folderId: 'f2', hintId: 'h1' })).toBe(false)
  })

  it('hands a folder’s keys to the scan, removed ones included', () => {
    const project = {
      sourceFiles: [
        { folderId: 'f1', relativePath: 'A.pdf', size: 1, mtimeMs: 2, removedAt: 'x' },
        { folderId: 'f2', relativePath: 'B.pdf', size: 3, mtimeMs: 4 },
      ] as ProjectSourceFile[],
    }
    expect(knownSourceKeys(project, { folderId: 'f1' })).toEqual([
      { relativePath: 'A.pdf', size: 1, mtimeMs: 2 },
    ])
    expect(knownSourceKeys({}, { folderId: 'f1' })).toEqual([])
  })

  it('restamps a touched file of the same SHA-256 only', () => {
    const draft = {
      sourceFiles: [
        { folderId: 'f1', relativePath: 'A.pdf', size: 1, mtimeMs: 2, sha256: sha('a') },
      ] as ProjectSourceFile[],
    }
    const file = { relativePath: 'A.pdf', size: 1, mtimeMs: 9 }
    expect(restampSourceFile(draft, { folderId: 'f1' }, { ...file, sha256: sha('b') })).toBe(false)
    expect(restampSourceFile(draft, { folderId: 'f1' }, { ...file, sha256: sha('a') })).toBe(true)
    expect(draft.sourceFiles[0]!.mtimeMs).toBe(9)
    expect(restampSourceFile(draft, { folderId: 'f2' }, { ...file, sha256: sha('a') })).toBe(false)
  })

  it('moves records with their files, never onto another record', () => {
    const draft = {
      sourceFiles: [
        { folderId: 'f1', relativePath: 'A.pdf' },
        { folderId: 'f1', relativePath: 'B.pdf' },
        { folderId: 'f2', relativePath: 'A.pdf' },
      ] as ProjectSourceFile[],
    }
    expect(
      moveSourceFiles(draft, { folderId: 'f1' }, [
        { from: 'A.pdf', to: 'Old/A.pdf' },
        { from: 'B.pdf', to: 'Old/A.pdf' },
        { from: 'C.pdf', to: 'D.pdf' },
      ]),
    ).toBe(1)
    expect(draft.sourceFiles.map((record) => record.relativePath)).toEqual([
      'Old/A.pdf',
      'B.pdf',
      'A.pdf',
    ])
    expect(draft.sourceFiles[0]!.movedFrom).toBe('A.pdf')
  })

  it('marks records gone and back, never dropping one (PF9, PF-4)', () => {
    const draft = {
      sourceFiles: [
        { folderId: 'f1', relativePath: 'A.pdf' },
        { folderId: 'f1', relativePath: 'B.pdf', removedAt: '2026-10-01T00:00:00.000Z' },
        { folderId: 'f2', relativePath: 'A.pdf' },
      ] as ProjectSourceFile[],
    }
    const at = '2026-10-28T10:00:00.000Z'
    expect(
      markRemovedSourceFiles(
        draft,
        { folderId: 'f1' },
        {
          removed: [{ relativePath: 'A.pdf', at }],
          present: ['B.pdf'],
        },
      ),
    ).toBe(2)
    expect(draft.sourceFiles.map((record) => record.removedAt)).toEqual([at, undefined, undefined])
    // Marked already, or absent from the folder's answer: left as it is.
    expect(
      markRemovedSourceFiles(
        draft,
        { folderId: 'f1' },
        {
          removed: [{ relativePath: 'A.pdf', at: '2026-10-29T00:00:00.000Z' }],
          present: [],
        },
      ),
    ).toBe(0)
    expect(draft.sourceFiles[0]!.removedAt).toBe(at)
    expect(draft.sourceFiles).toHaveLength(3)
  })
})

describe('folder hints (PF2, PF-5)', () => {
  const record = (folderId: string, relativePath: string, folderHintId?: string) => ({
    id: `s-${folderId}-${relativePath}`,
    folderId,
    ...(folderHintId ? { folderHintId } : {}),
    relativePath,
    size: 1,
    mtimeMs: 1,
    sha256: sha('a'),
    addedAt: now.toISOString(),
  })

  it('keys a place the same whether named by UNC path or smb:// URL', () => {
    const unc = folderHintPlaceKey({ network: { unc: '\\\\FS01\\Jobs\\100 Main St' } })
    expect(unc).toBe('smb:fs01/jobs/100 main st')
    expect(
      folderHintPlaceKey({
        network: { smbUrl: 'smb://me@fs01._smb._tcp.local/Jobs', inside: '100 Main St' },
      }),
    ).toBe(unc)
    expect(
      folderHintPlaceKey({ network: { smbUrl: 'smb://fs01/Jobs%20Share/A', inside: '' } }),
    ).toBe('smb:fs01/jobs share/a')
    expect(folderHintPlaceKey({ provider: 'onedrive', providerPath: 'Jobs/Received' })).toBe(
      'onedrive:jobs/received',
    )
    expect(folderHintPlaceKey({})).toBeNull()
  })

  it('finds the hint at the same place, else the one the binding’s records name', () => {
    const hints: ProjectFolderHint[] = [
      { id: 'h1', name: 'Received', network: { unc: '\\\\fs01\\Jobs\\Received' } },
      { id: 'h2', name: 'Local' },
    ]
    const project = { folderHints: hints, sourceFiles: [record('f2', 'A.pdf', 'h2')] }
    expect(
      folderHintFor(project, 'f9', {
        network: { smbUrl: 'smb://fs01/Jobs', inside: 'Received' },
      })?.id,
    ).toBe('h1')
    expect(folderHintFor(project, 'f2', {})?.id).toBe('h2')
    expect(folderHintFor(project, 'f3', {})).toBeUndefined()
  })

  it('adds a hint and gives it to the binding’s records, never doubling a teammate’s file', () => {
    const hint: ProjectFolderHint = {
      id: 'h1',
      name: 'Received',
      provider: 'dropbox',
      providerPath: 'Jobs',
    }
    const draft = {
      folderHints: undefined as ProjectFolderHint[] | undefined,
      sourceFiles: [
        record('f1', 'A.pdf'),
        record('f1', 'B.pdf'),
        record('teammate', 'B.pdf', 'h1'),
        record('f2', 'C.pdf'),
      ],
    }
    expect(adoptFolderHint(draft, 'f1', hint)).toBe(true)
    expect(draft.folderHints).toEqual([hint])
    expect(draft.sourceFiles.map((each) => each.folderHintId ?? null)).toEqual([
      'h1',
      null,
      'h1',
      null,
    ])
    expect(projectFolderHintsErrors(draft.folderHints)).toEqual([])
    // Again: nothing to do.
    expect(adoptFolderHint(draft, 'f1', hint)).toBe(false)
  })
})
