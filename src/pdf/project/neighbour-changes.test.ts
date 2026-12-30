import { describe, expect, it } from 'vitest'
import type { ProjectSheet } from '../../persistence/project-register'
import { neighbourChanges, registerOrder } from './neighbour-changes'

const rev = (documentId: string) => ({ documentId, pageId: 'p1', issueId: 'i' })
const ref = (documentId: string) => ({ documentId, pageId: 'p1' })
const sheet = (id: string, ...documentIds: string[]): ProjectSheet => ({
  id,
  number: id,
  revisions: documentIds.map(rev),
})

describe('neighbour changes (issue order, IO-3, D3)', () => {
  it('lists nothing when no sheet’s order changed', () => {
    const sheets = [sheet('a', 'x', 'y'), sheet('b', 'z')]
    expect(neighbourChanges(registerOrder(sheets), sheets)).toEqual([])
  })

  it('lists the revision after a removed one and a revision now first (D4)', () => {
    const before = registerOrder([sheet('a', 'x', 'y', 'z'), sheet('b', 'u', 'v')])
    const changes = neighbourChanges(before, [sheet('a', 'x', 'z'), sheet('b', 'v')])
    expect(changes).toEqual([
      {
        sheetId: 'a',
        revisions: [{ revision: ref('z'), oldBefore: ref('y'), newBefore: ref('x'), added: false }],
        current: false,
      },
      {
        sheetId: 'b',
        revisions: [{ revision: ref('v'), oldBefore: ref('u'), newBefore: null, added: false }],
        current: false,
      },
    ])
  })

  it('lists a moved revision, the ones after its gap and its new place, and a new current', () => {
    const before = registerOrder([sheet('a', 'x', 'y', 'z')])
    expect(neighbourChanges(before, [sheet('a', 'x', 'z', 'y')])).toEqual([
      {
        sheetId: 'a',
        revisions: [
          { revision: ref('z'), oldBefore: ref('y'), newBefore: ref('x'), added: false },
          { revision: ref('y'), oldBefore: ref('x'), newBefore: ref('z'), added: false },
        ],
        current: true,
      },
    ])
  })

  it('leaves out sheets it was not given an order for (new sheets)', () => {
    expect(neighbourChanges(new Map(), [sheet('new', 'x')])).toEqual([])
  })
})
