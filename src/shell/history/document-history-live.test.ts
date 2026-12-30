import { describe, expect, it } from 'vitest'
import type { LiveOp, LiveSpec } from '../../live/ops'
import { applyOpsInto, REPLAY_ENGINE } from '../../live/replay/apply-into'
import { type ReplayHistory, type ReplayKind, ReplayRefused } from '../../live/replay/types'
import {
  adoptUnchanged,
  DocumentHistory,
  type DocumentHistoryKind,
  SESSION_START_CHANGED,
  validatedWith,
} from './document-history'

interface Doc {
  documentId: string
  revisionId: string
  parentRevisionId: string | null
  a: number
  b: number
}
let ids = 0
const KIND: DocumentHistoryKind<Doc, object> = {
  clone: (document) => structuredClone(document),
  validate: () => [],
  newId: () => `rev-${++ids}`,
  documentId: (document) => document.documentId,
  identityError: 'identity',
  defaultContext: { policyRevision: 'p', ruleRevision: 'r' },
  reconcile: () => {},
  release: () => {},
  refusalIds: () => undefined,
}
const start = (): Doc => ({ documentId: 'd', revisionId: 'r0', parentRevisionId: null, a: 0, b: 0 })
const commit = (history: DocumentHistory<Doc>, mutate: (d: Doc) => void) =>
  history.commit(history.preview((d) => mutate(d)))
/** Field-wise rebase: each field the step changed, while it still holds the step's value. */
const fieldwise = (current: Doc, from: Doc, to: Doc): Doc => {
  const next = { ...current }
  for (const key of ['a', 'b'] as const)
    if (from[key] !== to[key] && current[key] === from[key]) next[key] = to[key]
  return next
}

describe('DocumentHistory under live editing', () => {
  it('takes an external document without an undo step and keeps its own steps', () => {
    const history = new DocumentHistory(start(), KIND)
    commit(history, (d) => {
      d.a = 1
    })
    const external = history.applyExternal({ ...history.currentDocument, b: 5 })
    expect(external).toBe(history.currentDocument)
    expect(Object.isFrozen(external)).toBe(true)
    expect(external.parentRevisionId).not.toBeNull()
    expect(history.currentDocument).toMatchObject({ a: 1, b: 5 })
    history.undo()
    // Without a rebase the step's snapshot comes back, the external edit with it.
    expect(history.currentDocument).toMatchObject({ a: 0, b: 0 })
  })

  it('returns the current document when nothing changed and refuses another document', () => {
    const history = new DocumentHistory(start(), KIND)
    const current = history.currentDocument
    expect(history.applyExternal({ ...current })).toBe(current)
    expect(() => history.applyExternal({ ...current, documentId: 'other' })).toThrow('identity')
  })

  it('drops an open preview', () => {
    const history = new DocumentHistory(start(), KIND)
    const preview = history.preview((d) => {
      d.a = 1
    })
    history.applyExternal({ ...history.currentDocument, b: 2 })
    expect(history.commit(preview).status).toBe('stale')
  })

  it('undoes, redoes and cancels through the rebase, keeping external edits', () => {
    const history = new DocumentHistory(start(), KIND)
    history.setRebase(fieldwise)
    commit(history, (d) => {
      d.a = 1
    })
    history.applyExternal({ ...history.currentDocument, b: 5 })
    history.undo()
    expect(history.currentDocument).toMatchObject({ a: 0, b: 5 })
    history.redo()
    expect(history.currentDocument).toMatchObject({ a: 1, b: 5 })
    history.beginSession()
    commit(history, (d) => {
      d.a = 2
    })
    history.applyExternal({ ...history.currentDocument, b: 6 })
    history.cancelSession()
    expect(history.currentDocument).toMatchObject({ a: 1, b: 6 })
    history.setRebase(null)
    history.undo()
    expect(history.currentDocument).toMatchObject({ a: 0, b: 0 })
  })
})

