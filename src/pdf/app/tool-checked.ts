import type { PdfActionState } from './actions'

/**
 * `checked` of a tool's command: it says that the tool runs, so the command is no switch. Of a
 * command that opens a list or a panel too: a touch sheet closes to show what it opened.
 */
export const toolChecked = (checked: (state: PdfActionState) => boolean) => ({
  startsTool: true as const,
  checked,
})

/** A command checked while `tool` is the running tool. */
export const runningTool = (tool: string) => toolChecked((state) => state.tool === tool)
