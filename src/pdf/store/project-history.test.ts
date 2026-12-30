/**
 * The project history kind: a shallow clone, validation that skips frozen sheets already checked
 * under the same setup, a step spanning sheets, and Undo/Redo that apply only the touched sheets; a
 * sheet a step's side does not hold reads as loaded (not deleted). The register: checked once per
 * register, diffed as the setup, its touched sheets.
 */
import { describe, expect, it, vi } from 'vitest'
import { emptySheetContent } from './project-content'
import type { ProjectSheet } from '../../persistence/project-register'
import {
  EMPTY_REGISTER,
  ProjectHistory,
  type ProjectHistoryDocument,
  type ProjectRegisterState,
  projectHistoryKind,
  rebaseProjectStep,
  registerChanged,
  touchedRegisterSheets,
  touchedSheets,
} from './project-history'
import { defaultProjectSetup } from './project-setup'
import type { ProjectSheetContent } from './project-types'

const sheet = (n: number): ProjectSheetContent =>
  Object.freeze({ ...emptySheetContent(n), markups: [] })

const SETUP = defaultProjectSetup()

function documentOf(sheets: Record<string, ProjectSheetContent> = {}): ProjectHistoryDocument {
  return {
    revisionId: 'r0',
    parentRevisionId: null,
    projectId: 'p',
    setupRevision: 0,
    setup: SETUP,
    register: EMPTY_REGISTER,
    sheets,
  }
}

const registerSheet = (id: string, issueId: string): ProjectSheet => ({
  id,
  number: id.toUpperCase(),
  revisions: [{ documentId: 'vol', pageId: `page-${id}-${issueId}`, issueId }],
})

const registerOf = (sheets: ProjectSheet[]): ProjectRegisterState =>
  Object.freeze({
    sheets,
    issues: [{ id: 'issue-1', name: 'Issue 1', date: '2026-09-01', documentIds: ['vol'] }],
  })

describe('the project history kind', () => {
  it('clones shallowly: the setup and every sheet shared', () => {
    const kind = projectHistoryKind({ setupErrors: () => [], sheetErrors: () => [] })
    const a = sheet(1)
    const document = documentOf({ a })
    const copy = kind.clone(document)
    expect(copy).not.toBe(document)
    expect(copy.sheets).not.toBe(document.sheets)
    expect(copy.sheets.a).toBe(a)
    expect(copy.setup).toBe(document.setup)
  })

  it('validates a frozen sheet once per setup, an unfrozen one every time', () => {
    const sheetErrors = vi.fn(() => [])
    const kind = projectHistoryKind({ setupErrors: () => [], sheetErrors })
    const document = documentOf({ a: sheet(1), b: { ...emptySheetContent(2) } })
    expect(kind.validate(document)).toEqual([])
    expect(kind.validate(document)).toEqual([])
    // a (frozen) once, b (not frozen) twice.
    expect(sheetErrors).toHaveBeenCalledTimes(3)
    // A new setup checks every sheet again.
    kind.validate({ ...document, setup: defaultProjectSetup() })
    expect(sheetErrors).toHaveBeenCalledTimes(5)
  })

  it('refuses a document with a sheet or a setup that does not validate', () => {
    const kind = projectHistoryKind({
      setupErrors: (setup) => (setup.layers.length ? [] : ['No layer.']),
      sheetErrors: (_setup, id) => (id === 'bad' ? ['Bad sheet.'] : []),
    })
    expect(kind.validate(documentOf({ bad: sheet(1) }))).toEqual(['Bad sheet.'])
    const setup = { ...defaultProjectSetup(), layers: [] }
    expect(kind.validate({ ...documentOf(), setup })).toEqual(['No layer.'])
  })
})

describe('touched sheets and the rebase', () => {
  it('a step touches the sheets its sides hold as different objects', () => {
    const a = sheet(1)
    const b = sheet(2)
    const from = documentOf({ a, b })
    const to = documentOf({ a, b: sheet(3), c: sheet(4) })
    expect(touchedSheets(from, to).sort()).toEqual(['b', 'c'])
  })

  it('applies a step to the touched sheets only, keeping later edits of other sheets', () => {
    const a = sheet(1)
    const from = documentOf({ a })
    const to = documentOf({ a: sheet(2), b: sheet(3) })
    const other = sheet(9)
    const current = { ...to, sheets: { ...to.sheets, c: other } }
    // Undo: to → from. `b` was first edited by the step: it reads as loaded again (absent).
    const undone = rebaseProjectStep(current, to, from)
    expect(undone.sheets.a).toBe(a)
    expect('b' in undone.sheets).toBe(false)
    expect(undone.sheets.c).toBe(other)
    expect(undone.setup).toBe(current.setup)
    // A step with nothing touched leaves the document as it is.
    expect(rebaseProjectStep(current, from, from)).toBe(current)
  })

  it('applies the setup when the step changed it', () => {
    const from = documentOf()
    const to = { ...from, setup: defaultProjectSetup(), setupRevision: 3 }
    const next = rebaseProjectStep(from, from, to)
    expect(next.setup).toBe(to.setup)
    expect(next.setupRevision).toBe(3)
  })

  it('a ProjectHistory step spans sheets; Undo and Redo go through the rebase', () => {
    const history = new ProjectHistory(documentOf(), {
      setupErrors: () => [],
      sheetErrors: () => [],
    })
    const preview = history.preview((candidate) => {
      const sheets = candidate.sheets as Record<string, ProjectSheetContent>
      sheets.a = sheet(1)
      sheets.b = sheet(2)
    })
    expect(history.commit(preview).status).toBe('committed')
    expect(Object.keys(history.currentDocument.sheets).sort()).toEqual(['a', 'b'])
    history.undoShared()
    expect(history.currentDocument.sheets).toEqual({})
    history.redoShared()
    expect(Object.keys(history.currentDocument.sheets).sort()).toEqual(['a', 'b'])
  })
})

