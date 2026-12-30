/**
 * Condition families (schema 35): every folder of the Conditions panel is a family, one word and
 * one tree, and a family has a tab, priced or not (WE23 gives a family, Extras and Unsorted
 * definitions of their own, below). What a family gives (`PdfTakeoffFolder.family`) reaches every
 * condition in it and in the families under it, the nearest with a value winning (CF2). One that
 * gives nothing changes nothing, so no number moved when folders became families. A condition's own
 * value wins where it says so (`familyOverrides`, the override dot).
 *
 * The family's values are written onto its conditions by the command funnel's reconcile step
 * (`applyConditionFamilies`), as a type's subject and style are written on its measurements: every
 * reader (quantities, Fill area, the quantity port, the agent tools, templates, the estimate link)
 * reads the condition and never walks folders. So a condition moved out of its family keeps what it
 * inherited as its own values (CF3) without a step of its own, and a family edit is one command:
 * one undo step that reprices every condition of the family.
 */
import { PDF_ONLY } from '../../config/app-edition'
import type { PdfDocument } from './document'
import { naturalCollator } from '../../units/collation'
import type { PdfMeasurementType } from './measurement-type'
import { isSizedCountType } from './measurement-type'
import {
  isTakeoffKind,
  PDF_FAMILY_FIELDS,
  type PdfClassRecord,
  type PdfConditionFamily,
  type PdfFamilyField,
  type PdfScheduleTarget,
  type PdfTakeoffFolder,
} from './takeoff'
import { clamp } from '../../units/numbers'

type Folders = readonly PdfTakeoffFolder[]

/** The folders from `folderId` up to the top level, nearest first (a cycle ends it). */
export function folderChain(
  folders: Folders,
  folderId: string | null | undefined,
): PdfTakeoffFolder[] {
  const chain: PdfTakeoffFolder[] = []
  const seen = new Set<string>()
  let id = folderId ?? null
  while (id && !seen.has(id)) {
    seen.add(id)
    const folder = folders.find((candidate) => candidate.id === id)
    if (!folder) break
    chain.push(folder)
    id = folder.parentId
  }
  return chain
}

/** Whether a family field applies to a condition of `kind`. */
export const familyFieldApplies = (field: PdfFamilyField, kind: string): boolean =>
  field === 'measureTo' || field === 'perimeterReads'
    ? kind === 'measure-area' || kind === 'measure-perimeter'
    : true

/**
 * The family fields a condition reads up its folders instead of holding a copy (takeoff-fields.md
 * F5 levels 5 and 6): a family's field defaults, zone opt-outs and bar fields. The condition's own
 * (`PdfMeasurementType.fieldDefaults`, `fieldZoneOptOut`) are only what it sets itself, so the
 * resolver (`conditionFieldDefault`) can tell a condition default from a family default per field,
 * and a family edit reaches every condition without the reconcile step writing it. The reconcile
 * step, a family move and a new condition's draft leave them alone.
 *
 * Both are in `PDF_FAMILY_FIELDS` (`takeoff.ts`), so the family dialog, the templates and the agent
 * name them; the loops over it here and in `commands/takeoff.ts` skip these.
 */
export const CHAIN_READ_FAMILY_FIELDS = [
  'fieldDefaults',
  'fieldZoneOptOut',
  'fieldVaryingDefaults',
  'barFields',
] as const
export type PdfChainReadFamilyField = (typeof CHAIN_READ_FAMILY_FIELDS)[number]

/** Whether family field `field` is read up the folders, never copied onto conditions. */
export const isChainReadFamilyField = (field: string): field is PdfChainReadFamilyField =>
  (CHAIN_READ_FAMILY_FIELDS as readonly string[]).includes(field)

/** Whether `family` gives field defaults or zone opt-outs. */
const givesFieldDefaults = (family: PdfConditionFamily | undefined): boolean =>
  !!family &&
  (Object.keys(family.fieldDefaults ?? {}).length > 0 || !!family.fieldZoneOptOut?.length)

/** Whether `family` gives `field`. */
export const givesField = (family: PdfConditionFamily | undefined, field: PdfFamilyField) =>
  family?.[field] !== undefined

/**
 * WE23: whether `folder` is a family. It holds a family record, even one that gives nothing yet
 * (`{}`), and is not a template's group: an applied group holds `drawnAs` alone or nothing. Drawn
 * as alone says only what a new condition starts as, which a template gives a plain folder too, so
 * such a folder stays plain. A family has a tab, priced or not: there is no "not priced yet" any
 * more.
 */
