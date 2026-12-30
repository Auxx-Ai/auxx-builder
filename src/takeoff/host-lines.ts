/**
 * Work on another element's code, as a host tab shows it. The work is measured once, where it is,
 * and the assembly that owns it prices it; a Built on category picks the host's code inside that
 * assembly. So the row and its money stay on the owner's tab. The host's tab only shows the work,
 * read-only, as a line "from" its owner, and that line is in no total: nothing here feeds
 * `pricedByElement`, `amountsByElementAndValue` or a saved table, and the block's check never reads
 * it.
 *
 * **Which tab is the host.** Nothing names one: a work item says the assemblies on its code
 * (`EstimateWorkItemHost`), and the host is the first tab holding one of them, by a family of its
 * template group or by a condition the bid prices with one. So one work item shows on one tab,
 * and a tab holding none of them shows nothing.
 *
 * **The checks** are the bid's (`EstimateHostCheck`): what no Built on holds, a condition with none
 * of a drawn quantity anywhere, since a plan cannot know the first level, and what an assembly flags
 * of its own rows.
 */
import type { EstimateHostCheck, EstimateWorkItem, EstimateWorkItems } from '../shell/estimate-link'
import type { TakeoffElement } from './contract/reader'
import type { TakeoffBookTemplate, TakeoffTemplateFamily } from './contract/template'
import { conditionKey } from './summary-model'
import { groupOfElement, sameName } from './workbook-setup'

/** A read-only line of a host tab: one work item from one owning tab. */
export interface TakeoffHostLine {
  id: string
  code?: string
  name: string
  unit: string
  /** The tab that owns and prices it. */
  fromId: string
  fromLabel: string
  /** By value name of the block's set. */
  cells: Readonly<Record<string, number>>
  total: number
  amount: number
}

/** The assemblies a tab's families are classed by (`classRecord`, WE30; a family has no pricing). */
const familyAssemblies = (families: readonly TakeoffTemplateFamily[]): string[] =>
  families.flatMap((family) => [
    ...(family.classRecord?.kind === 'assembly' ? [family.classRecord.id] : []),
    ...familyAssemblies(family.families),
  ])

/** What `elements` hold, each condition's tab and each tab's assemblies by its template. */
function tabsOf(
  elements: readonly TakeoffElement[],
  templates: readonly TakeoffBookTemplate[],
): { owner: Map<string, TakeoffElement>; assemblies: Map<string, Set<string>> } {
  const owner = new Map<string, TakeoffElement>()
  const assemblies = new Map<string, Set<string>>()
  for (const element of elements) {
    for (const { scopeId, conditionId } of element.selector.conditions)
      if (!owner.has(conditionKey(scopeId, conditionId)))
        owner.set(conditionKey(scopeId, conditionId), element)
    const place = groupOfElement(templates, element)
    assemblies.set(element.id, new Set(familyAssemblies(place?.group.families ?? [])))
  }
  return { owner, assemblies }
}

/** The tab that hosts `item`: the first holding an assembly on its code. */
function hostTabOf(
  item: EstimateWorkItem,
  bid: EstimateWorkItems,
  elements: readonly TakeoffElement[],
  tabs: ReturnType<typeof tabsOf>,
): TakeoffElement | undefined {
  const ids = new Set(item.host?.assemblyIds)
  const priced = new Set<string>()
  for (const other of bid.items) {
    if (!other.assemblyId || !ids.has(other.assemblyId)) continue
    for (const entry of other.totals) {
      const tab = tabs.owner.get(conditionKey(entry.scopeId, entry.conditionId))
      if (tab) priced.add(tab.id)
    }
  }
  return elements.find(
    (element) =>
      priced.has(element.id) ||
      [...(tabs.assemblies.get(element.id) ?? [])].some((id) => ids.has(id)),
  )
}

/**
 * The work `element` hosts for other tabs, spread over `setName`'s values where the bid sorts by it.
 * A tab's own work is its own block's, so an owner that hosts itself adds no line.
 */
