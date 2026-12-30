/**
 * Condition groups of allowance formulas: `perimeter(group("Slabs on grade"))` reads every
 * condition of the group, so the conditions an agent makes for a project ("5\" SOG", "15\" PT
 * Deck") count whatever their names.
 *
 * A group is named by a **folder** (its name or path, "Decks › PT") or a **schedule kind**
 * (`PDF_SCHEDULE_TARGETS`: slab-on-grade, deck, beam, column, footing, by key, label or a common
 * alias: "Slabs on grade", "SOG", "Suspended decks"). The kinds are what the app already files
 * conditions by: Accept slab regions puts mats in "Slabs on grade" and slabs in "Suspended decks"
 * (`region-review.ts`), the Concrete template has those folders, and a family's `scheduleKinds`
 * names the folder new conditions of a kind land in. So a kind's group is every condition in (or
 * below) a folder named for the kind or a family that takes it. Kinds of slabs keep area conditions
 * with a depth only: "Deck soffit" (formwork, no depth) sits in "Suspended decks" too and its edges
 * are not the decks'. A folder named otherwise groups every condition below it.
 *
 * Why folders and families, not a property of the condition or its name: they exist on every
 * takeoff without a schema step, every path that makes slab conditions already uses them, the
 * Conditions panel shows them, and a wrong filing is fixed by moving the condition. A condition
 * the agent made at the top level is in no group; the evaluation names such conditions
 * (`ungroupedSlabConditions`) so the agent files them. `create_condition` given no folder files a
 * condition whose name and kind name a group (`newConditionGroupKind`) in that group's folder.
 */

import { folderChain, folderPathName } from '../model/condition-family'
import type { PdfDocument } from '../model/document'
import {
  conditionSizes,
  type PdfMeasurementType,
  type PdfSizeSetup,
} from '../model/measurement-type'
import {
  isTakeoffKind,
  PDF_SCHEDULE_TARGET_LABELS,
  PDF_SCHEDULE_TARGETS,
  type PdfScheduleTarget,
  type PdfTakeoffFolder,
} from '../model/takeoff'

/** Names compared loosely: case, spaces and punctuation ignored (`EdgeType` = "Edge type"). */
export const looseKey = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Other names of each kind, besides its key and label (a folder or a group may use them). */
const KIND_ALIASES: Readonly<Record<PdfScheduleTarget, readonly string[]>> = {
  'slab-on-grade': ['Slab on grade', 'SOG', 'Slabs on grade'],
  deck: ['Deck', 'Decks', 'Suspended deck', 'Suspended slabs', 'Elevated slabs'],
  beam: ['Beams'],
  column: ['Columns'],
  footing: ['Footings'],
}

/** The loose names of each kind: key, label and aliases. */
const KIND_NAMES: ReadonlyMap<PdfScheduleTarget, ReadonlySet<string>> = new Map(
  PDF_SCHEDULE_TARGETS.map((kind) => [
    kind,
    new Set([kind, PDF_SCHEDULE_TARGET_LABELS[kind], ...KIND_ALIASES[kind]].map(looseKey)),
  ]),
)

/** The schedule kind a group name names, or undefined (a folder). */
export function groupKindOf(name: string): PdfScheduleTarget | undefined {
  const key = looseKey(name)
  return PDF_SCHEDULE_TARGETS.find((kind) => KIND_NAMES.get(kind)!.has(key))
}

/** The kinds whose conditions are slabs: area conditions with a depth. */
const SLAB_KINDS: ReadonlySet<PdfScheduleTarget> = new Set(['slab-on-grade', 'deck'])

/** Whether `type` can be a condition of `kind`'s group (slabs: an area with a depth). */
export const fitsGroupKind = (
  type: Pick<PdfMeasurementType, 'kind' | 'quantities' | 'fieldDefaults' | 'folderId'>,
  kind: PdfScheduleTarget | undefined,
  setup?: PdfSizeSetup,
): boolean =>
  !kind ||
  !SLAB_KINDS.has(kind) ||
  (type.kind === 'measure-area' && (conditionSizes(type, setup).depthMm ?? 0) > 0)

/** The conditions of a group in one takeoff. */
export interface ConditionGroupMatch {
  /** The schedule kind the name names; absent: a folder. */
  kind?: PdfScheduleTarget
  /** The takeoff conditions read, in the takeoff's order. */
  conditions: PdfMeasurementType[]
  /** Conditions filed in the group that its kind leaves out (an area without a depth). */
  skipped: PdfMeasurementType[]
}

/** Whether `folder` (one of `folders`) is the group's: by name or path, or a family of the kind. */
function folderInGroup(
  folders: readonly PdfTakeoffFolder[],
  folder: PdfTakeoffFolder,
  key: string,
  kind: PdfScheduleTarget | undefined,
): boolean {
  if (kind) {
    if (folder.family?.scheduleKinds?.includes(kind)) return true
    if (KIND_NAMES.get(kind)!.has(looseKey(folder.name))) return true
  }
  return looseKey(folder.name) === key || looseKey(folderPathName(folders, folder.id)) === key
}