/** `double` is derived by the reconciler; `c` may not exceed `a`; `note` is free. */
interface Sum {
  documentId: string
  revisionId: string
  parentRevisionId: string | null
  a: number
  c: number
  note: string
  double: number
}
const SUM_SPEC: LiveSpec = { ignore: ['revisionId', 'parentRevisionId'] }
const SUM_KIND: DocumentHistoryKind<Sum, object, string[]> = {
  ...(KIND as unknown as DocumentHistoryKind<Sum, object, string[]>),
  validate: (document) => (document.c > document.a ? ['c exceeds a'] : []),
  reconcile: (_base, candidate) => {
    candidate.double = candidate.a * 2
  },
}
const SUM_FIELDS = ['a', 'c', 'note', 'double'] as const
/** The same kind on a copy-on-write candidate that names what the edit changed. */
const SUM_DRAFT_KIND: DocumentHistoryKind<Sum, object, string[]> = {
  ...SUM_KIND,
  draft: (base) => {
    const candidate = structuredClone(base)
    return {
      candidate,
      changes: () => SUM_FIELDS.filter((key) => candidate[key] !== base[key]),
      finish: () => adoptUnchanged(base, candidate) as Sum,
    }
  },
  changedParts: (base, candidate, changes) => {
    const part = (document: Sum) =>
      Object.fromEntries(changes.map((key) => [key, document[key as keyof Sum]]))
    return { before: part(base), after: part(candidate) }
  },
}
const SUM_REPLAY: ReplayKind<Sum> = {
  spec: SUM_SPEC,
  replay: (candidate, _base, intent) => {
    if (!intent.length) throw new ReplayRefused('gone', 'Nothing is left of the edit.')
    applyOpsInto(SUM_SPEC, candidate, intent)
    return []
  },
}
const sum = (): Sum => ({
  documentId: 'd',
  revisionId: 'r0',
  parentRevisionId: null,
  a: 0,
  c: 0,
  note: '',
  double: 0,
})
const setField = (field: string, value: number | string): LiveOp => ({
  op: 'set',
  at: [],
  field: [field],
  value,
})
function replayHistory(kind = SUM_KIND) {
  const history = new DocumentHistory(sum(), kind)
  // A `DocumentHistory` is a `ReplayHistory` (the shell cannot import the interface).
  const replay: ReplayHistory<Sum> = history
  replay.setReplayKind(SUM_REPLAY, REPLAY_ENGINE)
  const edit = (mutate: (d: Sum) => void) => history.commit(history.preview((d) => mutate(d)))
  return { history, edit }
}

/** Commits `field = value` and returns the document it left. */
function commitField(
  history: DocumentHistory<Sum, object, string[]>,
  field: 'a' | 'note',
  value: number | string,
) {
  const result = history.commit(
    history.preview((d) => {
      ;(d as unknown as Record<string, unknown>)[field] = value
    }),
  )
  if (result.status !== 'committed') throw new Error(`Not committed: ${result.status}`)
  return result.document
}

