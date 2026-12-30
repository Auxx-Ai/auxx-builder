/**
 * The pick groups a click passed through: of a click's Tab-only candidates (`cycleOnly`), the
 * groups turned off that hold them, in candidate order, each once. Candidates skipped only for
 * being locked (Allow selecting locked markups off) name no group: the padlock shows why, as the
 * builder's SO8. Pure.
 */
import type { PdfPickGroupId } from './pick-groups'
import { pickGroupOfMarkup } from './pick-groups'
import type { PickableMarkups } from './picking'

export function skippedPickGroups(
  candidates: readonly { itemId: string; pageId?: unknown; cycleOnly?: true }[],
  pickable: PickableMarkups,
): PdfPickGroupId[] {
  const skip = pickable.skip
  if (!skip?.groups.size) return []
  const groups: PdfPickGroupId[] = []
  const add = (group: PdfPickGroupId) => {
    if (skip.groups.has(group) && !groups.includes(group)) groups.push(group)
  }
  for (const candidate of candidates) {
    if (!candidate.cycleOnly || typeof candidate.pageId !== 'string') continue
    const markup = pickable.byPage
      .get(candidate.pageId)
      ?.find((entry) => entry.id === candidate.itemId)
    if (markup) add(pickGroupOfMarkup(markup.kind))
    else if (
      pickable.guideLines?.byPage
        .get(candidate.pageId)
        ?.some((line) => line.id === candidate.itemId)
    )
      add('guide-lines')
  }
  return groups
}
