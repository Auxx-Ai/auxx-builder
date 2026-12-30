/**
 * Detail board tools: `connect` and `add_strip`.
 */
import { z } from 'zod'
import { defineAgentTool, dryRunField } from '../../../agent/core/define'
import type { AgentHostBase } from '../../../agent/core/types'
import { newConnector } from '../../../board/connectors'
import { regionBounds } from '../../../board/geometry'
import {
  type BoardClip,
  type BoardPagePoint,
  type BoardStrip,
  type BoardSourceAnchor,
  type BoardTargetAnchor,
} from '../../../board/model'
import { calloutsInClip } from '../../board/board-references'
import { addItems } from '../../board/edits'
import {
  perimeterStripItems,
  stripEdgeLabels,
  stripLoopAt,
  stripTotalLabel,
} from '../../board/perimeter-strip'
import { foldSheetNumber } from '../../drawing/title-block'
import { findPdfPage } from '../../model/page-versions'
import { ptPoint, ptToMm } from '../define'
import { type Answer, anchorOut, type BoardToolDeps, editBoard, pdfOf, referencesOf } from './io'
import { boardIdField } from './schemas'

// ── connect ──────────────────────────────────────────────────────────────────────────────────

export const connect = (deps: BoardToolDeps) =>
  defineAgentTool({
    name: 'connect',
    title: 'Connect',
    description:
      "Draws a connector between two board items, as the Connector tool does: one undo step. from is a clip with one anchor on its page: callout (a callout's reference or id inside the clip, as the drawing index read it), point, or edge (start and end; a wall a strip or elevation belongs to), PDF points from the page's lower left; with none, the clip's center. to is a clip (or a strip, annotation or frame) met at its nearest side, or at point on its page (clips only). routing orthogonal (default) or straight; label replaces the callout's text at the target end.",
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    editsOpenDocument: false,
    input: z.strictObject({
      boardId: boardIdField,
      from: z
        .strictObject({
          itemId: z.string().min(1).describe('The source clip'),
          callout: z.string().min(1).max(200).optional(),
          point: ptPoint.optional(),
          edge: z.strictObject({ start: ptPoint, end: ptPoint }).optional(),
        })
        .refine(
          (from) => [from.callout, from.point, from.edge].filter((v) => v !== undefined).length < 2,
          'Give one of callout, point and edge.',
        ),
      to: z.strictObject({
        itemId: z.string().min(1).describe('The target item'),
        point: ptPoint
          .optional()
          .describe('A point on the target clip’s page; default its nearest side'),
      }),
      routing: z.enum(['straight', 'orthogonal']).optional(),
      label: z.string().trim().min(1).max(500).optional(),
      dryRun: dryRunField,
    }),
    async run(host: AgentHostBase | null, input): Answer {
      return editBoard(deps, host, input.boardId, 'Connect', input.dryRun, async (board) => {
        const item = (id: string) => board.items.find((candidate) => candidate.id === id)
        const source = item(input.from.itemId)
        if (!source || source.kind !== 'clip')
          return { refusal: `"${input.from.itemId}" is not a clip of this board.` }
        const target = item(input.to.itemId)
        if (!target || target.kind === 'connector')
          return {
            refusal: `"${input.to.itemId}" is not a clip, strip, markup or frame of this board.`,
          }
        if (target.id === source.id) return { refusal: 'A connector joins two different items.' }
        if (input.to.point && target.kind !== 'clip')
          return { refusal: 'A target point is on a clip’s page; meet other items at their side.' }
        let from: BoardSourceAnchor
        if (input.from.callout) {
          const references = referencesOf(deps)
          try {
            const reading = await references.read([source.source.documentId])
            const wanted = input.from.callout.trim()
            const fold = (text: string) => foldSheetNumber(text.trim())
            const callouts = calloutsInClip(source, reading)
            const found =
              callouts.find((callout) => callout.id === wanted) ??
              callouts.find((callout) => fold(callout.reference) === fold(wanted))
            if (!found)
              return {
                refusal: callouts.length
                  ? `No callout "${wanted}" inside this clip. Its callouts: ${callouts.map((callout) => callout.reference).join(', ')}.`
                  : 'The drawing index has no callouts inside this clip. Anchor at a point instead.',
              }
            from = {
              kind: 'callout',
              itemId: source.id,
              calloutId: found.id,
              reference: found.reference,
              point: { ...found.hotspot.center },
            }
          } finally {
            references.dispose()
          }
        } else if (input.from.edge)
          from = {
            kind: 'edge',
            itemId: source.id,
            start: { x: ptToMm(input.from.edge.start.x), y: ptToMm(input.from.edge.start.y) },
            end: { x: ptToMm(input.from.edge.end.x), y: ptToMm(input.from.edge.end.y) },
          }
        else {
          const box = regionBounds(source.source.region)
          from = {
            kind: 'point',
            itemId: source.id,
            point: input.from.point
              ? { x: ptToMm(input.from.point.x), y: ptToMm(input.from.point.y) }
              : { x: box.x + box.width / 2, y: box.y + box.height / 2 },
          }
        }
        const to: BoardTargetAnchor = input.to.point
          ? {
              kind: 'point',
              itemId: target.id,
              point: { x: ptToMm(input.to.point.x), y: ptToMm(input.to.point.y) },
            }
          : { kind: 'side', itemId: target.id }
        const connector = newConnector(from, to, input.label ? { label: input.label } : {})
        if (input.routing) connector.routing = input.routing
        return {
          mutation: addItems([connector]),
          out: { connectorId: connector.id, from: anchorOut(from), to: anchorOut(to) },
        }
      })
    },
  })