describe('DocumentHistory in replay mode', () => {
  it('keeps an edit’s own change, taken before the reconcilers run', () => {
    for (const kind of [SUM_KIND, SUM_DRAFT_KIND]) {
      const { history, edit } = replayHistory(kind)
      expect(history.lastIntent).toBeNull()
      edit((d) => {
        d.a = 3
      })
      expect(history.currentDocument.double).toBe(6)
      expect(history.lastIntent).toEqual([setField('a', 3)])
      // A change from outside is nobody's intent here.
      history.applyExternal({ ...history.currentDocument, note: 'theirs' })
      expect(history.lastIntent).toBeNull()
      history.setReplayKind(null)
      edit((d) => {
        d.a = 4
      })
      expect(history.lastIntent).toBeNull()
    }
  })

  it('counts a confirmed document as validated, an external one not', () => {
    const { history } = replayHistory()
    const confirmed = history.applyConfirmed({ ...history.currentDocument, note: 'numbered' })
    expect(confirmed).toBe(history.currentDocument)
    expect(validatedWith(confirmed, SUM_KIND.validate)).toBe(true)
    const external = history.applyExternal({ ...history.currentDocument, note: 'merged' })
    expect(validatedWith(external, SUM_KIND.validate)).toBe(false)
  })

  it('replays an intent through the reconcilers and validation without an undo step', () => {
    const { history } = replayHistory()
    const result = history.replay([setField('a', 4)])
    expect(result).toMatchObject({ status: 'committed', document: { a: 4, double: 8 } })
    expect(history.canUndo).toBe(false)
    expect(history.lastIntent).toBeNull()
    expect(history.replay([setField('a', 4)]).status).toBe('no-change')
    const refused = history.replay([])
    expect(refused).toMatchObject({ status: 'rejected', refusal: { reason: 'gone' } })
    const invalid = history.replay([setField('c', 5)])
    expect(invalid).toMatchObject({
      status: 'rejected',
      errors: SUM_KIND.validate({ ...sum(), c: 5 }),
    })
    expect(invalid).not.toHaveProperty('refusal')
    expect(history.currentDocument).toMatchObject({ a: 4, c: 0 })
  })

  it('undoes and redoes as an edit of its own, keeping what others changed', () => {
    const { history, edit } = replayHistory()
    edit((d) => {
      d.a = 2
    })
    history.applyConfirmed({ ...history.currentDocument, note: 'theirs' })
    expect(history.undoShared()).toMatchObject({ a: 0, double: 0, note: 'theirs' })
    expect(history.lastIntent).toContainEqual(setField('a', 0))
    expect(history.redoShared()).toMatchObject({ a: 2, double: 4, note: 'theirs' })
    expect(history.lastIntent).toContainEqual(setField('a', 2))
    // Someone else's edit now needs the step: undoing it would not validate, so it is dropped.
    history.applyConfirmed({ ...history.currentDocument, c: 1 })
    expect(history.undoShared()).toBeNull()
    expect(history.canUndo).toBe(false)
    expect(history.currentDocument).toMatchObject({ a: 2, c: 1 })
  })
})

describe('DocumentHistory in replay mode, LDE-3', () => {
  it('forgets the undo step of an edit the room’s newer document dropped', () => {
    const steps = (history: DocumentHistory<Sum, object, string[]>) => [
      history.canUndo,
      history.canRedo,
    ]
    const cases: Record<
      string,
      [(history: DocumentHistory<Sum, object, string[]>) => Sum[], boolean[]]
    > = {
      // `made`: the documents the edits left, dropped newest first as the session does.
      'a commit: its step goes, and the Redo steps built on it': [
        (history) => {
          const made = [commitField(history, 'a', 1)]
          commitField(history, 'note', 'x')
          history.undoShared()
          return made
        },
        [false, false],
      ],
      'an Undo: the step can be undone again': [
        (history) => {
          commitField(history, 'a', 1)
          return [history.undoShared()!]
        },
        [true, false],
      ],
      'an Undo and the Redo after it: as before both': [
        (history) => {
          commitField(history, 'a', 1)
          return [history.undoShared()!, history.redoShared()!]
        },
        [true, false],
      ],
      'a commit and its Undo: no step left': [
        (history) => [commitField(history, 'a', 1), history.undoShared()!],
        [false, false],
      ],
    }
    for (const [key, [run, expected]] of Object.entries(cases)) {
      const { history } = replayHistory()
      const made = run(history)
      for (const document of [...made].reverse()) expect(history.dropStep(document), key).toBe(true)
      expect(steps(history), key).toEqual(expected)
    }
    // A step it does not know (made with replay off, or not a step's result).
    const { history } = replayHistory()
    expect(history.dropStep(history.currentDocument)).toBe(false)
  })

  it('reports a confirmed document’s change from the operations named, through the replays after it', () => {
    let validations = 0
    const kind: DocumentHistoryKind<Sum, object, string[]> = {
      ...SUM_DRAFT_KIND,
      validate: (document) => {
        validations++
        return SUM_KIND.validate(document)
      },
      compose: (first, second) => [...new Set([...first, ...second])],
      changesOfOps: (before, after, ops) =>
        ops.flatMap((op) =>
          op.op === 'set' && before[op.field[0] as keyof Sum] !== after[op.field[0] as keyof Sum]
            ? [op.field[0]]
            : [],
        ),
    }
    const { history } = replayHistory(kind)
    const before = history.currentDocument
    validations = 0
    const confirmed = history.applyConfirmed({ ...before, note: 'theirs', a: 0 }, [
      setField('note', 'theirs'),
      setField('a', 0),
    ])
    // A numbered document is not validated again, and counts as validated where it is saved.
    expect(validations).toBe(0)
    expect(validatedWith(confirmed, kind.validate)).toBe(true)
    expect(history.lastChanges).toEqual(['note'])
    expect(history.transitionChanges(before, confirmed)).toEqual(['note'])
    // A pending edit replayed on it: the two steps' change sets composed.
    history.replay([setField('a', 2)])
    expect(history.transitionChanges(before, history.currentDocument)).toEqual(
      expect.arrayContaining(['note', 'a', 'double']),
    )
  })
})

