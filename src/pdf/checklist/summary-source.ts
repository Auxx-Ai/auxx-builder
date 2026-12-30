/**
 * The checklist's open count for `get_takeoff` ("How the agent receives it" 4). `get_takeoff` is a
 * plain PDF read tool with no access to Sets, so the checklist tools (registered app-wide with the
 * Set deps) lend it a reader of the open PDF's checklist summary, of the owner they read and write,
 * or the error why none is chosen (several projects hold the PDF). Without one (no app-wide tools),
 * the PDF's own checklist over the shipped starters is counted.
 */
import type { AgentHostBase } from '../../agent/core/types'
import type { PdfDocument } from '../model/document'
import type { checklistSummary } from './checklist'
import { checklistView } from './owner'

export type ChecklistSummary = ReturnType<typeof checklistSummary>

/** The open PDF's checklist count with where it is kept, or why it cannot be counted. */
export type ChecklistCount =
  | { summary: ChecklistSummary; where: 'pdf' | 'set'; setId?: string }
  | { error: string }

/** The lent reader; null: not for this host. */
type SummaryReader = (host: AgentHostBase) => Promise<ChecklistCount | null>

let reader: SummaryReader | null = null

/** Lends the summary reader; returns the unregistration. */
export function lendChecklistSummary(read: SummaryReader): () => void {
  reader = read
  return () => {
    if (reader === read) reader = null
  }
}

/**
 * The checklist summary of the open PDF's takeoff (its Set's, else its own), or the error of the
 * lent reader (never the PDF's own in its place).
 */
export async function openChecklistSummary(
  host: AgentHostBase,
  document: PdfDocument,
): Promise<ChecklistCount> {
  if (reader) {
    try {
      const lent = await reader(host)
      if (lent) return lent
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }
  return { summary: checklistView({ pdf: document, set: null }).summary, where: 'pdf' }
}
