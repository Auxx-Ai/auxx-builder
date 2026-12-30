/**
 * The edits of the Takeoff template screen: pure functions from one `TakeoffTemplate` to the next,
 * which the cost book runs as one step of its history. An edit that leaves the template as it was
 * makes no step (`sameTemplate`); `moveTreeNode` gives null for a place a node cannot go.
 *
 * The tree has two levels of meaning (WB20). A group is a tab and only sits at the top; a family
 * sits under a group or a family, never at the top. So a group is not dropped into anything, and a
 * family keeps a group above it.
 *
 * What the template names of itself moves with it: deleting a field takes out everything that names
 * it, since the book refuses a name with nothing behind it. What it names of the book stays when
 * the record goes, and reads as a broken link.
 */
import { measureNameRenames } from './measure-renames'
// A cycle with `work-item-edits.ts`, which reads this file's helpers only inside its edits.
import { withoutWorkItemReferences } from './work-item-edits'
import { assemblyColumnName, isTakeoffRowsValue, TAKEOFF_MEASURE_PREFIX } from './fields'
import type {
  TakeoffTemplate,
  TakeoffTemplateAxis,
  TakeoffTemplateColumn,
  TakeoffTemplateFamily,
  TakeoffTemplateFamilySetup,
  TakeoffTemplateRules,
  TakeoffTemplateGroup,
  TakeoffTemplateId,
  TakeoffTemplateRef,
  TakeoffTemplateSummaryBlock,
  TakeoffTemplateTable,
  TakeoffTemplateTotal,
} from './template'
import type {
  TakeoffFieldBrought,
  TakeoffFieldDefault,
  TakeoffFieldKind,
  TakeoffFieldValue,
  TakeoffTemplateField,
  TakeoffTemplateFieldChoice,
} from './fields'

export type TemplateEdit = (template: TakeoffTemplate) => TakeoffTemplate

const fold = (name: string) => name.trim().toLowerCase()

/** Whether two templates hold the same: the saved JSON, so key order counts only as it saves. */
export const sameTemplate = (a: TakeoffTemplate, b: TakeoffTemplate) =>
  a === b || JSON.stringify(a) === JSON.stringify(b)

/** `name`, trimmed; a refusal the grid shows when there is none. */
export function requiredName(value: unknown, what = 'A name'): string {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name) throw new Error(`${what} cannot be empty.`)
  return name
}

/** `base`, or `base 2` and on, whichever no name in `names` holds. */
export function freeName(base: string, names: readonly string[]): string {
  const taken = new Set(names.map(fold))
  if (!taken.has(fold(base))) return base
  for (let at = 2; ; at++) if (!taken.has(fold(`${base} ${at}`))) return `${base} ${at}`
}

const replaced = <T extends { id: string }>(
  list: readonly T[],
  id: string,
  next: (entry: T) => T,
) => list.map((entry) => (entry.id === id ? next(entry) : entry))

/** `list` with entry `id` moved `by` places; `list` itself at either end. */
export function movedInList<T extends { id: string }>(
  list: readonly T[],
  id: string,
  by: -1 | 1,
): readonly T[] {
  const at = list.findIndex((entry) => entry.id === id)
  const to = at + by
  if (at < 0 || to < 0 || to >= list.length) return list
  const next = [...list]
  next.splice(to, 0, ...next.splice(at, 1))
  return next
}

// --- The tree -------------------------------------------------------------------------------------

export interface TemplateTreeRow {
  id: TakeoffTemplateId
  kind: 'group' | 'family'
  name: string
  /** Its group or family; null for a group. */
  parentId: TakeoffTemplateId | null
  /** 0 for a group. */
  depth: number
  groupId: TakeoffTemplateId
}

/** Every group and family, in tree order. */
export function templateTreeRows(template: TakeoffTemplate): TemplateTreeRow[] {
  const rows: TemplateTreeRow[] = []
  const visit = (
    families: readonly TakeoffTemplateFamily[],
    parentId: string,
    depth: number,
    groupId: string,
  ) => {
    for (const { id, name, families: inner } of families) {
      rows.push({ id, kind: 'family', name, parentId, depth, groupId })
      visit(inner, id, depth + 1, groupId)
    }
  }
  for (const { id, name, families } of template.groups) {
    rows.push({ id, kind: 'group', name, parentId: null, depth: 0, groupId: id })
    visit(families, id, 1, id)
  }
  return rows
}

/** The family `id` with the families over it, outermost first; empty when there is none. */
export function familyChain(
  template: TakeoffTemplate,
  id: TakeoffTemplateId,
): TakeoffTemplateFamily[] {
  const search = (
    families: readonly TakeoffTemplateFamily[],
    above: readonly TakeoffTemplateFamily[],
  ): TakeoffTemplateFamily[] | null => {
    for (const entry of families) {
      const chain = [...above, entry]
      if (entry.id === id) return chain
      const found = search(entry.families, chain)
      if (found) return found
    }
    return null
  }
  for (const group of template.groups) {
    const found = search(group.families, [])
    if (found) return found
  }
  return []
}

/** `change` on the family list under `parentId`, a group or a family. */
function withFamiliesOf(
  template: TakeoffTemplate,
  parentId: TakeoffTemplateId,
  change: (families: readonly TakeoffTemplateFamily[]) => readonly TakeoffTemplateFamily[],
): TakeoffTemplate {
  const inside = (families: readonly TakeoffTemplateFamily[]): readonly TakeoffTemplateFamily[] =>
    families.map((entry) =>
      entry.id === parentId
        ? { ...entry, families: change(entry.families) }
        : { ...entry, families: inside(entry.families) },
    )
  return {
    ...template,
    groups: template.groups.map((group) =>
      group.id === parentId
        ? { ...group, families: change(group.families) }
        : { ...group, families: inside(group.families) },
    ),
  }
}

const withFamily = (
  template: TakeoffTemplate,
  id: TakeoffTemplateId,
  change: (family: TakeoffTemplateFamily) => TakeoffTemplateFamily,
) => {
  const parentId = templateTreeRows(template).find((row) => row.id === id)?.parentId
  return parentId
    ? withFamiliesOf(template, parentId, (families) => replaced(families, id, change))
    : template
}

const withGroup = (
  template: TakeoffTemplate,
  id: TakeoffTemplateId,
  change: (group: TakeoffTemplateGroup) => TakeoffTemplateGroup,
): TakeoffTemplate => ({ ...template, groups: replaced(template.groups, id, change) })

/** Where a dragged row lands: the same words as the list drag's `TreeDropTarget`. */
export interface TreeTarget {
  kind: 'before' | 'after' | 'into'
  id: TakeoffTemplateId
}

function moveGroup(
  template: TakeoffTemplate,
  rows: readonly TemplateTreeRow[],
  id: string,
  target: TreeTarget,
): TakeoffTemplate | null {
  if (target.kind === 'into') return null
  const row = rows.find((entry) => entry.id === target.id)
  if (!row) return null
  let beforeGroup: boolean
  if (row.kind === 'group') beforeGroup = target.kind === 'before'
  else {
    // The line after a group's last family is the line after the group; any other is inside it.
    const inGroup = rows.filter((entry) => entry.groupId === row.groupId)
    if (target.kind !== 'after' || inGroup[inGroup.length - 1]?.id !== row.id) return null
    beforeGroup = false
  }
  if (row.groupId === id) return null
  const moving = template.groups.find((group) => group.id === id)
  if (!moving) return null
  const others = template.groups.filter((group) => group.id !== id)
  const at = others.findIndex((group) => group.id === row.groupId) + (beforeGroup ? 0 : 1)
  const groups = [...others.slice(0, at), moving, ...others.slice(at)]
  return groups.every((group, index) => group === template.groups[index])
    ? null
    : { ...template, groups }
}

/**
 * The template with group or family `id` moved to `target`, its families with it; null where it
 * cannot go or would not move: a family into itself, a group into anything, a family to the top.
 */
export function moveTreeNode(
  template: TakeoffTemplate,
  id: TakeoffTemplateId,
  target: TreeTarget,
): TakeoffTemplate | null {
  const rows = templateTreeRows(template)
  const moving = rows.find((row) => row.id === id)
  const onto = rows.find((row) => row.id === target.id)
  if (!moving || !onto) return null
  if (moving.kind === 'group') return moveGroup(template, rows, id, target)
  if (familyChain(template, target.id).some((family) => family.id === id)) return null
  if (onto.kind === 'group' && target.kind === 'before') return null

  // Into a row, or just after a group's row: under it. Otherwise beside the row.
  const under = target.kind === 'into' || onto.kind === 'group'
  const parentId = under ? onto.id : (onto.parentId as string)
  const first = onto.kind === 'group' && target.kind === 'after'
  const family = familyChain(template, id).at(-1) as TakeoffTemplateFamily
  const place = (list: readonly TakeoffTemplateFamily[]) => {
    const others = list.filter((entry) => entry.id !== id)
    if (first) return [family, ...others]
    if (under) return [...others, family]
    const at = others.findIndex((entry) => entry.id === onto.id)
    const index = at + (target.kind === 'before' ? 0 : 1)
    return [...others.slice(0, index), family, ...others.slice(index)]
  }
  const siblings = (parent: string) =>
    template.groups.find((group) => group.id === parent)?.families ??
    familyChain(template, parent).at(-1)?.families ??
    []
  const placed = place(siblings(parentId))
  if (parentId === moving.parentId) {
    const before = siblings(parentId)
    if (placed.every((entry, index) => entry === before[index])) return null
    return withFamiliesOf(template, parentId, () => placed)
  }
  const removed = withFamiliesOf(template, moving.parentId as string, (list) =>
    list.filter((entry) => entry.id !== id),
  )
  return withFamiliesOf(removed, parentId, place)
}

