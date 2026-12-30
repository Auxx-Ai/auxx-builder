/**
 * The PDF action runtime assembled from contributions (the PDF counterpart of the editor's FE-6f
 * `contributeActions`/`assembleActionRuntime`): each group of namespaces contributes its sub-tables
 * of `PdfActionRuntime` (`contributeActions(section, entries)`), and `assemblePdfActionRuntime`
 * puts them together in `PDF_ACTION_SECTIONS` order, the order `pdf-app.tsx`'s object literal had.
 * Every section is contributed once a render, also one whose entries are `undefined`: the key
 * stays, as it did in the literal, except for the sections the literal spread in only when present
 * (`PDF_SPREAD_SECTIONS`).
 */
import type { PdfActionRuntime } from '../../../actions'

/** The sections of `PdfActionRuntime` in the order the root's literal had them. */
export const PDF_ACTION_SECTIONS = [
  'selection',
  'guideLines',
  'file',
  'history',
  'find',
  'set',
  'board',
  'view',
  'document',
  'help',
  'form',
  'tools',
  'text',
  'takeoff',
  'toolChest',
  'edit',
  'markups',
  'links',
  'levels',
  'measure',
  'cost',
  'agentActivity',
  'guide',
  'takeoff3d',
  'takeoffTile',
  'projectChanges',
  'drawingIndex',
  'hideIsolate',
  'hideTakenOff',
  'visualSearch',
  'revealHidden',
  'zones',
] as const satisfies readonly (keyof PdfActionRuntime)[]

export type PdfActionSection = (typeof PDF_ACTION_SECTIONS)[number]

/**
 * The sections the literal spread in only when they had entries
 * (`...(takeoffTile.action && { takeoffTile: takeoffTile.action })`): absent entries leave the key
 * out.
 */
export const PDF_SPREAD_SECTIONS: ReadonlySet<PdfActionSection> = new Set(['takeoffTile'])

// Every section of `PdfActionRuntime` has its place in the order (a new one fails here).
type Unplaced = Exclude<keyof PdfActionRuntime, PdfActionSection>
const everySectionPlaced: [Unplaced] extends [never] ? true : Unplaced = true
void everySectionPlaced

/** One section's sub-table, as a group contributes it. */
export type PdfActionContribution<S extends PdfActionSection = PdfActionSection> = {
  [K in S]: { readonly section: K; readonly entries: PdfActionRuntime[K] }
}[S]

export function contributeActions<S extends PdfActionSection>(
  section: S,
  entries: PdfActionRuntime[S],
): PdfActionContribution<S> {
  return { section, entries } as PdfActionContribution<S>
}

/** A section contributed twice, or not at all. */
export class PdfActionContributionError extends Error {
  constructor(
    readonly missing: readonly string[],
    readonly duplicate: readonly string[],
  ) {
    super(
      `PDF action runtime contributions: ${[
        missing.length ? `missing ${missing.join(', ')}` : '',
        duplicate.length ? `contributed twice ${duplicate.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('; ')}.`,
    )
    this.name = 'PdfActionContributionError'
  }
}

/** The `PdfActionRuntime` of `contributions`, its sections in `PDF_ACTION_SECTIONS` order. */
export function assemblePdfActionRuntime(
  contributions: readonly PdfActionContribution[],
): PdfActionRuntime {
  const bySection = new Map<PdfActionSection, PdfActionContribution>()
  const duplicate: PdfActionSection[] = []
  for (const contribution of contributions) {
    if (bySection.has(contribution.section)) duplicate.push(contribution.section)
    bySection.set(contribution.section, contribution)
  }
  const missing = PDF_ACTION_SECTIONS.filter((section) => !bySection.has(section))
  if (missing.length || duplicate.length) throw new PdfActionContributionError(missing, duplicate)
  const runtime: Record<string, unknown> = {}
  for (const section of PDF_ACTION_SECTIONS) {
    const entries = bySection.get(section)?.entries
    if (entries === undefined && PDF_SPREAD_SECTIONS.has(section)) continue
    runtime[section] = entries
  }
  return runtime as unknown as PdfActionRuntime
}