export function hostLinesOf(
  bid: EstimateWorkItems,
  element: Pick<TakeoffElement, 'id'>,
  elements: readonly TakeoffElement[],
  templates: readonly TakeoffBookTemplate[],
  setName: string | null,
): TakeoffHostLine[] {
  const tabs = tabsOf(elements, templates)
  const set = setName ? bid.sets.find((name) => sameName(name, setName)) : undefined
  const lines: TakeoffHostLine[] = []
  for (const item of bid.items) {
    if (!item.host || hostTabOf(item, bid, elements, tabs)?.id !== element.id) continue
    const byOwner = new Map<string, TakeoffHostLine & { cells: Record<string, number> }>()
    const lineOf = (scopeId: string | null, conditionId: string | null) => {
      const from = tabs.owner.get(conditionKey(scopeId, conditionId))
      if (!from || from.id === element.id) return undefined
      let line = byOwner.get(from.id)
      if (!line) {
        line = {
          id: `host:${item.key}:${from.id}`,
          ...(item.code ? { code: item.code } : {}),
          name: item.name,
          unit: item.unit,
          fromId: from.id,
          fromLabel: from.label,
          cells: {},
          total: 0,
          amount: 0,
        }
        byOwner.set(from.id, line)
      }
      return line
    }
    for (const entry of item.totals) {
      const line = lineOf(entry.scopeId, entry.conditionId)
      if (!line) continue
      line.total += entry.quantity
      line.amount += entry.amount
    }
    for (const cell of bid.cells) {
      if (cell.itemKey !== item.key || !set) continue
      const value = cell.values[set]
      const line = value ? lineOf(cell.scopeId, cell.conditionId) : undefined
      if (line && value) line.cells[value] = (line.cells[value] ?? 0) + cell.quantity
    }
    lines.push(...[...byOwner.values()].filter((line) => line.total))
  }
  return lines
}

/** The flags of `element`'s own conditions. */
export function hostChecksOfElement(
  bid: EstimateWorkItems | null,
  element: Pick<TakeoffElement, 'selector'>,
): EstimateHostCheck[] {
  const own = new Set(
    element.selector.conditions.map(({ scopeId, conditionId }) =>
      conditionKey(scopeId, conditionId),
    ),
  )
  return (bid?.hostChecks ?? []).filter((check) =>
    own.has(conditionKey(check.scopeId, check.conditionId)),
  )
}

/** What the agent's read says of a tab: the lines it shows, read-only, and what its work wants. */
export function hostViewOf(
  bid: EstimateWorkItems,
  element: Pick<TakeoffElement, 'id' | 'selector'>,
  elements: readonly TakeoffElement[],
  templates: readonly TakeoffBookTemplate[],
) {
  const lines = hostLinesOf(bid, element, elements, templates, null)
  const checks = hostChecksOfElement(bid, element)
  return {
    ...(lines.length
      ? {
          hostLines: lines.map(({ code, name, unit, fromLabel, total, amount }) => ({
            ...(code ? { code } : {}),
            name,
            unit,
            pricedOn: fromLabel,
            quantity: total,
            amount,
          })),
        }
      : {}),
    ...(checks.length ? { checks } : {}),
  }
}

/** A check in words, with its conditions' names; one line per kind and work item. */
export function hostCheckWords(
  checks: readonly EstimateHostCheck[],
  conditionName: (check: EstimateHostCheck) => string | null,
): string[] {
  const names = new Map<string, Set<string>>()
  for (const check of checks) {
    const key = check.kind === 'no-host' ? 'no-host' : `${check.kind}:${check.name}`
    const held = names.get(key) ?? new Set<string>()
    held.add(conditionName(check) ?? 'A condition no longer in the takeoff')
    names.set(key, held)
  }
  return [...names].map(([key, conditions]) => {
    const list = [...conditions].join(', ')
    if (key === 'no-host')
      return `No Built on: ${list}. Set it, by a zone or on the row, so the work prices under its host’s code.`
    return key.startsWith('formula:')
      ? `${key.slice('formula:'.length)}: ${list}. Check these rows.`
      : `No ${key.slice('nothing:'.length)} anywhere on ${list}. A plan cannot know the first level, so check these.`
  })
}
