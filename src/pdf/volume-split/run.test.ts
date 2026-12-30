import { PDFDocument } from 'pdf-lib'
import { describe, expect, it, vi } from 'vitest'
import { PDF_VOLUME_SPLIT } from '../../config/pdf-policy'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import { testLine } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import {
  runVolumeSplit,
  undoVolumeSplitRun,
  type VolumeSplitDeps,
  VOLUME_SPLIT_WORK_REASON,
  volumeSplitFileName,
  volumeSplitFiles,
} from './run'
import { readPageLabels, VOLUME_SPLIT_WEB_SIZE_REASON } from './write'

/* Running a split without UI: files written, imported, one project step, Undo. */

const LABELS = ['G-001', 'G-002', 'M-101', 'M-102', 'E-101']

function volume(byteLength = 1000): PdfDocument {
  const document = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: 'Vol 2.pdf',
    byteLength,
    pageCount: LABELS.length,
    pages: LABELS.map((_, i) => ({ sourceIndex: i, widthMm: 100, heightMm: 100, rotation: 0 })),
    documentId: 'vol-2',
  })
  document.pages.forEach((page, i) => {
    page.id = `p${i + 1}`
    page.label = LABELS[i]!
  })
  return document
}

async function volumeBytes(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  for (const _ of LABELS) pdf.addPage([200, 200])
  return pdf.save()
}

const specs = [
  { name: 'Vol 2 – General', discipline: 'general' as const, pageIds: ['p1', 'p2'] },
  { name: 'Vol 2 – Mechanical', discipline: 'mechanical' as const, pageIds: ['p3', 'p4', 'p5'] },
]

/** In-memory project editor, library and importer. */
function harness() {
  let project: ProjectDocument = createProjectDocument({
    name: 'Tower',
    documentId: 'project-1',
    members: [{ documentId: 'vol-2', fileName: 'Vol 2.pdf' }],
  })
  const imported = new Map<string, Uint8Array>()
  const trashed: string[] = []
  const labels: string[] = []
  const deps: VolumeSplitDeps = {
    editor: {
      read: async () => project,
      edit: async (_id, label, change) => {
        const next = change(project)
        if (typeof next === 'string') return { ok: false, reason: next }
        project = next
        labels.push(label)
        return { ok: true }
      },
    },
    library: {
      documentRevisions: async () =>
        Object.fromEntries([...imported.keys()].map((id) => [id, `rev-${id}`])),
      trash: async (id) => {
        trashed.push(id)
      },
    },
    fileBytes: async () => volumeBytes(),
    importPdf: async (fileName, bytes) => {
      const documentId = `doc-${imported.size + 1}`
      imported.set(documentId, bytes)
      expect(fileName).toMatch(/\.pdf$/)
      return { documentId, reused: false }
    },
    desktop: false,
  }
  return { deps, imported, trashed, labels, project: () => project }
}

describe('runVolumeSplit', () => {
  it('writes, imports and adds the files in one project step with their labels', async () => {
    const { deps, imported, labels, project } = harness()
    const progress = vi.fn()
    const done = await runVolumeSplit(deps, {
      setId: 'project-1',
      volume: volume(),
      files: specs,
      onProgress: progress,
    })
    expect(done).toMatchObject({ ok: true, label: 'Split Vol 2 into 2 files' })
    expect(labels).toEqual(['Split Vol 2 into 2 files'])
    expect(project().members.map((member) => [member.documentId, member.role])).toEqual([
      ['doc-1', undefined],
      ['doc-2', undefined],
      ['vol-2', 'source'],
    ])
    expect(project().members[1]).toMatchObject({
      fileName: 'Vol 2 – Mechanical.pdf',
      discipline: 'mechanical',
      splitFrom: { documentId: 'vol-2', sourceIndexes: [2, 3, 4] },
    })
    const second = await PDFDocument.load(imported.get('doc-2')!)
    expect(second.getPageCount()).toBe(3)
    expect(readPageLabels(second)).toEqual(['M-101', 'M-102', 'E-101'])
    expect(progress).toHaveBeenCalledWith({ stage: 'writing', done: 2, total: 2 })
  })

  it('checks without writing on a dry run', async () => {
    const { deps, imported, project } = harness()
    const before = project()
    const done = await runVolumeSplit(deps, {
      setId: 'project-1',
      volume: volume(),
      files: specs,
      dryRun: true,
    })
    expect(done).toMatchObject({ ok: true, dryRun: true })
    expect(imported.size).toBe(0)
    expect(project()).toBe(before)
  })

  it('refuses work, a file too large for the web, and pages left out or twice', async () => {
    const { deps } = harness()
    const worked = volume()
    worked.records.markups.push(testLine('p1'))
    expect(
      await runVolumeSplit(deps, { setId: 'project-1', volume: worked, files: specs }),
    ).toEqual({ ok: false, reason: VOLUME_SPLIT_WORK_REASON })
    const large = volume(PDF_VOLUME_SPLIT.maxSourceBytes + 1)
    expect(await runVolumeSplit(deps, { setId: 'project-1', volume: large, files: specs })).toEqual(
      { ok: false, reason: VOLUME_SPLIT_WEB_SIZE_REASON },
    )
    expect(
      (
        await runVolumeSplit(
          { ...deps, desktop: true },
          {
            setId: 'project-1',
            volume: large,
            files: specs,
            dryRun: true,
          },
        )
      ).ok,
    ).toBe(true)
    expect(volumeSplitFiles(volume(), [specs[0]!, { ...specs[1]!, pageIds: ['p3'] }])).toBe(
      'Every page of the PDF must be in one file.',
    )
    expect(volumeSplitFiles(volume(), [specs[0]!, { ...specs[1]!, pageIds: ['p1'] }])).toBe(
      'A page of the split is in two files.',
    )
  })

  it('sends imported files to Trash when cancelled', async () => {
    const { deps, trashed, project } = harness()
    const controller = new AbortController()
    const importPdf = deps.importPdf
    const done = await runVolumeSplit(
      {
        ...deps,
        importPdf: async (name, bytes) => {
          const made = await importPdf(name, bytes)
          controller.abort()
          return made
        },
      },
      { setId: 'project-1', volume: volume(), files: specs, signal: controller.signal },
    )
    expect(done).toMatchObject({ ok: false, cancelled: true })
    expect(trashed).toEqual(['doc-1'])
    expect(project().members.map((member) => member.documentId)).toEqual(['vol-2'])
  })
})

describe('undoVolumeSplitRun', () => {
  it('lists the volume again and sends the split files to Trash', async () => {
    const { deps, trashed, labels, project } = harness()
    await runVolumeSplit(deps, { setId: 'project-1', volume: volume(), files: specs })
    expect(await undoVolumeSplitRun(deps, 'project-1', 'vol-2', 'Vol 2')).toBeNull()
    expect(labels.at(-1)).toBe('Undo split of Vol 2')
    expect(project().members).toEqual([{ documentId: 'vol-2', fileName: 'Vol 2.pdf' }])
    expect(trashed).toEqual(['doc-1', 'doc-2'])
  })
})

describe('volumeSplitFileName', () => {
  it('makes a file name of a group name', () => {
    expect(volumeSplitFileName('Vol 2 – Fire alarm')).toBe('Vol 2 – Fire alarm.pdf')
    expect(volumeSplitFileName(' A/B: C.pdf ')).toBe('A B C.pdf')
    expect(volumeSplitFileName('  ')).toBe('Untitled.pdf')
  })
})