/** Group or family `id` one place along its siblings. */
export const moveAmongSiblings =
  (id: TakeoffTemplateId, by: -1 | 1): TemplateEdit =>
  (template) => {
    const parentId = templateTreeRows(template).find((row) => row.id === id)?.parentId
    if (parentId === undefined) return template
    if (parentId === null) {
      const groups = movedInList(template.groups, id, by)
      return groups === template.groups ? template : { ...template, groups }
    }
    const list =
      template.groups.find((group) => group.id === parentId)?.families ??
      familyChain(template, parentId).at(-1)?.families ??
      []
    const moved = movedInList(list, id, by)
    return moved === list ? template : withFamiliesOf(template, parentId, () => moved)
  }

const emptyGroup = (id: string, name: string): TakeoffTemplateGroup => ({
  id,
  name,
  columns: { order: [], hidden: [] },
  summaryBlock: {},
  families: [],
})

export const addGroup =
  (id: TakeoffTemplateId, name?: string): TemplateEdit =>
  (template) => ({
    ...template,
    groups: [
      ...template.groups,
      emptyGroup(
        id,
        freeName(
          name?.trim() || 'New group',
          template.groups.map((group) => group.name),
        ),
      ),
    ],
  })

export const addFamily =
  (parentId: TakeoffTemplateId, id: TakeoffTemplateId, name = 'New family'): TemplateEdit =>
  (template) =>
    withFamiliesOf(template, parentId, (families) => [...families, { id, name, families: [] }])

/** What a change request names for a family added to the template (`BookChangeRequest.record`). */
export const TEMPLATE_CHANGE_RECORD = 'takeoffTemplate'

/**
 * A project's family as the book takes it (WB23, Add to the book): a change, or a change request's
 * `after` (a whole record with an id, as ED8's are). `parentId` is the group or family it goes in.
 */
export interface TemplateFamilyAddition {
  id: TakeoffTemplateId
  parentId: TakeoffTemplateId
  family: TakeoffTemplateFamily
  /**
   * takeoff-fields.md F15: the project's fields that go up with it (its own, or its edits of a
   * book's), each under the id the project's copy will be linked by; they land first
   * (`addFieldFromProject`), so the family's `fieldDefaults` name fields the book holds.
   */
  fields?: readonly TakeoffTemplateField[]
}

/**
 * The family of `addition` in its place, under a free name, with its fields; already there,
 * nothing changes.
 */
export const addFamilyFromProject =
  ({ parentId, family, fields }: TemplateFamilyAddition): TemplateEdit =>
  (start) => {
    const rows = templateTreeRows(start)
    if (rows.some((row) => row.id === family.id)) return start
    if (!rows.some((row) => row.id === parentId))
      throw new Error('That place is no longer in the template.')
    // A field's Used by may name the family and those under it: they are in the tree once it lands.
    const coming = (entry: TakeoffTemplateFamily): TakeoffTemplateId[] => [
      entry.id,
      ...entry.families.flatMap(coming),
    ]
    const template = (fields ?? []).reduce(
      (next, field) => fieldFromProject(field, coming(family))(next),
      start,
    )
    return withFamiliesOf(template, parentId, (families) => [
      ...families,
      {
        ...family,
        name: freeName(
          family.name,
          families.map((entry) => entry.name),
        ),
      },
    ])
  }

/**
 * A family's own setup as it changes (WB67): `setup` holds the fields that changed and `cleared` those
 * it no longer sets. Plain data, so it can wait in a change request (ED8) as an addition does.
 */
export interface TemplateFamilyChange {
  familyId: TakeoffTemplateId
  setup: Partial<TakeoffTemplateFamilySetup>
  cleared: readonly (keyof TakeoffTemplateFamilySetup)[]
}

const FAMILY_SETUP_FIELDS = [
  'drawnAs',
  'extra',
  'classRecord',
  'rules',
  'fieldDefaults',
  'fieldVaryingDefaults',
  'barFields',
] as const satisfies readonly (keyof TakeoffTemplateFamilySetup)[]

/** What differs between two copies of a family's setup; null: nothing. */
export function familyChangeBetween(
  before: TakeoffTemplateFamily,
  after: TakeoffTemplateFamily,
): TemplateFamilyChange | null {
  const setup: Record<string, unknown> = {}
  const cleared: (keyof TakeoffTemplateFamilySetup)[] = []
  for (const field of FAMILY_SETUP_FIELDS) {
    if (JSON.stringify(before[field]) === JSON.stringify(after[field])) continue
    if (after[field] === undefined) cleared.push(field)
    else setup[field] = after[field]
  }
  return Object.keys(setup).length || cleared.length
    ? { familyId: after.id, setup: setup as TemplateFamilyChange['setup'], cleared }
    : null
}

/** `change` on its family, whichever fields the book has moved on since. */
export const changeFamily =
  ({ familyId, setup, cleared }: TemplateFamilyChange): TemplateEdit =>
  (template) => {
    if (!templateTreeRows(template).some((row) => row.id === familyId))
      throw new Error('That family is no longer in the template.')
    return withFamily(template, familyId, (family) => {
      const next: TakeoffTemplateFamily = { ...family, ...setup }
      for (const field of cleared) delete next[field]
      return next
    })
  }

/**
 * A run of edits from a project, waiting for a book's editors (WB71, ED8): the template as it was and
 * as it became. Plain data, so it can wait in a change request. An edit is a function, so the request
 * carries what the edits came to, and one request carries a person's whole session.
 */
export interface TemplateRevision {
  before: TakeoffTemplate
  template: TakeoffTemplate
}

/** What a revision takes whole, with what a refusal calls it. */
const TEMPLATE_PARTS = [
  ['groups', 'tree'],
  ['fields', 'fields'],
  ['tables', 'tables'],
  ['summary', 'summary'],
  ['estimateView', 'default view'],
] as const

/**
 * `revision` on the template as it stands: each part it changed is taken whole, and one the book has
 * moved on since is refused, so accepting never drops an editor's own work. The Worker holds the
 * same rule (`applyTemplateChanges`).
 */
export const reviseTemplate =
  ({ before, template: after }: TemplateRevision): TemplateEdit =>
  (template) => {
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
    const next: Record<string, unknown> = { ...template }
    for (const [part, label] of TEMPLATE_PARTS) {
      if (same(before[part], after[part]) || same(template[part], after[part])) continue
      if (!same(template[part], before[part]))
        throw new Error(`The template’s ${label} changed since this was sent.`)
      if (after[part] === undefined) delete next[part]
      else next[part] = after[part]
    }
    return next as unknown as TakeoffTemplate
  }

/** What a change request on the template holds: a family added or changed, or a whole revision. */
export type TemplateChangeRequest = TemplateFamilyAddition | TemplateFamilyChange | TemplateRevision

/** The edit a change request's `after` makes when an editor accepts it. */
export const templateChangeEdit = (after: TemplateChangeRequest): TemplateEdit =>
  'template' in after
    ? reviseTemplate(after)
    : 'familyId' in after
      ? changeFamily(after)
      : addFamilyFromProject(after)

/** A project's folders as a template (WB71, Create a template from this project). */
export interface TemplateFromProject {
  groups: readonly TakeoffTemplateGroup[]
  /** takeoff-fields.md F14: the project's fields as the book's (`templateFieldOf`). */
  fields?: readonly TakeoffTemplateField[]
}

/** `made` beside what the book holds, under free names; what is there already is passed over. */
export const addFromProject =
  ({ groups, fields }: TemplateFromProject): TemplateEdit =>
  (template) => {
    const add = <T extends { id: string; name: string }>(held: readonly T[], made: readonly T[]) =>
      made.reduce<readonly T[]>(
        (list, entry) =>
          list.some(({ id }) => id === entry.id)
            ? list
            : [
                ...list,
                {
                  ...entry,
                  name: freeName(
                    entry.name,
                    list.map(({ name }) => name),
                  ),
                },
              ],
        held,
      )
    return withFields(
      { ...template, groups: add(template.groups, groups) },
      add(fieldsOf(template), fields ?? []),
    )
  }

export const renameNode =
  (id: TakeoffTemplateId, value: unknown): TemplateEdit =>
  (template) => {
    const name = requiredName(value)
    const row = templateTreeRows(template).find((entry) => entry.id === id)
    if (!row || row.name === name) return template
    return row.kind === 'group'
      ? withGroup(template, id, (group) => ({ ...group, name }))
      : withFamily(template, id, (family) => ({ ...family, name }))
  }

