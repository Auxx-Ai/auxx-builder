/**
 * The order of a Set (PDF-5 plan): pure. The Set panel lists the members at the top of the set
 * first, then each folder in the order of `folders`, the members of each in the order of `members`;
 * that listed order is the set's **reading order**, which Next and Previous sheet, the set-wide
 * search and the set-wide Markups List (P5-m) and Export set (P5-o) follow, so what the panel shows
 * and where Next sheet goes never disagree.
 *
 * A member's sheets are its document's pages (labels from the saved pages, without opening the
 * PDF). Members whose pages are not known yet (`pages: null`) are named, so the caller can read
 * them and ask again: nothing here reads storage.
 */
// The groups, the reading order and Move up/down are shared with the Sets dialog.
export {
  type SetMemberGroup,
  setMemberGroups,
  setMemberStepIndex,
  setReadingOrder,
} from '../../persistence/set-edits'

/** A sheet as the set lists it: a page's id and label. */
export interface SetSheetPage {
  id: string
  label: string
}

/** A member in reading order for the sheet order: its library document (null: unresolved). */
export interface SetSheetMember {
  documentId: string | null
  /** Its pages in page order; null while they are not read yet. */
  pages: readonly SetSheetPage[] | null
}

/** One sheet of the set, with where it is in the reading order. */
export interface SetSheet {
  documentId: string
  pageId: string
  label: string
  /** The member's place in the reading order. */
  memberIndex: number
  /** The page's place in its document. */
  pageIndex: number
}

/** Every known sheet in reading order (members unresolved or not read yet are left out). */
export function setSheets(members: readonly SetSheetMember[]): SetSheet[] {
  const sheets: SetSheet[] = []
  members.forEach((member, memberIndex) => {
    if (!member.documentId || !member.pages) return
    member.pages.forEach((page, pageIndex) =>
      sheets.push({
        documentId: member.documentId!,
        pageId: page.id,
        label: page.label,
        memberIndex,
        pageIndex,
      }),
    )
  })
  return sheets
}

/**
 * The next (`1`) or previous (`-1`) sheet from a page of a member: the neighboring page of the
 * same document, else the first (last) page of the next (previous) member that has pages;
 * unresolved and empty members are passed over.
 */
export type SetSheetStep =
  | { kind: 'sheet'; documentId: string; pageId: string }
  /** The member's pages must be read first; then ask again. */
  | { kind: 'pages'; documentId: string }
  /** None: the end of the set, or `from` is not a sheet of the set. */
  | null

export function adjacentSetSheet(
  members: readonly SetSheetMember[],
  from: { documentId: string; pageId: string },
  step: -1 | 1,
): SetSheetStep {
  const at = members.findIndex((member) => member.documentId === from.documentId)
  if (at < 0) return null
  const own = members[at].pages
  if (!own) return { kind: 'pages', documentId: from.documentId }
  const page = own.findIndex((item) => item.id === from.pageId)
  if (page < 0) return null
  const next = own[page + step]
  if (next) return { kind: 'sheet', documentId: from.documentId, pageId: next.id }
  for (let index = at + step; index >= 0 && index < members.length; index += step) {
    const member = members[index]
    if (!member.documentId) continue
    if (!member.pages) return { kind: 'pages', documentId: member.documentId }
    if (!member.pages.length) continue
    const target = step > 0 ? member.pages[0] : member.pages[member.pages.length - 1]
    return { kind: 'sheet', documentId: member.documentId, pageId: target.id }
  }
  return null
}

/**
 * Whether Next (`1`) or Previous (`-1`) sheet can go anywhere from the page `pageIndex` of
 * `pageCount` of a member, without reading pages: a member not read yet counts as having pages.
 */
export function setSheetStepAvailable(
  members: readonly SetSheetMember[],
  from: { documentId: string; pageIndex: number; pageCount: number },
  step: -1 | 1,
): boolean {
  const at = members.findIndex((member) => member.documentId === from.documentId)
  if (at < 0) return false
  const page = from.pageIndex + step
  if (page >= 0 && page < from.pageCount) return true
  for (let index = at + step; index >= 0 && index < members.length; index += step) {
    const member = members[index]
    if (member.documentId && (member.pages === null || member.pages.length > 0)) return true
  }
  return false
}
