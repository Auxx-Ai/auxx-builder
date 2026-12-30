/**
 * Detail board tools: `export_board` and `undo { scope: "board" }`.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, defineAgentTool, dryRunField } from '../../../agent/core/define'
import type { AgentHostBase } from '../../../agent/core/types'
import {
  BOARD_EXPORT,
  boardExportFileBytes,
  boardExportFileName,
  exportBoard,
} from '../../board/board-export'
import { openedBoardStore } from '../../board/board-store'
import { clipSourceOf } from '../../board/clip-pictures'
import { type Answer, type BoardToolDeps, boardIdFor, readBoard, round } from './io'
import { boardIdField } from './schemas'

// ── export_board ─────────────────────────────────────────────────────────────────────────────

export const exportTool = (deps: BoardToolDeps) =>
  defineAgentTool({
    name: 'export_board',
    title: 'Export board',
    description: `Exports a board as the board's Export does: the whole board or some items (itemIds; connectors between them come along) as a PNG picture or a one-page PDF that prints at scale (paper mm per board mm: 2, 1 printed size, 0.5 or 0.25; default 1) and dpi (${BOARD_EXPORT.dpis.join(', ')}; default ${BOARD_EXPORT.defaultDpi}). On the web it downloads; on desktop it is written beside the board's file. The board does not change. Clips whose PDF cannot be read are left out and listed.`,
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    editsOpenDocument: false,
    input: z.strictObject({
      boardId: boardIdField,
      format: z.enum(['png', 'pdf']).default('pdf'),
      scale: z.union([z.literal(2), z.literal(1), z.literal(0.5), z.literal(0.25)]).default(1),
      dpi: z
        .number()
        .int()
        .min(BOARD_EXPORT.dpis[0])
        .max(BOARD_EXPORT.dpis[BOARD_EXPORT.dpis.length - 1])
        .default(BOARD_EXPORT.defaultDpi),
      itemIds: z.array(z.string().min(1)).min(1).max(2_000).optional(),
      dryRun: dryRunField,
    }),
    async run(host: AgentHostBase | null, input): Answer {
      const id = await boardIdFor(deps, host, input.boardId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const board = await readBoard(deps, id).catch(() => null)
      if (!board) return agentRefusal('The board cannot be read.')
      const unknown = (input.itemIds ?? []).filter(
        (itemId) => !board.items.some((item) => item.id === itemId),
      )
      if (unknown.length) return agentRefusal(`Not items of this board: ${unknown.join(', ')}.`)
      if (input.dryRun)
        return agentOk({
          dryRun: true,
          boardId: id,
          wouldExport: {
            format: input.format,
            items: input.itemIds?.length ?? board.items.length,
            fileName: boardExportFileName(board.name, input.format),
          },
        })
      try {
        const result = await (deps.exporter ?? exportBoard)({
          board,
          selection: input.itemIds ?? null,
          options: {
            format: input.format,
            scale: input.scale,
            dpi: input.dpi,
            selectionOnly: !!input.itemIds,
          },
          async source(documentId) {
            const target = await deps.reader.target(null, documentId)
            if ('refusal' in target) return target.refusal
            return clipSourceOf(target)
          },
          ...(deps.assetBytes ? { assetBytes: deps.assetBytes } : {}),
          // A clip's page from the file its content names: a sheet file in project mode.
          ...(deps.assetBytes || deps.sheetFiles
            ? {
                fileBytes: boardExportFileBytes(
                  deps.assetBytes ?? (async () => null),
                  deps.sheetFiles ? (sha256) => deps.sheetFiles!.bytes(sha256) : undefined,
                ),
              }
            : {}),
        })
        const name = boardExportFileName(board.name, result.extension)
        const bytes =
          result.bytes instanceof Uint8Array
            ? result.bytes
            : new Uint8Array(await result.bytes.arrayBuffer())
        let saved: { fileName: string; path?: string }
        if (deps.documentFiles) {
          const file = await deps.documentFiles.writeBeside(id, name, bytes)
          saved = { fileName: file.name, ...(file.path ? { path: file.path } : {}) }
        } else {
          if (!deps.files) return agentRefusal('Exports cannot be saved here.')
          if (!(await deps.files.saveFile(bytes, name, result.mime)))
            return agentRefusal('The export was not saved.')
          saved = { fileName: name }
        }
        return agentOk({
          boardId: id,
          ...saved,
          format: result.extension,
          byteLength: bytes.byteLength,
          sizeMm: {
            width: round(result.layout.pageWidthMm),
            height: round(result.layout.pageHeightMm),
          },
          dpi: Math.round(result.layout.dpi),
          ...(result.missing.length && { missing: result.missing }),
        })
      } catch (error) {
        return agentRefusal(
          error instanceof Error && error.message
            ? error.message
            : 'The board could not be exported.',
        )
      }
    },
  })

// ── undo_board_edit ──────────────────────────────────────────────────────────────────────────

export const undoBoardEdit = (deps: BoardToolDeps) =>
  defineAgentTool({
    name: 'undo_board_edit',
    title: 'Undo board edit',
    description:
      "Undoes the last edit of a board (the agent's or the user's), as Undo in the board's tab does, while the board is open in a tab or was edited in the last few minutes. redo: true redoes the last undone edit instead.",
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    editsOpenDocument: false,
    // Run as undo { scope: "board" }; `undo_board_edit` is its old name (AT2).
    scopeOf: { tool: 'undo', scope: 'board' },
    input: z.strictObject({ boardId: boardIdField, redo: z.boolean().optional() }),
    async run(host: AgentHostBase | null, input): Answer {
      const id = await boardIdFor(deps, host, input.boardId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const store = openedBoardStore(id)
      if (!store) return agentRefusal('Nothing to undo: the board is not open.')
      const done = input.redo ? store.redo() : store.undo()
      if (!done) return agentRefusal(input.redo ? 'Nothing to redo.' : 'Nothing to undo.')
      await store.flush()
      return agentOk({ boardId: id, [input.redo ? 'redone' : 'undone']: true })
    },
  })