/** Group or family `id` gone, with the families under it. */
export const removeNode =
  (id: TakeoffTemplateId): TemplateEdit =>
  (template) => {
    const row = templateTreeRows(template).find((entry) => entry.id === id)
    if (!row) return template
    const without = !row.parentId
      ? { ...template, groups: template.groups.filter((group) => group.id !== id) }
      : withFamiliesOf(template, row.parentId, (families) =>
          families.filter((entry) => entry.id !== id),
        )
    // TK28: an empty list means every family, so a field's last family keeps its id, and the field
    // stays limited, to nothing, until a person changes the list.
    const left = new Set(templateTreeRows(without).map((entry) => entry.id))
    const trimmed = <T extends { usedBy?: readonly TakeoffTemplateId[] }>(entry: T): T => {
      const usedBy = entry.usedBy?.filter((nodeId) => left.has(nodeId))
      return usedBy?.length && usedBy.length !== entry.usedBy?.length ? { ...entry, usedBy } : entry
    }
    // takeoff-fields.md U1, U2: a field's list and a choice's follow the same rule.
    const fields = fieldsOf(without).map((field) => {
      const next = trimmed(field)
      return next.choices ? { ...next, choices: next.choices.map(trimmed) } : next
    })
    return withFields(without, fields)
  }

// --- A family's setup -----------------------------------------------------------------------------

/**
 * What family `id` reads of `field`: its own, or the nearest family over it (CF2), with where that
 * came from. `from` is null with no value; `own` also says a family over it gives one.
 */
export function inheritedField<K extends 'drawnAs' | 'classRecord'>(
  template: TakeoffTemplate,
  id: TakeoffTemplateId,
  field: K,
): {
  value: TakeoffTemplateFamily[K] | undefined
  from: TakeoffTemplateFamily | null
  own: boolean
  overrides: TakeoffTemplateFamily | null
} {
  const chain = familyChain(template, id)
  const self = chain.at(-1)
  const above = chain.slice(0, -1).reverse()
  const parent = above.find((family) => family[field] !== undefined) ?? null
  if (self?.[field] !== undefined)
    return { value: self[field], from: self, own: true, overrides: parent }
  return { value: parent?.[field], from: parent, own: false, overrides: null }
}

/** As `inheritedField`, for the setup the one editor shows (WB49). */
export function inheritedSetup<K extends 'drawnAs' | 'rules' | 'fieldDefaults'>(
  template: TakeoffTemplate,
  id: TakeoffTemplateId,
  field: K,
): {
  value: TakeoffTemplateFamily[K] | undefined
  from: TakeoffTemplateFamily | null
  own: boolean
  overrides: TakeoffTemplateFamily | null
} {
  const chain = familyChain(template, id)
  const self = chain.at(-1)
  const above = chain.slice(0, -1).reverse()
  const parent = above.find((family) => family[field] !== undefined) ?? null
  if (self?.[field] !== undefined)
    return { value: self[field], from: self, own: true, overrides: parent }
  return { value: parent?.[field], from: parent, own: false, overrides: null }
}

/** What a family's setup edit names; null clears its own, so it reads the family over it. */
export interface FamilySetupPatch {
  rules?: TakeoffTemplateRules | null
}

/** The rules of family `id`: an empty value is none (never empty). */
export const setFamilySetup =
  (id: TakeoffTemplateId, patch: FamilySetupPatch): TemplateEdit =>
  (template) =>
    withFamily(template, id, (family) => {
      const next: TakeoffTemplateFamily = { ...family }
      if (patch.rules !== undefined) {
        if (patch.rules && Object.keys(patch.rules).length) next.rules = patch.rules
        else delete next.rules
      }
      return next
    })

/** Drawn as; null clears its own. */
export const setFamilyDrawnAs =
  (id: TakeoffTemplateId, drawnAs: TakeoffTemplateFamily['drawnAs'] | null): TemplateEdit =>
  (template) =>
    withFamily(template, id, ({ drawnAs: _old, ...rest }) => ({
      ...rest,
      ...(drawnAs ? { drawnAs } : {}),
    }))

/** Whether family `id` is an Extras family (WE23): marked so, its conditions are extras. */
export const setFamilyExtra =
  (id: TakeoffTemplateId, extra: boolean): TemplateEdit =>
  (template) => {
    const family = familyChain(template, id).at(-1)
    if (!family || !!family.extra === extra) return template
    return withFamily(template, id, ({ extra: _old, ...rest }) => ({
      ...rest,
      ...(extra ? { extra: true as const } : {}),
    }))
  }

// --- The family tree, all the way down ------------------------------------------------------------

/** The families of `families`, each through `change`, all the way down. */
const mapFamilies = (
  families: readonly TakeoffTemplateFamily[],
  change: (family: TakeoffTemplateFamily) => TakeoffTemplateFamily,
): TakeoffTemplateFamily[] =>
  families.map((entry) => change({ ...entry, families: mapFamilies(entry.families, change) }))

export const mapAllFamilies = (
  template: TakeoffTemplate,
  change: (family: TakeoffTemplateFamily) => TakeoffTemplateFamily,
): TakeoffTemplate => ({
  ...template,
  groups: template.groups.map((group) => ({
    ...group,
    families: mapFamilies(group.families, change),
  })),
})

// --- Fields ---------------------------------------------------------
//
// The book's field list (`TakeoffTemplate.fields`): what replaced the category sets, the families'
// inputs and Formulas (gone with cost book 37). What the template names of a field moves with it: deleting one takes it out
// of every family's defaults, every choice's `brings`, every tab's `hiddenFields` and every Lines
// by. A choice value is held by its name (`PdfFieldValue`), so renaming a choice renames every
// constant default that held it.

export const fieldsOf = (template: TakeoffTemplate): readonly TakeoffTemplateField[] =>
  template.fields ?? []

export const withFields = (
  template: TakeoffTemplate,
  fields: readonly TakeoffTemplateField[],
): TakeoffTemplate => {
  const { fields: _old, ...rest } = template
  return fields.length ? { ...rest, fields } : rest
}

const withField = (
  template: TakeoffTemplate,
  id: TakeoffTemplateId,
  change: (field: TakeoffTemplateField) => TakeoffTemplateField,
): TakeoffTemplate =>
  fieldsOf(template).some((field) => field.id === id)
    ? withFields(template, replaced(fieldsOf(template), id, change))
    : template

/** The field names `template` holds, measures and Repeat apart (they are built in). */
const fieldNames = (template: TakeoffTemplate) => fieldsOf(template).map((field) => field.name)

/** Adds field `id` of `kind` (F14), a choice field with one choice `choiceId`; a taken name goes free. */
export const addField =
  (
    id: TakeoffTemplateId,
    name?: string,
    kind: TakeoffFieldKind = 'number',
    choiceId?: TakeoffTemplateId,
  ): TemplateEdit =>
  (template) => {
    if (fieldsOf(template).some((field) => field.id === id)) return template
    const field: TakeoffTemplateField = {
      id,
      name: freeName(name?.trim() || 'New field', fieldNames(template)),
      kind,
      ...(kind === 'choice' ? { choices: [{ id: choiceId ?? `${id}-1`, name: 'Choice 1' }] } : {}),
    }
    return withFields(template, [...fieldsOf(template), field])
  }

/**
 * What a field edit names (F15): each key present changes, `null` clears it. Choices have their own
 * edits (`addFieldChoice` and on), so a patch never drops one silently.
 */
export type TemplateFieldPatch = {
  [K in Exclude<keyof TakeoffTemplateField, 'id' | 'choices'>]?: TakeoffTemplateField[K] | null
}

/** `value` held in a choice field once choice `from` is named `to` (or gone, `to` null). */
function renamedChoiceValue(
  value: TakeoffFieldValue,
  from: string,
  to: string | null,
): TakeoffFieldValue | undefined {
  if (typeof value === 'string') return fold(value) === fold(from) ? (to ?? undefined) : value
  if (isTakeoffRowsValue(value)) return value
  if (Array.isArray(value)) {
    const list = (value as readonly string[]).flatMap((name) =>
      fold(name) === fold(from) ? (to === null ? [] : [to]) : [name],
    )
    return list.length ? list : undefined
  }
  return value
}

/** `fieldDefault` once choice `from` of its field is `to`; undefined: it goes. */
function renamedChoiceDefault(
  fieldDefault: TakeoffFieldDefault | undefined,
  from: string,
  to: string | null,
): TakeoffFieldDefault | undefined {
  if (fieldDefault?.kind !== 'constant') return fieldDefault
  const value = renamedChoiceValue(fieldDefault.value, from, to)
  return value === undefined ? undefined : { kind: 'constant', value }
}

/**
 * Every constant value of choice field `fieldId` that holds choice `from`, as `to` (null: it goes):
 * the field's own default, every family's default, and what other choices bring of it.
 */