// ── add_strip ────────────────────────────────────────────────────────────────────────────────

export const addStrip = (deps: BoardToolDeps) =>
  defineAgentTool({
    name: 'add_strip',
    title: 'Add perimeter strip',
    description:
      "Unrolls a chain of edges picked on a plan clip into a perimeter strip under the clip, as the Perimeter strip tool does: one undo step. points are the chain's corners on the clip's page (PDF points from the page's lower left, at least 2), closed joins the last to the first; or loopAt, a point inside a zone, area, perimeter or polygon markup on the page, takes its outline as a closed chain (as Alt-click). The band is placed 25 mm under the clip at its zoom, heightMm high (default 60), with one automatic connector per edge to its stretch of the band. Each edge shows its real length at the page's scale (paper mm on a page with no scale); get_board lists them.",
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    editsOpenDocument: false,
    input: z
      .strictObject({
        boardId: boardIdField,
        clipId: z.string().min(1).describe('The plan clip the chain is on (get_board)'),
        points: z.array(ptPoint).min(2).max(10_000).optional(),
        closed: z
          .boolean()
          .optional()
          .describe('Join the last corner to the first (default false)'),
        loopAt: ptPoint.optional().describe("A point inside a markup's outline, PDF points"),
        heightMm: z.number().finite().min(30).max(200).optional(),
        dryRun: dryRunField,
      })
      .refine((input) => !!input.points !== !!input.loopAt, 'Give points or loopAt.'),
    async run(host: AgentHostBase | null, input): Answer {
      return editBoard(
        deps,
        host,
        input.boardId,
        'Add perimeter strip',
        input.dryRun,
        async (board) => {
          const clip = board.items.find(
            (item): item is BoardClip => item.kind === 'clip' && item.id === input.clipId,
          )
          if (!clip) return { refusal: `There is no clip "${input.clipId}" on this board.` }
          const document = await pdfOf(deps, clip.source.documentId).catch(() => null)
          const page = document ? findPdfPage(document, clip.source.pageId) : null
          if (!document || !page) return { refusal: "The clip's page cannot be read." }
          let points: BoardPagePoint[]
          let closed = input.closed ?? false
          if (input.loopAt) {
            const loop = stripLoopAt(document, page.id, {
              x: ptToMm(input.loopAt.x),
              y: ptToMm(input.loopAt.y),
            })
            if (!loop) return { refusal: 'No zone, area or polygon on the page holds loopAt.' }
            points = loop
            closed = true
          } else points = input.points!.map((p) => ({ x: ptToMm(p.x), y: ptToMm(p.y) }))
          const items = perimeterStripItems({
            items: board.items,
            clip,
            points,
            closed,
            pageRotationCw: page.rotation,
            ...(input.heightMm && { heightMm: input.heightMm }),
          })
          if (!items) return { refusal: 'The chain needs at least two distinct corners.' }
          const strip = items[0] as BoardStrip
          return {
            mutation: addItems(items),
            out: {
              stripId: strip.id,
              name: strip.name,
              closed: strip.closed,
              edges: stripEdgeLabels(strip, document, page.id),
              total: stripTotalLabel(strip, document, page.id),
              connectors: items.length - 1,
            },
          }
        },
      )
    },
  })
