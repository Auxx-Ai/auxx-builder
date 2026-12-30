/**
 * The Slip sheet dialog's work with the session: reading the picked new revision PDFs (bytes and
 * page labels) and applying the reviewed plan, one member PDF at a time, each one undo step in its
 * own history. A member must be open in the session (P5-l opens a set's members before it offers
 * Slip sheet on the set).
 */
import type { PdfCommandResult } from '../commands/history'
import type { PdfPageIssue } from '../model/document'
import { PDF_EXTENSION, PDF_MIME } from '../session/pdf-session'
import type { SlipSheetPickedFile } from './slip-sheet-dialog'
import type { SlipSheetMemberPlan } from './slip-sheet-plan'

interface SlipSheetSession {
  readPageLabels(bytes: Uint8Array): Promise<(string | null)[]>
  slipSheet(
    id: string,
    request: {
      files: ReadonlyMap<string, Uint8Array>
      plan: Pick<SlipSheetMemberPlan, 'replacements' | 'additions'>
      carryMarkups: boolean
      issue?: PdfPageIssue
    },
  ): Promise<PdfCommandResult>
  get(id: string): { document: { name: string } } | undefined
}

interface SlipSheetFiles {
  pickFiles(accept: string, multiple?: boolean): Promise<File[]>
}

/** Picks the new revision PDFs; a refusal when one cannot be read, null when none was picked. */
export async function pickSlipSheetFiles(
  session: Pick<SlipSheetSession, 'readPageLabels'>,
  files: SlipSheetFiles,
): Promise<SlipSheetPickedFile[] | string | null> {
  const picked = await files.pickFiles(`${PDF_MIME},${PDF_EXTENSION}`, true)
  if (!picked.length) return null
  const out: SlipSheetPickedFile[] = []
  for (const [index, file] of picked.entries()) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    let labels: (string | null)[]
    try {
      labels = await session.readPageLabels(bytes)
    } catch {
      return `${file.name} could not be read as a PDF.`
    }
    out.push({
      file: {
        fileId: `file-${index + 1}`,
        fileName: file.name,
        pages: labels.map((label) => ({ label })),
      },
      bytes,
    })
  }
  return out
}

/**
 * Applies the plan member by member; stops at the first refusal and says which PDF refused (the
 * members before it keep their slip sheet, each undoable on its own).
 */
export async function applySlipSheet(
  session: SlipSheetSession,
  input: {
    plans: readonly SlipSheetMemberPlan[]
    files: ReadonlyMap<string, Uint8Array>
    carryMarkups: boolean
    /** The issue the new pages came with: each new page names it. */
    issue?: PdfPageIssue | null
  },
): Promise<string | null> {
  if (!input.plans.length) return 'There is no page to replace or add.'
  for (const plan of input.plans) {
    const name = session.get(plan.documentId)?.document.name
    if (!name) return 'A PDF of the project is not open.'
    const result = await session.slipSheet(plan.documentId, {
      files: input.files,
      plan,
      carryMarkups: input.carryMarkups,
      ...(input.issue && { issue: input.issue }),
    })
    if (result.status !== 'committed')
      return `${name}: ${result.status === 'rejected' ? result.errors[0] : 'nothing changed.'}`
  }
  return null
}