/** The takeoff conditions of `document` in the group `name` names (see the file comment). */
export function conditionGroup(document: PdfDocument, name: string): ConditionGroupMatch {
  const key = looseKey(name)
  const kind = groupKindOf(name)
  const folders = document.records.takeoffFolders
  const conditions: PdfMeasurementType[] = []
  const skipped: PdfMeasurementType[] = []
  for (const type of document.records.measurementTypes) {
    if (!isTakeoffKind(type.kind)) continue
    const chain = folderChain(folders, type.folderId)
    if (!chain.some((folder) => folderInGroup(folders, folder, key, kind))) continue
    ;(fitsGroupKind(type, kind, document.records) ? conditions : skipped).push(type)
  }
  return { ...(kind ? { kind } : {}), conditions, skipped }
}

/**
 * The slab conditions of `document` (areas with a depth) in neither slab group (slabs on grade,
 * suspended decks): a slab-kind group cannot read them, for instance what `create_condition` makes
 * at the top level (`folderId: null`, or a name that names no group). Empty for a group of another kind or a folder.
 */
export function ungroupedSlabConditions(
  document: PdfDocument,
  kind: PdfScheduleTarget | undefined,
): PdfMeasurementType[] {
  if (!kind || !SLAB_KINDS.has(kind)) return []
  const grouped = new Set(
    [...SLAB_KINDS].flatMap((slab) => conditionGroup(document, slab).conditions.map((t) => t.id)),
  )
  return document.records.measurementTypes.filter(
    (type) =>
      isTakeoffKind(type.kind) &&
      fitsGroupKind(type, kind, document.records) &&
      !grouped.has(type.id),
  )
}

/** The folder a kind's group is filed in when the takeoff has none (its label). */
export const groupFolderName = (name: string): string => {
  const kind = groupKindOf(name)
  return kind ? PDF_SCHEDULE_TARGET_LABELS[kind] : name
}

/**
 * The folder each kind's conditions are filed in when the takeoff has none: the Concrete starter
 * template's names (`src/pdf/template/starters.ts`), which `conditionGroup` reads as the kind.
 */
export const GROUP_FOLDER_NAMES: Readonly<Record<PdfScheduleTarget, string>> = {
  'slab-on-grade': 'Slabs on grade',
  deck: 'Suspended decks',
  footing: 'Footings',
  beam: 'Beams',
  column: 'Columns',
}

/** Name words of each kind's conditions, as estimators name them ("5\" SOG", "15\" PT Deck"). */
const KIND_WORDS: readonly [PdfScheduleTarget, RegExp][] = [
  ['slab-on-grade', /\b(?:sog|s\.o\.g\.?|slabs? on grade|mat|mat slab|mat foundation)\b/i],
  ['deck', /\b(?:deck|decks|suspended|elevated|pt|post[- ]?tensioned|topping)\b/i],
  ['footing', /\b(?:footings?|ftg|pile caps?)\b|^f-?\d+[a-z]?\b/i],
  ['beam', /\b(?:beams?|bm|grade beams?)\b|^b-?\d+[a-z]?\b/i],
  ['column', /\b(?:columns?|col)\b|^c-?\d+[a-z]?\b/i],
]

/** The condition kinds each group takes (slabs: areas with a depth, `fitsGroupKind`). */
const KIND_CONDITIONS: Readonly<Record<PdfScheduleTarget, readonly string[]>> = {
  'slab-on-grade': ['measure-area'],
  deck: ['measure-area'],
  footing: ['measure-count', 'measure-polylength', 'measure-area'],
  beam: ['measure-polylength'],
  column: ['measure-count'],
}

/**
 * The group a new condition belongs to by its name and kind (RY3 follow-up, OP-Z): "5\" SOG" with a
 * depth is a slab on grade, "15\" PT Deck" a suspended deck, "Footing F3" or "F3" a footing, a
 * linear "12x24 BM" a beam, a count "C1" a column. Undefined when the name says none, or says
 * more than one (a "Deck on mat" is left to the agent), or the kind does not fit the group.
 */
export function newConditionGroupKind(condition: {
  kind: string
  name: string
  depthMm?: number | null
}): PdfScheduleTarget | undefined {
  const name = condition.name.trim()
  const kinds = KIND_WORDS.filter(([, words]) => words.test(name)).map(([kind]) => kind)
  if (kinds.length !== 1) return undefined
  const kind = kinds[0]!
  if (!KIND_CONDITIONS[kind].includes(condition.kind)) return undefined
  if (SLAB_KINDS.has(kind) && !((condition.depthMm ?? 0) > 0)) return undefined
  return kind
}

/**
 * The folder of `folders` a new condition of `kind` is filed in: the family whose schedule kinds
 * take it, else the first folder (in the tree's order) named for the kind ("Slabs on grade" under
 * "03 30 00 Cast-in-Place Concrete" in the template); undefined when the takeoff has none.
 */
export function groupFolderOf(
  folders: readonly PdfTakeoffFolder[],
  kind: PdfScheduleTarget,
): PdfTakeoffFolder | undefined {
  // `order` counts within a parent: the tree's order compares the orders down each folder's path.
  const path = (folder: PdfTakeoffFolder) =>
    folderChain(folders, folder.id)
      .map((step) => step.order)
      .reverse()
  const sorted = [...folders].sort((a, b) => {
    const [left, right] = [path(a), path(b)]
    const at = left.findIndex((order, i) => order !== right[i])
    return at < 0 || at >= right.length ? left.length - right.length : left[at] - right[at]
  })
  return (
    sorted.find((folder) => folder.family?.scheduleKinds?.includes(kind)) ??
    sorted.find((folder) => KIND_NAMES.get(kind)!.has(looseKey(folder.name)))
  )
}