function withChoiceRenamed(
  template: TakeoffTemplate,
  fieldId: TakeoffTemplateId,
  from: string,
  to: string | null,
): TakeoffTemplate {
  const families = mapAllFamilies(template, (family) => {
    const held = family.fieldDefaults?.[fieldId]
    if (!held) return family
    const next = renamedChoiceDefault(held, from, to)
    if (next === held) return family
    const { [fieldId]: _old, ...others } = family.fieldDefaults ?? {}
    const defaults = next ? { ...others, [fieldId]: next } : others
    const { fieldDefaults: _gone, ...rest } = family
    return Object.keys(defaults).length ? { ...rest, fieldDefaults: defaults } : rest
  })
  return withFields(
    families,
    fieldsOf(families).map((field) => {
      let next = field
      if (field.id === fieldId && field.default) {
        const value = renamedChoiceDefault(field.default, from, to)
        if (value !== field.default) {
          const { default: _old, ...rest } = field
          next = value ? { ...rest, default: value } : rest
        }
      }
      if (!next.choices?.some((choice) => choice.brings?.[fieldId] !== undefined)) return next
      return {
        ...next,
        choices: next.choices.map((choice) => {
          const brought = choice.brings?.[fieldId]
          if (brought === undefined) return choice
          // A formula names no choice by value: it keeps its text (F24).
          if (typeof brought === 'object' && !Array.isArray(brought)) return choice
          const value = renamedChoiceValue(brought as TakeoffFieldValue, from, to)
          const { [fieldId]: _old, ...others } = choice.brings ?? {}
          const brings = value === undefined ? others : { ...others, [fieldId]: value }
          const { brings: _gone, ...rest } = choice
          return Object.keys(brings).length ? { ...rest, brings } : rest
        }),
      }
    }),
  )
}

/**
 * Field `id` changed by `patch` (F15). A new name must be free (measures' and Repeat's names are
 * the PDF's to refuse). A new kind drops what no longer fits, as a property's did: its default, its
 * unit and quantity, its choices (a choice field starts with one), several, every family's default
 * and what choices bring of it.
 */
export const editField =
  (id: TakeoffTemplateId, patch: TemplateFieldPatch): TemplateEdit =>
  (template) => {
    const before = fieldsOf(template).find((field) => field.id === id)
    if (!before) return template
    if (patch.name !== undefined) {
      const name = requiredName(patch.name)
      if (fieldsOf(template).some((field) => field.id !== id && fold(field.name) === fold(name)))
        throw new Error(`A field named ${name} is in the list already.`)
    }
    const kindChanged = !!patch.kind && patch.kind !== before.kind
    // WE22, WE30: a field that is no longer a choice field leaves no work item naming it.
    let next = kindChanged
      ? withoutWorkItemReferences(clearFieldValues(template, id), id)
      : template
    next = withField(next, id, (field) => {
      const out: Record<string, unknown> = kindChanged
        ? {
            id: field.id,
            name: field.name,
            kind: patch.kind,
            ...(patch.kind === 'choice' ? { choices: [{ id: `${id}-1`, name: 'Choice 1' }] } : {}),
            ...(field.appliesTo ? { appliesTo: field.appliesTo } : {}),
            ...(field.usedBy ? { usedBy: field.usedBy } : {}),
            ...(field.required ? { required: field.required } : {}),
            ...(field.readOnly ? { readOnly: field.readOnly } : {}),
          }
        : { ...field }
      for (const [key, value] of Object.entries(patch)) {
        if (key === 'kind') continue
        if (value === null || value === undefined) {
          if (value === null) delete out[key]
        } else out[key] = key === 'name' ? String(value).trim() : value
      }
      return out as unknown as TakeoffTemplateField
    })
    if (!patch.name || patch.name.trim() === before.name) return next
    // A read of a measure by value follows its field (HF-0 item 4).
    return measureNameRenames(before, { ...before, name: patch.name.trim() }).reduce(
      (held, { from, to }) => withFormulasRenamed(held, from, to),
      withFormulasRenamed(next, before.name, patch.name.trim()),
    )
  }

/** `template` with every formula of a Rows field's variables, its defaults and what choices bring, changed. */
export function withVariableFormulas(
  template: TakeoffTemplate,
  change: (text: string, rows: TakeoffTemplateField) => string,
): TakeoffTemplate {
  const of = <T>(held: T, rows: TakeoffTemplateField): T => {
    const formula = held as { kind?: unknown; text?: unknown }
    if (formula?.kind !== 'formula' || typeof formula.text !== 'string') return held
    return { ...held, text: change(formula.text, rows) }
  }
  return withFields(
    template,
    fieldsOf(template).map((field) =>
      field.variables
        ? {
            ...field,
            variables: field.variables.map((variable) => ({
              ...variable,
              ...(variable.default ? { default: of(variable.default, field) } : {}),
              ...(variable.choices
                ? {
                    choices: variable.choices.map((choice) =>
                      choice.brings
                        ? {
                            ...choice,
                            brings: Object.fromEntries(
                              Object.entries(choice.brings).map(([each, held]) => [
                                each,
                                of(held, field),
                              ]),
                            ),
                          }
                        : choice,
                    ),
                  }
                : {}),
            })),
          }
        : field,
    ),
  )
}

/** `text` reading `[to]` where it read `[from]`; quoted text is left as written (F25). */
const renamedInFormula = (text: string, from: string, to: string) =>
  text.replace(/"[^"]*"|\[([^\]]*)\]/g, (match, name?: string) =>
    name !== undefined && fold(name) === fold(from) ? `[${to}]` : match,
  )

/** A default or what a choice brings with `from` renamed, when it is a formula. */
function renamedDefaultFormula<T>(held: T, from: string, to: string): T {
  const formula = held as { kind?: unknown; text?: unknown }
  if (formula?.kind !== 'formula' || typeof formula.text !== 'string') return held
  return { ...held, text: renamedInFormula(formula.text, from, to) }
}

/** Every formula of the book with field `from` named `to` (F25): defaults and what choices bring. */
function withFormulasRenamed(template: TakeoffTemplate, from: string, to: string): TakeoffTemplate {
  // OP22: where a variable holds the name, `[from]` is that variable, and stays.
  return withVariableFormulas(withObjectFormulasRenamed(template, from, to), (text, rows) =>
    rows.variables?.some((variable) => fold(variable.name) === fold(from))
      ? text
      : renamedInFormula(text, from, to),
  )
}

/** `withFormulasRenamed` of the formulas outside a Rows field's variables. */
function withObjectFormulasRenamed(
  template: TakeoffTemplate,
  from: string,
  to: string,
): TakeoffTemplate {
  const families = mapAllFamilies(template, (family) =>
    family.fieldDefaults
      ? {
          ...family,
          fieldDefaults: Object.fromEntries(
            Object.entries(family.fieldDefaults).map(([id, held]) => [
              id,
              renamedDefaultFormula(held, from, to),
            ]),
          ),
        }
      : family,
  )
  return withFields(
    families,
    fieldsOf(families).map((field) => ({
      ...field,
      ...(field.default ? { default: renamedDefaultFormula(field.default, from, to) } : {}),
      ...(field.choices
        ? {
            choices: field.choices.map((choice) =>
              choice.brings
                ? {
                    ...choice,
                    brings: Object.fromEntries(
                      Object.entries(choice.brings).map(([id, held]) => [
                        id,
                        renamedDefaultFormula(held, from, to),
                      ]),
                    ),
                  }
                : choice,
            ),
          }
        : {}),
    })),
  )
}

/** What choices bring of field `id`, gone. */
function withoutBrought(template: TakeoffTemplate, id: TakeoffTemplateId): TakeoffTemplate {
  return withFields(
    template,
    fieldsOf(template).map((field) =>
      field.choices?.some((choice) => choice.brings?.[id] !== undefined)
        ? {
            ...field,
            choices: field.choices.map((choice) => {
              if (choice.brings?.[id] === undefined) return choice
              const { [id]: _gone, ...brings } = choice.brings
              const { brings: _old, ...rest } = choice
              return Object.keys(brings).length ? { ...rest, brings } : rest
            }),
          }
        : field,
    ),
  )
}

/** How many choices bring a value of field `id`: what turning Read-only on removes (F23). */
export const readOnlyBroughtCount = (template: TakeoffTemplate, id: TakeoffTemplateId): number =>
  fieldsOf(template)
    .flatMap((field) => field.choices ?? [])
    .filter((choice) => choice.brings?.[id] !== undefined).length

/**
 * Field `id` Read-only or not (F23). On takes what choices bring of it in the one step, since a
 * choice's value on it would be ignored; the defaults stay, being setup. Projects' copies follow by
 * the book's update.
 */
export const setFieldReadOnly =
  (id: TakeoffTemplateId, on: boolean): TemplateEdit =>
  (template) => {
    const next = editField(id, { readOnly: on ? true : null })(template)
    return on ? withoutBrought(next, id) : next
  }

/** `family` with field `id` off its Varies defaults (VF28) and its bar list (VF42). */
function withoutVaries(family: TakeoffTemplateFamily, id: TakeoffTemplateId) {
  const { fieldVaryingDefaults: varying, barFields: bar, ...rest } = family
  const keptVarying = varying?.filter((entry) => entry !== id) ?? []
  const keptBar = bar?.filter((entry) => entry !== id) ?? []
  if (keptVarying.length === (varying?.length ?? 0) && keptBar.length === (bar?.length ?? 0))
    return family
  return {
    ...rest,
    ...(keptVarying.length ? { fieldVaryingDefaults: keptVarying } : {}),
    ...(keptBar.length ? { barFields: keptBar } : {}),
  }
}

