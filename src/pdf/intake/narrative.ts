/**
 * A bulletin's narrative, found at intake ("Bulletin review" 4). Pure functions over a received
 * volume's pages as intake read them and the register they came into.
 *
 * - **Narrative pages** (`isNarrativePage`): a drawing page the sheet pass read no sheet number on,
 *   or one whose title (the sheet pass's) is a narrative's: "Bulletin", "Narrative", "Description
 *   of changes", "Revision summary" (whole words, any case, anywhere in the title). A numbered
 *   sheet with "Bulletin 3" in its revision block is not one: only the title is read.
 * - **Lines** (`narrativeLines`): each text line of a narrative page (reading order, `textLines`)
 *   that names register sheet numbers is attached to those sheets. A number is a whole word of the
 *   sheet-number shape, as the callouts pass finds them (`calloutWords`; never inside another
 *   word), matched to the register's drawing sheets folded as callouts resolve (`foldSheetNumber`:
 *   case, spaces, dots and dashes aside, so "A201", "A-201" and "A2.01" are one). Only the exact
 *   fold: the callouts' suffix match ("101" naming A-101) is left out, a narrative's numbers being
 *   prose. Spec sections are not matched. The narrative pages' own sheets are never attached.
 * - **The page** kept for Open narrative is a narrative page's register revision (its sheet file's
 *   page, `sf-<sha256>-p0`): intake makes every drawing page of a volume a sheet file and a
 *   register sheet ("Bulletin 3 p. 1" when it has no number), so it opens as any sheet does. The
 *   first narrative page naming a sheet, else the first titled one (its title, or for a page with
 *   no number a heading among its first lines). A page with no number that names no sheet and has
 *   no such heading (a cover) is no narrative.
 * - **A later intake for the same issue** (`mergeNarrative`) adds its lines after the held ones
 *   (a line already held, same text and sheets, once), keeping the held page.
 */
import {
  type IssueNarrativeLine,
  PROJECT_REGISTER_LIMITS,
  type ProjectIssueNarrative,
  type ProjectSheet,
} from '../../persistence/project-register'
import type { PdfTextRun } from '../../integrations/pdf'
import { calloutWords } from '../drawing-index/callout-resolver'
import { foldSheetNumber } from '../drawing/title-block'
import { textLines } from '../jobs/text-lines'

/** The titles of a narrative page, lower case. */
export const NARRATIVE_TITLES = [
  'bulletin',
  'narrative',
  'description of changes',
  'revision summary',
] as const

