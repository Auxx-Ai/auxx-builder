/**
 * The pick groups of the PDF app's Selection options: which kinds of item a click, hover or marquee
 * of the Select tool can pick. A group turned off (`selection.pdfExcludedGroups`, PSO14) keeps its
 * items reachable by Tab cycling, the Markups List and the Drawing index panel only (PSO5). Drawing
 * tools, snapping and the modify tools are not affected (PSO7). Pure.
 */
import {
  PDF_PICK_GROUP_IDS,
  PDF_PICK_GROUP_LABELS,
  type PdfPickGroupId,
} from '../../config/pdf-policy'
import type { PdfMarkupKind } from '../model/markup'

export { PDF_PICK_GROUP_IDS, PDF_PICK_GROUP_LABELS, type PdfPickGroupId }

/** The groups that hold markups; the others hold widgets, guide lines, regions or index items. */
export type PdfMarkupPickGroupId = Extract<
  PdfPickGroupId,
  'markups' | 'measurements' | 'zones' | 'links'
>

/**
 * Every markup kind's group: a `Record` over every kind, so a new kind does not typecheck without a
 * group (signatures are stamps, compare clouds clouds).
 */
const GROUP_OF_KIND: Readonly<Record<PdfMarkupKind, PdfMarkupPickGroupId>> = {
  pen: 'markups',
  highlighter: 'markups',
  'text-markup': 'markups',
  line: 'markups',
  arrow: 'markups',
  polyline: 'markups',
  polygon: 'markups',
  rectangle: 'markups',
  ellipse: 'markups',
  cloud: 'markups',
  'text-box': 'markups',
  callout: 'markups',
  note: 'markups',
  stamp: 'markups',
  image: 'markups',
  link: 'links',
  zone: 'zones',
  'measure-length': 'measurements',
  'measure-polylength': 'measurements',
  'measure-area': 'measurements',
  'measure-perimeter': 'measurements',
  'measure-count': 'measurements',
  'measure-angle': 'measurements',
  'measure-radius': 'measurements',
  'measure-diameter': 'measurements',
  'measure-arc-length': 'measurements',
}

/** The group of a markup kind. */
export const pickGroupOfMarkup = (kind: PdfMarkupKind): PdfMarkupPickGroupId => GROUP_OF_KIND[kind]

export interface PdfPickGroup {
  id: PdfPickGroupId
  label: string
  /** The markup kinds of the group; empty for the groups that hold no markups. */
  kinds: readonly PdfMarkupKind[]
}

/** The groups in menu order, each with its markup kinds. */
export const PDF_PICK_GROUPS: readonly PdfPickGroup[] = PDF_PICK_GROUP_IDS.map((id) => ({
  id,
  label: PDF_PICK_GROUP_LABELS[id],
  kinds: (Object.keys(GROUP_OF_KIND) as PdfMarkupKind[]).filter(
    (kind) => GROUP_OF_KIND[kind] === id,
  ),
}))

export type PdfPickPresetId = 'everything' | 'markups-only' | 'takeoff-only' | 'guides-only'

export interface PdfPickPreset {
  id: PdfPickPresetId
  label: string
  /** The groups the preset leaves pickable. */
  pickable: readonly PdfPickGroupId[]
}

/** The presets ("Pick groups"): Everything, Markups only, Takeoff only, Guides only. */
export const PDF_PICK_PRESETS: readonly PdfPickPreset[] = [
  { id: 'everything', label: 'Everything', pickable: PDF_PICK_GROUP_IDS },
  { id: 'markups-only', label: 'Markups only', pickable: ['markups'] },
  { id: 'takeoff-only', label: 'Takeoff only', pickable: ['measurements', 'zones'] },
  { id: 'guides-only', label: 'Guides only', pickable: ['guide-lines', 'scale-regions'] },
]

/** The excluded groups a preset sets (`selection.pdfExcludedGroups`). */
export const pdfPresetExcluded = (preset: PdfPickPreset): PdfPickGroupId[] =>
  PDF_PICK_GROUP_IDS.filter((id) => !preset.pickable.includes(id))

/** The preset the excluded groups match exactly; null for a mix (no preset shows a check). */
export function matchingPdfPreset(excluded: readonly PdfPickGroupId[]): PdfPickPresetId | null {
  const off = new Set(excluded)
  for (const preset of PDF_PICK_PRESETS) {
    const presetOff = pdfPresetExcluded(preset)
    if (presetOff.length === off.size && presetOff.every((id) => off.has(id))) return preset.id
  }
  return null
}

/**
 * The excluded groups after one group is turned on or off (the Pickable checkboxes and the
 * `pdf-pick-group:<id>` commands), in menu order.
 */
export const withPdfPickGroup = (
  excluded: readonly PdfPickGroupId[],
  group: PdfPickGroupId,
  pickable: boolean,
): PdfPickGroupId[] =>
  PDF_PICK_GROUP_IDS.filter((id) => (id === group ? !pickable : excluded.includes(id)))

/** The tooltip's list of groups turned off (PSO11): three at most, then "and n more". */
export function pdfExcludedGroupsText(excluded: readonly PdfPickGroupId[]): string {
  const labels = PDF_PICK_GROUPS.filter((group) => excluded.includes(group.id)).map((g) => g.label)
  if (labels.length <= 3) return labels.join(', ')
  return `${labels.slice(0, 3).join(', ')} and ${labels.length - 3} more`
}

/**
 * What the Select tool skips: the groups turned off and, with Allow selecting locked markups off
 * (PSO15), locked markups. A skipped item's pick candidates are Tab-only (`cycleOnly`) and the
 * marquee and Select All leave it out (PSO5, PSO9).
 */
export interface PdfPickSkip {
  groups: ReadonlySet<PdfPickGroupId>
  /** Locked markups are skipped (Allow selecting locked markups off). */
  locked: boolean
  /** Markups the tab's locks leave out (a locked condition, category value or layer, `pick-locks.ts`). */
  ids?: ReadonlySet<string>
}

/** The skip of the preferences; null when nothing is skipped, so picking costs nothing then. */
export function pdfPickSkip(
  excluded: readonly PdfPickGroupId[],
  selectLocked: boolean,
): PdfPickSkip | null {
  if (!excluded.length && selectLocked) return null
  return { groups: new Set(excluded), locked: !selectLocked }
}

/** The skip with the tab's locked markups (`lockedMarkupIds`) left out too; the same skip without any. */
export function withLockedMarkups(
  skip: PdfPickSkip | null,
  ids: ReadonlySet<string> | null | undefined,
): PdfPickSkip | null {
  if (!ids?.size) return skip
  return { groups: skip?.groups ?? new Set(), locked: skip?.locked ?? false, ids }
}

/** Whether the skip turns `group` off. */
export const skipsGroup = (skip: PdfPickSkip | null | undefined, group: PdfPickGroupId): boolean =>
  !!skip?.groups.has(group)

/** Whether the skip leaves `markup` out of clicks, hover and the marquee. */
export const skipsMarkup = (
  skip: PdfPickSkip | null | undefined,
  markup: { id: string; kind: PdfMarkupKind; locked: boolean },
): boolean =>
  !!skip &&
  (skip.groups.has(pickGroupOfMarkup(markup.kind)) ||
    (skip.locked && markup.locked) ||
    !!skip.ids?.has(markup.id))