describe('edit sessions in replay mode (LDE-5)', () => {
  const edit = (history: DocumentHistory<Sum, object, string[]>, mutate: (d: Sum) => void) =>
    history.commit(history.preview((d) => mutate(d)))

  it('accepts a session as one step of its own changes, keeping a colleague’s between them', () => {
    const { history } = replayHistory()
    history.beginSession()
    edit(history, (d) => {
      d.a = 2
    })
    // A colleague's batch arrives while the session is open.
    history.applyConfirmed({ ...history.currentDocument, note: 'theirs' })
    edit(history, (d) => {
      d.c = 1
    })
    history.acceptSession()
    expect(history.currentDocument).toMatchObject({ a: 2, c: 1, note: 'theirs' })
    expect(history.undoShared()).toMatchObject({ a: 0, c: 0, double: 0, note: 'theirs' })
    expect(history.canUndo).toBe(false)
    expect(history.lastIntent).toEqual(expect.arrayContaining([setField('a', 0), setField('c', 0)]))
    expect(history.redoShared()).toMatchObject({ a: 2, c: 1, note: 'theirs' })
    // A dropped commit of the session leaves the rest of its step.
    const { history: other } = replayHistory()
    other.beginSession()
    const first = commitField(other, 'a', 3)
    commitField(other, 'note', 'mine')
    other.acceptSession()
    expect(other.dropStep(first)).toBe(true)
    expect(other.undoShared()).toMatchObject({ a: 3, note: '' })
    expect(other.canUndo).toBe(false)
  })

  it('cancels only the session’s own changes', () => {
    const { history } = replayHistory()
    history.beginSession()
    edit(history, (d) => {
      d.a = 2
    })
    history.applyConfirmed({ ...history.currentDocument, note: 'theirs' })
    expect(history.cancelSessionShared()).toMatchObject({ a: 0, double: 0, note: 'theirs' })
    expect(history.lastIntent).toContainEqual(setField('a', 0))
    expect(history.sessionOpen).toBe(false)
    expect(history.canUndo).toBe(false)
  })

  it('refuses a Finish whose start somebody else changed, and takes it again on request', () => {
    const { history } = replayHistory()
    const startedOn = history.currentDocument
    history.applyConfirmed({ ...startedOn, note: 'theirs' })
    const preview = history.preview((d) => {
      d.note = 'mine'
    })
    const refused = history.commit(preview, undefined, { startedOn })
    expect(refused).toMatchObject({
      status: 'rejected',
      errors: [SESSION_START_CHANGED],
      refusal: { name: 'ReplayRefused', reason: 'conflict', sketch: true },
    })
    // "Keep yours": the same preview, committed as a plain edit.
    expect(history.commit(preview).status).toBe('committed')
    expect(history.currentDocument.note).toBe('mine')
    expect(history.lastIntentGuarded).toBe(false)
    // A Finish whose fields nobody else changed commits, its intent guarded for a replay.
    const result = history.commit(
      history.preview((d) => {
        d.a = 1
      }),
      undefined,
      { startedOn },
    )
    expect(result.status).toBe('committed')
    expect(history.lastIntentGuarded).toBe(true)
  })
})