describe('the register in the history (IO-5)', () => {
  it('checks a frozen register once and every sheet under it', () => {
    const registerErrors = vi.fn((register: ProjectRegisterState) =>
      register.sheets.length > 2 ? ['Too many.'] : [],
    )
    const sheetErrors = vi.fn(() => [])
    const kind = projectHistoryKind({ setupErrors: () => [], sheetErrors, registerErrors })
    const register = registerOf([registerSheet('a', 'issue-1')])
    const document = { ...documentOf({ a: sheet(1) }), register }
    expect(kind.validate(document)).toEqual([])
    expect(kind.validate(document)).toEqual([])
    expect(registerErrors).toHaveBeenCalledTimes(1)
    // The sheet is checked under the register it is given.
    expect(sheetErrors).toHaveBeenCalledTimes(1)
    expect(sheetErrors.mock.calls[0]).toContain(register)
    // A new register checks every sheet again; a refused one refuses the document.
    const other = registerOf([registerSheet('a', 'issue-1'), registerSheet('b', 'issue-1')])
    expect(kind.validate({ ...document, register: other })).toEqual([])
    expect(sheetErrors).toHaveBeenCalledTimes(2)
    const bad = registerOf(['a', 'b', 'c'].map((id) => registerSheet(id, 'issue-1')))
    expect(kind.validate({ ...document, register: bad })).toEqual(['Too many.'])
  })

  it('a register step touches the sheets its registers hold as different objects', () => {
    const a = registerSheet('a', 'issue-1')
    const b = registerSheet('b', 'issue-1')
    const before = registerOf([a, b])
    const after = registerOf([a, registerSheet('b', 'issue-2'), registerSheet('c', 'issue-2')])
    expect(touchedRegisterSheets(before, after)).toEqual(['b', 'c'])
    // A removed sheet is touched too.
    expect(touchedRegisterSheets(before, registerOf([a]))).toEqual(['b'])
    expect(touchedRegisterSheets(before, before)).toEqual([])
  })

  it('Undo and Redo apply the register when the step changed it, keeping later edits', () => {
    const before = registerOf([registerSheet('a', 'issue-1')])
    const after = registerOf([registerSheet('a', 'issue-2')])
    const from = { ...documentOf({ a: sheet(1) }), register: before }
    const to = { ...documentOf({ a: sheet(2) }), register: after }
    expect(registerChanged(from, to)).toBe(true)
    const other = sheet(9)
    const current = { ...to, sheets: { ...to.sheets, c: other } }
    const undone = rebaseProjectStep(current, to, from)
    expect(undone.register).toBe(before)
    expect(undone.sheets.a).toBe(from.sheets.a)
    expect(undone.sheets.c).toBe(other)
    // A step that did not change the register leaves the current one.
    const records = rebaseProjectStep(undone, from, { ...from, sheets: { a: sheet(3) } })
    expect(records.register).toBe(before)
  })

  it('ProjectHistory names the step Undo and Redo would take', () => {
    const history = new ProjectHistory(documentOf(), {
      setupErrors: () => [],
      sheetErrors: () => [],
    })
    expect(history.undoStep).toBeUndefined()
    const register = registerOf([registerSheet('a', 'issue-1')])
    const preview = history.preview((candidate) => {
      ;(candidate as { register: ProjectRegisterState }).register = register
    })
    expect(history.commit(preview).status).toBe('committed')
    expect(history.undoStep?.after.register).toBe(register)
    expect(history.undoStep?.before.register).toBe(EMPTY_REGISTER)
    history.undoShared()
    expect(history.currentDocument.register).toBe(EMPTY_REGISTER)
    expect(history.undoStep).toBeUndefined()
    expect(history.redoStep?.after.register).toBe(register)
    history.redoShared()
    expect(history.currentDocument.register).toBe(register)
  })
})
