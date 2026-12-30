/**
 * The words of a live PDF's notices (the wording is per kind): an edit of this tab that was not
 * kept. Plain functions over the PDF document; the live controller (`pdf-live.ts`) decides when to
 * show them. Tests assert what a notice names, never its words.
 */
import type { ReplaySessionEvent } from '../../live/replay/types'
import type { PdfDocument } from '../model/document'

type Named = {
  id?: unknown
  name?: unknown
  label?: unknown
  subject?: unknown
  labelText?: unknown
}

/** What a person reads for record `id` of `document` ("Page A101", a markup's subject), or null. */
export function pdfRecordLabel(document: PdfDocument, id: string): string | null {
  const page = document.pages.find((each) => each.id === id)
  if (page) return `Page ${page.label}`
  const lists: readonly (readonly Named[] | undefined)[] = [
    document.records.markups as readonly Named[],
    document.layers,
    document.markupStatuses,
    document.records.groups as readonly Named[],
    document.records.measurementTypes as readonly Named[],
    document.records.takeoffFolders as readonly Named[],
    document.records.fields as readonly Named[],
  ]
  for (const list of lists) {
    const record = list?.find((each) => each.id === id)
    if (!record) continue
    for (const key of ['name', 'labelText', 'subject', 'label'] as const) {
      const value = record[key]
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
    return null
  }
  return null
}

/** "Eva", "Eva and Tom", "Eva and 2 others"; null when nobody is known. */
export function peopleText(names: readonly string[]): string | null {
  const unique = [...new Set(names.filter(Boolean))]
  if (!unique.length) return null
  if (unique.length === 1) return unique[0]
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`
  return `${unique[0]} and ${unique.length - 1} others`
}

type Dropped = Extract<ReplaySessionEvent, { type: 'dropped' }>

/**
 * Why a dropped edit was not kept, naming the person (`who`) and the record where the refusal gives
 * them. `before`: the PDF as this tab showed it before the remote batches (a deleted markup is named
 * from it).
 */
export function pdfDroppedReason(
  event: Dropped,
  who: string | null,
  before: PdfDocument,
  after: PdfDocument,
): string {
  const refusal = event.refusal
  const names = (refusal?.ids ?? [])
    .map((id) => pdfRecordLabel(after, id) ?? pdfRecordLabel(before, id))
    .filter((name): name is string => !!name)
    .slice(0, 2)
  const what = names.length ? ` (${names.join(', ')})` : ''
  if (refusal?.reason === 'conflict' && who)
    return `${who} changed the same thing at the same time${what}.`
  if (refusal?.reason === 'gone')
    return who ? `${who} deleted what it changed${what}.` : `What it changed was deleted${what}.`
  return refusal?.message || event.errors[0] || 'It no longer fits the document.'
}

/** The notice of one or more edits of this tab that were not kept (LD2: never silent). */
export function pdfDroppedNotice(count: number, reason: string): string {
  if (count <= 1) return `Your edit was not kept: ${reason}`
  return `${count} of your edits were not kept: ${reason}`
}

/** LD7: why the PDF is view only while the connection has been lost for long. */
export const PDF_LIVE_OFFLINE_VIEW_ONLY =
  'The connection to your colleagues was lost for more than 5 minutes. You can edit again once it is back.'
/** LD7: the room runs a newer app. */
export const PDF_LIVE_RELOAD_VIEW_ONLY =
  'Your colleagues use a newer version of Auxx. Reload to keep editing this PDF.'
/** The room refuses the saved revision (`resync-guard.ts`): no live editing, ordinary saves. */
export const PDF_LIVE_STUCK_NOTICE =
  'Live editing is unavailable for this PDF. Your changes are saved as usual.'
/** As above while colleagues edit it live, whose room alone may save. */
export const PDF_LIVE_STUCK_VIEW_ONLY =
  'Colleagues are editing this PDF live, and this window could not join them. Reload the page to try again.'
/** LD8: a large edit is being saved for everyone. */
export const PDF_LIVE_LARGE_EDIT_VIEW_ONLY = 'Saving a large change for everyone…'
