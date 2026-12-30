/**
 * Bluebeam groups as markup groups (brief decision 7): every group the reader found on a page
 * (`/GroupNesting` trees, and ISO groups of `/RT /Group` replies) becomes a record of
 * `records.groups` with its name (`Group` when unnamed) and, at the top, its `/GroupRotation`;
 * nested arrays become nested groups. A markup takes the innermost group it is listed in. Members
 * that stayed drawn are left out, and groups left without markups are dropped.
 */
import type { PdfRawGroup } from '../../integrations/pdf/annotations'
import { normalizeDegrees } from '../../units/angle'
import { DEFAULT_MARKUP_GROUP_NAME, type PdfMarkupGroup, pruneEmptyGroups } from '../model/group'

export interface PageGroupsResult {
  groups: PdfMarkupGroup[]
  /** The group of each imported annotation, by annotation index. */
  groupOf: Map<number, string>
}

/** Degrees in [0, 360). */
const normalizedDegrees = (degrees: number | null): number => {
  if (degrees === null || !Number.isFinite(degrees)) return 0
  const turned = normalizeDegrees(degrees)
  return turned >= 360 - 1e-9 ? 0 : turned
}

/**
 * The page's groups. `markupIdOf` gives the markup id of an imported annotation index (undefined
 * for one that stayed drawn).
 */
export function pageGroups(
  pageId: string,
  rawGroups: readonly PdfRawGroup[],
  markupIdOf: (annotationIndex: number) => string | undefined,
  newId: () => string,
): PageGroupsResult {
  const groups: PdfMarkupGroup[] = []
  const groupOf = new Map<number, string>()
  const visit = (raw: PdfRawGroup, parentGroupId: string | undefined, top: boolean) => {
    const id = newId()
    groups.push({
      id,
      pageId,
      name: raw.name?.trim() || DEFAULT_MARKUP_GROUP_NAME,
      ...(parentGroupId ? { parentGroupId } : {}),
      rotationDeg: top ? normalizedDegrees(raw.rotationDeg) : 0,
    })
    // Nested groups first, so a markup listed twice takes the innermost group.
    for (const nested of raw.groups) visit(nested, id, false)
    for (const index of raw.memberIndexes)
      if (markupIdOf(index) !== undefined && !groupOf.has(index)) groupOf.set(index, id)
  }
  for (const raw of rawGroups) visit(raw, undefined, true)
  const markups = [...groupOf].map(([index, groupId]) => ({
    id: markupIdOf(index) as string,
    groupId,
  }))
  return { groups: [...pruneEmptyGroups({ groups, markups })], groupOf }
}
