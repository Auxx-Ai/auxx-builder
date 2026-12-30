/** Inspect is the same read in the pointer tool and the app-wide agent registry. */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import type { AnyAgentTool } from '../../agent/core/types'
import type { PdfReadTarget } from './document-reader-core'
import { defineReadTool, documentIdField } from './document-read-tools'
import { boxInput, boxMmOf } from './area-input'
import { pointToMm, ptPoint } from './define'
import { drawingPageInput, drawingSource, pageOf } from './drawing-source'
import { drawingsFor, type Drawings } from './element-tools'
import { drawingIndexStore } from '../drawing-index/cache'
import { targetDocumentIdOf, targetIndexes } from './target-index'
import type { SetToolDeps } from './set-tools'
import type { InspectItem, InspectRegionInput, InspectResult } from '../drawing-index/inspect-types'
import { loadInspection } from '../tools/inspect/inspect-context'
import type { InspectWindow } from '../tools/inspect/inspect-tool'

const withoutTakeoffMark = ({ takeoffMark: _, ...item }: InspectItem): InspectItem => item

export type InspectDrawingQuery = Pick<
  InspectRegionInput,
  | 'point'
  | 'box'
  | 'crossing'
  | 'viewId'
  | 'realMmPerPaperMm'
  | 'excludedIds'
  | 'outline'
  | 'tagId'
  | 'maxItems'
> & { pageId: string }
export async function inspectDrawingRegion(
  target: PdfReadTarget,
  query: InspectDrawingQuery,
  drawings?: Pick<Drawings, 'indexes' | 'set' | 'findings'>,
  relatedLinework?: Parameters<typeof loadInspection>[1]['relatedLinework'],
): Promise<InspectResult> {
  const indexes = drawings?.indexes ?? (await targetIndexes(target, drawingIndexStore()))
  const p = query.point,
    b = query.box ?? (p ? { minX: p.x - 2, minY: p.y - 2, maxX: p.x + 2, maxY: p.y + 2 } : null)
  if (!b) throw new Error('Name a point or a box to inspect.')
  const window: InspectWindow = {
    id: 'agent-inspect',
    additive: false,
    pageId: query.pageId,
    boxMm: b,
    crossing: query.crossing ?? false,
    ...(p ? { point: p } : {}),
  }
  return loadInspection(
    window,
    {
      document: target.document,
      documentId: targetDocumentIdOf(target, query.pageId),
      contentOf: (pageId) => target.contentOf(pageId),
      indexes,
      project: drawings?.set,
      findings: drawings?.findings,
      relatedLinework,
    },
    query,
  )
}

export function createInspectTools(deps: SetToolDeps): AnyAgentTool[] {
  return [
    defineReadTool(deps.reader, {
      name: 'inspect_region',
      title: 'Inspect an item or area on a drawing',
      description:
        'What is here? Click a point or inspect a box: columns, walls, slabs, openings, beams, tags, schedules, text, takeoff and linked model facts with measured/specified/inferred certainty, evidence and disagreements. Uses the exact reader of the PDF Inspect pointer tool. Point and box input use PDF points, Y up; box is {x,y,width,height}. Evidence boxMm/outline and dimension coordinates are explicitly paper millimeters. Real sizes numberMm are physical millimeters only where a scale is available. Reads stored index entries and existing page geometry; never starts analysis or edits a document. Missing index, scale, alignment and capped results are explicit notices.',
      input: z.strictObject({
        documentId: documentIdField,
        pageId: drawingPageInput,
        point: ptPoint.optional(),
        box: boxInput.optional(),
        crossing: z.boolean().optional(),
        scale: z
          .number()
          .positive()
          .finite()
          .optional()
          .describe(
            'Explicit real mm per paper mm; overrides the calibration for this inspection only.',
          ),
        viewId: z.string().optional(),
        excludedIds: z.array(z.string()).max(1000).optional(),
        maxItems: z.number().int().min(1).max(1000).optional(),
      }),
      async run(target, input, host) {
        if ((input.point === undefined) === (input.box === undefined))
          return agentRefusal('Give exactly one of point or box.')
        const source = drawingSource(target),
          page = await pageOf(source, input.pageId)
        if (typeof page === 'string') return agentRefusal(page)
        const drawings = await drawingsFor(deps, host, { documentId: target.documentId })
        const sources = new Map<string, Promise<ReturnType<typeof drawingSource> | null>>()
        const result = await inspectDrawingRegion(
          target,
          {
            pageId: page.id,
            ...(input.point ? { point: pointToMm(input.point) } : {}),
            ...(input.box ? { box: boxMmOf(input.box) } : {}),
            crossing: input.crossing,
            realMmPerPaperMm: input.scale,
            viewId: input.viewId,
            excludedIds: input.excludedIds,
            maxItems: input.maxItems,
          },
          'refusal' in drawings ? undefined : drawings,
          async (documentId, pageId) => {
            let source = sources.get(documentId)
            if (!source) {
              source = deps.reader
                .target(host, documentId)
                .then((t) => ('refusal' in t ? null : drawingSource(t)))
              sources.set(documentId, source)
            }
            return (await source)?.linework(pageId, true) ?? null
          },
        )
        if ('refusal' in drawings)
          result.notices.push(`Project context unavailable: ${drawings.refusal}`)
        // The rows are the card's; a mark's tags on every page are the card's Count all, not an answer.
        return agentOk({ ...result, items: result.items.map(withoutTakeoffMark) })
      },
    }),
  ] as AnyAgentTool[]
}
