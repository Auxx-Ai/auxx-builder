/**
 * What the card shows of an item, from the reader's rows: a fact per property, in one row when the
 * sources agree and one row per source when they differ. The reader's own rows stay as they are
 * for the report and the agent; nothing here decides which source is right.
 */
import { sideMm } from '../../drawing/schedule'
import { INSPECT } from '../../drawing-index/inspect'
import type {
  InspectEvidence,
  InspectItem,
  InspectRelated,
  InspectSource,
  InspectValue,
} from '../../drawing-index/inspect-types'

export interface InspectFactEntry {
  id: string
  text: string
  sources: readonly InspectSource[]
  certainty: InspectValue['certainty']
  evidence: InspectEvidence
  /** The reader's row or rows behind this text, for Copy. */
  rows: readonly InspectValue[]
}
export interface InspectFact {
  id: string
  label: string
  entries: readonly InspectFactEntry[]
  /** The sources disagree: never folded into one row. */
  conflict: boolean
}
export interface InspectRailRow {
  id: string
  lead: string
  value: string
  detail?: string
  note?: string
  end?: string
  current: boolean
  evidence?: InspectEvidence
}
export interface InspectBuilding {
  rows: readonly InspectRailRow[]
  summary: string
  warned: boolean
}

const SIZE_SOURCES: readonly InspectSource[] = ['schedule', 'drawn']

const entryOf = (rows: readonly InspectValue[], text: string): InspectFactEntry => ({
  id: rows.map((row) => row.id).join('+'),
  text,
  sources: [...new Set(rows.map((row) => row.source))],
  certainty: rows.some((row) => row.certainty === 'inferred') ? 'inferred' : rows[0].certainty,
  evidence: rows[0].evidence,
  rows,
})

const sameReading = (a: readonly InspectValue[], b: readonly InspectValue[]) =>
  a.length === b.length &&
  a.every((row, i) => {
    const other = b[i]
    return row.numberMm != null && other.numberMm != null
      ? Math.abs(row.numberMm - other.numberMm) <= INSPECT.toleranceMm
      : row.value === other.value
  })

/** A schedule's cell and the reader's value of it are one length, however each writes it. */
function sameLength(a: string, b: string) {
  if (a === b) return true
  const [left, right] = [a, b].map((text) => sideMm(text.replace(/″/g, '"').replace(/′/g, "'")))
  return left !== null && right !== null && Math.abs(left - right) <= INSPECT.toleranceMm
}

/** One source's Width and Depth as a size, or null when it has not read both. */
function sizeOf(item: InspectItem, source: InspectSource) {
  const width = item.values.find((row) => row.id === `${source}:Width`)
  const depth = item.values.find((row) => row.id === `${source}:Depth`)
  return width && depth ? [width, depth] : null
}

/** Two lengths as one size, a unit they share written once: "25 × 30 mm on paper". */
function sizeText(width: string, depth: string) {
  const unit = (text: string) => text.slice(text.indexOf(' '))
  return width.includes(' ') && depth.includes(' ') && unit(width) === unit(depth)
    ? `${width.slice(0, width.indexOf(' '))} × ${depth}`
    : `${width} × ${depth}`
}

function sizeFact(item: InspectItem): InspectFact | null {
  const sizes = SIZE_SOURCES.flatMap((source) => {
    const rows = sizeOf(item, source)
    return rows ? [rows] : []
  })
  if (!sizes.length) return null
  const text = (rows: readonly InspectValue[]) => sizeText(rows[0].value, rows[1].value)
  const conflict =
    sizes.flat().some((row) => row.warning) || !sizes.every((rows) => sameReading(rows, sizes[0]))
  return {
    id: 'size',
    label: 'Size',
    conflict,
    entries: conflict
      ? sizes.map((rows) => entryOf(rows, text(rows)))
      : [entryOf(sizes.flat(), text(sizes[0]))],
  }
}

export function inspectFacts(item: InspectItem): InspectFact[] {
  const size = sizeFact(item)
  const paired = new Set(size?.entries.flatMap((entry) => entry.rows.map((row) => row.id)))
  const facts = new Map<string, InspectValue[]>()
  for (const row of item.values) {
    if (paired.has(row.id)) continue
    // The title already names the mark; a schedule's own Size cell repeats the paired size.
    if (row.id === 'mark' && item.label.toUpperCase().endsWith(row.value.toUpperCase())) continue
    if (size && row.source === 'schedule' && row.label.toLowerCase() === 'size') continue
    const key = row.label.toLowerCase()
    facts.set(key, [...(facts.get(key) ?? []), row])
  }
  const rest = [...facts.entries()].map(([key, rows]): InspectFact => {
    const conflict = rows.some((row) => row.warning?.startsWith('Drawn '))
    const groups = new Map<string, InspectValue[]>()
    for (const row of rows) {
      const text = [...groups.keys()].find((key) => sameLength(key, row.value)) ?? row.value
      groups.set(text, [...(groups.get(text) ?? []), row])
    }
    return {
      id: key,
      label: rows[0].label,
      conflict,
      entries: [...groups.entries()].map(([text, group]) => entryOf(group, text)),
    }
  })
  return size ? [size, ...rest] : rest
}