/** Every family's default of field `id` and what choices bring of it, gone (a kind changed). */
function clearFieldValues(template: TakeoffTemplate, id: TakeoffTemplateId): TakeoffTemplate {
  const families = mapAllFamilies(template, (held) => {
    const family = withoutVaries(held, id)
    if (!family.fieldDefaults?.[id]) return family
    const { [id]: _gone, ...defaults } = family.fieldDefaults
    const { fieldDefaults: _old, ...rest } = family
    return Object.keys(defaults).length ? { ...rest, fieldDefaults: defaults } : rest
  })
  return withoutBrought(families, id)
}

/**
 * The tabs and families field `id` is used by (U1, TK28); null or none: every family. What the tree
 * no longer holds is left out, and the tree's order kept, as a set's list was.
 */
export const setFieldUsedBy =
  (id: TakeoffTemplateId, usedBy: readonly TakeoffTemplateId[] | null): TemplateEdit =>
  (template) =>
    withField(template, id, ({ usedBy: _old, ...rest }) => {
      const wanted = new Set(usedBy)
      const kept = templateTreeRows(template)
        .map((row) => row.id)
        .filter((nodeId) => wanted.has(nodeId))
      return { ...rest, ...(kept.length ? { usedBy: kept } : {}) }
    })

/** How many places name field `id`: what deleting it takes out, to say before it goes. */
export function fieldUses(template: TakeoffTemplate, id: TakeoffTemplateId): number {
  let uses = 0
  const family = (entry: TakeoffTemplateFamily) => {
    if (entry.fieldDefaults?.[id]) uses++
    if (entry.fieldVaryingDefaults?.includes(id)) uses++
    if (entry.barFields?.includes(id)) uses++
    entry.families.forEach(family)
  }
  for (const group of template.groups) {
    group.families.forEach(family)
    if (group.hiddenFields?.includes(id)) uses++
  }
  for (const field of fieldsOf(template))
    for (const choice of field.choices ?? []) if (choice.brings?.[id] !== undefined) uses++
  return uses
}

/**
 * Field `id` gone, and everything that names it: every family's default, a work item's Split lines by, every
 * choice's `brings`, every tab's `hiddenFields`.
 */
export const removeField =
  (id: TakeoffTemplateId): TemplateEdit =>
  (template) => {
    if (!fieldsOf(template).some((field) => field.id === id)) return template
    // WE22, WE30: no work item keeps naming it in Split lines by or Cost under.
    const cleared = withoutWorkItemReferences(clearFieldValues(template, id), id)
    return withFields(
      {
        ...cleared,
        groups: cleared.groups.map((group) => {
          if (!group.hiddenFields?.includes(id)) return group
          const hiddenFields = group.hiddenFields.filter((entry) => entry !== id)
          const { hiddenFields: _old, ...rest } = group
          return hiddenFields.length ? { ...rest, hiddenFields } : rest
        }),
      },
      fieldsOf(cleared).filter((field) => field.id !== id),
    )
  }

/**
 * The field columns tab `groupId` hides (F20; stream J's editor): `fieldIds` in the field list's
 * order, what the list no longer holds left out; empty: none hidden (no `hiddenFields`).
 */
export const setGroupHiddenFields =
  (groupId: TakeoffTemplateId, fieldIds: readonly TakeoffTemplateId[]): TemplateEdit =>
  (template) =>
    withGroup(template, groupId, ({ hiddenFields: _old, ...group }) => {
      const wanted = new Set(fieldIds)
      const kept = fieldsOf(template)
        .map((field) => field.id)
        .filter((id) => wanted.has(id))
      return kept.length ? { ...group, hiddenFields: kept } : group
    })

export const moveField =
  (id: TakeoffTemplateId, by: -1 | 1): TemplateEdit =>
  (template) => {
    const fields = movedInList(fieldsOf(template), id, by)
    return fields === fieldsOf(template) ? template : withFields(template, fields)
  }

const withChoice = (
  template: TakeoffTemplate,
  fieldId: TakeoffTemplateId,
  id: TakeoffTemplateId,
  change: (choice: TakeoffTemplateFieldChoice) => TakeoffTemplateFieldChoice,
) =>
  withField(template, fieldId, (field) => ({
    ...field,
    choices: replaced(field.choices ?? [], id, change),
  }))

/** Adds choice `id` to choice field `fieldId` (F16: no Used by of its own); a taken name goes free. */
export const addFieldChoice =
  (fieldId: TakeoffTemplateId, id: TakeoffTemplateId, name?: string): TemplateEdit =>
  (template) =>
    withField(template, fieldId, (field) => {
      if (field.kind !== 'choice' || field.choices?.some((choice) => choice.id === id)) return field
      const choices = field.choices ?? []
      return {
        ...field,
        choices: [
          ...choices,
          {
            id,
            name: freeName(
              name?.trim() || 'New choice',
              choices.map((choice) => choice.name),
            ),
          },
        ],
      }
    })

/** What a choice edit names; `null` clears it. A choice's name is required and unique. */
export interface TemplateFieldChoicePatch {
  name?: string
  /** `#rrggbb`. */
  color?: string | null
  /** U2: template family ids; null or none: every family that uses the field. */
  usedBy?: readonly TakeoffTemplateId[] | null
  /** F7, F24: the values or formulas it brings, by template field id; null or empty: none. */
  brings?: Readonly<Record<TakeoffTemplateId, TakeoffFieldBrought>> | null
}

/**
 * Choice `id` of field `fieldId` changed (F15). A new name renames every constant value that held
 * the old one (choice values are names): the field's default, every family's, what choices bring.
 */
export const editFieldChoice =
  (
    fieldId: TakeoffTemplateId,
    id: TakeoffTemplateId,
    patch: TemplateFieldChoicePatch,
  ): TemplateEdit =>
  (template) => {
    const field = fieldsOf(template).find((entry) => entry.id === fieldId)
    const before = field?.choices?.find((choice) => choice.id === id)
    if (!field || !before) return template
    let next = template
    if (patch.name !== undefined) {
      const name = requiredName(patch.name, 'A choice')
      if (field.choices?.some((choice) => choice.id !== id && fold(choice.name) === fold(name)))
        throw new Error(`${field.name} has a choice named ${name} already.`)
      if (name !== before.name) {
        next = withChoiceRenamed(next, fieldId, before.name, name)
        // A read of a measure by value follows its choice (HF-0 item 4).
        const after = {
          ...field,
          choices: field.choices?.map((each) => (each.id === id ? { ...each, name } : each)),
        }
        for (const { from, to } of measureNameRenames(field, after))
          next = withFormulasRenamed(next, from, to)
      }
    }
    const rows = new Set(templateTreeRows(template).map((row) => row.id))
    return withChoice(next, fieldId, id, (choice) => {
      const out: Record<string, unknown> = { ...choice }
      if (patch.name !== undefined) out.name = patch.name.trim()
      if (patch.color !== undefined) {
        const color = patch.color?.trim()
        if (color) out.color = color
        else delete out.color
      }
      if (patch.usedBy !== undefined) {
        const kept = (patch.usedBy ?? []).filter((entry) => rows.has(entry))
        if (kept.length) out.usedBy = kept
        else delete out.usedBy
      }
      if (patch.brings !== undefined) {
        const brings = Object.fromEntries(
          Object.entries(patch.brings ?? {}).filter(([, value]) => value !== undefined),
        )
        if (Object.keys(brings).length) out.brings = brings
        else delete out.brings
      }
      return out as unknown as TakeoffTemplateFieldChoice
    })
  }

/**
 * Choice `id` of field `fieldId` gone, and every constant value that held it (the field's default,
 * every family's, what choices bring). A choice field keeps at least one choice.
 */
export const removeFieldChoice =
  (fieldId: TakeoffTemplateId, id: TakeoffTemplateId): TemplateEdit =>
  (template) => {
    const field = fieldsOf(template).find((entry) => entry.id === fieldId)
    const choice = field?.choices?.find((entry) => entry.id === id)
    if (!field || !choice) return template
    if ((field.choices ?? []).length <= 1)
      throw new Error(`${field.name} needs at least one choice.`)
    // WE30: a work item's Cost under drops the choice's host (and itself with its last one).
    return withField(
      withoutWorkItemReferences(
        withChoiceRenamed(template, fieldId, choice.name, null),
        fieldId,
        id,
      ),
      fieldId,
      (entry) => ({
        ...entry,
        choices: (entry.choices ?? []).filter((held) => held.id !== id),
      }),
    )
  }

export const moveFieldChoice =
  (fieldId: TakeoffTemplateId, id: TakeoffTemplateId, by: -1 | 1): TemplateEdit =>
  (template) =>
    withField(template, fieldId, (field) => {
      const choices = movedInList(field.choices ?? [], id, by)
      return choices === field.choices ? field : { ...field, choices }
    })

/**
 * Family `id`'s default of field `fieldId` (F4, F5 level 6), a constant or a formula; null clears
 * its own, so it reads the family over it.
 */
export const setFamilyFieldDefault =
  (
    id: TakeoffTemplateId,
    fieldId: TakeoffTemplateId,
    value: TakeoffFieldDefault | null,
  ): TemplateEdit =>
  (template) =>
    withFamily(template, id, ({ fieldDefaults, ...rest }) => {
      const { [fieldId]: _old, ...others } = fieldDefaults ?? {}
      const defaults = value ? { ...others, [fieldId]: value } : others
      return { ...rest, ...(Object.keys(defaults).length ? { fieldDefaults: defaults } : {}) }
    })

