import { describe, expect, it } from 'vitest'
import { createProjectDocument, type ProjectDocument } from './project-document'
import {
  boardSourcesToJoin,
  estimateCostBookIds,
  type ProjectJoinEntry,
  projectJoinPlan,
  projectUsedDocumentIds,
} from './project-join'

const entry = (
  kind: string,
  orgId: string | null,
  extra: Partial<ProjectJoinEntry> & { members?: readonly string[] } = {},
) => ({ kind, name: kind.toUpperCase(), trashed: false, orgId, ...extra })

const project = (change: Partial<ProjectDocument> = {}): ProjectDocument => ({
  ...createProjectDocument({ name: 'Job' }),
  documentId: 'p',
  ...change,
})

const member = (documentId: string) => ({ documentId, fileName: documentId })

const plan = (
  next: Partial<ProjectDocument>,
  entries: Record<string, ReturnType<typeof entry>>,
  before: Partial<ProjectDocument> = {},
  refuseKind: (kind: string) => string | null = () => null,
) =>
  projectJoinPlan({
    before: project(before),
    next: project(next),
    orgId: 'o1',
    entry: (id) => entries[id],
    refuseKind,
  })

describe('projectJoinPlan', () => {
  it('moves a member added, with what it shows, boards last', () => {
    const result = plan(
      { members: [member('board'), member('pdf')] },
      {
        board: entry('board', null, { boardSources: ['src', 'cloudpdf'] }),
        pdf: entry('pdf', null),
        src: entry('pdf', null),
        cloudpdf: entry('pdf', 'o1'),
      },
    )
    expect(result.refusal).toBeNull()
    expect(result.moves.map((move) => move.id)).toEqual(['src', 'pdf', 'board'])
  })

  it('asks nothing of members it already had or that are in the workspace', () => {
    const result = plan(
      { members: [member('old'), member('cloud')] },
      { old: entry('pdf', null), cloud: entry('pdf', 'o1') },
      { members: [member('old')] },
    )
    expect(result).toEqual({ moves: [], refusal: null })
  })

  it('refuses a document of another workspace, with nothing moved', () => {
    const result = plan(
      { members: [member('here'), member('there')] },
      { here: entry('pdf', null), there: entry('pdf', 'o2') },
    )
    expect(result.moves).toEqual([])
    expect(result.refusal).toContain('“PDF”')
  })

  it('refuses a kind the person cannot write, but not what only comes along', () => {
    const designer = (kind: string) => (kind === 'design' ? 'read only' : null)
    expect(
      plan({ members: [member('d')] }, { d: entry('design', null) }, {}, designer).refusal,
    ).toBe('read only')
    const board = plan(
      { members: [member('e')] },
      { e: entry('estimate', null, { costBooks: ['book'] }), book: entry('cost-book', null) },
      {},
      (kind) => (kind === 'cost-book' ? 'read only' : null),
    )
    expect(board.refusal).toBeNull()
    expect(board.moves.map((move) => move.id)).toEqual(['e'])
  })

  it('moves cost books picked and guides added, not a guide list being resolved', () => {
    const entries = { book: entry('cost-book', null), guide: entry('guide', null) }
    const guides = { used: [{ guideId: 'guide', discipline: 'concrete', addedAt: 'now' }] }
    expect(
      plan({ costBookIds: ['book'], guides }, entries, { guides: { used: [] } }).moves.map(
        (move) => move.id,
      ),
    ).toEqual(['book', 'guide'])
    expect(plan({ guides }, entries).moves).toEqual([])
  })

  it('reads what a project uses, and an estimate’s books whatever its body', () => {
    expect(
      projectUsedDocumentIds(
        project({
          costBookIds: ['a'],
          markupTemplate: { bookId: 'b', templateId: 't' },
          takeoffTemplates: [{ bookId: 'a', revision: 'r' }],
          guides: { used: [{ guideId: 'g', discipline: 'concrete', addedAt: 'now' }] },
        }),
      ),
    ).toEqual(['a', 'b', 'g'])
    expect(estimateCostBookIds({ books: [{ bookId: 'a' }, {}] })).toEqual(['a'])
    expect(estimateCostBookIds({})).toEqual([])
  })
})

describe('boardSourcesToJoin', () => {
  const entries = new Map([
    ['p', entry('project', 'o1', { members: ['b', 'localb'] })],
    ['local', entry('project', null, { members: ['b2'] })],
    ['b', entry('board', 'o1', { boardSources: ['pdf', 'cloudpdf', 'tried', 'sf-sheet'] })],
    ['localb', entry('board', null, { boardSources: ['other'] })],
    ['b2', entry('board', 'o1', { boardSources: ['other'] })],
    ['pdf', entry('pdf', null)],
    ['tried', entry('pdf', null)],
    ['other', entry('pdf', null)],
    ['cloudpdf', entry('pdf', 'o1')],
  ])

  it('takes PDFs only on this device that boards in a workspace project show', () => {
    expect(boardSourcesToJoin(entries, new Set(['tried']))).toEqual([
      { id: 'pdf', kind: 'pdf', name: 'PDF', orgId: 'o1' },
    ])
  })
})