/** Readers' remarks about how something was read, as against something to look at. */
const QUIET_WARNING = /^User correction|inferred|no element identity|^No indexed element identity/i
/** Only about how far Open goes; the report keeps it. */
const NAVIGATION_NOTE = /^Exact schedule/

/** The item's warnings once each: what needs attention, then what is only worth knowing. */
export function inspectAlerts(item: InspectItem) {
  const all = [
    ...new Set([
      ...item.values.flatMap((row) => (row.warning ? [row.warning] : [])),
      ...item.warnings,
    ]),
  ].filter((text) => !NAVIGATION_NOTE.test(text))
  return {
    attention: all.filter((text) => !QUIET_WARNING.test(text)),
    quiet: all.filter((text) => QUIET_WARNING.test(text)),
  }
}

/** The short reading of a list row: the first fact. */
export const inspectItemKey = (item: InspectItem) => inspectFacts(item)[0]?.entries[0]?.text ?? ''

const topOrder = (row: InspectRelated) =>
  row.segment
    ? Math.max(row.segment.fromOrder ?? -Infinity, row.segment.toOrder ?? -Infinity)
    : (row.levelOrder ?? -Infinity)

const holds = (segment: NonNullable<InspectRelated['segment']>, order: number | null | undefined) =>
  order != null &&
  segment.fromOrder != null &&
  segment.toOrder != null &&
  order >= Math.min(segment.fromOrder, segment.toOrder) &&
  order <= Math.max(segment.fromOrder, segment.toOrder)

/** Schedule segments and readings of other drawings as one list, top of the building first. */
export function inspectBuilding(item: InspectItem): InspectBuilding | null {
  if (!item.related.length) return null
  const segments = item.related.filter((row) => row.segment)
  const others = item.related.filter((row) => !row.segment)
  const claimed = new Set<string>()
  const rows = [...item.related]
    .filter((row) => {
      if (row.segment) return true
      return !segments.some((segment) => holds(segment.segment!, row.levelOrder))
    })
    .sort((a, b) => topOrder(b) - topOrder(a))
    .map((row): InspectRailRow => {
      if (!row.segment)
        return {
          id: row.id,
          lead: row.level ?? row.label,
          value: row.drawn ?? row.value,
          ...(row.warning ? { note: row.warning } : {}),
          ...(row.sheet && row.sheet !== row.level ? { end: row.sheet } : {}),
          current: !!row.current,
          ...(row.evidence ? { evidence: row.evidence } : {}),
        }
      const drawings = others.filter(
        (other) => !claimed.has(other.id) && holds(row.segment!, other.levelOrder),
      )
      for (const other of drawings) claimed.add(other.id)
      const [size, ...detail] = row.value.split(' · ')
      const notes = [...new Set(drawings.flatMap((o) => (o.warning ? [o.warning] : [])))]
      const sheet = drawings.length === 1 ? drawings[0].sheet : undefined
      return {
        id: row.id,
        lead: `${row.segment.from} → ${row.segment.to}`,
        value: size,
        ...(detail.length ? { detail: detail.join(' · ') } : {}),
        ...(notes.length ? { note: notes.join(' ') } : {}),
        ...(row.current ? { end: 'Here' } : sheet ? { end: sheet } : {}),
        current: !!row.current,
        ...(drawings.length === 1 && drawings[0].evidence
          ? { evidence: drawings[0].evidence }
          : row.evidence
            ? { evidence: row.evidence }
            : {}),
      }
    })
  const sizes = new Set(segments.map((row) => row.value.split(' · ')[0])).size
  const top = segments.length ? [...segments].sort((a, b) => topOrder(b) - topOrder(a)) : []
  const span =
    top.length && top[0].segment && top.at(-1)?.segment
      ? `, ${top.at(-1)!.segment!.from} to ${top[0].segment.to}`
      : ''
  return {
    rows,
    summary: sizes
      ? `${sizes} ${sizes === 1 ? 'size' : 'sizes'}${span}`
      : `${rows.length} ${rows.length === 1 ? 'level' : 'levels'}`,
    warned: item.related.some((row) => row.warning),
  }
}
