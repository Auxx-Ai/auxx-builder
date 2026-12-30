import { describe, expect, it, vi } from 'vitest'
import {
  DocumentHistory,
  type DocumentHistoryKind,
  samePlainData,
  validatedWith,
  vouchValidated,
} from './document-history'

interface Doc {
  documentId: string
  revisionId: string
  parentRevisionId: string | null
  a: number
  /** Stands for a link's loaded snapshot: present only once "placed". */
  loaded?: string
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
const start = (): Doc => ({ documentId: 'd', revisionId: 'r0', parentRevisionId: null, a: 0 })
const commit = (history: DocumentHistory<Doc>, mutate: (d: Doc) => void, mergeTag?: string) =>
  history.commit(
    history.preview((d) => mutate(d)),
    undefined,
    mergeTag ? { mergeTag } : {},
  )
const reload = (d: Doc) => {
  if (d.loaded !== undefined) d.loaded = 'new'
}

describe('DocumentHistory.applyOutsideUndo', () => {
  it('changes the current document without an undo step and in every undo and redo step', () => {
    const history = new DocumentHistory(start(), KIND)
    commit(history, (d) => {
      d.loaded = 'old'
    })
    commit(history, (d) => {
      d.a = 1
    })
    commit(history, (d) => {
      d.a = 2
    })
    history.undo()
    const before = history.currentDocument
    const result = history.applyOutsideUndo(reload)
    expect(result).toBe(history.currentDocument)
    expect(Object.isFrozen(result)).toBe(true)
    expect(result.revisionId).not.toBe(before.revisionId)
    expect(result).toMatchObject({ a: 1, loaded: 'new' })
    // Redo, then Undo back past the step: the older loaded snapshot never returns.
    expect(history.redo()).toMatchObject({ a: 2, loaded: 'new' })
    expect(history.undo()).toMatchObject({ a: 1, loaded: 'new' })
    expect(history.undo()).toMatchObject({ a: 0, loaded: 'new' })
    // A step from before the change existed is left as it was.
    expect(history.undo()).toMatchObject({ a: 0 })
    expect(history.currentDocument.loaded).toBeUndefined()
    expect(history.canUndo).toBe(false)
  })

  it('takes no undo step, keeps the current document when nothing changes and drops a preview', () => {
    const history = new DocumentHistory(start(), KIND)
    commit(history, (d) => {
      d.a = 1
    })
    const current = history.currentDocument
    expect(history.applyOutsideUndo(reload)).toBe(current)
    commit(history, (d) => {
      d.loaded = 'old'
    })
    const preview = history.preview((d) => {
      d.a = 5
    })
    history.applyOutsideUndo(reload)
    expect(history.commit(preview).status).toBe('stale')
    history.undo()
    expect(history.currentDocument).toMatchObject({ a: 1 })
    expect(history.currentDocument.loaded).toBeUndefined()
  })

  it('keeps a merge run joining its step after the change', () => {
    const history = new DocumentHistory(start(), KIND)
    commit(history, (d) => {
      d.loaded = 'old'
    })
    commit(history, (d) => void (d.a = 1), 'nudge')
    history.applyOutsideUndo(reload)
    commit(history, (d) => void (d.a = 2), 'nudge')
    // One Undo reverts the whole run.
    expect(history.undo()).toMatchObject({ a: 0, loaded: 'new' })
  })
})

describe('validatedWith after Undo and Redo', () => {
  it('counts an Undo or Redo of validated documents as validated, so saving it does not validate again', () => {
    const validate = vi.fn((_document: Doc) => [] as string[])
    const history = new DocumentHistory(start(), { ...KIND, validate })
    expect(history.commit(history.preview((d) => void (d.a = 5))).status).toBe('committed')
    const undone = history.undoShared()
    expect(undone?.a).not.toBe(5)
    expect(validatedWith(undone, validate)).toBe(true)
    const redone = history.redoShared()
    expect(redone?.a).toBe(5)
    expect(validatedWith(redone, validate)).toBe(true)
    // Another validation never vouches for them.
    expect(validatedWith(redone, () => [])).toBe(false)
  })
})

describe('vouchValidated', () => {
  /** A history whose validation is counted; the reference holds `a: 5`, validated elsewhere. */
  function setup() {
    const validate = vi.fn((_document: Doc) => [] as string[])
    const history = new DocumentHistory(start(), { ...KIND, validate })
    validate.mockClear()
    return { history, validate }
  }

  it('skips validating a candidate that holds exactly the vouched data', () => {
    const { history, validate } = setup()
    const reference = { ...history.document, a: 5 }
    const preview = history.preview((d) => {
      d.a = 5
      vouchValidated(d, structuredClone(reference), validate)
    })
    expect(history.commit(preview).status).toBe('committed')
    expect(validate).not.toHaveBeenCalled()
  })

  it('validates a candidate changed after the vouch, or vouched with another validation', () => {
    const { history, validate } = setup()
    const reference = { ...history.document, a: 5 }
    history.preview((d) => {
      d.a = 5
      vouchValidated(d, structuredClone(reference), validate)
      d.loaded = 'more'
    })
    expect(validate).toHaveBeenCalledTimes(1)
    history.preview((d) => {
      d.a = 5
      vouchValidated(d, structuredClone(reference), () => [])
    })
    expect(validate).toHaveBeenCalledTimes(2)
  })
})

describe('vouchValidated with the revision it was reconciled against (RIR-1b)', () => {
  /** A reconciler that derives `loaded` from the committed document, so a stale result differs. */
  const derive = (base: Doc, candidate: Doc) => {
    candidate.loaded = `derived:${base.a}`
  }
  /** The clone path (no draft) and the copy-on-write draft path. */
  const paths: [string, Partial<DocumentHistoryKind<Doc, object, string[]>>][] = [
    ['a copy', {}],
    [
      'a draft',
      {
        draft: (base) => {
          const candidate = { ...base }
          const changed = () => (['a', 'loaded'] as const).filter((k) => base[k] !== candidate[k])
          return {
            candidate,
            changes: changed,
            finish: () => (changed().length ? { ...candidate } : base),
          }
        },
        validateChanges: (document) => validateSpy(document),
      },
    ],
  ]
  let validateSpy = vi.fn((_document: Doc) => [] as string[])
  function setup(overrides: Partial<DocumentHistoryKind<Doc, object, string[]>>) {
    const validate = vi.fn((_document: Doc) => [] as string[])
    validateSpy = validate
    const reconcile = vi.fn<DocumentHistoryKind<Doc, object, string[]>['reconcile']>(derive)
    const kind = {
      ...(KIND as unknown as DocumentHistoryKind<Doc, object, string[]>),
      validate,
      reconcile,
      ...overrides,
    }
    const history = new DocumentHistory(start(), kind)
    validate.mockClear()
    // What the worker made: the edit (`a: 5`) reconciled against the committed document.
    const reference = { ...history.document, a: 5 }
    derive(history.document, reference)
    return { history, kind, validate, reconcile, reference }
  }

  it('skips the reconcilers and validation on %s at the vouched revision, committing what a normal edit commits', () => {
    for (const [_path, overrides] of paths) {
      const { history, kind, validate, reconcile, reference } = setup(overrides)
      const revision = history.currentDocument.revisionId
      const preview = history.preview((d) => {
        Object.assign(d, structuredClone(reference))
        vouchValidated(d, structuredClone(reference), validate, revision)
      })
      expect(history.commit(preview).status).toBe('committed')
      expect(reconcile).not.toHaveBeenCalled()
      expect(validate).not.toHaveBeenCalled()
      // The same edit without a voucher: reconciled and validated, the same document.
      const plain = new DocumentHistory(start(), kind)
      plain.commit(plain.preview((d) => void (d.a = 5)))
      expect(reconcile).toHaveBeenCalled()
      const strip = ({ revisionId: _r, parentRevisionId: _p, ...rest }: Doc) => rest
      expect(strip(history.currentDocument)).toEqual(strip(plain.currentDocument))
    }
  })

  it('runs both on %s at another revision, or for a candidate changed before the reconcilers', () => {
    for (const [_path, overrides] of paths) {
      const { history, validate, reconcile, reference } = setup(overrides)
      const stale = history.currentDocument.revisionId
      // The design moved on (`a: 1`): the reference was reconciled against the revision before.
      commit(history, (d) => void (d.a = 1))
      reconcile.mockClear()
      validate.mockClear()
      history.preview((d) => {
        // The content only, as `replaceDesignContent`: the candidate keeps its revision ids.
        Object.assign(d, { a: reference.a, loaded: reference.loaded })
        vouchValidated(d, structuredClone(reference), validate, stale)
      })
      expect(reconcile).toHaveBeenCalledTimes(1)
      expect(validate).toHaveBeenCalledTimes(1)
      // At the vouched revision, but changed after the vouch (a design option stamp, say).
      const at = { ...history.currentDocument, a: 5, loaded: 'derived:1' }
      history.preview((d) => {
        Object.assign(d, { a: at.a, loaded: at.loaded })
        vouchValidated(d, structuredClone(at), validate, history.currentDocument.revisionId)
        d.a = 6
      })
      expect(reconcile).toHaveBeenCalledTimes(2)
      expect(validate).toHaveBeenCalledTimes(2)
    }
  })
})

describe('samePlainData', () => {
  it('counts every own key, its order, and values JSON writes alike', () => {
    expect(samePlainData({ a: [1, { b: 'x' }] }, { a: [1, { b: 'x' }] })).toBe(true)
    expect(samePlainData({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false)
    expect(samePlainData({ a: undefined }, {})).toBe(false)
    expect(samePlainData({ a: -0 }, { a: 0 })).toBe(false)
    // A hole is not an undefined element.
    const holed = [1, undefined, 3]
    delete holed[1]
    expect(samePlainData(holed, [1, undefined, 3])).toBe(false)
    expect(samePlainData({ a: NaN }, { a: NaN })).toBe(true)
  })

  it('never calls data that is not plain the same', () => {
    expect(samePlainData({ m: new Map() }, { m: new Map() })).toBe(false)
    expect(samePlainData({ d: new Date(0) }, { d: new Date(0) })).toBe(false)
  })
})

describe('DocumentHistory with a copy-on-write draft (HistoryDraft)', () => {
  /** A change set of the fake kind: the top-level keys that differ. */
  const differing = (before: Doc, after: Doc): string[] =>
    (['a', 'loaded'] as const).filter((key) => before[key] !== after[key])
  const drafts: Doc[] = []
  const draftKind = (
    overrides: Partial<DocumentHistoryKind<Doc, object, string[]>> = {},
  ): DocumentHistoryKind<Doc, object, string[]> => ({
    ...(KIND as unknown as DocumentHistoryKind<Doc, object, string[]>),
    draft(base) {
      const candidate = { ...base }
      drafts.push(candidate)
      return {
        candidate,
        changes: () => differing(base, candidate),
        finish: () => (differing(base, candidate).length ? { ...candidate } : base),
      }
    },
    diff: differing,
    ...overrides,
  })

  it('edits the draft, hands its changes to the reconcilers and validation, and commits them (+7 cases)', () => {
    // edits the draft, hands its changes to the reconcilers and validation, and commits them
    {
      drafts.length = 0
      const reconcile = vi.fn<DocumentHistoryKind<Doc, object, string[]>['reconcile']>(
        (_base, candidate) => {
          candidate.loaded = 'derived'
        },
      )
      const validate = vi.fn(() => [])
      const validateChanges = vi.fn((_document: Doc, _base: Doc, _changes: string[]) => [])
      const history = new DocumentHistory(
        start(),
        draftKind({ reconcile, validate, validateChanges }),
      )
      validate.mockClear()
      const base = history.currentDocument
      const preview = history.preview((d) => {
        expect(d).toBe(drafts[0])
        d.a = 1
      })
      if (preview.status !== 'ready') throw new Error(preview.status)
      expect(reconcile.mock.calls[0]?.[4]).toEqual(['a'])
      expect(validate).not.toHaveBeenCalled()
      expect(validateChanges).toHaveBeenCalledWith(preview.candidate, base, ['a', 'loaded'])
      // The finished document, not the draft's candidate.
      expect(preview.candidate).not.toBe(drafts[0])
      expect(Object.isFrozen(preview.candidate)).toBe(true)
      const result = history.commit(preview)
      expect(result).toMatchObject({ status: 'committed', changes: ['a', 'loaded'] })
      expect(history.lastChanges).toEqual(['a', 'loaded'])
      history.undoShared()
      expect(history.lastChanges).toEqual(['a', 'loaded'])
      expect(history.currentDocument.a).toBe(0)
    }
    // validates a move preview with its changes at the commit, and calls an unchanged draft no change
    {
      const validateChanges = vi.fn((_document: Doc, _base: Doc, _changes: string[]) => [])
      const history = new DocumentHistory(start(), draftKind({ validateChanges }))
      expect(history.preview(() => {}).status).toBe('no-change')
      const preview = history.preview(
        (d) => {
          d.a = 2
        },
        undefined,
        { phase: 'move' },
      )
      expect(validateChanges).not.toHaveBeenCalled()
      expect(history.commit(preview)).toMatchObject({ status: 'committed', changes: ['a'] })
      expect(validateChanges).toHaveBeenCalledTimes(1)
      expect(validateChanges.mock.calls[0]?.[2]).toEqual(['a'])
    }
    // runs the edit again on a full copy when a structuredClone meets the draft
    {
      const history = new DocumentHistory(start(), draftKind())
      let runs = 0
      const preview = history.preview((d) => {
        runs++
        if (runs === 1) throw new DOMException('proxy', 'DataCloneError')
        d.a = 3
      })
      expect(runs).toBe(2)
      const result = history.commit(preview)
      expect(result).toMatchObject({ status: 'committed' })
      expect(result.status === 'committed' && result.changes).toBeUndefined()
      expect(history.currentDocument.a).toBe(3)
    }
    // falls back as well when a command throws the clone error again as its own message
    {
      const history = new DocumentHistory(start(), draftKind())
      let runs = 0
      const preview = history.preview((d) => {
        runs++
        if (runs === 1) throw new Error('#<Object> could not be cloned.')
        d.a = 5
      })
      expect(runs).toBe(2)
      expect(history.commit(preview)).toMatchObject({ status: 'committed' })
      expect(history.currentDocument.a).toBe(5)
    }
    // keeps the commit result of a kind without a draft as it was
    {
      const history = new DocumentHistory(start(), KIND)
      const result = commit(history, (d) => {
        d.a = 4
      })
      expect(result).toEqual({ status: 'committed', document: history.currentDocument })
      expect(history.lastChanges).toBeUndefined()
    }
    // reports Undo by the step's inverted change set and a merged step's composed one, with no diff
    {
      const diff = vi.fn(differing)
      const history = new DocumentHistory(
        start(),
        draftKind({
          diff,
          invert: (changes) => changes.map((key) => `undo:${key}`),
          compose: (first, second) => [...new Set([...first, ...second])],
        }),
      )
      commit(history, (d) => {
        d.a = 1
      })
      commit(
        history,
        (d) => {
          d.loaded = 'x'
        },
        'run',
      )
      commit(
        history,
        (d) => {
          d.a = 2
        },
        'run',
      )
      history.undoShared()
      expect(history.lastChanges).toEqual(['undo:loaded', 'undo:a'])
      expect(history.currentDocument).toMatchObject({ a: 1 })
      expect(history.currentDocument.loaded).toBeUndefined()
      history.redoShared()
      expect(history.lastChanges).toEqual(['loaded', 'a'])
      expect(diff).not.toHaveBeenCalled()
    }
    // diffs an Undo or Redo whose step does not meet the current document (a commit that is no step)
    {
      const diff = vi.fn(differing)
      const history = new DocumentHistory(
        start(),
        draftKind({ diff, invert: (changes) => changes.map((key) => `undo:${key}`) }),
      )
      commit(history, (d) => {
        d.a = 1
      })
      history.commit(
        history.preview((d) => {
          d.loaded = 'x'
        }),
        undefined,
        { undoable: false },
      )
      history.undoShared()
      expect(history.lastChanges).toEqual(['a', 'loaded'])
      expect(diff).toHaveBeenCalledTimes(1)
      history.commit(
        history.preview((d) => {
          d.loaded = 'z'
        }),
        undefined,
        { undoable: false },
      )
      history.redoShared()
      expect(history.lastChanges).toEqual(['a', 'loaded'])
      expect(diff).toHaveBeenCalledTimes(2)
    }
    // freezes a candidate through the kind, walking only what it left unfrozen
    {
      const freezeChanged = vi.fn((candidate: Doc) => {
        Object.freeze(candidate)
      })
      const history = new DocumentHistory(start(), draftKind({ freezeChanged }))
      const base = history.currentDocument
      const preview = history.preview((d) => {
        d.a = 1
      })
      if (preview.status !== 'ready') throw new Error(preview.status)
      expect(freezeChanged).toHaveBeenCalledWith(preview.candidate, base, ['a'])
      expect(Object.isFrozen(preview)).toBe(true)
    }
  })
})
