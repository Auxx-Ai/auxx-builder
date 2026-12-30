/**
 * Align… on a project tab (step 5): the Align pages dialog in its `pick` mode on a sheet's revision
 * and the one before it (`revisionAlignRequest`), each side a sheet file document
 * (`sheetFileDocument`) drawn by its own reader opened from the project's storage, the picks fitted
 * and written to the register as a confirmed alignment (`revisionAlignmentPick`). The project store
 * follows the new project document, so the markups left on the earlier revision move with the
 * sheet.
 */
import { useEffect, useState } from 'react'
import { type OpenPdf, openPdf } from '../../integrations/pdf'
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import { PdfAlignPagesDialog, readerContentOf } from '../compare/align-pages-dialog'
import type { PdfAlignPagesRequest } from '../compare/align-pages-model'
import { sheetFileDocument } from '../intake/sheet-file'
import type { PdfDocument } from '../model/document'
import { revisionAlignmentPick, revisionAlignRequest } from '../revisions/confirm'

/** The revision to align: `pageId` (a later revision of `sheetId`) with the one before it. */
export interface ProjectRevisionAlignTarget {
  projectId: string
  sheetId: string
  pageId: string
}

export interface ProjectRevisionAlignHostProps {
  target: ProjectRevisionAlignTarget | null
  project: ProjectDocument | null
  storage: Pick<ProjectSheetStorage, 'getSheetFile'>
  /** The person's author name (`confirmedBy`). */
  author(): Promise<string>
  editProject(
    projectId: string,
    label: string,
    change: (project: ProjectDocument) => ProjectDocument | string,
  ): Promise<{ ok: true } | { ok: false; reason: string }>
  onClose(): void
  onConfirmed?(number: string): void
  onError(message: string): void
}

interface Opened {
  documents: PdfDocument[]
  readers: Map<string, OpenPdf>
  request: PdfAlignPagesRequest
  by: string
}

/**
 * The two sides of `target` as sheet file documents and the dialog's request between them; a
 * message when the sheet, its earlier revision or a sheet file is missing.
 */
export async function openRevisionPair(
  target: ProjectRevisionAlignTarget,
  project: ProjectDocument,
  storage: Pick<ProjectSheetStorage, 'getSheetFile'>,
  open: (bytes: Uint8Array) => Promise<OpenPdf> = openPdf,
): Promise<
  | { documents: PdfDocument[]; readers: Map<string, OpenPdf>; request: PdfAlignPagesRequest }
  | string
> {
  const sheet = project.sheets?.find((candidate) => candidate.id === target.sheetId)
  if (!sheet) return 'This sheet is no longer in the project.'
  const pair = revisionAlignRequest(sheet, target.pageId, 'view')
  if (!pair) return 'This sheet has no earlier revision to align with.'
  const revisionOf = (pageId: string) => sheet.revisions.find((r) => r.pageId === pageId)
  const sides = [revisionOf(pair.older.pageId), revisionOf(pair.newer.pageId)]
  if (sides.some((revision) => !revision?.sha256))
    return 'Only revisions received as sheet files can be aligned here.'
  const readers = new Map<string, OpenPdf>()
  const documents: PdfDocument[] = []
  const ids: { documentId: string; pageId: string }[] = []
  try {
    for (const revision of sides) {
      const sha256 = revision!.sha256!
      const blob = await storage.getSheetFile(target.projectId, sha256)
      if (!blob) {
        for (const reader of readers.values()) reader.close?.()
        return `The sheet file of ${sheet.number} is not stored on this device.`
      }
      const reader = await open(new Uint8Array(await blob.arrayBuffer()))
      const pages = await reader.pages()
      const document = sheetFileDocument({
        sha256,
        fileName: `${sheet.number}.pdf`,
        byteLength: blob.size,
        pages: pages.map((page) => ({
          widthMm: page.widthMm,
          heightMm: page.heightMm,
          rotation: page.rotation,
        })),
        name: `${sheet.number} (${revision!.pageId === pair.older.pageId ? 'earlier' : 'new'})`,
      })
      readers.set(document.documentId, reader)
      documents.push(document)
      const page = document.pages.find((p) => p.id === revision!.pageId) ?? document.pages[0]
      ids.push({ documentId: document.documentId, pageId: page.id })
    }
  } catch (error) {
    for (const reader of readers.values()) reader.close?.()
    return error instanceof Error ? error.message : String(error)
  }
  return { documents, readers, request: { older: ids[0], newer: ids[1] } }
}

export function ProjectRevisionAlignHost({
  target,
  project,
  storage,
  author,
  editProject,
  onClose,
  onConfirmed,
  onError,
}: ProjectRevisionAlignHostProps) {
  const [opened, setOpened] = useState<Opened | null>(null)
  const key = target ? `${target.projectId}|${target.sheetId}|${target.pageId}` : null
  useEffect(() => {
    if (!target || !project) return
    let current = true
    let readers: Map<string, OpenPdf> | null = null
    void Promise.all([openRevisionPair(target, project, storage), author()]).then(
      ([pair, by]) => {
        if (typeof pair === 'string') {
          if (current) {
            onError(pair)
            onClose()
          }
          return
        }
        readers = pair.readers
        if (!current) {
          for (const reader of pair.readers.values()) reader.close?.()
          return
        }
        setOpened({ ...pair, by })
      },
      (error: unknown) => {
        if (!current) return
        onError(error instanceof Error ? error.message : String(error))
        onClose()
      },
    )
    return () => {
      current = false
      setOpened(null)
      for (const reader of readers?.values() ?? []) reader.close?.()
    }
    // Opened again only for another revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, !!project])
  if (!target || !opened) return null
  const sheet = project?.sheets?.find((candidate) => candidate.id === target.sheetId)
  const number = sheet?.number ?? target.sheetId
  return (
    <PdfAlignPagesDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      request={opened.request}
      documents={opened.documents}
      contentOf={readerContentOf(
        opened.documents,
        (documentId) => opened.readers.get(documentId) ?? null,
      )}
      run={() => null}
      pick={revisionAlignmentPick({
        sheetId: target.sheetId,
        number,
        pageId: target.pageId,
        by: opened.by,
        editProject: (label, change) => editProject(target.projectId, label, change),
        onConfirmed: () => {
          onConfirmed?.(number)
          onClose()
        },
      })}
    />
  )
}
