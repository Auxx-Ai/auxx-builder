/**
 * The rule that gives a takeoff object its value in a category set, strongest first:
 *
 * 1. **By hand** on the markup (`fields`, under the field of the set's id): the whole object's value;
 * 2. **by zone**: the zone of the set its part lies in (the zone's name);
 * 3. **by view**: for a set by view (`PdfZoneSet.byView`), the value of the view the object is
 *    drawn in (the view holding its middle; a count's each point);
 * 4. **by condition default** (`PdfMeasurementType.fieldDefaults`);
 * 5. none: "(No value)", never silently priced (TK10).
 *
 * A condition that opts out of a set's zones (`PdfMeasurementType.fieldZoneOptOut`, takeoff-agent-
 * followups.md TF4) skips 2 and 3 in that set: its objects take its default there, whole, whatever
 * zones they cross (a value by hand still wins); other sets keep the rule above.
 *
 * A set marked `severalValues` is the one exception to a value per object: a markup may hold
 * several of its values by hand, each a whole copy of the object; since schema 75 a list in
 * `fields` of a copies field (`copiesOf` in `takeoff/repeat.ts`).
 *
 * A set may be limited to families (`PdfZoneSet.usedBy`): for an object in another family the set
 * does not exist, so none of the above gives it a value and it is not "(No value)" either
 * (`setAppliesToMarkup`). What it holds by hand stays saved, and counts again when it moves back.
 *
 * Takeoff fields replace this rule with the one order of `src/pdf/takeoff/field-values.ts`; a set
 * here is a choice field of its id.
 *
 * Each value records where it came from (`PdfCategoryOrigin`). The splits by zone sets
 * (`src/pdf/takeoff/zone-split.ts`) apply this rule to every part, so the Markups List, the Summary,
 * the quantity port and Color by read one answer.
 */
import { folderChain, isUsedByFamily } from './condition-family'
import type { PdfDocument } from './document'
import type { PdfMarkup } from './markup'
import type { PdfTakeoffFolder } from './takeoff'
import { type PdfCategoryOrigin, type PdfZoneSet, viewCategoryAt } from './zone'

/** A part's value in one set and where it came from; `name: null` is "(No value)". */
export interface PdfCategoryResolved {
  name: string | null
  origin: PdfCategoryOrigin | null
}

/**
 * The value by the rule: `hand`, else `zone` (a zone's name), else `view` (the view's), else
 * `conditionDefault`, else none. `optedOut` (TF5: the condition opts out of the set's zones) skips
 * the zone and the view.
 */
export function resolveCategory(
  hand: string | undefined,
  zone: string | null | undefined,
  conditionDefault: string | undefined,
  view?: string | null,
  optedOut = false,
): PdfCategoryResolved {
  if (hand?.trim()) return { name: hand.trim(), origin: 'hand' }
  if (optedOut)
    return conditionDefault?.trim()
      ? { name: conditionDefault.trim(), origin: 'default' }
      : { name: null, origin: null }
  if (zone?.trim()) return { name: zone, origin: 'zone' }
  if (view?.trim()) return { name: view.trim(), origin: 'view' }
  if (conditionDefault?.trim()) return { name: conditionDefault.trim(), origin: 'default' }
  return { name: null, origin: null }
}

/**
 * Whether `set` applies to a condition in folder `folderId` (TK28): the set is not limited, a family
 * at or above it is on the set's list, or no family gives it anything, so it is on Unsorted and sees
 * every set (WB49). A family not priced yet is such a family (WB75): saved reads stay as they were.
 */
export function setUsedInFolder(
  set: Pick<PdfZoneSet, 'usedBy'>,
  folders: readonly PdfTakeoffFolder[],
  folderId: string | null | undefined,
): boolean {
  const { usedBy } = set
  if (!usedBy?.length) return true
  const chain = folderChain(folders, folderId)
  return chain.some((folder) => usedBy.includes(folder.id)) || !chain.some(isUsedByFamily)
}

