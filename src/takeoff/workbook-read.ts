/**
 * The whole workbook read once, tab by tab, for an export and an issue: each element with rows
 * through the same reader and the same `workbookGrid` the tile uses, so what leaves the app is what
 * the workbook shows. A person's own column layout stays out: an export is the company's layout,
 * not one person's. Costs one tab's read per element, so it runs only when asked.
 */
import type {
  TakeoffCoverage,
  TakeoffElement,
  TakeoffRead,
  TakeoffSummary,
} from './contract/reader'
import type { TakeoffRow } from './contract/row'
import { type TakeoffBidColumns, type WorkbookGrid, workbookGrid } from './element-grid'
import type { TakeoffWorkbookReader } from './reader'
import type { TakeoffElementSetup } from './row-model'
import { bidStanding, type TakeoffBidStanding } from './contract/row-status'
import { elementLayoutOf, groupOfElement, inputUnitsOf, unitSystemOf } from './workbook-setup'

/** One tab as read. */
export interface WorkbookSheetRead {
  element: TakeoffElement
  rows: readonly TakeoffRow[]
  setup: TakeoffElementSetup
  grid: WorkbookGrid
  /** The chosen bid's side of the rows; absent with none. */
  bid?: TakeoffBidStanding & { columns: TakeoffBidColumns; unjoined: number }
}

export interface WorkbookRead {
  summary: TakeoffSummary
  sheets: readonly WorkbookSheetRead[]
  /** Complete only if the summary and every tab are: an incomplete read is said, never passed off. */
  coverage: TakeoffCoverage
}

const joined = (all: readonly TakeoffCoverage[]): TakeoffCoverage => {
  const messages = [...new Set(all.flatMap((entry) => entry.message ?? []))]
  return {
    complete: all.every((entry) => entry.complete),
    sheets: Math.max(0, ...all.map((entry) => entry.sheets)),
    covered: Math.max(0, ...all.map((entry) => entry.covered)),
    ...(messages.length ? { message: messages.join(' ') } : {}),
  }
}

/** Every tab with rows of `projectId`; `bidId` adds that bid's side, as choosing it does. */
export async function readWorkbook(
  reader: TakeoffWorkbookReader,
  projectId: string,
  options: { bidId?: string | null } = {},
): Promise<TakeoffRead<WorkbookRead>> {
  const bidId = options.bidId ?? null
  const summary = await reader.summary(projectId)
  if ('refusal' in summary) return summary
  if (bidId && !summary.bids.some((entry) => entry.id === bidId))
    return { refusal: 'That bid is not one of this project’s.' }
  const templates = (await reader.workbook?.templates(projectId).catch(() => [])) ?? []
  const sheets: WorkbookSheetRead[] = []
  const coverage = [summary.coverage]
  for (const element of summary.elements) {
    if (!element.rowCount) continue
    const answer = await reader.elementRows({ projectId, elementId: element.id })
    if ('refusal' in answer) return answer
    if (answer.status !== 'rows') return { refusal: 'Read the workbook again.' }
    const setup = await reader.elementSetup(projectId, element.id)
    if ('refusal' in setup) return setup
    coverage.push(answer.coverage)
    let bid: WorkbookSheetRead['bid']
    if (bidId) {
      const side = await reader.rowBids({
        projectId,
        bidId,
        rowIds: answer.rows.map((row) => row.id),
      })
      if ('refusal' in side) return side
      const lineIds = [...new Set(side.rows.map((row) => row.lineId))]
      const columns = await reader.bidColumns(bidId, lineIds)
      if (!columns) return { refusal: 'That bid’s columns cannot be read.' }
      bid = {
        ...bidStanding(side),
        columns,
        unjoined: side.unjoinedPasses,
      }
    }
    const place = groupOfElement(templates, element)
    const system = unitSystemOf(templates, place?.book.bookId)
    const grid = workbookGrid({
      rows: answer.rows,
      setup,
      bid: bid ?? null,
      ...(system ? { system } : {}),
      savedLayout: place ? elementLayoutOf(place.book, place.group) : null,
      inputUnits: inputUnitsOf(place),
    })
    sheets.push({
      element,
      rows: answer.rows,
      setup,
      grid,
      ...(bid ? { bid } : {}),
    })
  }
  return { summary, sheets, coverage: joined(coverage) }
}
