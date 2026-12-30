/**
 * Matching register sheets by number and title (`SR-6` Go to sheet). Pure. The Go to sheet picker
 * (`src/pdf/app/go-to-sheet.tsx`) lists what `matchSheets` answers, and the project search panel's
 * **Sheets** group is meant to list the same rows with the same call.
 *
 * - **What is listed** is the Sheets section's own model (SH7: no second implementation): the
 *   disciplines and Drawings / Specs narrow through `sheetMatches`, the order is the section's
 *   (`sheetsGridGroups`: by discipline in `SET_DISCIPLINES` order, then no discipline, then spec
 *   sections; numbers compared naturally inside a group). Current revisions only, unless
 *   `includeEarlier` asks for every revision (`SR-8`'s **Include earlier revisions**), each
 *   earlier one after its sheet's current, newest first.
 * - **The number** is matched with punctuation, spaces and case left out ("M 101" and "M-101" all
 *   find `M-101` and `M101`; "092900" and "09 29 00" find the spec section either way it is
 *   written). The register itself matches numbers trimmed and case-insensitive
 *   (`createRegisterIndex`); typing is looser than reading a title block.
 * - **The title** is matched by words: every word of the query must start a word of the title or
 *   of the number ("roof plan", "mech roof"), or be inside the compact number ("m1 roof"). A
 *   letter inside a title word is no match ("a" does not find "Mechanical").
 * - **The score** orders the rows: the number exactly (100), the number's start (80), inside the
 *   number (60), every word starting a word of the number or title (50), some word only inside
 *   the number (40).
 *   Equal scores keep the section's order. An empty query lists every row with score 0.
 * - **Hidden sheets**: the user's hidden sheets (`hidden`) are left out, unless the query matches
 *   only hidden sheets: then they are listed (`SheetMatch.hidden`, the picker fades them with
 *   "Hidden"), and picking one opens it. Not under a collection: Hide applies first there.
 */
import type { ProjectSheet } from '../../../persistence/project-register'
import {
  EMPTY_SHEETS_GRID_FILTER,
  type SheetsGridFilter,
  type SheetsGridGroupKey,
  type SheetsGridKind,
  sheetsGridGroups,
} from './model'

/** One matching sheet at one revision (its current one unless `includeEarlier`). */
export interface SheetMatch {
  /** Unique in the answer: the sheet id, plus `#n` for an earlier revision (`SheetCard.key`). */
  key: string
  sheetId: string
  number: string
  title: string
  /** The sheet's discipline group (`groupOf`): a discipline, `none` or `specs`. */
  discipline: SheetsGridGroupKey
  spec: boolean
  /** The revision listed: its page in the register, its sheet file (null: a member PDF's page). */
  revision: {
    documentId: string
    pageId: string
    sha256: string | null
    /** The revision's place, 0 oldest. */
    index: number
    /** "Rev 3", "#2"; null for a sheet with one unnamed revision. */
    label: string | null
    current: boolean
    issueId: string | null
  }
  /** How well the query matched (see the file comment); 0 for an empty query. */
  score: number
  /** The user hid the sheet (listed only when nothing shown matches). */
  hidden?: true
}

export interface MatchSheetsOptions {
  /** Shown disciplines (the chips); empty or absent: every discipline. As the section's filter. */
  disciplines?: SheetsGridFilter['disciplines']
  /** Drawings, Specs or both (absent: both). As the section's filter. */
  kind?: SheetsGridKind
  /** Every revision of each matching sheet, not only the current one. */
  includeEarlier?: boolean
  /** At most this many rows (the best first); absent: every match. */
  limit?: number
  /** The user's hidden sheets (left out unless only they match); absent: none. */
  hidden?: ReadonlySet<string>
  /**
   * Only the sheets of this collection (`SheetCollectionChoice.sheetIds`; SC16: Go to sheet's own
   * state, never the tab's). Empty: nothing matches. Absent: no such limit.
   */
  collectionSheetIds?: readonly string[]
}

export const MATCH_SCORES = {
  exact: 100,
  numberStart: 80,
  numberInside: 60,
  wordStarts: 50,
  wordsFound: 40,
} as const

/** A number or query with punctuation and spaces left out, lowercased ("M-101" → "m101"). */
export const compactNumber = (text: string): string =>
  text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0)

/** The score of `query` against one sheet's number and title; 0: no match. */
export function sheetMatchScore(number: string, title: string, query: string): number {
  const compactQuery = compactNumber(query)
  if (!compactQuery) return 0
  const compact = compactNumber(number)
  if (compact === compactQuery) return MATCH_SCORES.exact
  if (compact.startsWith(compactQuery)) return MATCH_SCORES.numberStart
  if (compact.includes(compactQuery)) return MATCH_SCORES.numberInside
  const ownWords = [...wordsOf(number), ...wordsOf(title)]
  let starts = true
  for (const word of wordsOf(query)) {
    const starting = ownWords.some((own) => own.startsWith(word))
    if (!starting && !compact.includes(word)) return 0
    if (!starting) starts = false
  }
  return starts ? MATCH_SCORES.wordStarts : MATCH_SCORES.wordsFound
}

/**
 * The register sheets (`sheets`, the project's `ProjectDocument.sheets`) matching `query`, best
 * first, then in the Sheets section's order (see the file comment).
 */
export function matchSheets(
  sheets: readonly ProjectSheet[],
  query: string,
  options: MatchSheetsOptions = {},
): SheetMatch[] {
  const filter: SheetsGridFilter = {
    ...EMPTY_SHEETS_GRID_FILTER,
    disciplines: options.disciplines ?? [],
    kind: options.kind ?? 'all',
    ...(options.collectionSheetIds
      ? { collection: { id: '', sheetIds: options.collectionSheetIds } }
      : {}),
  }
  const expanded = options.includeEarlier
    ? new Set(sheets.map((sheet) => sheet.id))
    : new Set<string>()
  const empty = !compactNumber(query)
  const matches: SheetMatch[] = []
  for (const group of sheetsGridGroups(sheets, [], filter, expanded))
    for (const card of group.cards) {
      const score = empty ? 0 : sheetMatchScore(card.number, card.title, query)
      if (!empty && score === 0) continue
      matches.push({
        ...(options.hidden?.has(card.sheetId) ? { hidden: true as const } : {}),
        key: card.key,
        sheetId: card.sheetId,
        number: card.number,
        title: card.title,
        discipline: card.group,
        spec: card.spec,
        revision: {
          documentId: card.documentId,
          pageId: card.pageId,
          sha256: card.sha256,
          index: card.revisionIndex,
          label: card.revisionLabel,
          current: card.current,
          issueId: card.issueId,
        },
        score,
      })
    }
  // Hidden sheets only when nothing shown matches (HS5).
  const shown = matches.filter((match) => !match.hidden)
  const listed = shown.length || options.collectionSheetIds ? shown : matches
  // `Array.prototype.sort` is stable: equal scores keep the section's order.
  if (!empty) listed.sort((a, b) => b.score - a.score)
  return options.limit !== undefined ? listed.slice(0, options.limit) : listed
}