/**
 * Add to the book for a field (F15): a project's field, made the book's (`templateFieldOf`). Its id
 * is the one it will be linked by, so the project's copy finds it when the template is applied again
 * (`planTakeoffTemplate` adopts a field by id). Already there by id: the book's copy takes the
 * project's edits (its name kept free of the book's others). What it names that the book does not
 * hold (a family, another field) is left out, since the book refuses a name with nothing behind it.
 */
export const addFieldFromProject = (field: TakeoffTemplateField): TemplateEdit =>
  fieldFromProject(field, [])

/** `addFieldFromProject`, with `coming`: family ids that land with it (`addFamilyFromProject`). */
const fieldFromProject =
  (field: TakeoffTemplateField, coming: readonly TakeoffTemplateId[]): TemplateEdit =>
  (template) => {
    const held = fieldsOf(template).find((entry) => entry.id === field.id)
    const others = fieldsOf(template).filter((entry) => entry.id !== field.id)
    const rows = new Set([...templateTreeRows(template).map((row) => row.id), ...coming])
    const fieldIds = new Set([...fieldsOf(template).map((entry) => entry.id), field.id])
    const usedBy = (field.usedBy ?? []).filter((id) => rows.has(id))
    const made: TakeoffTemplateField = {
      ...field,
      name: freeName(
        field.name,
        others.map((entry) => entry.name),
      ),
      ...(usedBy.length ? { usedBy } : {}),
      ...(field.choices
        ? {
            choices: field.choices.map((choice) => {
              const { usedBy: choiceUsedBy, brings, ...rest } = choice
              const kept = (choiceUsedBy ?? []).filter((id) => rows.has(id))
              const brought = Object.entries(brings ?? {}).filter(([id]) => fieldIds.has(id))
              return {
                ...rest,
                ...(kept.length ? { usedBy: kept } : {}),
                ...(brought.length ? { brings: Object.fromEntries(brought) } : {}),
              }
            }),
          }
        : {}),
    }
    if (!usedBy.length) delete (made as { usedBy?: unknown }).usedBy
    if (held && JSON.stringify(held) === JSON.stringify(made)) return template
    return withFields(
      template,
      held
        ? fieldsOf(template).map((entry) => (entry.id === field.id ? made : entry))
        : [...fieldsOf(template), made],
    )
  }

// --- Columns and the summary block ----------------------------------------------------------------

/** What a priced record of the book offers a tab: its own words, with no book type. */
export interface TemplateBookRecord {
  id: string
  kind: 'assembly' | 'item'
  /** The code, for a family's `classRecord.name`. */
  code: string
  /** Shown in the Priced by list. */
  label: string
  variables: readonly TakeoffTemplateRef[]
  /** Its members, or an item itself. */
  workItems: readonly TakeoffTemplateRef[]
  /** The measures its variables' Sources read. */
  measures: readonly string[]
  /**
   * takeoff-fields.md U1: the book fields it reads by their own id, its fields of the list: the
   * Used by check. Absent: none.
   */
  fieldsRead?: readonly TakeoffTemplateId[]
  /** An assembly's Formulas list (WB48), a column each. */
  formulas?: readonly (TakeoffTemplateRef & { formula: string; unit?: string })[]
}

/** One column's identity: a column has no id of its own. */
export function columnKey(column: TakeoffTemplateColumn): string {
  switch (column.kind) {
    case 'measure':
      return `measure:${column.measure}`
    case 'field':
      return `field:${column.field.id}`
    case 'formula':
      return `formula:${column.formula.id}`
    case 'workItem':
      return `workItem:${column.workItem.id}`
  }
}

export function columnLabel(column: TakeoffTemplateColumn): string {
  switch (column.kind) {
    case 'measure':
      return column.measure
    case 'field':
      return column.field.name
    case 'formula':
      return column.formula.name
    case 'workItem':
      return column.workItem.name
  }
}

const uniqueBy = <T>(list: readonly T[], key: (entry: T) => string) => [
  ...new Map(list.map((entry) => [key(entry), entry])).values(),
]

/** What a tab's layout goes by (`elementLayoutOf`, F20): its name, so one name is one column. */
const columnName = (column: TakeoffTemplateColumn) => columnLabel(column).trim().toLowerCase()

const sameColumn = (a: TakeoffTemplateColumn, b: TakeoffTemplateColumn) =>
  columnKey(a) === columnKey(b) || columnName(a) === columnName(b)

/** The first column of each name: the kind listed first is the one a row says it comes from. */
function oneOfEachName(list: readonly TakeoffTemplateColumn[]): TakeoffTemplateColumn[] {
  const seen = new Set<string>()
  return list.filter((column) => {
    const name = columnName(column)
    if (seen.has(name)) return false
    seen.add(name)
    return true
  })
}

/** A `measure:` field is that measure: read saved or offered, it is the one Drawing column. */
const asMeasureColumn = (column: TakeoffTemplateColumn): TakeoffTemplateColumn =>
  column.kind === 'field' && column.field.id.startsWith(TAKEOFF_MEASURE_PREFIX)
    ? { kind: 'measure', measure: column.field.name }
    : column

/** Every family of the group, all the way down. */
function familiesOfGroup(group: TakeoffTemplateGroup): TakeoffTemplateFamily[] {
  const visit = (families: readonly TakeoffTemplateFamily[]): TakeoffTemplateFamily[] =>
    families.flatMap((family) => [family, ...visit(family.families)])
  return visit(group.families)
}

/** The book records the group's families are classed by (`classRecord`, WE30), each once. */
function recordsOfGroup(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  records: readonly TemplateBookRecord[],
): TemplateBookRecord[] {
  const byId = new Map(records.map((record) => [`${record.kind}:${record.id}`, record]))
  return uniqueBy(
    familiesOfGroup(group).flatMap((family) => {
      const held = inheritedField(template, family.id, 'classRecord').value
      const record = held && byId.get(`${held.kind}:${held.id}`)
      return record ? [record] : []
    }),
    (record) => `${record.kind}:${record.id}`,
  )
}

/** The work items of the group's families, each once. */
export function groupWorkItems(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  records: readonly TemplateBookRecord[],
): TakeoffTemplateRef[] {
  return uniqueBy(
    recordsOfGroup(template, group, records).flatMap((record) => record.workItems),
    (item) => item.id,
  )
}

/**
 * What the tab's families read, which is what a column can be (WB20: it adds no value), one for
 * each name. A book field named as a measure is listed as the field, as the grid shows it (F20).
 */
export function groupColumnChoices(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  records: readonly TemplateBookRecord[],
): TakeoffTemplateColumn[] {
  const priced = recordsOfGroup(template, group, records)
  const fields = priced.flatMap((record) =>
    record.variables.flatMap((field) =>
      field.id.startsWith(TAKEOFF_MEASURE_PREFIX) ? [] : [{ kind: 'field' as const, field }],
    ),
  )
  const fieldNames = new Set(fields.map(columnName))
  return oneOfEachName([
    ...priced
      .flatMap((record) => [
        ...record.measures,
        ...record.variables.flatMap(({ id, name }) =>
          id.startsWith(TAKEOFF_MEASURE_PREFIX) ? [name] : [],
        ),
      ])
      .map((measure) => ({ kind: 'measure' as const, measure }))
      .filter((column) => !fieldNames.has(columnName(column))),
    ...fields,
    ...priced.flatMap((record) =>
      (record.formulas ?? []).map(({ id, name }) => ({
        kind: 'formula' as const,
        formula: { id, name },
      })),
    ),
    ...priced.flatMap((record) =>
      record.workItems.map((workItem) => ({ kind: 'workItem' as const, workItem })),
    ),
  ])
}

export interface TemplateColumnRow {
  id: string
  column: TakeoffTemplateColumn
  shown: boolean
  /** It reads something no family of the tab reads any more: a broken link. */
  stale: boolean
}

/** The tab's columns as it shows them: the saved order, the rest, then the hidden. */
export function groupColumnRows(
  group: TakeoffTemplateGroup,
  choices: readonly TakeoffTemplateColumn[],
): TemplateColumnRow[] {
  const hiddenList = group.columns.hidden.map(asMeasureColumn)
  const isHidden = (column: TakeoffTemplateColumn) =>
    hiddenList.some((entry) => sameColumn(entry, column))
  const listed = oneOfEachName(
    uniqueBy(
      [
        ...group.columns.order.map(asMeasureColumn).filter((column) => !isHidden(column)),
        ...choices.filter((column) => !isHidden(column)),
        // A saved entry hides a name, so its row is what the tab offers of that name, a field first.
        ...hiddenList.map((entry) => choices.find((c) => sameColumn(c, entry)) ?? entry),
        ...choices,
      ],
      columnKey,
    ),
  )
  return listed.map((column) => ({
    id: columnKey(column),
    column,
    shown: !isHidden(column),
    stale: !choices.some((entry) => sameColumn(entry, column)) && column.kind !== 'measure',
  }))
}

