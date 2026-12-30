/**
 * Markup groups on export (brief decision 7): each top-level group of a page as a Bluebeam group.
 * One member is the head and carries `/GroupNesting` (`[name, ...nested groups as arrays of the
 * same shape, ...member /NM]`) and, when turned, `/GroupRotation`; every other member, at any
 * depth, replies to the head with `/IRT` and `/RT /Group`. A markup in no group loses keys of a
 * group it was imported in.
 *
 * An untouched imported annotation keeps its own keys where they already say the same: the head
 * that carried `/GroupNesting` stays the head, and a nesting equal up to order is not rewritten.
 */
import {
  PDFArray,
  type PDFDict,
  type PDFDocument,
  PDFName,
  PDFNumber,
  type PDFObject,
  type PDFRef,
  PDFString,
} from 'pdf-lib'
import type { PdfMarkupGroup } from '../model/group'
import type { PdfMarkup } from '../model/markup'
import { textValue } from './imported'

const N = (name: string) => PDFName.of(name)

/** One exported markup of a page: its annotation and `/NM`. */
export interface ExportedAnnotation {
  markup: PdfMarkup
  ref: PDFRef
  dict: PDFDict
  nm: string
}

/** A nesting as plain data, for comparison. */
interface Nesting {
  name: string
  groups: Nesting[]
  nms: string[]
}

function plainNesting(
  value: PDFObject | undefined,
  lookup: (o: PDFObject) => PDFObject,
): Nesting | null {
  if (!(value instanceof PDFArray)) return null
  const nesting: Nesting = { name: '', groups: [], nms: [] }
  for (let i = 0; i < value.size(); i++) {
    const item = lookup(value.get(i))
    if (item instanceof PDFArray) {
      const nested = plainNesting(item, lookup)
      if (nested) nesting.groups.push(nested)
      continue
    }
    const text = textValue(item)
    if (text === null) continue
    if (i === 0) nesting.name = text
    else nesting.nms.push(text)
  }
  return nesting
}

/** A nesting with its groups and names in a fixed order. */
function canonical(nesting: Nesting): string {
  const visit = (n: Nesting): unknown => ({
    name: n.name,
    groups: n.groups.map((g) => JSON.stringify(visit(g))).sort(),
    nms: [...n.nms].sort(),
  })
  return JSON.stringify(visit(nesting))
}

/** Degrees as written; 0 when absent. */
const rotationOf = (dict: PDFDict): number => {
  const value = dict.lookup(N('GroupRotation'))
  return value instanceof PDFNumber ? value.asNumber() : 0
}

const isGroupReply = (dict: PDFDict) => {
  const rt = dict.lookup(N('RT'))
  return rt instanceof PDFName && rt.decodeText() === 'Group'
}

/** Takes the keys of a group off an annotation that is in none. */
function clearGroupKeys(dict: PDFDict): void {
  if (dict.has(N('GroupNesting'))) {
    dict.delete(N('GroupNesting'))
    dict.delete(N('GroupRotation'))
  }
  if (isGroupReply(dict)) {
    dict.delete(N('IRT'))
    dict.delete(N('RT'))
  }
}

/**
 * Writes the groups of one page. `annotations`: the page's exported markups in drawing order;
 * `untouched`: the markup ids written as their source annotation.
 */
export function writePageGroups(
  doc: PDFDocument,
  groups: readonly PdfMarkupGroup[],
  annotations: readonly ExportedAnnotation[],
  untouched: ReadonlySet<string>,
): void {
  const lookup = (object: PDFObject) => doc.context.lookup(object) ?? object
  const byId = new Map(groups.map((group) => [group.id, group]))
  const children = new Map<string, PdfMarkupGroup[]>()
  for (const group of groups)
    if (group.parentGroupId && byId.has(group.parentGroupId))
      children.set(group.parentGroupId, [...(children.get(group.parentGroupId) ?? []), group])
  const direct = new Map<string, ExportedAnnotation[]>()
  const topOf = (groupId: string): string => {
    let id = groupId
    const seen = new Set<string>()
    while (!seen.has(id)) {
      seen.add(id)
      const parent = byId.get(id)?.parentGroupId
      if (!parent || !byId.has(parent)) break
      id = parent
    }
    return id
  }
  const members = new Map<string, ExportedAnnotation[]>()
  for (const annotation of annotations) {
    const groupId = annotation.markup.groupId
    if (!groupId || !byId.has(groupId)) {
      clearGroupKeys(annotation.dict)
      continue
    }
    direct.set(groupId, [...(direct.get(groupId) ?? []), annotation])
    const top = topOf(groupId)
    members.set(top, [...(members.get(top) ?? []), annotation])
  }

  const build = (group: PdfMarkupGroup, path: Set<string>): PDFArray | null => {
    const nested = path.has(group.id)
      ? []
      : (children.get(group.id) ?? [])
          .map((child) => build(child, new Set([...path, group.id])))
          .filter((array): array is PDFArray => array !== null)
    const own = direct.get(group.id) ?? []
    if (!nested.length && !own.length) return null
    return doc.context.obj([
      PDFString.of(group.name),
      ...nested,
      ...own.map((a) => PDFString.of(a.nm)),
    ]) as PDFArray
  }

  for (const [topId, list] of members) {
    const group = byId.get(topId) as PdfMarkupGroup
    const nesting = build(group, new Set())
    if (!nesting) continue
    const head =
      list.find((a) => untouched.has(a.markup.id) && a.dict.has(N('GroupNesting'))) ?? list[0]
    const current = plainNesting(head.dict.lookup(N('GroupNesting')), lookup)
    const wanted = plainNesting(nesting, lookup) as Nesting
    if (!current || canonical(current) !== canonical(wanted))
      head.dict.set(N('GroupNesting'), nesting)
    if (Math.abs(rotationOf(head.dict) - group.rotationDeg) > 1e-6) {
      if (group.rotationDeg) head.dict.set(N('GroupRotation'), PDFNumber.of(group.rotationDeg))
      else head.dict.delete(N('GroupRotation'))
    }
    if (isGroupReply(head.dict)) {
      head.dict.delete(N('IRT'))
      head.dict.delete(N('RT'))
    }
    for (const member of list) {
      if (member === head) continue
      if (member.dict.has(N('GroupNesting'))) {
        member.dict.delete(N('GroupNesting'))
        member.dict.delete(N('GroupRotation'))
      }
      const irt = member.dict.get(N('IRT'))
      // References are interned: the same object and generation is the same `PDFRef`.
      if (irt !== head.ref || !isGroupReply(member.dict)) {
        member.dict.set(N('IRT'), head.ref)
        member.dict.set(N('RT'), N('Group'))
      }
    }
  }
}
