/**
 * A condition from what Inspect read: the kind, name, folder and size the card's form opens on.
 * Nothing is inferred about what an unrecognized outline is: it is named by its drawn size until
 * someone types over it.
 */
import type { PdfDisplayUnits } from '../../app/format'
import { groupFolderOf } from '../../checklist/condition-groups'
import {
  type ConditionSchedule,
  conditionSides,
  conditionsOfSize,
  SCHEDULE_CONDITION_NAMES,
  scheduleConditionName,
  sizeNameText,
} from '../../commands/condition-size'
import type { InspectItem, InspectTakeoffMark } from '../../drawing-index/inspect-types'
import { folderNamedBy, isFamilyFolder, scheduleFamilyFolder } from '../../model/condition-family'
import type { PdfDocument } from '../../model/document'
import type { PdfMeasurementType } from '../../model/measurement-type'
import type { QuickConditionSeed } from '../../takeoff/quick-condition'
import { inspectionTakeoffReason } from './inspect-actions'
import { inspectLengthText } from './inspect-units'

type Document = Pick<PdfDocument, 'records'>

const SCHEDULES: readonly string[] = ['column', 'footing']
const isSchedule = (kind: string): kind is ConditionSchedule => SCHEDULES.includes(kind)

/** Folders a kind of item lands in when one of that name is there; none is made for them. */
const ITEM_FOLDERS: Partial<Record<InspectItem['kind'], string>> = {
  wall: 'Walls',
  slab: 'Slabs',
  beam: 'Beams',
}

/** A size as the card shows it, so a name reads the same (`shownMm`). */
const measured = (item: InspectItem, id: string) => {
  const value = item.values.find((candidate) => candidate.id === id)
  return value?.shownMm ?? value?.numberMm
}

const firstMeasured = (item: InspectItem, ...ids: string[]) =>
  ids.map((id) => measured(item, id)).find((mm) => mm !== undefined)

/** A size as a label writes it: `24″ × 18″`, the drawing's marks, for a name to type over. */
const labelSize = (sides: readonly (number | undefined)[], units: PdfDisplayUnits) =>
  sides
    .filter((side): side is number => side !== undefined)
    .map((side) => inspectLengthText(side, units))
    .join(' × ')

/** `8" Wall`, `6" Slab`: a thickness in front, as takeoff conditions are named. */
const thicknessName = (mm: number | undefined, noun: string, units: PdfDisplayUnits) =>
  mm === undefined ? noun : `${inspectLengthText(mm, units).replace('″', '"')} ${noun}`

/**
 * The family a schedule mark files in: the one set up for the schedule, else the one its other
 * sizes are in, else the first named for the kind (several of that name are no reason to make
 * another); a new one only when there is none.
 */
function scheduleFolderFor(document: Document, item: InspectItem, schedule: ConditionSchedule) {
  const folders = document.records.takeoffFolders
  const mark = item.takeoffMark
  const { same, others } = mark
    ? conditionsOfSize(document, {
        kind: inspectConditionKind(item),
        base: markBase(mark),
        sides: mark.sides,
      })
    : { same: null, others: [] }
  const beside = [same, ...others].find((type) => type?.folderId)?.folderId
  const found =
    scheduleFamilyFolder(folders, schedule) ??
    folders.find((folder) => folder.id === beside) ??
    groupFolderOf(folders, schedule)
  return found
    ? { folderId: found.id }
    : { folderId: null, newFolderName: SCHEDULE_CONDITION_NAMES[schedule].folder }
}

function folderFor(document: Document, item: InspectItem) {
  const elementKind = item.takeoffMark?.elementKind ?? ''
  if (isSchedule(elementKind)) return scheduleFolderFor(document, item, elementKind)
  const name = ITEM_FOLDERS[item.kind]
  const folders = document.records.takeoffFolders
  // A family inside a group of its own name ("Beams › Beams") is what prices a condition.
  const family = folders.filter((folder) => folder.name === name && isFamilyFolder(folder))
  const found = family.length === 1 ? family[0] : name ? folderNamedBy(folders, name) : undefined
  return { folderId: found?.id ?? null }
}

