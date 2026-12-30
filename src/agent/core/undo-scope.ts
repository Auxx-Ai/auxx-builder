/**
 * One `undo { scope }`: the document's history (the open design's or PDF's own `undo` tool), the
 * project's edits made in this window or a board's. The registry runs `undo { scope: "project" }`
 * and `{ scope: "board" }` through the tools registered as those scopes of `undo`
 * (`AgentTool.scopeOf`: the project and board tools, which the document tools cannot reach), the
 * input without `scope`; `undo_project_edit` and `undo_board_edit` are old names of those calls for
 * one release (`tool-aliases.ts`, AT2).
 */
import { z } from 'zod'

/** Where `undo` steps back. */
export const UNDO_SCOPES = ['document', 'project', 'board'] as const
export type UndoScope = (typeof UNDO_SCOPES)[number]

/** `undo`'s input as every kind lists it; the document's tool takes `scope: "document"` only. */
export const undoInput = z.strictObject({
  scope: z
    .enum(UNDO_SCOPES)
    .default('document')
    .describe(
      'document (default): the open document’s last step; project: the last edit of a project made in this window (setId); board: a board’s last edit (boardId)',
    ),
  redo: z.boolean().default(false).describe('Redo the last undone step instead'),
  setId: z.string().min(1).optional().describe('scope project: the project (default its own)'),
  boardId: z
    .string()
    .min(1)
    .optional()
    .describe('scope board: the board (default the active tab’s)'),
})

/** The description every kind's `undo` ends with. */
export const UNDO_SCOPE_DESCRIPTION =
  'scope "project" undoes the last edit of a project made in this window (record_findings, edit_findings, delete_findings, add_to_project, merges, links; setId), leaving the document alone; scope "board" the last edit of a board (boardId). redo: true redoes instead.'

/**
 * Why the document's own `undo` does not take `input` (a scope the registry did not route: no
 * project or board tools here), or null.
 */
export function documentUndoRefusal(input: z.output<typeof undoInput>): string | null {
  if (input.scope !== 'document')
    return `undo { scope: "${input.scope}" } is not available here: the ${input.scope} tools are not loaded.`
  if (input.setId !== undefined) return 'setId is for scope "project".'
  if (input.boardId !== undefined) return 'boardId is for scope "board".'
  return null
}
