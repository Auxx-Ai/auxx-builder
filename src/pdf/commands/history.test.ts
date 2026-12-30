import { describe, expect, it } from 'vitest'
import { createPdfDocument } from '../model/factory'
import { PdfHistory, runPdfCommand } from './history'
import { renamePdfDocument } from './rename'

const document = () =>
  createPdfDocument({
    assetId: 'b'.repeat(64),
    fileName: 'Sheet.pdf',
    byteLength: 10,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 210, heightMm: 297, rotation: 0 }],
  })

describe('PdfHistory', () => {
  it('renames as one undoable step', () => {
    const history = new PdfHistory(document())
    const result = renamePdfDocument(history, '  Level 1 ')
    expect(result.status).toBe('committed')
    expect(history.document.name).toBe('Level 1')
    expect(history.document.parentRevisionId).not.toBeNull()
    expect(history.undo()?.name).toBe('Sheet')
    expect(history.redo()?.name).toBe('Level 1')
  })

  it('refuses a blank name and an invalid result without a step', () => {
    const history = new PdfHistory(document())
    expect(renamePdfDocument(history, '   ').status).toBe('rejected')
    const invalid = runPdfCommand(history, (candidate) => {
      candidate.pages[0].rotation = 45 as never
    })
    expect(invalid.status).toBe('rejected')
    expect(history.canUndo).toBe(false)
  })

  it('refuses identity changes and reports no change', () => {
    const history = new PdfHistory(document())
    expect(runPdfCommand(history, (c) => void (c.documentId = 'other')).status).toBe('rejected')
    expect(renamePdfDocument(history, 'Sheet').status).toBe('no-change')
  })

  it('refuses to start from an invalid document', () => {
    expect(() => new PdfHistory({ ...document(), pages: [] })).toThrow()
  })
})

describe('PdfHistory view only (a cloud viewer)', () => {
  it('refuses every command, Undo and Redo with the reason until it lifts', () => {
    const history = new PdfHistory(document())
    renamePdfDocument(history, 'Level 1')
    history.setViewOnly('View only.')
    expect(renamePdfDocument(history, 'Level 2')).toEqual({
      status: 'rejected',
      errors: ['View only.'],
    })
    expect(runPdfCommand(history, (c) => void (c.name = 'Other'))).toEqual({
      status: 'rejected',
      errors: ['View only.'],
    })
    expect(history.undo()).toBeNull()
    expect(history.document.name).toBe('Level 1')
    history.setViewOnly(null)
    expect(renamePdfDocument(history, 'Level 2').status).toBe('committed')
  })
})