/** The name of a mark with no size in it: what a condition of that mark starts with. */
function markBase(mark: InspectTakeoffMark) {
  if (isSchedule(mark.elementKind))
    return SCHEDULE_CONDITION_NAMES[mark.elementKind].condition(mark.mark)
  return mark.elementKind === 'tag'
    ? mark.mark
    : `${mark.elementKind[0].toUpperCase()}${mark.elementKind.slice(1)} ${mark.mark}`
}

function markName(mark: InspectTakeoffMark, otherSize: boolean) {
  if (isSchedule(mark.elementKind))
    return scheduleConditionName(mark.elementKind, mark.mark, mark.sides, otherSize)
  const size = sizeNameText(mark.sides)
  return size ? `${markBase(mark)} ${size}` : markBase(mark)
}

/** The kind an item is taken off as. */
export function inspectConditionKind(item: InspectItem) {
  if (item.kind === 'wall' || item.kind === 'beam') return 'measure-polylength' as const
  return item.kind === 'slab' ? ('measure-area' as const) : ('measure-count' as const)
}

/** A condition already there for this item: the same mark at the same size, or an outline's. */
export function inspectConditionMatch(
  document: Document,
  item: InspectItem,
  units: PdfDisplayUnits,
) {
  const kind = inspectConditionKind(item)
  const seed = inspectConditionSeed(document, item, units)
  return conditionsOfSize(document, {
    kind,
    base: item.takeoffMark ? markBase(item.takeoffMark) : (seed.names[kind] ?? ''),
    sides: (seed.sizes[kind] ?? []).filter((side): side is number => side !== undefined),
  })
}

function otherSizeNote(
  document: Pick<PdfDocument, 'records'>,
  others: readonly PdfMeasurementType[],
  units: PdfDisplayUnits,
) {
  const other = others[0]
  if (!other) return undefined
  const size = labelSize(conditionSides(document, other), units)
  return size
    ? `${other.name} is ${size}; this is a new size.`
    : `${other.name} has another size; this is a new one.`
}

/** What the card's form opens on (see the file comment). */
export function inspectConditionSeed(
  document: Document,
  item: InspectItem,
  units: PdfDisplayUnits,
): QuickConditionSeed {
  const kind = inspectConditionKind(item)
  const mark = item.takeoffMark
  const drawn = [measured(item, 'drawn:Width'), measured(item, 'drawn:Depth')]
  const thickness = firstMeasured(item, 'thickness')
  const sized = drawn.every((side) => side !== undefined)
  const sides = mark?.sides.length ? mark.sides : []
  const footprint = sides.length ? sides : sized ? (drawn as number[]) : []
  const names: QuickConditionSeed['names'] = {}
  const sizes: QuickConditionSeed['sizes'] = {
    'measure-count': [footprint[0], footprint[1], mark?.heightMm],
    'measure-polylength': [
      kind === 'measure-polylength' && item.kind === 'wall' ? thickness : sides[0],
      sides[1],
    ],
    'measure-area': [thickness],
  }
  const size = sized ? labelSize(drawn, units) : ''
  const others = mark
    ? conditionsOfSize(document, {
        kind,
        base: markBase(mark),
        sides: footprint,
        ...(mark.heightMm ? { heightMm: mark.heightMm } : {}),
      }).others
    : []
  const named = mark ? markName(mark, others.length > 0) : ''
  names['measure-count'] = named || (size ? `Each ${size}` : 'Each')
  names['measure-polylength'] =
    named ||
    (item.kind === 'wall' ? thicknessName(thickness, 'Wall', units) : `Linear ${size}`.trim())
  names['measure-area'] =
    named ||
    (item.kind === 'slab' ? thicknessName(thickness, 'Slab', units) : `Area ${size}`.trim())
  const kinds = ['measure-count', 'measure-polylength', 'measure-area'] as const
  const reasons: QuickConditionSeed['reasons'] = {}
  for (const entry of kinds) {
    if (entry === kind) continue
    const reason = inspectionTakeoffReason(item, entry)
    if (reason) reasons[entry] = reason
  }
  const note = otherSizeNote(document, others, units)
  return {
    kind,
    kinds,
    reasons,
    names,
    sizes,
    read: true,
    ...folderFor(document, item),
    ...(mark || item.kind === 'wall' || item.kind === 'slab' ? {} : { provisionalName: true }),
    ...(note ? { note } : {}),
  }
}
