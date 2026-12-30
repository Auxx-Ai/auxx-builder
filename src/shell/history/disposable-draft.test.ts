import { describe, expect, it } from 'vitest'
import { disposableBase, spoilDraft, withDisposableDraft } from './disposable-draft'
import { DocumentHistory, type DocumentHistoryKind } from './document-history'

interface Doc {
  documentId: string
  revisionId: string
  parentRevisionId: string | null
  items: Record<string, { value: number }>
}
let ids = 0
let clones = 0
const KIND: DocumentHistoryKind<Doc, object> = {
  clone: (document) => {
    clones += 1
    return structuredClone(document)
  },
  validate: () => [],
  newId: () => `rev-${++ids}`,
  documentId: (document) => document.documentId,
  identityError: 'identity',
  defaultContext: { policyRevision: 'p', ruleRevision: 'r' },
  reconcile: () => {},
  release: () => {},
  refusalIds: () => undefined,
}
const start = (): Doc => ({
  documentId: 'd',
  revisionId: 'r0',
  parentRevisionId: null,
  items: { a: { value: 1 }, b: { value: 2 } },
})

/** A command as `pipingEdit` is: in place on a held candidate, else on its own copy. */
function command(doc: Doc, value: number, fail = false): void {
  const change = (target: Doc) => {
    target.items.a.value = value
    if (fail) throw new Error('refused')
  }
  if (disposableBase(doc)) {
    try {
      change(doc)
    } catch (error) {
      spoilDraft(doc)
      throw error
    }
    return
  }
  const copy = structuredClone(doc)
  change(copy)
  Object.assign(doc, copy)
}

describe('disposable drafts', () => {
  it('holds the candidate only inside its scope, with its base', () => {
    const draft = start()
    const base = start()
    expect(disposableBase(draft)).toBeUndefined()
    const spoiled = withDisposableDraft(draft, base, () => {
      expect(disposableBase(draft)).toBe(base)
      expect(disposableBase(base)).toBeUndefined()
    })
    expect(spoiled).toBe(false)
    expect(disposableBase(draft)).toBeUndefined()
  })

  it('a commit copies the document once and keeps the records the edit did not change', () => {
    const history = new DocumentHistory(start(), KIND)
    const before = history.currentDocument
    clones = 0
    const preview = history.preview((candidate) => {
      const items = candidate.items
      command(candidate, 5)
      // Changed in place: no second copy replaced the candidate's records.
      expect(candidate.items).toBe(items)
    })
    const result = history.commit(preview)
    expect(clones).toBe(1)
    expect(result.status).toBe('committed')
    const after = history.currentDocument
    expect(after.items.a.value).toBe(5)
    expect(after.items.b).toBe(before.items.b)
  })

  it('a refused command leaves the committed document as it was', () => {
    const history = new DocumentHistory(start(), KIND)
    const before = history.currentDocument
    const preview = history.preview((candidate) => command(candidate, 9, true))
    expect(preview).toEqual({ status: 'rejected', errors: ['refused'] })
    expect(history.currentDocument).toBe(before)
    expect(before.items.a.value).toBe(1)
  })

  it('runs an edit that swallowed an in-place refusal again on a fresh copy', () => {
    const history = new DocumentHistory(start(), KIND)
    const before = history.currentDocument
    let runs = 0
    const preview = history.preview((candidate) => {
      runs += 1
      try {
        command(candidate, 9, true)
      } catch {
        // The edit goes on without the refused command.
      }
      candidate.items.b.value = 3
    })
    expect(runs).toBe(2)
    expect(history.commit(preview).status).toBe('committed')
    const after = history.currentDocument
    // The refused command's half-change is gone; the rest of the edit is kept.
    expect(after.items.a.value).toBe(1)
    expect(after.items.b.value).toBe(3)
    expect(before.items.a.value).toBe(1)
    expect(history.undo()?.items.b.value).toBe(2)
  })
})
