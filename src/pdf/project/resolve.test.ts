import { describe, expect, it } from 'vitest'
import type { DocumentKind } from '../../persistence/library-entry'
import {
  relativePathBetween,
  resolveRelativePath,
  resolveSetMember,
  setMemberLocations,
} from './resolve'

const library = (...entries: [string, DocumentKind, boolean?][]) =>
  new Map(entries.map(([id, kind, trashed = false]) => [id, { kind, trashed }]))

describe('set member resolution', () => {
  const member = { documentId: 'pdf-a', fileName: 'A-101.pdf', relativePath: 'Arch/A-101.auxx' }

  it('web: by id among the library’s PDFs outside Trash, else unresolved', () => {
    expect(resolveSetMember(member, { documents: library(['pdf-a', 'pdf']) })).toEqual({
      kind: 'document',
      documentId: 'pdf-a',
    })
    expect(resolveSetMember(member, { documents: library(['pdf-a', 'pdf', true]) })).toBeNull()
    expect(resolveSetMember(member, { documents: library(['pdf-a', 'design']) })).toBeNull()
  })

  it('a design member (set schema 2) is found as a design, never as a PDF', () => {
    const design = { documentId: 'd-1', fileName: 'Block 6', kind: 'design' as const }
    expect(resolveSetMember(design, { documents: library(['d-1', 'design']) })).toEqual({
      kind: 'document',
      documentId: 'd-1',
    })
    expect(resolveSetMember(design, { documents: library(['d-1', 'pdf']) })).toBeNull()
  })

  it('desktop: the relative path first, then the id, then recent files of that name', () => {
    const context = {
      documents: library(['pdf-a', 'pdf']),
      setFilePath: '/Jobs/Tower/Tender.auxx',
      filePathOf: () => null,
      recentFiles: [
        { path: '/Old/Arch/a-101.AUXX', name: 'a-101.AUXX' },
        { path: '/Old/Other.auxx', name: 'Other.auxx' },
      ],
    }
    expect(setMemberLocations(member, context)).toEqual([
      { kind: 'path', path: '/Jobs/Tower/Arch/A-101.auxx' },
      { kind: 'document', documentId: 'pdf-a' },
      { kind: 'path', path: '/Old/Arch/a-101.AUXX' },
    ])
    // A document already open from that file is used as it is.
    const open = setMemberLocations(member, {
      ...context,
      documents: library(['pdf-z', 'pdf']),
      filePathOf: (id: string) => (id === 'pdf-z' ? '/jobs/tower/arch/a-101.auxx' : null),
    })
    expect(open[0]).toEqual({ kind: 'document', documentId: 'pdf-z' })
    // Without a set file (never saved) or a relative path, only the id counts.
    expect(setMemberLocations(member, { ...context, setFilePath: null })).toEqual([
      { kind: 'document', documentId: 'pdf-a' },
    ])
  })

  it('resolves and builds relative paths with either separator', () => {
    expect(resolveRelativePath('/a/b/set.auxx', '../c/./d.auxx')).toBe('/a/c/d.auxx')
    expect(resolveRelativePath('/set.auxx', '../../d.auxx')).toBe('/d.auxx')
    expect(resolveRelativePath('C:\\Jobs\\set.auxx', 'Arch/a.auxx')).toBe('C:\\Jobs\\Arch\\a.auxx')
    expect(resolveRelativePath('C:\\set.auxx', '..\\a.auxx')).toBe('C:\\a.auxx')
    expect(relativePathBetween('/a/b/set.auxx', '/a/c/d.auxx')).toBe('../c/d.auxx')
    expect(relativePathBetween('/a/b/set.auxx', '/a/b/Arch/d.auxx')).toBe('Arch/d.auxx')
    expect(relativePathBetween('C:\\Jobs\\set.auxx', 'c:\\jobs\\A\\a.auxx')).toBe('A/a.auxx')
    expect(relativePathBetween('C:\\Jobs\\set.auxx', 'D:\\a.auxx')).toBeNull()
  })
})
