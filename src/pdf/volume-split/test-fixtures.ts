/**
 * Test fixtures of the volume split (not shipped: imported by tests only): a volume of one page
 * per sheet number with its stored index (`testVolume`), and a project holding it
 * (`testVolumeProject`), with a library over both (`testVolumeLibrary`).
 */
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import { testIndex } from '../auto-setup/test-fixtures'
import type { DocumentIndex } from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'

/** Mechanical, electrical and general sheets of "Vol 2": three files. */
export const TEST_VOLUME_SHEETS = ['G-001', 'G-002', 'M-101', 'M-102', 'E-101', 'E-102'] as const

/**
 * A volume of one page per sheet number (null: no number), pages `p1`…, every page in a title
 * block, with the index of its sheets; labels are the sheet numbers' page numbers.
 */
export function testVolume(
  numbers: readonly (string | null)[] = TEST_VOLUME_SHEETS,
  options: { name?: string; documentId?: string } = {},
): { document: PdfDocument; index: DocumentIndex } {
  const document = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: options.name ?? 'Vol 2.pdf',
    byteLength: 1000,
    pageCount: numbers.length,
    pages: numbers.map((_, i) => ({ sourceIndex: i, widthMm: 914, heightMm: 610, rotation: 0 })),
    documentId: options.documentId ?? 'vol-2',
  })
  document.pages.forEach((page, i) => {
    page.id = `p${i + 1}`
  })
  const base = testIndex(
    document,
    numbers.map((sheetNumber, i) => ({ pageId: `p${i + 1}`, sheetNumber })),
  )
  const index: DocumentIndex = {
    ...base,
    sheets: (base.sheets ?? []).map((sheet) => ({
      ...sheet,
      titleBlockMm: { minX: 800, minY: 0, maxX: 914, maxY: 610 },
    })),
  }
  return { document, index }
}

/** Project `project-1` ("Tower") holding the volume `volumeId`. */
export const testVolumeProject = (volumeId = 'vol-2'): ProjectDocument =>
  createProjectDocument({
    name: 'Tower',
    documentId: 'project-1',
    members: [{ documentId: volumeId, fileName: 'Vol 2.pdf' }],
  })

/** A library of the volume and its project (`project()` is the current one). */
export function testVolumeLibrary(document: PdfDocument, project: () => ProjectDocument | null) {
  return {
    readPdf: async (id: string) => {
      if (id !== document.documentId) throw new Error('No such PDF.')
      return structuredClone(document) as never
    },
    projectsContaining: async (id: string) => {
      const current = project()
      return current?.members.some((member) => member.documentId === id)
        ? [{ id: current.documentId, name: 'Tower', kind: 'project' } as never]
        : []
    },
    readProject: async (id: string) => {
      const current = project()
      if (!current || current.documentId !== id) throw new Error('No such project.')
      return current
    },
  }
}