/** Shows or hides a column; a shown one keeps its place, or joins the end of the saved order. */
export const setColumnShown =
  (groupId: TakeoffTemplateId, column: TakeoffTemplateColumn, shown: boolean): TemplateEdit =>
  (template) => {
    return withGroup(template, groupId, (group) => {
      const held = (entry: TakeoffTemplateColumn) => sameColumn(asMeasureColumn(entry), column)
      const without = (list: readonly TakeoffTemplateColumn[]) =>
        list.filter((entry) => !held(entry))
      if (group.columns.hidden.some(held) !== shown) return group
      return {
        ...group,
        columns: shown
          ? {
              order: [...without(group.columns.order), column],
              hidden: without(group.columns.hidden),
            }
          : { order: without(group.columns.order), hidden: [...group.columns.hidden, column] },
      }
    })
  }

/** Puts a measure on the tab: the one column no book record offers. */
export const addMeasureColumn =
  (groupId: TakeoffTemplateId, measure: string): TemplateEdit =>
  (template) =>
    withGroup(template, groupId, (group) => {
      const column: TakeoffTemplateColumn = { kind: 'measure', measure }
      const held = (entry: TakeoffTemplateColumn) => sameColumn(asMeasureColumn(entry), column)
      if (group.columns.order.some(held)) return group
      return {
        ...group,
        columns: {
          order: [...group.columns.order, column],
          hidden: group.columns.hidden.filter((entry) => !held(entry)),
        },
      }
    })

/** Moves a shown column along `shown`, the tab's shown columns; they then all hold their place. */
export const moveColumn =
  (
    groupId: TakeoffTemplateId,
    shown: readonly TemplateColumnRow[],
    key: string,
    by: -1 | 1,
  ): TemplateEdit =>
  (template) => {
    const moved = movedInList(shown, key, by)
    if (moved === shown) return template
    return withGroup(template, groupId, (group) => ({
      ...group,
      columns: { ...group.columns, order: moved.map((row) => row.column) },
    }))
  }

// --- A tab's layout list -------------------------------------

export type TemplateLayoutSection = 'drawing' | 'fields' | 'results' | 'workItems'

/** The groups of a tab's layout list, in the order it shows them. */
export const TEMPLATE_LAYOUT_SECTIONS: readonly {
  id: TemplateLayoutSection
  title: string
}[] = [
  { id: 'drawing', title: 'Drawing' },
  { id: 'fields', title: 'Fields' },
  { id: 'results', title: 'Results' },
  { id: 'workItems', title: 'Work items' },
]

export interface TemplateLayoutRow extends TemplateColumnRow {
  section: TemplateLayoutSection
}

const layoutSectionOf = (column: TakeoffTemplateColumn): TemplateLayoutSection => {
  switch (column.kind) {
    case 'measure':
      return 'drawing'
    case 'formula':
      return 'results'
    case 'workItem':
      return 'workItems'
    case 'field':
      return 'fields'
  }
}

/** The book's fields reaching the tab or a family of it (U1), as the columns they are. */
function bookFieldColumns(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
): TakeoffTemplateColumn[] {
  const reach = new Set([group.id, ...familiesOfGroup(group).map((family) => family.id)])
  return fieldsOf(template)
    .filter((field) => !field.usedBy?.length || field.usedBy.some((id) => reach.has(id)))
    .map(({ id, name }) => asMeasureColumn({ kind: 'field', field: { id, name } }))
}

/**
 * What the tab's layout can list: its book fields, whatever reads them, as each is a column of the
 * tab, then what its families read (`groupColumnChoices`). One of each name, a field first (F20). An
 * assembly's row named as a field is its own column (WB48), so it is listed as the grid heads it.
 */
function groupLayoutChoices(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  records: readonly TemplateBookRecord[],
): TakeoffTemplateColumn[] {
  const fields = bookFieldColumns(template, group)
  const names = new Set(fields.map(columnName))
  return oneOfEachName([
    ...fields,
    ...groupColumnChoices(template, group, records).map((column) =>
      column.kind === 'formula' && names.has(columnName(column))
        ? ({
            kind: 'formula',
            formula: { ...column.formula, name: assemblyColumnName(column.formula.name) },
          } as const)
        : column,
    ),
  ])
}

/** The field of the book's list a column reads, by id, else by name; a work item or result: none. */
function listFieldOf(template: TakeoffTemplate, column: TakeoffTemplateColumn) {
  if (column.kind === 'workItem' || column.kind === 'formula') return undefined
  const id = column.kind === 'field' ? column.field.id : undefined
  const fields = fieldsOf(template)
  return (
    fields.find((field) => field.id === id) ??
    fields.find((field) => fold(field.name) === columnName(column))
  )
}

/**
 * A tab's layout list: each field once, in the saved order, then the rest, then the hidden. A field
 * is hidden by `columns.hidden` or by `hiddenFields`, as the workbook reads both (`groupHiddenFields`).
 */
export function groupLayoutRows(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  records: readonly TemplateBookRecord[],
): TemplateLayoutRow[] {
  const hiddenHere = new Set(group.hiddenFields ?? [])
  const rows = groupColumnRows(group, groupLayoutChoices(template, group, records)).map(
    (row): TemplateLayoutRow => {
      const field = listFieldOf(template, row.column)
      return {
        ...row,
        section: layoutSectionOf(row.column),
        shown: row.shown && !(field && hiddenHere.has(field.id)),
      }
    },
  )
  return [...rows.filter((row) => row.shown), ...rows.filter((row) => !row.shown)]
}

/** Shows or hides a row of the list; showing a field also clears it from `hiddenFields`. */
export const setLayoutRowShown =
  (
    groupId: TakeoffTemplateId,
    row: Pick<TemplateColumnRow, 'column'>,
    shown: boolean,
  ): TemplateEdit =>
  (template) => {
    const next = setColumnShown(groupId, row.column, shown)(template)
    const id = shown ? listFieldOf(template, row.column)?.id : undefined
    if (!id) return next
    return withGroup(next, groupId, (group) => {
      if (!group.hiddenFields?.includes(id)) return group
      const { hiddenFields, ...rest } = group
      const kept = (hiddenFields ?? []).filter((entry) => entry !== id)
      return kept.length ? { ...rest, hiddenFields: kept } : rest
    })
  }

/**
 * The tab's layout as a person laid it out on a project's sheet (Save as this tab's default, the
 * workbook's Columns menu): `shown`, the names the sheet draws, in its order; `hidden`, the names
 * the person took off it. A column of the tab named in neither (one the sheet leaves out as no row
 * uses it, WB16) keeps its state; the shown ones then hold the sheet's order, the rest after them as
 * they were. Names match as the workbook matches them, by name whatever the case (`elementLayoutOf`).
 */
export const setTabLayoutFromSheet =
  (
    groupId: TakeoffTemplateId,
    records: readonly TemplateBookRecord[],
    sheet: { shown: readonly string[]; hidden: readonly string[] },
  ): TemplateEdit =>
  (template) => {
    const groupOf = (of: TakeoffTemplate) => of.groups.find((entry) => entry.id === groupId)
    const before = groupOf(template)
    if (!before) return template
    const shownNames = sheet.shown.map(fold)
    const hiddenNames = new Set(sheet.hidden.map(fold))
    const nameOf = (row: TemplateLayoutRow) => fold(columnLabel(row.column))
    let next = template
    for (const row of groupLayoutRows(template, before, records)) {
      const name = nameOf(row)
      const want = shownNames.includes(name) ? true : hiddenNames.has(name) ? false : row.shown
      if (want !== row.shown) next = setLayoutRowShown(groupId, row, want)(next)
    }
    const after = groupOf(next)
    if (!after) return template
    const shown = groupLayoutRows(next, after, records).filter((row) => row.shown)
    const rank = (row: TemplateLayoutRow) => {
      const at = shownNames.indexOf(nameOf(row))
      return at < 0 ? shownNames.length : at
    }
    const ordered = shown
      .map((row, at) => ({ row, at }))
      .sort((a, b) => rank(a.row) - rank(b.row) || a.at - b.at)
      .map(({ row }) => row.column)
    const result = withGroup(next, groupId, (group) => ({
      ...group,
      columns: { ...group.columns, order: ordered },
    }))
    // A save that lays the tab out as it was changes nothing, not even an order left unsaid.
    const layoutOf = (of: TakeoffTemplate) => {
      const group = groupOf(of)
      return group
        ? groupLayoutRows(of, group, records)
            .map((row) => `${nameOf(row)}:${row.shown}`)
            .join('\n')
        : ''
    }
    return layoutOf(result) === layoutOf(template) ? template : result
  }

/**
 * Moves a shown row past the next shown row of its group, the place the list shows. All the shown
 * rows then hold their place in `columns.order`, as `moveColumn` has them.
 */
export const moveLayoutRow =
  (
    groupId: TakeoffTemplateId,
    rows: readonly TemplateLayoutRow[],
    key: string,
    by: -1 | 1,
  ): TemplateEdit =>
  (template) => {
    const shown = rows.filter((row) => row.shown)
    const at = shown.findIndex((row) => row.id === key)
    const row = shown[at]
    if (!row) return template
    let to = at + by
    while (shown[to] && shown[to]!.section !== row.section) to += by
    const other = shown[to]
    if (!other) return template
    const moved = [...shown]
    moved[at] = other
    moved[to] = row
    return withGroup(template, groupId, (group) => ({
      ...group,
      columns: {
        ...group.columns,
        order: moved.map((entry) => entry.column),
      },
    }))
  }