export const isFamilyFolder = ({ family }: Pick<PdfTakeoffFolder, 'family'>): boolean => {
  if (!family) return false
  const keys = Object.keys(family).filter(
    (key) => (family as Record<string, unknown>)[key] !== undefined,
  )
  return !(keys.length === 1 && keys[0] === 'drawnAs')
}

/**
 * Whether `folder` is a family for Used by: a field Used by other families does not reach its
 * conditions; a plain folder (no family) above a condition leaves it reached by every field (WB49).
 * The same test as `isFamilyFolder` (WE23).
 */
export const isUsedByFamily = (folder: Pick<PdfTakeoffFolder, 'family'>): boolean =>
  isFamilyFolder(folder)

/**
 * WB23: whether `folder`'s family is its project's alone: in the project (`included`) with no link
 * to a book. Never in Auxx PDF as its own app, which has no cost books to tell it apart from.
 */
export const isProjectOnlyFamily = (
  folder: Pick<PdfTakeoffFolder, 'id' | 'templateLink'>,
  included: ReadonlySet<string> | undefined,
): boolean => !PDF_ONLY && !folder.templateLink && !!included?.has(folder.id)

/**
 * Whether a family gives its conditions anything: at least one field, a shade by size, schedule
 * kinds, the Extras mark or a class (WE23, WE30; schema 90). One that does not reaches no number, and
 * the reconcile step makes its folder plain again (`keepFamilyReferences`).
 */
export const familyGivesValues = (folder: Pick<PdfTakeoffFolder, 'family'>): boolean =>
  !!folder.family &&
  (PDF_FAMILY_FIELDS.some((field) => givesField(folder.family, field)) ||
    givesFieldDefaults(folder.family) ||
    !!folder.family.shadeBySize ||
    !!folder.family.scheduleKinds?.length ||
    folder.family.extra === true ||
    !!folder.family.classRecord)

/**
 * The family new conditions from `kind`'s schedule land in: the first folder, in panel order, whose
 * family names the kind; undefined when none does (the takeoff's own folder).
 */
export function scheduleFamilyFolder(
  folders: Folders,
  kind: PdfScheduleTarget,
): PdfTakeoffFolder | undefined {
  return [...folders]
    .sort((a, b) => a.order - b.order)
    .find((folder) => folder.family?.scheduleKinds?.includes(kind))
}

/**
 * The folder an agent's `family` names: a folder id, else a folder name or path ("Decks › PT",
 * "Decks > PT"), case aside; undefined when none or more than one matches.
 */
export function folderNamedBy(folders: Folders, text: string): PdfTakeoffFolder | undefined {
  const byId = folders.find((folder) => folder.id === text)
  if (byId) return byId
  const fold = (value: string) =>
    value
      .split(/\s*[›>]\s*/)
      .map((part) => part.trim().toLowerCase())
      .join(' › ')
  const wanted = fold(text)
  const hits = folders.filter(
    (folder) => fold(folder.name) === wanted || fold(folderPathName(folders, folder.id)) === wanted,
  )
  return hits.length === 1 ? hits[0] : undefined
}

/** The nearest folder above `type` giving `field` (that applies to its kind), with the value. */
export function familySource(
  folders: Folders,
  type: { folderId?: string; kind: string },
  field: PdfFamilyField,
): { folder: PdfTakeoffFolder; value: unknown } | undefined {
  if (!isTakeoffKind(type.kind) || !familyFieldApplies(field, type.kind)) return undefined
  for (const folder of folderChain(folders, type.folderId))
    if (givesField(folder.family, field)) return { folder, value: folder.family![field] }
  return undefined
}

/** The value `field` takes from the family of a condition in folder `folderId` (a new condition). */
export function familyValueIn(
  folders: Folders,
  folderId: string | null,
  kind: string,
  field: PdfFamilyField,
): unknown {
  return familySource(folders, { folderId: folderId ?? undefined, kind }, field)?.value
}

/** Whether `type` takes `field` from a family now (a family gives it and it does not override). */
export function inheritsField(
  folders: Folders,
  type: Pick<PdfMeasurementType, 'folderId' | 'kind' | 'familyOverrides'>,
  field: PdfFamilyField,
): boolean {
  return !type.familyOverrides?.includes(field) && !!familySource(folders, type, field)
}

/** Whether a family field is set on `type` against the family (its override dot). */
export function overridesField(
  folders: Folders,
  type: Pick<PdfMeasurementType, 'folderId' | 'kind' | 'familyOverrides'>,
  field: PdfFamilyField,
): boolean {
  return !!type.familyOverrides?.includes(field) && !!familySource(folders, type, field)
}

