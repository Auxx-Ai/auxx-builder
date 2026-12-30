import { describe, expect, it } from 'vitest'
import { createProjectDocument } from './project-document'
import {
  addSetFolder,
  moveSetMembers,
  setMemberMoveIndex,
  setMemberPlace,
  setMembersFolder,
  setReadingOrder,
} from './set-edits'

const member = (id: string) => ({ documentId: id, fileName: `${id}.pdf` })
const ids = (members: readonly { documentId: string }[]) => members.map((m) => m.documentId)

describe('a member moved within its group (RO3, RO5)', () => {
  // Top: d, f; Architecture: a, c, e.
  const filed = setMembersFolder(
    addSetFolder(
      createProjectDocument({
        name: 'Issued',
        members: ['a', 'b', 'c', 'd', 'e', 'f'].map(member),
      }),
      'Architecture',
      'x',
    ),
    ['a', 'c', 'e', 'b'],
    'x',
  )
  const moved = (id: string, toIndex: number) => {
    const index = setMemberMoveIndex(filed, id, toIndex)
    return index === null ? null : ids(setReadingOrder(moveSetMembers(filed, [id], index)))
  }

  it('says where a member stands in its group', () => {
    expect(ids(setReadingOrder(filed))).toEqual(['d', 'f', 'a', 'b', 'c', 'e'])
    expect(setMemberPlace(filed, 'c')).toEqual({ index: 2, count: 4 })
    expect(setMemberPlace(filed, 'f')).toEqual({ index: 1, count: 2 })
    expect(setMemberPlace(filed, 'nope')).toBeNull()
  })

  it('moves to the top, the bottom and one place, within the group only', () => {
    expect(moved('c', 0)).toEqual(['d', 'f', 'c', 'a', 'b', 'e'])
    expect(moved('a', 3)).toEqual(['d', 'f', 'b', 'c', 'e', 'a'])
    expect(moved('b', 2)).toEqual(['d', 'f', 'a', 'c', 'b', 'e'])
    expect(moved('f', 0)).toEqual(['f', 'd', 'a', 'b', 'c', 'e'])
    // Where it already is, or not a member.
    expect(moved('c', 2)).toBeNull()
    expect(moved('nope', 0)).toBeNull()
  })
})
