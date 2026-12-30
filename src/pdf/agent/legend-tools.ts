/**
 * `read_legend { page, view }`: a legend's rows as `../visual-search/legend.ts` reads them, each
 * symbol with its description, its box (PDF points `{ x, y, width, height }`, handed to
 * `find_symbols { box }` as it is; the page-mm `boxMm` it gave before was a box `find_symbols` did
 * not take), its tag and its template's shape hash. `view` is a legend view of `list_views` (its
 * id, number or part of its title) or a box by hand; without it, every legend view of the page
 * (views whose title names a legend or key, `viewKindOf`). Where the tables pass found a table in
 * the legend, its rows are read. A read tool over the background reader, as the drawing readers
 * (`./drawing-tools.ts`).
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import type { AnyAgentTool } from '../../agent/core/types'
import type { PdfBox } from '../../integrations/pdf'
import { viewKindOf } from '../drawing-index/passes'
import { type LegendReading, readLegend } from '../visual-search/legend'
import { boxOut, resolveViewRef, viewRef } from './area-input'
import { defineReadTool, documentIdField } from './document-read-tools'
import type { PdfDocumentReader } from './document-reader-core'
import { drawingPageInput, drawingSource, pageOf, tablesOf, viewsOf } from './drawing-source'
import { targetDocumentIdOf, targetSourceIndexOf } from './target-index'

const viewInput = viewRef.describe(
  'The legend: a view of list_views (its id v2, detail number or part of its title), or { box }. Absent: every legend view of the page.',
)

const readLegendTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'read_legend',
    title: 'Read legend',
    description:
      'The rows of a legend (a symbols legend or key on a sheet): each symbol drawn in it with the description written to its right on its row, or from its table row where the legend is a ruled table. Per row: description, the symbol box (box: { x, y, width, height } in PDF points; give it to find_symbols { pageId, box } as it is), kind (vector: drawn; text: a mark in a symbol font), tag (text inside the symbol, such as D1) and the template\'s shapeHash. "skipped" lists symbols with no description. Use with place_symbol_counts (a PDF tool: on a project it needs the Sheets tab of the project) to count every symbol of the legend, then review the Review band. Without pageId the page on screen.',
    input: z.strictObject({
      documentId: documentIdField,
      pageId: drawingPageInput.optional(),
      view: viewInput.optional(),
    }),
    async run(target, input) {
      const source = drawingSource(target)
      const page = await pageOf(source, input.pageId)
      if (typeof page === 'string') return agentRefusal(page)
      let legends: {
        id: string | null
        title: string | null
        boxMm: PdfBox
        titleBoxMm?: PdfBox | null
      }[]
      if (input.view !== undefined) {
        const found = await resolveViewRef(source, page, input.view)
        if (typeof found === 'string') return agentRefusal(found)
        legends = found ? [found] : []
      } else {
        const { views } = await viewsOf(source, page)
        legends = views.filter((view) => viewKindOf(view.title) === 'legend')
        if (!legends.length)
          return agentRefusal(
            `No view on page ${page.number} is titled as a legend or key. Name one with view (list_views), or give its box.`,
          )
      }
      let linework: Awaited<ReturnType<typeof source.linework>>
      let runs: Awaited<ReturnType<typeof source.text>>
      try {
        ;[linework, runs] = await Promise.all([
          source.linework(page.id, true),
          source.text(page.id),
        ])
      } catch (error) {
        return agentRefusal(
          `The drawing could not be read: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      const { tables } = await tablesOf(source, page)
      // The legend's ids name the page's real document and its place there.
      const sourceIndex = targetSourceIndexOf(source, page.id) ?? page.number - 1
      const documentId = targetDocumentIdOf(source, page.id)
      const readings = legends.map((legend) => ({
        legend,
        reading: readLegend({
          linework,
          runs,
          boxMm: legend.boxMm,
          table: tables.find((table) => overlaps(table.boxMm, legend.boxMm)) ?? null,
          ...(legend.titleBoxMm ? { excludeMm: [legend.titleBoxMm] } : {}),
          documentId,
          pageIndex: sourceIndex,
        }),
      }))
      return agentOk({
        documentId: source.documentId,
        pageId: page.id,
        legends: readings.map(({ legend, reading }) => legendOut(legend, reading)),
        ...(linework.tooDense
          ? {
              notes: [
                'The page is too dense to read its linework: only symbols that are text were read.',
              ],
            }
          : {}),
      })
    },
  })

const overlaps = (a: PdfBox, b: PdfBox) =>
  a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY

function legendOut(
  legend: { id: string | null; title: string | null; boxMm: PdfBox },
  reading: LegendReading,
) {
  return {
    view: legend.id,
    title: legend.title,
    box: boxOut(legend.boxMm),
    source: reading.source,
    rows: reading.rows.map((row) => ({
      id: row.id,
      description: row.description,
      kind: row.kind,
      tag: row.tag,
      box: boxOut(row.boxMm),
      shapeHash: row.template?.hash ?? null,
    })),
    skipped: reading.skipped.map((item) => ({ box: boxOut(item.boxMm), reason: item.reason })),
  }
}

/** `read_legend` over `reader`. */
export const createLegendTools = (reader: PdfDocumentReader): AnyAgentTool[] =>
  [readLegendTool(reader)] as AnyAgentTool[]