/**
 * WE23: a condition's family is its nearest family folder (`isFamilyFolder`), no longer the nearest
 * priced one. Undefined when no folder of its chain is a family. Read by the port
 * (`AgentTakeoffConditionInfo.family`), the estimate's grouping (CF13) and the agent.
 */
export function conditionFamilyFolder(
  folders: Folders,
  type: Pick<PdfMeasurementType, 'folderId'>,
): PdfTakeoffFolder | undefined {
  return folderChain(folders, type.folderId).find(isFamilyFolder)
}

/**
 * The outermost family folder above a condition or folder: the workbook's tab follows it, where the
 * estimate groups by the nearest. WE23: `isFamilyFolder`, so a family that gives nothing yet has
 * its tab too.
 */
export function topFamilyFolder(
  folders: Folders,
  type: Pick<PdfMeasurementType, 'folderId'>,
): PdfTakeoffFolder | undefined {
  return folderChain(folders, type.folderId).reverse().find(isFamilyFolder)
}

/** WE23: whether `folder` is marked Extras itself (the family dialog's switch). */
export const isExtrasFamily = (folder: Pick<PdfTakeoffFolder, 'family'>): boolean =>
  folder.family?.extra === true

/**
 * WE23: an Extra is a condition in a family marked so, at its own folder or above (`family.extra`,
 * "Decks › Extras"), or one that belongs to another (`hostConditionId`, WB51), wherever it is
 * filed. Schema 90 marked the folders the old rule (a folder above the condition's own gives a
 * pricing) read as Extras, so no condition changed.
 */
export function isExtraCondition(
  folders: Folders,
  type: Pick<PdfMeasurementType, 'folderId' | 'hostConditionId'>,
): boolean {
  if (type.hostConditionId) return true
  return folderChain(folders, type.folderId).some(isExtrasFamily)
}

/**
 * WE23: Unsorted is a condition in no tab's family: none of its folders is a family, and it belongs
 * to no other condition (a hosted one reads on its host's tab, WB51). A condition at the top level,
 * or right in a template group's folder, is Unsorted; one in an empty family is not. The seeded
 * Default rule stays the reader's (unused, it opens no tab).
 */
export function isUnsortedCondition(
  folders: Folders,
  type: Pick<PdfMeasurementType, 'folderId' | 'hostConditionId'>,
): boolean {
  if (type.hostConditionId) return false
  return !folderChain(folders, type.folderId).some(isFamilyFolder)
}

/**
 * WE30: the record a condition's work-item lines are classed as: the class record of the nearest
 * folder of its chain that gives one (`PdfConditionFamily.classRecord`). A hosted row reads its
 * host condition's (the reader asks with the host). Undefined: none above it.
 */
export function conditionClassRecord(
  folders: Folders,
  type: Pick<PdfMeasurementType, 'folderId'>,
): PdfClassRecord | undefined {
  return folderChain(folders, type.folderId).find((folder) => folder.family?.classRecord)?.family
    ?.classRecord
}

// ── Extras of a condition ───────────────────────────────────────────────────

type Hosting = Pick<PdfMeasurementType, 'kind'> & Partial<Pick<PdfMeasurementType, 'countShape'>>

/** Whether `type` can belong to another condition: an area, or a count with a size. */
export const canHoldHost = (type: Hosting): boolean =>
  type.kind === 'measure-area' || isSizedCountType(type)

/**
 * Whether conditions can belong to `type`: one drawn as a line. An area is left out because its own
 * holes are its deductions: its Area is net of them, so a second deduction could count one twice.
 */
export const canHost = (type: Hosting): boolean =>
  type.kind === 'measure-polylength' || type.kind === 'measure-perimeter'

/** Why `type` cannot belong to `hostId`; null when it can. */
export function hostRefusal(
  types: readonly PdfMeasurementType[],
  type: PdfMeasurementType,
  hostId: string,
): string | null {
  if (!canHoldHost(type))
    return `“${type.name}” cannot belong to a condition: only an area or a sized count can.`
  const host = types.find((entry) => entry.id === hostId)
  if (!host) return 'That condition is not in this document.'
  if (!canHost(host))
    return `“${host.name}” is not drawn as a line. A condition drawn as an area reads its own holes.`
  return null
}

/**
 * The condition takeoff object `markup` belongs to: its own choice over its condition's, a choice
 * no longer valid reading as its condition's. Only a condition that belongs to one can be chosen
 * per object, so what reads a host never scans objects (a project's sheets stay unloaded).
 */
