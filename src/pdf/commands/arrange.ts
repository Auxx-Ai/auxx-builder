/**
 * Draw order of markups: Bring to front, Bring forward, Send backward and Send to back. The order
 * is the markups' place in `records.markups` among a page's markups, earlier further back.
 *
 * - **Units:** a group (its outermost group) moves as one block and keeps its inner order.
 * - **Locked** markups (O6) are skipped, and a group with a locked member does not move; they stay
 *   markups the others move past.
 * - **Forward/backward** step past the nearest unselected markup whose bounds overlap the unit's
 *   (the bounds the spatial index reads); with none, nothing moves.
 * - A selection over several pages acts per page; several units keep their order among themselves.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { topGroupLookup } from '../model/group'
import type { PdfMarkup } from '../model/markup'
import { markupBounds } from '../markups/geometry/hits'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import { refuse } from './markups'

export type PdfArrangeCommand = 'front' | 'forward' | 'backward' | 'back'

export const PDF_ARRANGE_COMMANDS: readonly PdfArrangeCommand[] = [
  'front',
  'forward',
  'backward',
  'back',
]

const NOTHING_SELECTED = 'Nothing selected'
const ALL_LOCKED = 'The selected markups are locked'
const NOTHING_MOVES: Record<PdfArrangeCommand, string> = {
  front: 'Already at the front',
  forward: 'Nothing overlaps above',
  backward: 'Nothing overlaps below',
  back: 'Already at the back',
}

/**
 * Each markup's unit: its outermost group (groups nest within one page), else itself; a missing
 * group is a unit of its own. Remembered per markup, as the commands' checks walk every markup.
 */
function markupUnits(document: PdfDocument): (markup: PdfMarkup) => string {
  const topOf = topGroupLookup(document.records.groups)
  const units = new Map<PdfMarkup, string>()
  return (markup) => {
    let unit = units.get(markup)
    if (unit === undefined) {
      unit = markup.groupId ? `g:${topOf(markup) ?? markup.groupId}` : `m:${markup.id}`
      units.set(markup, unit)
    }
    return unit
  }
}

/** The page's stacks after the command, by page id (only pages whose order changed). */
function arranged(
  document: PdfDocument,
  ids: readonly string[],
  command: PdfArrangeCommand,
  unitOf = markupUnits(document),
): Map<string, PdfMarkup[]> {
  const selected = new Set(ids)
  const all = document.records.markups
  // Units with a selected member, and which of them may move.
  const chosen = new Set<string>()
  for (const markup of all) if (selected.has(markup.id)) chosen.add(unitOf(markup))
  const blocked = new Set<string>()
  for (const markup of all)
    if (markup.locked && chosen.has(unitOf(markup))) blocked.add(unitOf(markup))
  const result = new Map<string, PdfMarkup[]>()
  const pageIds = new Set(all.filter((m) => chosen.has(unitOf(m))).map((m) => m.pageId))
  for (const pageId of pageIds) {
    const stack = all.filter((m) => m.pageId === pageId)
    const moving = (m: PdfMarkup) => chosen.has(unitOf(m)) && !blocked.has(unitOf(m))
    if (!stack.some(moving)) continue
    const next = arrangeStack(stack, moving, unitOf, command)
    if (next.some((m, i) => m !== stack[i])) result.set(pageId, next)
  }
  return result
}

function arrangeStack(
  stack: PdfMarkup[],
  moving: (markup: PdfMarkup) => boolean,
  unitOf: (markup: PdfMarkup) => string,
  command: PdfArrangeCommand,
): PdfMarkup[] {
  // Moving units in stack order, each with its members in stack order.
  const units: PdfMarkup[][] = []
  const byUnit = new Map<string, PdfMarkup[]>()
  for (const markup of stack) {
    if (!moving(markup)) continue
    const key = unitOf(markup)
    let unit = byUnit.get(key)
    if (!unit) byUnit.set(key, (unit = []))
    if (unit.length === 0) units.push(unit)
    unit.push(markup)
  }
  if (command === 'front' || command === 'back') {
    const rest = stack.filter((m) => !moving(m))
    const block = units.flat()
    return command === 'front' ? [...rest, ...block] : [...block, ...rest]
  }
  const forward = command === 'forward'
  let order = [...stack]
  // The unit nearest the destination moves first, so units keep their order among themselves.
  for (const unit of forward ? [...units].reverse() : units) {
    const members = new Set(unit)
    const positions = unit.map((m) => order.indexOf(m))
    const boxes = unit.map(markupBounds)
    const meets = (other: PdfMarkup) => {
      const b = markupBounds(other)
      return boxes.some(
        (a) => a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY,
      )
    }
    const candidates = forward
      ? order.slice(Math.max(...positions) + 1)
      : order.slice(0, Math.min(...positions)).reverse()
    const target = candidates.find((m) => !moving(m) && !members.has(m) && meets(m))
    if (!target) continue
    // Past the whole of the target's group, so a group is never split.
    const edge = target.groupId ? unitOf(target) : null
    const past = (m: PdfMarkup) =>
      m === target || (edge !== null && unitOf(m) === edge && !moving(m))
    const rest = order.filter((m) => !members.has(m))
    const spots = rest.flatMap((m, i) => (past(m) ? [i] : []))
    const at = forward ? Math.max(...spots) + 1 : Math.min(...spots)
    order = [...rest.slice(0, at), ...unit, ...rest.slice(at)]
  }
  return order
}

/** Why each command is not offered for `ids` in `document`, or `null` when it is. */
export function arrangeAvailability(
  document: PdfDocument,
  ids: readonly string[],
): Record<PdfArrangeCommand, string | null> {
  const selected = new Set(ids)
  const present = document.records.markups.filter((m) => selected.has(m.id))
  // The units and each command's stacks once for the four reasons.
  const unitOf = markupUnits(document)
  const moved = new Map<PdfArrangeCommand, boolean>()
  const moves = (command: PdfArrangeCommand) => {
    let some = moved.get(command)
    if (some === undefined) {
      some = arranged(document, ids, command, unitOf).size > 0
      moved.set(command, some)
    }
    return some
  }
  const reason = (command: PdfArrangeCommand): string | null => {
    if (!present.length) return NOTHING_SELECTED
    if (present.every((m) => m.locked)) return ALL_LOCKED
    if (moves(command)) return null
    // Forward at the top of the stack is the same as front.
    if (command === 'forward' && !moves('front')) return NOTHING_MOVES.front
    if (command === 'backward' && !moves('back')) return NOTHING_MOVES.back
    return NOTHING_MOVES[command]
  }
  return {
    front: reason('front'),
    forward: reason('forward'),
    backward: reason('backward'),
    back: reason('back'),
  }
}

export function arrangeMarkupsMutation(
  ids: readonly string[],
  command: PdfArrangeCommand,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const why = arrangeAvailability(candidate, ids)[command]
    if (why) refuse(why)
    const stacks = arranged(candidate, ids, command)
    // Each changed page's markups take the page's places in the array, in the new order.
    const queues = new Map([...stacks].map(([pageId, stack]) => [pageId, [...stack]]))
    candidate.records.markups = candidate.records.markups.map(
      (m) => queues.get(m.pageId)?.shift() ?? m,
    )
  }
}

export function arrangePdfMarkups(
  history: PdfHistory,
  ids: readonly string[],
  command: PdfArrangeCommand,
): PdfCommandResult {
  return runPdfCommand(history, arrangeMarkupsMutation(ids, command))
}
