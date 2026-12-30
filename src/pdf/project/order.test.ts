import { describe, expect, it } from 'vitest'
import { addSetFolder, createProjectDocument, moveSetMembers, setMembersFolder } from './model'
import {
  adjacentSetSheet,
  type SetSheetMember,
  setMemberGroups,
  setMemberStepIndex,
  setReadingOrder,
  setSheetStepAvailable,
  setSheets,
} from './order'

const member = (id: string) => ({ documentId: id, fileName: `${id}.pdf` })
const ids = (members: readonly { documentId: string }[]) => members.map((m) => m.documentId)
const pages = (...labels: string[]) => labels.map((label) => ({ id: `p-${label}`, label }))

describe('set reading order', () => {
  const base = createProjectDocument({ name: 'Issued', members: ['a', 'b', 'c', 'd'].map(member) })
  const filed = setMembersFolder(
    setMembersFolder(
      addSetFolder(addSetFolder(base, 'Structure', 's'), 'Architecture', 'x'),
      ['a', 'c'],
      'x',
    ),
    ['b'],
    's',
  )

  it('lists the top of the set, then each folder in folder order, members in set order', () => {
    expect(
      setMemberGroups(filed).map((group) => [group.folder?.name ?? null, ids(group.members)]),
    ).toEqual([
      [null, ['d']],
      ['Structure', ['b']],
      ['Architecture', ['a', 'c']],
    ])
    expect(ids(setReadingOrder(filed))).toEqual(['d', 'b', 'a', 'c'])
    expect(ids(setReadingOrder(base))).toEqual(['a', 'b', 'c', 'd'])
  })

  it('moves a member up and down within its group only', () => {
    const down = setMemberStepIndex(filed, 'a', 1)
    expect(down).not.toBeNull()
    const moved = moveSetMembers(filed, ['a'], down!)
    expect(ids(setReadingOrder(moved))).toEqual(['d', 'b', 'c', 'a'])
    const up = setMemberStepIndex(moved, 'a', -1)
    expect(ids(setReadingOrder(moveSetMembers(moved, ['a'], up!)))).toEqual(['d', 'b', 'a', 'c'])
    // At its group's ends (`d` alone at the top, `b` alone in Structure).
    expect(setMemberStepIndex(filed, 'd', -1)).toBeNull()
    expect(setMemberStepIndex(filed, 'd', 1)).toBeNull()
    expect(setMemberStepIndex(filed, 'b', 1)).toBeNull()
    expect(setMemberStepIndex(filed, 'nope', 1)).toBeNull()
  })
  it('leaves split sources out of the order, steps passing over them (VS6)', () => {
    const split = createProjectDocument({
      name: 'Split',
      members: [
        member('a'),
        { ...member('vol'), role: 'source' as const },
        { ...member('vol-m'), splitFrom: { documentId: 'vol', sourceIndexes: [0] } },
        { ...member('ref'), role: 'reference' as const },
      ],
    })
    expect(ids(setReadingOrder(split))).toEqual(['a', 'vol-m', 'ref'])
    expect(setMemberStepIndex(split, 'a', 1)).toBe(3)
    expect(setMemberStepIndex(split, 'vol', 1)).toBeNull()
  })
})

describe('sheets across members', () => {
  const members: SetSheetMember[] = [
    { documentId: 'a', pages: pages('A-101', 'A-102') },
    { documentId: null, pages: null },
    { documentId: 'e', pages: [] },
    { documentId: 'b', pages: pages('S-101') },
    { documentId: 'c', pages: null },
  ]

  it('lists the known sheets in reading order', () => {
    expect(setSheets(members).map((sheet) => [sheet.label, sheet.memberIndex])).toEqual([
      ['A-101', 0],
      ['A-102', 0],
      ['S-101', 3],
    ])
  })

  it('steps within a document, then across members, passing unresolved and empty ones', () => {
    expect(adjacentSetSheet(members, { documentId: 'a', pageId: 'p-A-101' }, 1)).toEqual({
      kind: 'sheet',
      documentId: 'a',
      pageId: 'p-A-102',
    })
    expect(adjacentSetSheet(members, { documentId: 'a', pageId: 'p-A-102' }, 1)).toEqual({
      kind: 'sheet',
      documentId: 'b',
      pageId: 'p-S-101',
    })
    expect(adjacentSetSheet(members, { documentId: 'b', pageId: 'p-S-101' }, -1)).toEqual({
      kind: 'sheet',
      documentId: 'a',
      pageId: 'p-A-102',
    })
    // A member not read yet is asked for.
    expect(adjacentSetSheet(members, { documentId: 'b', pageId: 'p-S-101' }, 1)).toEqual({
      kind: 'pages',
      documentId: 'c',
    })
    expect(adjacentSetSheet(members, { documentId: 'c', pageId: 'x' }, 1)).toEqual({
      kind: 'pages',
      documentId: 'c',
    })
    // The ends of the set, and a document or page that is not in it.
    expect(adjacentSetSheet(members, { documentId: 'a', pageId: 'p-A-101' }, -1)).toBeNull()
    expect(adjacentSetSheet(members, { documentId: 'z', pageId: 'p-A-101' }, 1)).toBeNull()
    expect(adjacentSetSheet(members, { documentId: 'a', pageId: 'gone' }, 1)).toBeNull()
  })

  it('says whether a step can go anywhere without reading pages', () => {
    const at = (documentId: string, pageIndex: number, pageCount: number) => ({
      documentId,
      pageIndex,
      pageCount,
    })
    expect(setSheetStepAvailable(members, at('a', 0, 2), -1)).toBe(false)
    expect(setSheetStepAvailable(members, at('a', 1, 2), 1)).toBe(true)
    expect(setSheetStepAvailable(members, at('b', 0, 1), 1)).toBe(true) // `c` not read yet
    expect(setSheetStepAvailable(members.slice(0, 4), at('b', 0, 1), 1)).toBe(false)
    expect(setSheetStepAvailable(members, at('z', 0, 1), 1)).toBe(false)
  })
})
