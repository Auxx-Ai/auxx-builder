import { describe, expect, it } from 'vitest'
import {
  handOffPageToPdf,
  handOffSetToPdf,
  handOffToDesign,
  handOffToPdf,
  hasDesignHandoff,
  isPdfFile,
  onDesignHandoff,
  onPdfHandoff,
  takeDesignHandoff,
  takePageHandoff,
  takePdfHandoff,
  takeSetHandoff,
} from './document-handoff'
import { announcePdfIntake, onPdfIntake } from './pdf-intake'
import type { PdfIntake } from './pdf-intake'

const file = (name: string, type = '') => new File(['x'], name, { type })

describe('document handoff', () => {
  it('hands files to the PDF app once', () => {
    const files = [file('a.pdf')]
    handOffToPdf(files)
    expect(takePdfHandoff()).toEqual(files)
    expect(takePdfHandoff()).toEqual([])
  })

  it('hands a set to the PDF app once, telling a PDF app already shown', () => {
    let heard = 0
    const stop = onPdfHandoff(() => heard++)
    handOffSetToPdf('set-1')
    stop()
    expect(heard).toBe(1)
    const first = takeSetHandoff()
    expect(first).toEqual({ id: 'set-1' })
    expect(takeSetHandoff()).toBeNull()
    handOffSetToPdf('set-1')
    // A new object per request, so asking for the same set again is seen.
    expect(takeSetHandoff()).not.toBe(first)
  })

  it('hands a sheet to the PDF app once, telling a PDF app already shown (PRM-10)', () => {
    let heard = 0
    const stop = onPdfHandoff(() => heard++)
    handOffPageToPdf({ documentId: 'pdf-1', pageId: 'page-3' })
    stop()
    expect(heard).toBe(1)
    const first = takePageHandoff()
    expect(first).toEqual({ documentId: 'pdf-1', pageId: 'page-3' })
    expect(takePageHandoff()).toBeNull()
    handOffPageToPdf({ documentId: 'pdf-1', pageId: 'page-3' })
    // A new object per request, so the same sheet asked again is shown again.
    expect(takePageHandoff()).not.toBe(first)
    // A register sheet keeps its sheet id.
    handOffPageToPdf({ sheetId: 'sheet-1', documentId: 'sf-x', pageId: 'sf-x-p0' })
    expect(takePageHandoff()).toEqual({ sheetId: 'sheet-1', documentId: 'sf-x', pageId: 'sf-x-p0' })
  })

  it('hands work to the design app once', () => {
    expect(hasDesignHandoff()).toBe(false)
    handOffToDesign({ library: true })
    expect(hasDesignHandoff()).toBe(true)
    expect(takeDesignHandoff()).toEqual({ files: [], library: true })
    expect(takeDesignHandoff()).toBeNull()
    const backup = file('d.auxx')
    handOffToDesign({ files: [backup] })
    expect(takeDesignHandoff()).toEqual({ files: [backup], library: false })
    handOffToDesign({ newDesign: true })
    expect(takeDesignHandoff()).toEqual({ files: [], library: false, newDesign: true })
  })

  it('knows a PDF by its name or type', () => {
    expect(isPdfFile(file('Set.PDF'))).toBe(true)
    expect(isPdfFile(file('blob', 'application/pdf'))).toBe(true)
    expect(isPdfFile(file('d.auxx'))).toBe(false)
  })

  it('tells a design app kept mounted of work handed to it (ASW-6)', () => {
    let heard = 0
    const stop = onDesignHandoff(() => heard++)
    handOffToDesign({ newDesign: true })
    stop()
    handOffToDesign({ library: true })
    expect(heard).toBe(1)
    expect(takeDesignHandoff()).toEqual({ files: [], library: true })
  })
})

describe('pdf-intake', () => {
  /* New PDF members announced to the PDF side. */

  describe('announcePdfIntake', () => {
    it('holds announcements until a listener comes, then hands them over and passes the rest', () => {
      announcePdfIntake({ projectId: 'p', documentIds: [] })
      announcePdfIntake({ projectId: 'p', documentIds: ['a'] })
      const heard: PdfIntake[] = []
      const stop = onPdfIntake((intake) => heard.push(intake))
      expect(heard).toEqual([{ projectId: 'p', documentIds: ['a'] }])
      announcePdfIntake({ projectId: 'p', documentIds: ['b', 'c'] })
      expect(heard).toHaveLength(2)
      expect(heard[1]).toEqual({ projectId: 'p', documentIds: ['b', 'c'] })
      stop()
      // Nothing listens: held for the next listener, not lost.
      announcePdfIntake({ projectId: 'q', documentIds: ['d'] })
      expect(heard).toHaveLength(2)
      const later: PdfIntake[] = []
      onPdfIntake((intake) => later.push(intake))()
      expect(later).toEqual([{ projectId: 'q', documentIds: ['d'] }])
    })
  })
})
