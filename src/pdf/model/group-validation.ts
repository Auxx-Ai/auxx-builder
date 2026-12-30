/**
 * Atomic validation of `records.groups` (schema 5; `group.ts`). Every error is listed; a document
 * with any error is refused as a whole, never repaired. Empty groups are allowed.
 */
import {
  isFiniteNumber,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import type { PdfMarkupGroup } from './group'

const GROUP_KEYS = keysOf<PdfMarkupGroup>()([
  'id',
  'pageId',
  'name',
  'parentGroupId',
  'rotationDeg',
])

/** The page of each valid group id, for the markups' `groupId` check (`markupGroupPages`). */
export function markupGroupPages(list: unknown): Map<string, string> {
  const pages = new Map<string, string>()
  if (Array.isArray(list))
    for (const group of list as unknown[])
      if (isPlainObject(group) && isSafeId(group.id) && isSafeId(group.pageId))
        pages.set(group.id, group.pageId)
  return pages
}

/** The errors of a document's markup groups against its pages; empty when valid. */
export function markupGroupListErrors(list: unknown, pageIds: ReadonlySet<string>): string[] {
  if (!Array.isArray(list)) return ['A PDF document needs a markup group list.']
  const errors: string[] = []
  const ids = new Set<string>()
  const pages = markupGroupPages(list)
  const parents = new Map<string, string>()
  list.forEach((group: unknown, index) => {
    const where = `Markup group ${index + 1}`
    if (!isPlainObject(group)) {
      errors.push(`${where} must be an object.`)
      return
    }
    errors.push(
      ...unsupportedKeys(group, GROUP_KEYS).map(
        (key) => `${where} has an unsupported field "${key}".`,
      ),
    )
    if (!isSafeId(group.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(group.id)) errors.push(`${where} repeats the group id "${group.id}".`)
    else ids.add(group.id)
    if (!isSafeId(group.pageId) || !pageIds.has(group.pageId))
      errors.push(`${where} needs a page of the document.`)
    if (typeof group.name !== 'string') errors.push(`${where} needs a name.`)
    if (!isFiniteNumber(group.rotationDeg) || group.rotationDeg < 0 || group.rotationDeg >= 360)
      errors.push(`${where} needs a rotation from 0 up to 360 degrees.`)
    if (group.parentGroupId !== undefined) {
      const parent = group.parentGroupId
      if (!isSafeId(parent) || !pages.has(parent))
        errors.push(`${where} needs a parent group of the document or none.`)
      else if (parent === group.id) errors.push(`${where} cannot sit in itself.`)
      else if (pages.get(parent) !== group.pageId)
        errors.push(`${where} needs a parent group on its page.`)
      else if (isSafeId(group.id)) parents.set(group.id, parent)
    }
  })
  // Cycles: walk each chain once; a chain that comes back to a group seen on it is a cycle.
  const reported = new Set<string>()
  for (const start of parents.keys()) {
    const seen: string[] = []
    let current: string | undefined = start
    while (current && !seen.includes(current)) {
      seen.push(current)
      current = parents.get(current)
    }
    if (current && !reported.has(current)) {
      const cycle = seen.slice(seen.indexOf(current))
      for (const id of cycle) reported.add(id)
      errors.push(`The markup groups ${cycle.map((id) => `"${id}"`).join(', ')} nest in a cycle.`)
    }
  }
  return errors
}