/** Whether `set` applies to objects of condition `typeId` (`setUsedInFolder`). */
export function setUsedByCondition(
  document: Pick<PdfDocument, 'records'>,
  set: Pick<PdfZoneSet, 'usedBy'>,
  typeId: string | undefined,
): boolean {
  if (!set.usedBy?.length) return true
  const type = document.records.measurementTypes.find((entry) => entry.id === typeId)
  return setUsedInFolder(set, document.records.takeoffFolders, type?.folderId)
}

/** Whether set `setId` applies to `markup` (TK28); a set that is gone says nothing against it. */
export function setAppliesToMarkup(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): boolean {
  // takeoff-fields.md U1, M5: a set is the choice field of its id, Used by on the field.
  const set = document.records.fields?.find((entry) => entry.id === setId)
  if (!set?.usedBy?.length) return true
  return setUsedByCondition(document, set, 'typeId' in markup ? markup.typeId : undefined)
}

/** The value assigned by hand to a markup in `setId`, if any (takeoff objects only save one). */
export function handCategoryOf(markup: PdfMarkup, setId: string): string | undefined {
  // takeoff-fields.md F5: an object holds a former set's value under the field of its id.
  const field = 'fields' in markup ? markup.fields?.[setId] : undefined
  return typeof field === 'string' && field.trim() ? field.trim() : undefined
}

/** The default value of a markup's condition in `setId`, if any. */
export function conditionCategoryDefaultOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): string | undefined {
  if (!('typeId' in markup)) return undefined
  const type = document.records.measurementTypes.find((entry) => entry.id === markup.typeId)
  // takeoff-fields.md F4: a constant field default of the set's id stands for its default.
  const given = type?.fieldDefaults?.[setId]
  const constant = given?.kind === 'constant' ? given.value : undefined
  return typeof constant === 'string' && constant.trim() ? constant.trim() : undefined
}

/**
 * Whether the condition of `markup` opts out of the zones of `setId` (TF4, F9): its `fieldZoneOptOut`
 * names the set.
 */
export function conditionOptsOutOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): boolean {
  if (!('typeId' in markup)) return false
  const type = document.records.measurementTypes.find((entry) => entry.id === markup.typeId)
  // takeoff-fields.md F9: the field opt-out of the set's id is its opt-out.
  return !!type?.fieldZoneOptOut?.includes(setId)
}

/**
 * The default `markup` takes in `setId` whatever zones and views it lies in (TF4, TF5): its
 * condition's default when the condition opts out of the set's zones; undefined otherwise.
 */
export function optedOutCategoryOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): string | undefined {
  return conditionOptsOutOf(document, markup, setId)
    ? conditionCategoryDefaultOf(document, markup, setId)
    : undefined
}

/** The middle of a markup's vertices (its points or loops), page mm; null when it has none. */
export function markupMiddle(markup: PdfMarkup): { x: number; y: number } | null {
  const geometry = (markup as { geometry?: { points?: unknown; loops?: unknown } }).geometry
  const vertices: { x: number; y: number }[] = []
  if (Array.isArray(geometry?.points)) {
    const points = geometry.points as { x: number; y: number }[]
    // A Linear's piece (`countItemPieces`) lies where its own segments lie.
    const steps = (geometry as { steps?: readonly number[] }).steps
    vertices.push(
      ...(steps?.length
        ? points.filter(
            (_, index) =>
              (index < points.length - 1 && !steps.includes(index)) ||
              (index > 0 && !steps.includes(index - 1)),
          )
        : points),
    )
  }
  if (Array.isArray(geometry?.loops))
    for (const loop of geometry.loops as { x: number; y: number }[][]) vertices.push(...loop)
  if (!vertices.length) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const { x, y } of vertices) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }
}

/**
 * The value of choice field `setId` by view for `markup` (takeoff-fields.md F5 level 4, a set's
 * `byView` is its field's since M5): the view holding `at` (default: the markup's middle) on its
 * page, for a field by view; undefined otherwise.
 */
export function viewCategoryOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
  at: { x: number; y: number } | null = markupMiddle(markup),
): string | undefined {
  const field = document.records.fields?.find((entry) => entry.id === setId)
  if (field?.kind !== 'choice' || !field.byView || !at) return undefined
  return viewCategoryAt(field, markup.pageId, at) ?? undefined
}
