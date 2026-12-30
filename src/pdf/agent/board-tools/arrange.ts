/**
 * Detail board tools: `arrange`. With a `clipId` it places that clip's references not on the board
 * yet, read live as the References panel reads them.
 */
import { z } from 'zod'
import { defineAgentTool, dryRunField } from '../../../agent/core/define'
import type { AgentHostBase } from '../../../agent/core/types'
import { type BoardDocument } from '../../../board/document'
import {
  BOARD_ZOOM_MAX,
  BOARD_ZOOM_MIN,
  type BoardItem,
  boardItemLocked,
} from '../../../board/model'
import { markupFrameBox } from '../../../board/connectors'
import { markupItemMoved } from '../../board/markups'
import type { HistoryMutation } from '../../../shell/history/document-history'
import { clipDocumentIds } from '../../board/board-references'
import { arrangeReferencePlacements } from '../../board/references-place'
import { notPlacedReferences } from '../../board/references-states'
import {
  type Answer,
  BOARD_AGENT,
  type BoardToolDeps,
  editBoard,
  mmPoint,
  pageRotation,
} from './io'
import { clipReferences, referenceStep } from './clips'
import { boardIdField, boardPoint } from './schemas'

// ── arrange ──────────────────────────────────────────────────────────────────────────────────

export const arrange = (deps: BoardToolDeps) =>
  defineAgentTool({
    name: 'arrange',
    title: 'Arrange',
    description:
      "Lays out a board in one undo step. With clipId, as the board's Arrange references (the References panel's Place all): that clip's references not on the board yet (collect_references) are placed around it as clips, each on the side its callout is nearest, packed in callout order, 20 mm apart, clear of every other clip, with their connectors. With items, each item is placed where given: at (the center, board mm), or by (a move, board mm), and for clips rotationDeg (counterclockwise) and zoom (1 = printed size). Locked items stay; connectors' bends move with both their ends.",
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    editsOpenDocument: false,
    input: z
      .strictObject({
        boardId: boardIdField,
        clipId: z
          .string()
          .min(1)
          .optional()
          .describe('Place this clip’s references not on the board around it'),
        items: z
          .array(
            z.strictObject({
              id: z.string().min(1),
              at: boardPoint.optional(),
              by: boardPoint.optional(),
              rotationDeg: z.number().finite().optional(),
              zoom: z.number().min(BOARD_ZOOM_MIN).max(BOARD_ZOOM_MAX).optional(),
            }),
          )
          .min(1)
          .max(BOARD_AGENT.maxPerCall)
          .optional(),
        dryRun: dryRunField,
      })
      .refine((input) => !!input.clipId !== !!input.items, 'Give clipId or items.'),
    async run(host: AgentHostBase | null, input): Answer {
      const label = input.clipId ? 'Arrange references' : 'Arrange'
      return editBoard(deps, host, input.boardId, label, input.dryRun, async (board) => {
        const rotations = pageRotation(deps)
        await rotations.load(clipDocumentIds(board.items))
        if (input.clipId) {
          const parent = board.items.find((item) => item.id === input.clipId)
          if (!parent || parent.kind !== 'clip')
            return { refusal: `There is no clip "${input.clipId}" on this board.` }
          const { level } = await clipReferences(deps, parent)
          const references = notPlacedReferences(board.items, level.references)
          if (!references.length)
            return {
              refusal: level.references.length
                ? 'Every reference of this clip is on the board already, or unresolved.'
                : 'This clip has no references (no callouts inside it name a view).',
            }
          await rotations.load(references.map((reference) => reference.target!.documentId))
          return referenceStep(
            deps,
            board,
            arrangeReferencePlacements(board, parent.id, references, (documentId, pageId) =>
              rotations.of(documentId, pageId),
            ),
          )
        }
        const wanted = new Map(input.items!.map((change) => [change.id, change]))
        for (const id of wanted.keys())
          if (!board.items.some((item) => item.id === id && item.kind !== 'connector'))
            return { refusal: `"${id}" is not a clip, strip, markup or frame of this board.` }
        const moved: { id: string; at: { x: number; y: number } }[] = []
        const deltas = new Map<string, { x: number; y: number }>()
        for (const item of board.items) {
          const change = wanted.get(item.id)
          if (!change || boardItemLocked(item)) continue
          const centre =
            item.kind === 'clip' || item.kind === 'strip' || item.kind === 'frame'
              ? { x: item.placement.x, y: item.placement.y }
              : item.kind === 'markup'
                ? (markupFrameBox(item.markup)?.center ?? null)
                : null
          if (!centre) continue
          const delta = change.at
            ? { x: change.at.x - centre.x, y: change.at.y - centre.y }
            : (change.by ?? { x: 0, y: 0 })
          deltas.set(item.id, delta)
          moved.push({ id: item.id, at: mmPoint({ x: centre.x + delta.x, y: centre.y + delta.y }) })
        }
        const mutation: HistoryMutation<BoardDocument> = (draft) => {
          const both = new Set(deltas.keys())
          draft.items = draft.items.map((item) => {
            const delta = deltas.get(item.id)
            const change = wanted.get(item.id)
            if (item.kind === 'connector') {
              const a = deltas.get(item.from.itemId)
              const b = deltas.get(item.to.itemId)
              if (
                both.has(item.from.itemId) &&
                both.has(item.to.itemId) &&
                a &&
                b &&
                a.x === b.x &&
                a.y === b.y
              )
                return { ...item, bends: item.bends.map((p) => ({ x: p.x + a.x, y: p.y + a.y })) }
              return item
            }
            if (!delta || !change) return item
            if (item.kind === 'clip')
              return {
                ...item,
                placement: {
                  x: item.placement.x + delta.x,
                  y: item.placement.y + delta.y,
                  rotationDeg: change.rotationDeg ?? item.placement.rotationDeg,
                  zoom: change.zoom ?? item.placement.zoom,
                },
              }
            if (item.kind === 'strip' || item.kind === 'frame')
              return {
                ...item,
                placement: {
                  ...item.placement,
                  x: item.placement.x + delta.x,
                  y: item.placement.y + delta.y,
                },
              } as BoardItem
            if (item.kind === 'markup') return markupItemMoved(item, delta)
            return item
          })
        }
        return {
          mutation,
          out: {
            moved,
            ...(moved.length < wanted.size && {
              note: 'Locked items were left where they are.',
            }),
          },
        }
      })
    },
  })