const TITLE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${NARRATIVE_TITLES.map((title) => title.replace(/ /g, '\\s+')).join('|')})(?![\\p{L}\\p{N}])`,
  'iu',
)

/** Whether a page title is a narrative's (see the file comment). */
export const isNarrativeTitle = (title: string | null | undefined): boolean =>
  !!title && TITLE.test(title)

/** The first lines of a page with no number read for its heading. */
const TITLE_LINES = 5

/** A short line that is a narrative's heading ("BULLETIN 3", "Description of changes"). */
const isNarrativeHeading = (line: string) => line.trim().length <= 80 && isNarrativeTitle(line)

/** Whether a page is read for the narrative: no sheet number, or a narrative's title. */
export const isNarrativePage = (page: { number: string | null; title?: string | null }): boolean =>
  !page.number?.trim() || isNarrativeTitle(page.title)

/** The register's drawing sheets by folded number (`foldSheetNumber`), in register order. */
export type NarrativeNumbers = ReadonlyMap<string, readonly string[]>

export function narrativeNumbers(sheets: readonly ProjectSheet[] | undefined): NarrativeNumbers {
  const out = new Map<string, string[]>()
  for (const sheet of sheets ?? []) {
    if (sheet.kind === 'spec') continue
    const folded = foldSheetNumber(sheet.number.trim())
    if (!folded || !/\d/.test(folded)) continue
    const held = out.get(folded)
    if (held) held.push(sheet.id)
    else out.set(folded, [sheet.id])
  }
  return out
}

/** The register sheets `line` names, in the order named, each once; `leaveOut`'s never. */
export function sheetsNamedInLine(
  line: string,
  numbers: NarrativeNumbers,
  leaveOut: ReadonlySet<string> = new Set(),
): string[] {
  const out: string[] = []
  for (const word of calloutWords(line))
    for (const id of numbers.get(foldSheetNumber(word)) ?? [])
      if (!leaveOut.has(id) && !out.includes(id)) out.push(id)
  return out
}

const clip = (text: string) =>
  text.replace(/\s+/g, ' ').trim().slice(0, PROJECT_REGISTER_LIMITS.text).trim()

/** The lines of `lines` naming register sheets, each with the sheets (see the file comment). */
export function narrativeLines(
  lines: readonly string[],
  numbers: NarrativeNumbers,
  leaveOut: ReadonlySet<string> = new Set(),
): IssueNarrativeLine[] {
  const out: IssueNarrativeLine[] = []
  for (const line of lines) {
    const text = clip(line)
    if (!text) continue
    const sheetIds = sheetsNamedInLine(line, numbers, leaveOut).slice(
      0,
      PROJECT_REGISTER_LIMITS.narrativeLineSheets,
    )
    if (sheetIds.length) out.push({ sheetIds, text })
  }
  return out
}

/** A page's text as lines in reading order. */
export const pageTextLines = (runs: readonly PdfTextRun[]): string[] =>
  textLines(runs.filter((run) => run.text.trim())).map((line) => line.text)

/** A drawing page of a received volume as intake read it and registered it. */
export interface NarrativePageIn {
  /** The register sheet the page became (its own: never attached). */
  sheetId: string
  /** Its register revision (the sheet file's page). */
  page: { documentId: string; pageId: string }
  /** The sheet number the sheet pass read; null: none (not a sheet). */
  number: string | null
  title?: string | null
  /** The page's text runs (page mm). */
  runs: readonly PdfTextRun[]
}

/**
 * The narrative of a received volume's drawing pages against the register they are in (`sheets`,
 * after intake), or null when no page is a narrative's (see the file comment).
 */
export function readNarrative(
  pages: readonly NarrativePageIn[],
  sheets: readonly ProjectSheet[] | undefined,
): ProjectIssueNarrative | null {
  const candidates = pages.filter(isNarrativePage)
  if (!candidates.length) return null
  const numbers = narrativeNumbers(sheets)
  const own = new Set(candidates.map((page) => page.sheetId))
  const lines: IssueNarrativeLine[] = []
  let page: { documentId: string; pageId: string } | undefined
  let titled: { documentId: string; pageId: string } | undefined
  for (const candidate of candidates) {
    const text = pageTextLines(candidate.runs)
    const found = narrativeLines(text, numbers, own)
    if (found.length && !page) page = candidate.page
    // A page with no number: its heading (among its first lines) may say it is the narrative.
    if (
      !titled &&
      (isNarrativeTitle(candidate.title) ||
        (!candidate.number?.trim() &&
          text.slice(0, TITLE_LINES).some((line) => isNarrativeHeading(line))))
    )
      titled = candidate.page
    lines.push(...found)
  }
  page ??= titled
  if (!page) return null
  return { page: { ...page }, lines: lines.slice(0, PROJECT_REGISTER_LIMITS.narrativeLines) }
}

const lineKey = (line: IssueNarrativeLine) => `${line.sheetIds.join('\u0000')}\u0001${line.text}`

/**
 * `held` (the issue's narrative, if any) with `found` added: its lines after the held ones, a
 * line held already once, the held page kept. Returns `held` itself when nothing is new.
 */
export function mergeNarrative(
  held: ProjectIssueNarrative | undefined,
  found: ProjectIssueNarrative,
): ProjectIssueNarrative {
  if (!held) return found
  const keys = new Set(held.lines.map(lineKey))
  const added = found.lines.filter((line) => {
    const key = lineKey(line)
    if (keys.has(key)) return false
    keys.add(key)
    return true
  })
  const page = held.page ?? found.page
  if (!added.length && page === held.page) return held
  return {
    ...(page ? { page } : {}),
    lines: [...held.lines, ...added].slice(0, PROJECT_REGISTER_LIMITS.narrativeLines),
  }
}