export function hostConditionIdOf(
  types: readonly PdfMeasurementType[],
  type: PdfMeasurementType | undefined,
  markup: { hostConditionId?: string },
): string | undefined {
  if (!type?.hostConditionId) return undefined
  const own = markup.hostConditionId
  if (own && !hostRefusal(types, type, own)) return own
  return hostRefusal(types, type, type.hostConditionId) ? undefined : type.hostConditionId
}

/**
 * The funnel's step: an object's own choice that is gone or repeats its condition's is dropped. A
 * condition keeps its host even when that host is deleted: it reads on no line and gets none of its
 * own, where freeing it would give a priced blockout a line of its own, deducting from nothing. So
 * deleting a wall stops its blockouts deducting, they stay drawn, and Undo has nothing else to mend.
 */
export function keepHostReferences(candidate: Pick<PdfDocument, 'records'>): void {
  const types = candidate.records.measurementTypes
  const byId = new Map(types.map((type) => [type.id, type]))
  for (const markup of candidate.records.markups) {
    if (!('hostConditionId' in markup) || !markup.hostConditionId) continue
    const type = 'typeId' in markup ? byId.get(markup.typeId) : undefined
    if (
      !type?.hostConditionId ||
      markup.hostConditionId === type.hostConditionId ||
      hostRefusal(types, type, markup.hostConditionId)
    )
      delete markup.hostConditionId
  }
}

/**
 * A family's saved name with those above it, outermost first ("Decks › PT"): what tabs of no template
 * are keyed by and agent tools name it by. A person reads `familyLabel`.
 */
export function folderPathName(folders: Folders, folderId: string): string {
  return folderChain(folders, folderId)
    .reverse()
    .map((folder) => folder.name)
    .join(' › ')
}

/** Structural equality of saved (JSON) values; absent and `undefined` fields are equal. */
export function sameSaved(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return a.length === other.length && a.every((item, i) => sameSaved(item, other[i]))
  }
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  for (const key in x) if (!sameSaved(x[key], y[key])) return false
  for (const key in y) if (!(key in x) && y[key] !== undefined) return false
  return true
}

// ── Size and the shade ramp (CF6) ────────────────────────────────────────────────────────────

/**
 * A condition's size for the ramp (CF6): an area's Depth; a Linear's band thickness times its
 * Height (either alone when only one is set); a sized count's footprint; a perimeter's Height.
 * Undefined without one (sorted last, by name).
 */
export function conditionSize(type: PdfMeasurementType): number | undefined {
  const q = type.quantities
  switch (type.kind) {
    case 'measure-area':
      return q.depthMm
    case 'measure-polylength': {
      const parts = [type.thicknessMm, q.heightMm].filter((n): n is number => !!n && n > 0)
      return parts.length ? parts.reduce((a, b) => a * b, 1) : undefined
    }
    case 'measure-count':
      if (type.countShape === 'round' && type.countDiameterMm) return type.countDiameterMm ** 2
      if (type.countShape === 'rectangular' && type.countWidthMm && type.countLengthMm)
        return type.countWidthMm * type.countLengthMm
      return undefined
    case 'measure-perimeter':
      return q.heightMm
    default:
      return undefined
  }
}

const hex = (n: number) =>
  Math.round(clamp(n, 0, 255))
    .toString(16)
    .padStart(2, '0')
const rgb = (color: string): [number, number, number] => {
  const value = /^#?([0-9a-f]{6})$/i.exec(color)?.[1] ?? '808080'
  return [0, 2, 4].map((at) => Number.parseInt(value.slice(at, at + 2), 16)) as [
    number,
    number,
    number,
  ]
}
/** `a` mixed toward `b` by `t` (0: `a`), as lowercase `#rrggbb`. */
export function mixColor(a: string, b: string, t: number): string {
  const x = rgb(a)
  const y = rgb(b)
  return `#${x.map((value, i) => hex(value + (y[i] - value) * t)).join('')}`
}

/**
 * The colors of the ramp's step `t` (0: the smallest, lightest; 1: the largest, darkest) of
 * `color`: a border from light to dark, a fill lighter than it, a text darker than it.
 */
export function rampColors(
  color: string,
  t: number,
): { stroke: string; fill: string; text: string } {
  const stroke = mixColor(mixColor(color, '#ffffff', 0.45), mixColor(color, '#000000', 0.45), t)
  return {
    stroke,
    fill: mixColor(stroke, '#ffffff', 0.55),
    text: mixColor(stroke, '#000000', 0.25),
  }
}

/** The ramp folder a condition shades by: the nearest folder above it with a ramp. */
const rampFolderOf = (folders: Folders, type: PdfMeasurementType) =>
  folderChain(folders, type.folderId).find((folder) => folder.family?.shadeBySize)

