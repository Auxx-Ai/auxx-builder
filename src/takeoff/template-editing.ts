/**
 * What the Takeoff template screen has picked, and the edits that act on it (the amber Edit
 * template tab). The workspace owns this, so the ribbon and the panel read one pick and run one set
 * of commands: the panel (`template-editor.tsx`) draws it and the ribbon's buttons call it. The
 * rules are plain functions; `useTemplateEditing` only holds the pick. Each command commits once:
 * one edit, one undo step.
 */
import { useMemo, useState } from 'react'
import { toast } from '../ui/components/sonner'
import type { ConfirmResult } from '../ui/hooks/use-confirm'
import type {
  TakeoffTemplate,
  TakeoffTemplateGroup,
  TakeoffTemplateTable,
} from './contract/template'
import {
  addFamily,
  addGroup,
  addTable,
  fieldUses,
  moveAmongSiblings,
  removeField,
  removeNode,
  removeTable,
  readOnlyBroughtCount,
  sameTemplate,
  setEstimateView,
  setFieldReadOnly,
  setUnitSystem,
  type TemplateEdit,
  type TemplateTreeRow,
  templateTreeRows,
} from './contract/template-edits'
import type { ExpandNode } from '../ui/lib/expand/levels'

/** The family tree as the expand keys read it: all of it, so ⌘] reaches rows in closed folders. */
export function templateTreeExpandNodes(
  rows: readonly TemplateTreeRow[],
  isOpen: (id: string) => boolean,
): ExpandNode[] {
  const parents = new Set(rows.flatMap((row) => (row.parentId ? [row.parentId] : [])))
  return rows.map((row) => ({
    id: row.id,
    parentId: row.parentId,
    hasChildren: parents.has(row.id),
    open: isOpen(row.id),
  }))
}

export const SUMMARY = 'summary'
export const CATEGORIES = 'categories'

/** What the person picked, by id, so an undo or a delete cannot leave a stale record behind. */
export interface TemplateSelection {
  /** The pane: `SUMMARY`, `CATEGORIES` or a group's id. */
  at: string
  /** The tree's selected group or family. */
  nodeId: string | null
  /** The table picked in Saved tables. */
  tableId: string | null
}

export const NOTHING_PICKED: TemplateSelection = Object.freeze({
  at: SUMMARY,
  nodeId: null,
  tableId: null,
})

/** The sidebar's Summary or Fields: the one highlighted row there, so the tree lets go. */
export const showPane = (selection: TemplateSelection, pane: string): TemplateSelection =>
  selection.at === pane && !selection.nodeId ? selection : { ...selection, at: pane, nodeId: null }

/** A tree row picked: it is selected and its group's pane opens. */
export const pickNode = (
  selection: TemplateSelection,
  row: Pick<TemplateTreeRow, 'id' | 'groupId'>,
): TemplateSelection =>
  selection.nodeId === row.id && selection.at === row.groupId
    ? selection
    : { ...selection, at: row.groupId, nodeId: row.id }

/** The selection read against the template now: what no longer exists is not picked. */
export interface TemplatePicked {
  rows: readonly TemplateTreeRow[]
  group: TakeoffTemplateGroup | null
  /** The pane shown: the group's id, `CATEGORIES` or `SUMMARY`. */
  shown: string
  node: TemplateTreeRow | null
  table: TakeoffTemplateTable | null
}

export function pickedIn(template: TakeoffTemplate, selection: TemplateSelection): TemplatePicked {
  const rows = templateTreeRows(template)
  const node = rows.find((row) => row.id === selection.nodeId) ?? null
  // A selected family dragged into another group takes the pane with it.
  const at = node?.groupId ?? selection.at
  const group = template.groups.find((entry) => entry.id === at) ?? null
  return {
    rows,
    group,
    shown: group ? group.id : at === CATEGORIES ? CATEGORIES : SUMMARY,
    node,
    table: template.tables.find((entry) => entry.id === selection.tableId) ?? null,
  }
}

/** What the amber tab's buttons need to know (`EstimatorActionState.templateEditing`). */
export interface TemplateRibbonState {
  node: TemplateTreeRow['kind'] | null
  canMoveUp: boolean
  canMoveDown: boolean
  summaryShown: boolean
  table: boolean
}

export function templateRibbonState(
  template: TakeoffTemplate,
  picked: TemplatePicked,
): TemplateRibbonState {
  const moves = (by: -1 | 1) =>
    !!picked.node && !sameTemplate(moveAmongSiblings(picked.node.id, by)(template), template)
  return {
    node: picked.node?.kind ?? null,
    canMoveUp: moves(-1),
    canMoveDown: moves(1),
    summaryShown: picked.shown === SUMMARY,
    table: !!picked.table,
  }
}

/** Shows a refusal; gives it back, so a caller can stop. */
export function report(error: string | null): string | null {
  if (error) toast.error(error)
  return error
}

