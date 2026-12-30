/**
 * The takeoff's export read and written, for the tile and the agent: loaded on first use, so
 * neither pdf-lib nor the writers reach the tile's chunk.
 */
import type { TakeoffRead } from './contract/reader'
import { exportFileBase, takeoffExportBook, type TakeoffExportBook } from './export-model'
import { takeoffExportPdf } from './export-pdf'
import { takeoffExportXlsx } from './export-xlsx'
import type { TakeoffWorkbookReader } from './reader'
import type { TakeoffSignOffPort } from './sign-off'
import { readWorkbook } from './workbook-read'
import { XLSX_MIME } from '../ui/grid/xlsx-book'

export type TakeoffExportFormat = 'xlsx' | 'pdf'

export interface TakeoffExportRequest {
  reader: TakeoffWorkbookReader
  signOff: Pick<TakeoffSignOffPort, 'read' | 'changes'>
  projectId: string
  bidId?: string | null
  now?: () => Date
}

/** The export and the project's name, for its file. */
export interface TakeoffExportFileRead {
  book: TakeoffExportBook
  name: string
}

/** The export as a model: the workbook as it reads now, with the chosen bid's side. */
export async function readTakeoffExport(
  request: TakeoffExportRequest,
): Promise<TakeoffRead<TakeoffExportFileRead>> {
  const { reader, signOff, projectId } = request
  const bidId = request.bidId ?? null
  const read = await readWorkbook(reader, projectId, { bidId })
  if ('refusal' in read) return read
  const bid = read.summary.bids.find((entry) => entry.id === bidId) ?? null
  const items = bid ? await reader.workbook?.workItems(projectId, bid.id) : null
  if (items && 'refusal' in items) return items
  const { signOff: saved, project } = await signOff.read(projectId)
  const changes = await signOff.changes(projectId)
  const at = (request.now ?? (() => new Date()))().toISOString()
  const book = takeoffExportBook({
    project,
    read,
    signOff: saved,
    bid,
    items: items ?? null,
    // A partial read cannot say what changed: the title block says it is partial.
    changes: changes && 'refusal' in changes ? null : changes,
    at,
  })
  return { book, name: project.name }
}

export interface TakeoffExportFile {
  bytes: Uint8Array
  fileName: string
  mime: string
}

/** `book` as a file. */
export async function takeoffExportFile(
  book: TakeoffExportBook,
  name: string,
  format: TakeoffExportFormat,
): Promise<TakeoffExportFile> {
  const base = exportFileBase(name)
  return format === 'xlsx'
    ? { bytes: takeoffExportXlsx(book), fileName: `${base}.xlsx`, mime: XLSX_MIME }
    : { bytes: await takeoffExportPdf(book), fileName: `${base}.pdf`, mime: 'application/pdf' }
}
