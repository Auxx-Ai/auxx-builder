/**
 * The agent host's view of the running tool: an agent edit while a drawing tool or a modify session
 * runs ends it first, as Escape would; one holding unfinished input, or a text edit, refuses the
 * edit and names it. Read between renders (an agent edit may have just ended the tool): the tool
 * host's `current()` and the modify store, live. The refusals are agent tool text: their wording is
 * the contract.
 */
import type { PdfAgentToolEnd } from '../../../../agent/host'
import { cancelPdfMarkupModify, type PdfModifyStore } from '../../../../edit'
import { PDF_SELECT_TEXT_TOOL_ID } from '../../../../tools/text'

export interface AgentToolInput {
  toolHost: {
    send(event: { type: 'escape' }): void
    current?(): { id: string; label: string; busy: boolean } | null
  }
  /** P5, the render's: `drawingToolRuns ? toolHost.toolId: modifyState.session?.tool ?? null`. */
  agentTool: string | null
  modifyStore: PdfModifyStore | null
  /** A markup's text is being edited in place (`textEditing`). */
  textEditing: unknown
}

/** P5 (the render's): the drawing tool, else the modify session's tool. */
export const agentToolOf = (
  drawingToolRuns: boolean,
  toolId: string | null,
  modifySession: { tool: string } | null | undefined,
): string | null => (drawingToolRuns ? toolId : (modifySession?.tool ?? null))

/** P6: what runs now (read between renders: an agent edit may have just ended it). */
export function liveAgentToolOf({
  toolHost,
  agentTool,
  modifyStore,
}: AgentToolInput): string | null {
  if (!toolHost.current) return agentTool
  const running = toolHost.current()
  if (running && running.id !== PDF_SELECT_TEXT_TOOL_ID) return running.id
  return modifyStore?.get().session?.tool ?? null
}

/** P7: ends what runs for an agent edit (`dryRun`: says what it would end), or refuses. */
export function endToolForAgentOf(
  { toolHost, modifyStore, textEditing }: AgentToolInput,
  dryRun: boolean,
): PdfAgentToolEnd {
  if (textEditing)
    return {
      refusal:
        "A markup's text is being edited in the app: finish it (click outside the text) or press Escape there, then try again.",
    }
  const running = toolHost.current?.() ?? null
  if (running && running.id !== PDF_SELECT_TEXT_TOOL_ID) {
    const name = `The ${running.label} tool`
    if (running.busy)
      return {
        refusal: `${name} holds unfinished input in the app (points placed, a drag or a typed value): finish it, or press Escape there or the bar's Cancel, then try again.`,
      }
    if (dryRun) return { ended: name }
    toolHost.send({ type: 'escape' })
    if (toolHost.current?.())
      return {
        refusal: `${name} is running in the app and did not end on Escape: pick Select there, then try again.`,
      }
    return { ended: name }
  }
  const session = modifyStore?.get().session
  if (session && modifyStore) {
    const name = `The ${session.tool.charAt(0).toUpperCase()}${session.tool.slice(1)} tool`
    if (!dryRun) cancelPdfMarkupModify(modifyStore)
    return { ended: name }
  }
  return null
}
