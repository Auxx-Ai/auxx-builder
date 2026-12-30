/**
 * Which guide entries the PDF app shows where (the Guide tile, the Guide section of a markup's
 * Inspector): the entries a markup's condition links (`PdfMeasurementType.guideEntryIds`), the
 * drawing phase that filters the index, and the project state merged into the guides. Pure.
 */
import {
  appliesAtPhase,
  type DrawingPhase,
  entriesAcross,
  GUIDE_ENTRY_KINDS,
  type GuideEntryKind,
  type MergedGuide,
  type MergedGuideEntry,
  type TakeoffGuideState,
} from '../../guides'
import { memberPhase, type ProjectDocument } from '../../persistence/project-document'
import type { PdfDocument } from '../model/document'

/** The condition the selected markups share and the entries it links; null when none or several. */
export interface MarkupGuideLink {
  typeId: string
  conditionName: string
  entryIds: string[]
}

/**
 * The condition every selected measurement markup shares, with the guide entries it links; null
 * when the selection has no measurement, measurements of several conditions, or a condition that
 * links none.
 */
export function markupGuideLink(
  document: Pick<PdfDocument, 'records'>,
  markupIds: readonly string[],
): MarkupGuideLink | null {
  const wanted = new Set(markupIds)
  const typeIds = new Set<string>()
  for (const markup of document.records.markups) {
    if (!wanted.has(markup.id)) continue
    const typeId = (markup as { typeId?: unknown }).typeId
    if (typeof typeId === 'string') typeIds.add(typeId)
  }
  if (typeIds.size !== 1) return null
  const [typeId] = typeIds
  const type = document.records.measurementTypes.find((entry) => entry.id === typeId)
  if (!type?.guideEntryIds?.length) return null
  return { typeId, conditionName: type.name, entryIds: [...type.guideEntryIds] }
}

/** The linked entries found in `guides`, switched-off ones left out (never served). */
export function linkedEntries(
  guides: readonly MergedGuide[],
  ids: readonly string[],
): { guide: MergedGuide; merged: MergedGuideEntry }[] {
  return entriesAcross(guides, ids).filter(({ merged }) => !merged.off)
}

/**
 * Where the PDF's takeoff reads its phase and project layers: the Set's (and the member's phase)
 * when the PDF is a member of `set`, else the PDF's own.
 */
export function takeoffContext(
  document: Pick<PdfDocument, 'documentId' | 'phase' | 'records'>,
  set: ProjectDocument | null,
): { phase?: DrawingPhase; state?: TakeoffGuideState } {
  const member = set?.members.find((entry) => entry.documentId === document.documentId)
  if (set && member) {
    const phase = memberPhase(set, member)
    return { ...(phase && { phase }), ...(set.guides && { state: set.guides }) }
  }
  return {
    ...(document.phase && { phase: document.phase }),
    ...(document.records.guides && { state: document.records.guides }),
  }
}

/** One kind's rows of the index. */
export interface GuideIndexGroup {
  kind: GuideEntryKind
  rows: { guide: MergedGuide; merged: MergedGuideEntry }[]
}

/**
 * The guides' index by kind, in the plan's order: every entry that is not switched off and applies
 * at `phase` (unset: every entry). Empty kinds are left out.
 */
export function guideIndexGroups(
  guides: readonly MergedGuide[],
  phase: DrawingPhase | undefined,
): GuideIndexGroup[] {
  return GUIDE_ENTRY_KINDS.flatMap((kind) => {
    const rows = guides.flatMap((guide) =>
      guide.entries
        .filter(
          (merged) =>
            !merged.off && merged.entry.kind === kind && appliesAtPhase(merged.entry, phase),
        )
        .map((merged) => ({ guide, merged })),
    )
    return rows.length ? [{ kind, rows }] : []
  })
}