/** The conditions of each ramp, smallest first (sizeless last, by name). */
function rampOrder(
  folders: Folders,
  types: readonly PdfMeasurementType[],
): Map<PdfTakeoffFolder, PdfMeasurementType[]> {
  const out = new Map<PdfTakeoffFolder, PdfMeasurementType[]>()
  for (const type of types) {
    if (!isTakeoffKind(type.kind)) continue
    const folder = rampFolderOf(folders, type)
    if (!folder) continue
    const list = out.get(folder) ?? []
    list.push(type)
    out.set(folder, list)
  }
  for (const list of out.values())
    list.sort((a, b) => {
      const x = conditionSize(a)
      const y = conditionSize(b)
      if (x !== undefined && y !== undefined && x !== y) return x - y
      if ((x === undefined) !== (y === undefined)) return x === undefined ? 1 : -1
      return naturalCollator.compare(a.name, b.name)
    })
  return out
}

// ── The reconcile step ───────────────────────────────────────────────────────────────────────

/**
 * `PdfHistory`'s family step (in `reconcilePdfDocument`): for every condition and family field a
 * folder above it gives, the condition takes the nearest value unless it overrides the field. A
 * field the command itself changed on a condition (to a value not the family's) becomes an
 * override, so the dialog, the agent tools and every other edit of a condition need no rule of
 * their own; a condition the family's value reaches is never marked. Overrides of a condition in no
 * family any more are dropped (its values stay, CF3). With a ramp (CF6), the family's conditions
 * take its shades by size. Returns the conditions whose colors changed (their measurements follow).
 */
export function applyConditionFamilies(
  base: Pick<PdfDocument, 'records'>,
  candidate: Pick<PdfDocument, 'records'>,
): PdfMeasurementType[] {
  const folders = candidate.records.takeoffFolders
  if (!folders?.length) {
    for (const type of candidate.records.measurementTypes) delete type.familyOverrides
    return []
  }
  let before: Map<string, PdfMeasurementType> | null = null
  const restyled: PdfMeasurementType[] = []
  for (const type of candidate.records.measurementTypes) {
    if (!isTakeoffKind(type.kind)) {
      delete type.familyOverrides
      continue
    }
    const chain = folderChain(folders, type.folderId)
    if (!chain.some(familyGivesValues)) {
      delete type.familyOverrides
      continue
    }
    const record = type as unknown as Record<string, unknown>
    const overrides = new Set(
      (type.familyOverrides ?? []).filter((field) => familyFieldApplies(field, type.kind)),
    )
    for (const field of PDF_FAMILY_FIELDS) {
      if (isChainReadFamilyField(field)) continue
      const source = familySource(folders, type, field)
      if (!source || overrides.has(field)) continue
      before ??= new Map(base.records.measurementTypes.map((entry) => [entry.id, entry]))
      const old = before.get(type.id) as unknown as Record<string, unknown> | undefined
      const given = source.value
      if (old && !sameSaved(record[field], old[field]) && !sameSaved(record[field], given)) {
        overrides.add(field)
        continue
      }
      if (sameSaved(record[field], given)) continue
      record[field] = structuredClone(given)
    }
    const kept = PDF_FAMILY_FIELDS.filter((field) => overrides.has(field))
    if (kept.length) type.familyOverrides = kept
    else delete type.familyOverrides
  }
  for (const [folder, list] of rampOrder(folders, candidate.records.measurementTypes)) {
    const color = folder.family!.shadeBySize!.color
    list.forEach((type, index) => {
      const shade = rampColors(color, list.length > 1 ? index / (list.length - 1) : 0.5)
      const fill = type.style.fillColor === null ? null : shade.fill
      if (
        type.style.strokeColor === shade.stroke &&
        type.style.fillColor === fill &&
        type.textColor === shade.text
      )
        return
      type.style.strokeColor = shade.stroke
      type.style.fillColor = fill
      type.textColor = shade.text
      restyled.push(type)
    })
  }
  return restyled
}

/**
 * The values a family gives a condition of `kind` in folder `folderId` (a new condition's draft,
 * the dialog's Reset to family): each field the family gives, cloned.
 */
export function familyValuesFor(
  folders: Folders,
  folderId: string | null,
  kind: string,
): Partial<Record<PdfFamilyField, unknown>> {
  const out: Partial<Record<PdfFamilyField, unknown>> = {}
  for (const field of PDF_FAMILY_FIELDS) {
    if (isChainReadFamilyField(field)) continue
    const value = familyValueIn(folders, folderId, kind, field)
    if (value !== undefined) out[field] = structuredClone(value)
  }
  return out
}