/**
 * A new template's and a starter's tabs with their work items hidden (CBK9): for a template being
 * made, never for one a person has laid out. What the list holds of them is replaced, so a book built
 * on a starter can run it again after renaming its members.
 */
export function withWorkItemsHidden(
  template: TakeoffTemplate,
  records: readonly TemplateBookRecord[],
): TakeoffTemplate {
  return {
    ...template,
    groups: template.groups.map((group) => ({
      ...group,
      columns: {
        order: group.columns.order,
        hidden: [
          ...group.columns.hidden.filter((column) => column.kind !== 'workItem'),
          ...groupLayoutChoices(template, group, records).filter(
            (column) => column.kind === 'workItem',
          ),
        ],
      },
    })),
  }
}

// --- Single-item families (CBK10) -----------------------------------------------------------------

/** A family classed by its own one item with none under it: one row of its tab's table. */
export const isSingleItemFamily = (family: TakeoffTemplateFamily): boolean =>
  family.classRecord?.kind === 'item' && !family.families.length

const FAMILY_ROW_KEYS: ReadonlySet<string> = new Set([
  'id',
  'name',
  'drawnAs',
  'classRecord',
  'families',
])

/**
 * Whether a family holds anything its table's row doesn't show, so its page opens by itself. Its
 * defaults of the template's work items are not more: they are its quantities, which the tab's Work
 * items list shows (WE6, WE21), and every family that is priced holds them.
 */
export function familyHoldsMore(family: TakeoffTemplateFamily, template: TakeoffTemplate): boolean {
  const workItems = new Set(
    fieldsOf(template)
      .filter((field) => field.workItem)
      .map((field) => field.id),
  )
  return Object.entries(family).some(([key, held]) => {
    const value =
      key === 'fieldDefaults' && held
        ? Object.fromEntries(Object.entries(held).filter(([id]) => !workItems.has(id)))
        : held
    return (
      !FAMILY_ROW_KEYS.has(key) &&
      value !== undefined &&
      !(Array.isArray(value) && !value.length) &&
      !(typeof value === 'object' && value !== null && !Object.keys(value).length)
    )
  })
}

/** The set across the top of the block; null: the first set the project has. */
export const setBlockSet =
  (groupId: TakeoffTemplateId, set: TakeoffTemplateRef | null): TemplateEdit =>
  (template) =>
    withGroup(template, groupId, (group) => {
      const { set: _old, ...block } = group.summaryBlock
      return { ...group, summaryBlock: { ...block, ...(set ? { set } : {}) } }
    })

/** The view an estimate opens on (WB64); null leaves it to the first view. */
export const setEstimateView =
  (viewId: string | null): TemplateEdit =>
  ({ estimateView: _old, ...template }) => ({
    ...template,
    ...(viewId ? { estimateView: viewId } : {}),
  })

/** The work items the block shows, for the rows of `all`, the tab's work items. */
export function blockShows(block: TakeoffTemplateSummaryBlock, id: string): boolean {
  return !block.workItems || block.workItems.some((item) => item.id === id)
}

/**
 * Shows or hides a work item in the block. Every one shown is saved as no list at all, so a member
 * added to an assembly later shows without anyone asking.
 */
export const setWorkItemShown =
  (
    groupId: TakeoffTemplateId,
    all: readonly TakeoffTemplateRef[],
    id: string,
    shown: boolean,
  ): TemplateEdit =>
  (template) =>
    withGroup(template, groupId, (group) => {
      const { workItems, ...block } = group.summaryBlock
      const held = workItems ?? all
      const next = shown
        ? [...held.filter((item) => item.id !== id), ...all.filter((item) => item.id === id)]
        : held.filter((item) => item.id !== id)
      const every = all.every((item) => next.some((other) => other.id === item.id))
      return {
        ...group,
        summaryBlock: { ...block, ...(every ? {} : { workItems: next }) },
      }
    })

/**
 * The block as a person set it over a project's sheet (Save as this tab's default): the set it
 * splits by, and the work items, by member id, they left out or brought back. Every work item shown
 * is still saved as no list (`setWorkItemShown`).
 */
export const setBlockFromSheet =
  (
    groupId: TakeoffTemplateId,
    records: readonly TemplateBookRecord[],
    own: {
      set?: TakeoffTemplateRef
      out?: readonly string[]
      in?: readonly string[]
    },
  ): TemplateEdit =>
  (template) => {
    let next = own.set ? setBlockSet(groupId, own.set)(template) : template
    const group = next.groups.find((entry) => entry.id === groupId)
    if (!group) return template
    const all = groupWorkItems(next, group, records)
    for (const id of own.out ?? []) next = setWorkItemShown(groupId, all, id, false)(next)
    for (const id of own.in ?? []) next = setWorkItemShown(groupId, all, id, true)(next)
    return JSON.stringify(next.groups) === JSON.stringify(template.groups) ? template : next
  }

// --- The Summary ----------------------------------------------------------------------------------

export const setUnitSystem =
  (unitSystem: 'imperial' | 'metric' | null): TemplateEdit =>
  (template) => {
    const { unitSystem: _old, ...summary } = template.summary
    return { ...template, summary: { ...(unitSystem ? { unitSystem } : {}), ...summary } }
  }

// --- Totals ----------------------------------------

const withTotals = (
  template: TakeoffTemplate,
  totals: readonly TakeoffTemplateTotal[],
): TakeoffTemplate => {
  const { totals: _old, ...summary } = template.summary
  return { ...template, summary: { ...summary, ...(totals.length ? { totals } : {}) } }
}

/** Adds `total` at the end. */
export const addTotal =
  (total: TakeoffTemplateTotal): TemplateEdit =>
  (template) =>
    withTotals(template, [...(template.summary.totals ?? []), total])

/** `id` with `change`: its name, formula, refs, unit or shown. */
export const editTotal =
  (id: TakeoffTemplateId, change: Partial<Omit<TakeoffTemplateTotal, 'id'>>): TemplateEdit =>
  (template) =>
    withTotals(
      template,
      (template.summary.totals ?? []).map((total) => {
        if (total.id !== id) return total
        const next = { ...total, ...change }
        for (const key of ['unit', 'refs'] as const)
          if (key in change && !change[key]?.length) delete next[key]
        return next
      }),
    )

/** `id` at place `toIndex` of the list. */
export const moveTotal =
  (id: TakeoffTemplateId, toIndex: number): TemplateEdit =>
  (template) => {
    const totals = template.summary.totals ?? []
    const held = totals.find((total) => total.id === id)
    if (!held) return template
    const rest = totals.filter((total) => total.id !== id)
    rest.splice(Math.max(0, Math.min(toIndex, rest.length)), 0, held)
    return withTotals(template, rest)
  }

/**
 * Removes `id`: a project's copy stays, unlinked once it takes the change (F15). A starting line
 * that read it stays, typed (WE20).
 */
export const removeTotal =
  (id: TakeoffTemplateId): TemplateEdit =>
  (template) => {
    const next = withTotals(
      template,
      (template.summary.totals ?? []).filter((total) => total.id !== id),
    )
    if (!template.startLines?.some((start) => start.readsTotal === id)) return next
    return {
      ...next,
      startLines: template.startLines.map((start) => {
        if (start.readsTotal !== id) return start
        const { readsTotal: _gone, ...typed } = start
        return typed
      }),
    }
  }

export const addTable =
  (id: TakeoffTemplateId, measure: string): TemplateEdit =>
  (template) => ({
    ...template,
    tables: [
      ...template.tables,
      {
        id,
        label: freeName(
          'New table',
          template.tables.map((table) => table.label),
        ),
        value: { kind: 'measure', measure },
        rows: { kind: 'element' },
      },
    ],
  })

export const updateTable =
  (id: TakeoffTemplateId, patch: Partial<TakeoffTemplateTable>): TemplateEdit =>
  (template) => ({
    ...template,
    tables: replaced(template.tables, id, (table) => ({ ...table, ...patch })),
  })

/** The table's axis across the top; null: a total column only. */
export const setTableColumns =
  (id: TakeoffTemplateId, columns: TakeoffTemplateAxis | null): TemplateEdit =>
  (template) => ({
    ...template,
    tables: replaced(template.tables, id, ({ columns: _old, ...table }) => ({
      ...table,
      ...(columns ? { columns } : {}),
    })),
  })

export const removeTable =
  (id: TakeoffTemplateId): TemplateEdit =>
  (template) => ({ ...template, tables: template.tables.filter((table) => table.id !== id) })

export const moveTable =
  (id: TakeoffTemplateId, by: -1 | 1): TemplateEdit =>
  (template) => {
    const tables = movedInList(template.tables, id, by)
    return tables === template.tables ? template : { ...template, tables }
  }

// --- What the screen says -------------------------------------------------------------------------

/** The first of `takeoffTemplateErrors` in plain words: its path is the record's, not the person's. */
export function templateErrorMessage(errors: readonly string[]): string {
  const error = errors[0] ?? 'The template was refused.'
  const words = error.replace(/^takeoffTemplate\S*\s+/, '')
  return words.charAt(0).toUpperCase() + words.slice(1)
}
