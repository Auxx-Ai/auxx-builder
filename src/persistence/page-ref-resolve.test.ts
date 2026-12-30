import { describe, expect, it } from 'vitest'
import {
  currentPageRef,
  findRegisterSheet,
  followDocument,
  followPage,
  pageIdFollower,
  pageRefOf,
  pageRefRevision,
  resolvePageRef,
} from './page-ref-resolve'
import type { ProjectSheet } from './project-register'

const sheets = (): ProjectSheet[] => [
  {
    id: 's1',
    number: 'A-101',
    revisions: [
      { documentId: 'd1', pageId: 'p1', issueId: 'issue-1' },
      { documentId: 'sf-a', pageId: 'sf-a-p0', issueId: 'issue-1' },
      { documentId: 'sf-b', pageId: 'sf-b-p0', issueId: 'issue-1' },
    ],
  },
  {
    id: 's2',
    number: 'S-201',
    revisions: [{ documentId: 'd2', pageId: 'p9', issueId: 'issue-1' }],
  },
]

describe('PageRef against the register (PS-11)', () => {
  it('reads where a reference stands: page, gone, current, older', () => {
    const register = sheets()
    expect(pageRefRevision({ documentId: 'd1', pageId: 'p1' }, register)).toEqual({ kind: 'page' })
    expect(pageRefRevision({ sheetId: 'x', documentId: 'd1', pageId: 'p1' }, register)).toEqual({
      kind: 'gone',
      sheetId: 'x',
    })
    expect(
      pageRefRevision({ sheetId: 's1', documentId: 'sf-b', pageId: 'sf-b-p0' }, register),
    ).toMatchObject({ kind: 'current', index: 2 })
    expect(
      pageRefRevision({ sheetId: 's1', documentId: 'd1', pageId: 'p1' }, register),
    ).toMatchObject({ kind: 'older', index: 0, current: { documentId: 'sf-b' } })
    expect(
      pageRefRevision({ sheetId: 's1', documentId: 'zz', pageId: 'zz' }, register),
    ).toMatchObject({ kind: 'older', index: -1 })
  })

  it('follows a stored page to its sheet’s current revision, round trip with pageRefOf', () => {
    const register = sheets()
    expect(followPage('d1', 'p1', register)).toEqual({
      sheetId: 's1',
      documentId: 'sf-b',
      pageId: 'sf-b-p0',
    })
    expect(followPage('other', 'p', register)).toEqual({ documentId: 'other', pageId: 'p' })
    const ref = pageRefOf('sf-a', 'sf-a-p0', register)
    expect(ref).toEqual({ sheetId: 's1', documentId: 'sf-a', pageId: 'sf-a-p0' })
    expect(resolvePageRef(ref, register, { pin: true })).toEqual({
      documentId: 'sf-a',
      pageId: 'sf-a-p0',
    })
    expect(JSON.parse(JSON.stringify(ref))).toEqual(ref)
  })

  it('finds a sheet by id or number', () => {
    const register = sheets()
    expect(findRegisterSheet(register, 's2')?.number).toBe('S-201')
    expect(findRegisterSheet(register, ' a-101 ')?.id).toBe('s1')
    expect(findRegisterSheet(register, 'nope')).toBeUndefined()
    expect(currentPageRef(register[0])).toEqual({
      sheetId: 's1',
      documentId: 'sf-b',
      pageId: 'sf-b-p0',
    })
  })
})

describe('following without a document or a page (SG-18)', () => {
  it('follows a document to the current revision of the sheets that have a revision in it', () => {
    const register = sheets()
    expect(followDocument('d1', register)).toBe('sf-b')
    expect(followDocument('sf-a', register)).toBe('sf-b')
    expect(followDocument('sf-b', register)).toBe('sf-b')
    expect(followDocument('other', register)).toBe('other')
    expect(followDocument('d1', undefined)).toBe('d1')
    // Two sheets whose current revisions part ways: the document stands.
    const split: ProjectSheet[] = [
      {
        id: 'a',
        number: 'A',
        revisions: [
          { documentId: 'v', pageId: 'v1', issueId: 'issue-1' },
          { documentId: 'x', pageId: 'x1', issueId: 'issue-1' },
        ],
      },
      {
        id: 'b',
        number: 'B',
        revisions: [
          { documentId: 'v', pageId: 'v2', issueId: 'issue-1' },
          { documentId: 'y', pageId: 'y1', issueId: 'issue-1' },
        ],
      },
    ]
    expect(followDocument('v', split)).toBe('v')
  })

  it('follows a page id to its sheet’s current revision', () => {
    const follow = pageIdFollower(sheets())
    expect(follow('p1')).toEqual({ sheetId: 's1', documentId: 'sf-b', pageId: 'sf-b-p0' })
    expect(follow('sf-b-p0')).toEqual({ sheetId: 's1', documentId: 'sf-b', pageId: 'sf-b-p0' })
    expect(follow('p9')).toEqual({ sheetId: 's2', documentId: 'd2', pageId: 'p9' })
    expect(follow('nope')).toBeNull()
    expect(pageIdFollower(undefined)('p1')).toBeNull()
  })
})
