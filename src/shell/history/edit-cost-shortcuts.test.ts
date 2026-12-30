/**
 * The shortcuts `DocumentHistory.run` takes to cut an edit's fixed cost (edit-freezes P4): the
 * candidate adopts the committed document's objects before validation, a no-op edit on a validated
 * document skips validation, and adoption alone tells a change apart from no change. Each keeps
 * what the edit reports, refuses and commits.
 */
import { describe, expect, it } from 'vitest'
import { adoptUnchanged, DocumentHistory, type DocumentHistoryKind } from './document-history'

interface Item {
  id: string
  size: number
  note?: string | Date
}
interface Doc {
  documentId: string
  revisionId: string
  parentRevisionId: string | null
  items: Record<string, Item>
  list: (number | null)[]
}
let ids = 0
/** Refuses a non-positive size and any key an item does not save, as the design's validation does. */
function validate(document: Doc): string[] {
  const errors: string[] = []
  for (const item of Object.values(document.items)) {
    if (!(item.size > 0)) errors.push(`${item.id}: invalid size`)
    for (const key of Object.keys(item))
      if (!['id', 'size', 'note'].includes(key)) errors.push(`${item.id}: unsupported field ${key}`)
    if ('note' in item && item.note === undefined) errors.push(`${item.id}: empty note`)
  }
  for (const entry of document.list)
    if (entry !== null && !Number.isFinite(entry)) errors.push('invalid list entry')
  return errors
}
function kind(check: (document: Doc) => string[] = validate): DocumentHistoryKind<Doc, object> {
  return {
    clone: (document) => structuredClone(document),
    validate: check,
    newId: () => `rev-${++ids}`,
    documentId: (document) => document.documentId,
    identityError: 'identity',
    defaultContext: { policyRevision: 'p', ruleRevision: 'r' },
    reconcile: () => {},
    release: () => {},
    refusalIds: () => undefined,
  }
}
const start = (): Doc => ({
  documentId: 'd',
  revisionId: 'r0',
  parentRevisionId: null,
  items: { a: { id: 'a', size: 1 }, b: { id: 'b', size: 2 } },
  list: [1, 2],
})

describe('DocumentHistory edit shortcuts', () => {
  it('reports no change for an edit that changes nothing, without validating again', () => {
    let validations = 0
    const history = new DocumentHistory(
      start(),
      kind((document) => {
        validations++
        return validate(document)
      }),
    )
    validations = 0
    expect(history.preview(() => {}).status).toBe('no-change')
    // Written back as it was: still no change.
    expect(history.preview((d) => void (d.items.a.size = 1)).status).toBe('no-change')
    expect(validations).toBe(0)
    expect(history.preview((d) => void (d.items.a.size = 3)).status).toBe('ready')
    expect(validations).toBe(1)
  })

  it('still refuses a no-op edit on a document no validation passed (taken from live editing)', () => {
    const history = new DocumentHistory(start(), kind())
    history.applyExternal({ ...start(), items: { a: { id: 'a', size: -1 } } })
    expect(history.preview(() => {})).toEqual({
      status: 'rejected',
      errors: ['a: invalid size'],
    })
  })

  it('validates a change in a record whose collection is otherwise unchanged', () => {
    const history = new DocumentHistory(start(), kind())
    expect(history.preview((d) => void (d.items.b.size = 0))).toEqual({
      status: 'rejected',
      errors: ['b: invalid size'],
    })
    const preview = history.preview((d) => void (d.items.b.size = 5))
    expect(preview.status).toBe('ready')
    if (preview.status !== 'ready') return
    // The unchanged record is the committed document's own; the changed one is the candidate's.
    expect(preview.candidate.items.a).toBe(history.currentDocument.items.a)
    expect(preview.candidate.items.b).not.toBe(history.currentDocument.items.b)
    const result = history.commit(preview)
    expect(result.status === 'committed' && result.document.items.b.size).toBe(5)
  })

  it('validates what the edit wrote where JSON writes it as the committed value', () => {
    const history = new DocumentHistory(start(), kind())
    // A key set to undefined in an otherwise unchanged record: JSON leaves it out, validation
    // reads it, so the edit is refused as when adoption came after validation.
    expect(history.preview((d) => void (d.items.a.note = undefined))).toEqual({
      status: 'rejected',
      errors: ['a: empty note'],
    })
    // A non-finite number where the committed list holds null: JSON writes both as null.
    const withNull = new DocumentHistory({ ...start(), list: [1, null] }, kind())
    expect(withNull.preview((d) => void (d.list[1] = Number.NaN))).toEqual({
      status: 'rejected',
      errors: ['invalid list entry'],
    })
    // A change elsewhere in the same edit does not hide it.
    expect(
      history.preview((d) => {
        d.items.a.note = undefined
        d.items.b.size = 4
      }),
    ).toEqual({ status: 'rejected', errors: ['a: empty note'] })
  })

  it('tells changes from no change through values that are not plain data', () => {
    const history = new DocumentHistory(
      { ...start(), items: { a: { id: 'a', size: 1, note: '2026-01-01T00:00:00.000Z' } } },
      kind(() => []),
    )
    // A date that writes the committed string: no change.
    expect(
      history.preview((d) => void (d.items.a.note = new Date('2026-01-01T00:00:00.000Z'))).status,
    ).toBe('no-change')
    expect(
      history.preview((d) => void (d.items.a.note = new Date('2026-02-01T00:00:00.000Z'))).status,
    ).toBe('ready')
  })

  it('reports a ready edit for any change adoption finds', () => {
    const history = new DocumentHistory(start(), kind())
    expect(history.preview((d) => void (d.list = [1, 2, 3])).status).toBe('ready')
    expect(history.preview((d) => void delete d.items.b).status).toBe('ready')
    expect(
      history.preview((d) => {
        const { a, b } = d.items
        d.items = { b, a }
      }).status,
    ).toBe('ready')
  })
})

describe('adoptUnchanged', () => {
  it('puts the base objects in the candidate wherever they write the same, at every depth', () => {
    const base = Object.freeze({
      same: Object.freeze({ deep: Object.freeze({ x: 1 }) }),
      changed: Object.freeze({ kept: Object.freeze([1, 2]), value: 1 }),
      list: Object.freeze([Object.freeze({ y: 1 }), Object.freeze({ y: 2 })]),
    })
    const candidate = structuredClone(base) as {
      same: { deep: { x: number } }
      changed: { kept: number[]; value: number }
      list: { y: number }[]
    }
    candidate.changed.value = 2
    candidate.list[1].y = 3
    expect(adoptUnchanged(base, candidate)).toBe(candidate)
    expect(candidate.same).toBe(base.same)
    expect(candidate.changed).not.toBe(base.changed)
    expect(candidate.changed.kept).toBe(base.changed.kept)
    expect(candidate.list[0]).toBe(base.list[0])
    expect(candidate.list[1]).not.toBe(base.list[1])
    expect(candidate).toEqual({
      ...structuredClone(base),
      changed: { kept: [1, 2], value: 2 },
      list: [{ y: 1 }, { y: 3 }],
    })
  })

  it('returns the base for a candidate the same throughout, which then holds its objects', () => {
    const base = Object.freeze({ a: Object.freeze({ b: 1 }), c: Object.freeze([1]) })
    const candidate = structuredClone(base)
    expect(adoptUnchanged(base, candidate)).toBe(base)
    expect(candidate.a).toBe(base.a)
    expect(candidate.c).toBe(base.c)
  })
})
