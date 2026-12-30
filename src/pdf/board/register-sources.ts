/**
 * A project's register sheets as board sources (README "Boards and links": the Sources sidebar, New
 * board and Clip plan listed member or library PDFs only): each drawing sheet at its current
 * revision, its sheet file document (`sf-<sha256>`) with the register sheet's id, named by its
 * number and title, in the register's order. Spec sections are left out. Pure.
 */
import type { ProjectSheet } from '../../persistence/project-register'

/** A register sheet as a board source: its current revision's page. */
export interface RegisterSourcePdf {
  documentId: string
  pageId: string
  sheetId: string
  name: string
}

/** The drawing sheets of `sheets` (a register) at their current revisions; empty without one. */
export function registerSourcePdfs(
  sheets: readonly ProjectSheet[] | null | undefined,
): RegisterSourcePdf[] {
  const seen = new Set<string>()
  return (sheets ?? []).flatMap((sheet) => {
    const current = sheet.revisions[sheet.revisions.length - 1]
    if (sheet.kind === 'spec' || !current || seen.has(current.documentId)) return []
    seen.add(current.documentId)
    return [
      {
        documentId: current.documentId,
        pageId: current.pageId,
        sheetId: sheet.id,
        name: sheet.title ? `${sheet.number} ${sheet.title}` : sheet.number,
      },
    ]
  })
}

/**
 * The PDFs a board's picker lists (New board, Clip plan): the register's sheets (`register`, the
 * board's project's) first, then `pdfs` (the library's) as they are.
 */
export function withRegisterSources(
  register: readonly ProjectSheet[] | null | undefined,
  pdfs: readonly { id: string; name: string }[],
): { id: string; name: string }[] {
  const sheets = registerSourcePdfs(register).map((sheet) => ({
    id: sheet.documentId,
    name: sheet.name,
  }))
  const listed = new Set(sheets.map((sheet) => sheet.id))
  return [...sheets, ...pdfs.filter((pdf) => !listed.has(pdf.id))]
}