/** The confirm of `useConfirm`, as the workspace holds it. */
type Confirm = (options: {
  title: string
  description: string
  confirmText: string
  destructive: boolean
}) => Promise<ConfirmResult>

export interface TemplateCommandContext {
  template: TakeoffTemplate
  picked: TemplatePicked
  /** Runs an edit as one step of the book's history; why it was refused, or null. */
  commit(edit: TemplateEdit, label: string): string | null
  confirm: Confirm
  select(change: (selection: TemplateSelection) => TemplateSelection): void
  newId?: () => string
}

/** The picked row by default; the ⋯ menu and the section buttons name theirs. */
export function templateCommands({
  template,
  picked,
  commit,
  confirm,
  select,
  newId = () => crypto.randomUUID(),
}: TemplateCommandContext) {
  const confirmed = async (title: string, description: string) =>
    (await confirm({ title, description, confirmText: 'Delete', destructive: true })) === true
  return {
    newGroup() {
      const id = newId()
      if (!report(commit(addGroup(id), 'New group')))
        select((selection) => pickNode(selection, { id, groupId: id }))
    },
    newFamily(parentId = picked.node?.id) {
      const parent = picked.rows.find((row) => row.id === parentId)
      if (!parent) return
      const id = newId()
      if (!report(commit(addFamily(parent.id, id), 'New family')))
        select((selection) => pickNode(selection, { id, groupId: parent.groupId }))
    },
    moveNode(by: -1 | 1, id = picked.node?.id) {
      if (id) report(commit(moveAmongSiblings(id, by), 'Move in family tree'))
    },
    async deleteNode(row: TemplateTreeRow | null = picked.node) {
      if (!row) return
      const group = row.kind === 'group'
      if (
        await confirmed(
          `Delete ${row.name}?`,
          `${group ? 'The group' : 'The family'} and the families under it go from this template. Undo brings them back.`,
        )
      )
        report(commit(removeNode(row.id), group ? 'Delete group' : 'Delete family'))
    },
    /** Deletes a field of the book's list (F15), saying first what names it. */
    async deleteField(field: { id: string; name: string } | null) {
      if (!field) return
      const uses = fieldUses(template, field.id)
      if (
        await confirmed(
          `Delete ${field.name}?`,
          uses > 0
            ? `${uses} ${uses === 1 ? 'place names' : 'places name'} this field: defaults, Lines by, hidden columns or what a choice brings. They lose it. Undo brings it back.`
            : 'The field goes from this template. Undo brings it back.',
        )
      )
        report(commit(removeField(field.id), 'Delete field'))
    },
    /** F23: a book field Read-only or not, saying first what choices lose by it. */
    async fieldReadOnly(field: { id: string; name: string } | null, on: boolean) {
      if (!field) return
      const brought = on ? readOnlyBroughtCount(template, field.id) : 0
      if (brought > 0) {
        const answer = await confirm({
          title: `Make ${field.name} read-only?`,
          description: `${brought} ${brought === 1 ? 'choice brings' : 'choices bring'} a value of it. ${brought === 1 ? 'It loses' : 'They lose'} that value. Undo brings it back.`,
          confirmText: 'Make read-only',
          destructive: true,
        })
        if (answer !== true) return
      }
      report(commit(setFieldReadOnly(field.id, on), on ? 'Make read-only' : 'Allow values'))
    },
    newTable() {
      const id = newId()
      if (!report(commit(addTable(id, 'Area'), 'New table')))
        select((selection) => ({ ...showPane(selection, SUMMARY), tableId: id }))
    },
    deleteTable(id = picked.table?.id) {
      if (id) report(commit(removeTable(id), 'Delete table'))
    },
    setEstimateView(viewId: string | null) {
      report(commit(setEstimateView(viewId), 'Edit default estimate view'))
    },
    setUnitSystem(system: 'imperial' | 'metric') {
      report(commit(setUnitSystem(system), 'Edit units'))
    },
  }
}

export type TemplateCommands = ReturnType<typeof templateCommands>

/** The pick of the book's template, with the commands that act on it. */
export function useTemplateEditing({
  template,
  commit,
  confirm,
}: Pick<TemplateCommandContext, 'template' | 'commit' | 'confirm'>) {
  const [selection, select] = useState(NOTHING_PICKED)
  const picked = useMemo(() => pickedIn(template, selection), [template, selection])
  const ribbon = useMemo(() => templateRibbonState(template, picked), [template, picked])
  return {
    picked,
    ribbon,
    commands: templateCommands({ template, picked, commit, confirm, select }),
    showPane: (pane: string) => select((current) => showPane(current, pane)),
    selectNode(id: string) {
      const row = picked.rows.find((entry) => entry.id === id)
      if (row) select((current) => pickNode(current, row))
    },
    selectTable: (tableId: string | null) => select((current) => ({ ...current, tableId })),
  }
}

export type TemplateEditing = ReturnType<typeof useTemplateEditing>
