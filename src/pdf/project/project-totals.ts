/**
 * A project's own takeoff totals: add, edit and remove, each refused as typed by the formula's
 * rules (`totalFormulaCheck`), so what the Totals tab and the agent's tools write agrees. Linked
 * copies live here too: an edit of one is the project's own, and stays until a book's change of
 * that aspect is taken (`template-changes.ts`). Pure, as `takeoff-setup.ts`.
 */
import { type ProjectDocument, reviseProjectDocument } from '../../persistence/project-document'
import {
  foldTotalName,
  type ProjectTakeoffTotal,
  type TakeoffTotalEdit,
  withTotalEdit,
} from '../../project-records/takeoff-totals'
import {
  bindTotalRefs,
  type TotalContextField,
  totalFormulaCheck,
  type TotalFormulaContext,
  totalNameRefusal,
  totalsReading,
} from '../../project-records/total-formula'
import { projectTakeoffOf } from './takeoff-setup'

/** A field of a project's or a sheet's list, as a formula reads it. */
const contextField = (field: {
  id: string
  name: string
  kind: string
  quantity?: string
  choices?: readonly { id?: string; name: string; templateId?: string }[]
  default?: unknown
  variables?: readonly {
    id: string
    name: string
    kind: string
    total?: true
    quantity?: string
    default?: unknown
    choices?: readonly { name: string }[]
  }[]
}): TotalContextField => {
  const held = field.default as { kind?: string; text?: string } | undefined
  return {
    id: field.id,
    name: field.name,
    kind: field.kind,
    ...(field.quantity ? { quantity: field.quantity } : {}),
    ...(field.choices ? { choices: field.choices } : {}),
    ...(held?.kind === 'formula' && held.text ? { formula: held.text } : {}),
    ...(field.variables
      ? {
          variables: field.variables.map((variable) => {
            const given = variable.default as { kind?: string; text?: string } | undefined
            return {
              id: variable.id,
              name: variable.name,
              kind: variable.kind,
              ...(variable.total ? { total: true as const } : {}),
              ...(variable.quantity ? { quantity: variable.quantity } : {}),
              ...(given?.kind === 'formula' && given.text ? { formula: given.text } : {}),
              ...(variable.choices ? { choices: variable.choices } : {}),
            }
          }),
        }
      : {}),
  }
}

/**
 * What the sheet in front lists beyond the project's own setup: a member PDF holds its own fields
 * and families, which a total reads there (`totalContextOfProject`, each scope's lists), so the
 * Totals tab offers and takes them too.
 */
export interface TotalScopeLists {
  fields?: readonly Parameters<typeof contextField>[0][]
  folders?: readonly { id: string; name: string; parentId?: string | null }[]
}

/**
 * What a project's formulas may name: its own setup, and `lists`, the sheet in front's. By itself, a
 * member PDF's own items aren't the project's.
 */
export function projectTotalContext(
  project: ProjectDocument,
  lists?: TotalScopeLists,
): TotalFormulaContext {
  const setup = projectTakeoffOf(project)
  const folders = [...(setup.conditions?.folders ?? [])] as {
    id: string
    name: string
    parentId?: string | null
  }[]
  for (const folder of lists?.folders ?? [])
    if (!folders.some((entry) => entry.id === folder.id)) folders.push(folder)
  const fields = (setup.fields ?? []).map(contextField)
  for (const field of lists?.fields ?? [])
    if (!fields.some((entry) => foldTotalName(entry.name) === foldTotalName(field.name)))
      fields.push(contextField(field))
  return {
    totals: setup.totals ?? [],
    fields,
    families: folders.map(({ id, name }) => ({ id, name })),
    tabs: folders.filter((folder) => !folder.parentId).map(({ id, name }) => ({ id, name })),
  }
}

const withTotals = (project: ProjectDocument, totals: readonly ProjectTakeoffTotal[]) =>
  reviseProjectDocument(project, (draft) => {
    if (totals.length) draft.takeoff = { ...draft.takeoff, totals: [...totals] }
    else if (draft.takeoff) {
      delete draft.takeoff.totals
      if (!Object.keys(draft.takeoff).length) delete draft.takeoff
    }
  })

/** `project` with a new total, or why not. `shown` defaults on (PO19). */
export function addProjectTotal(
  project: ProjectDocument,
  input: { id: string; name: string; formula: string; unit?: string; shown?: boolean },
  lists?: TotalScopeLists,
): ProjectDocument | string {
  const context = projectTotalContext(project, lists)
  const refusal = totalNameRefusal(context, input.name, input.id)
  if (refusal) return refusal
  const check = totalFormulaCheck(input.formula, context, input.id)
  if (!check.ok) return check.error
  const refs = bindTotalRefs(input.formula, context, input.id)
  const made: ProjectTakeoffTotal = {
    id: input.id,
    name: input.name.trim(),
    formula: input.formula,
    ...(input.unit ? { unit: input.unit } : {}),
    shown: input.shown ?? true,
    ...(refs.length ? { refs } : {}),
  }
  return withTotals(project, [...(projectTakeoffOf(project).totals ?? []), made])
}

/** `project` with total `id` changed, or why not. A new formula's badges are bound here. */
export function editProjectTotal(
  project: ProjectDocument,
  id: string,
  edit: TakeoffTotalEdit,
  lists?: TotalScopeLists,
): ProjectDocument | string {
  const totals = projectTakeoffOf(project).totals ?? []
  const held = totals.find((total) => total.id === id)
  if (!held) return `There is no total "${id}" in this project.`
  const context = projectTotalContext(project, lists)
  const refusal = totalNameRefusal(context, edit.name, id)
  if (refusal) return refusal
  let change = edit
  if (edit.formula !== undefined) {
    const check = totalFormulaCheck(edit.formula, context, id)
    if (!check.ok) return check.error
    change = { ...edit, refs: bindTotalRefs(edit.formula, context, id) }
  }
  return withTotals(
    project,
    totals.map((total) => (total.id === id ? withTotalEdit(total, change) : total)),
  )
}

/** `project` without total `id`, or why not: another total reading it would lose its value. */
export function removeProjectTotal(project: ProjectDocument, id: string): ProjectDocument | string {
  const totals = projectTakeoffOf(project).totals ?? []
  const held = totals.find((total) => total.id === id)
  if (!held) return `There is no total "${id}" in this project.`
  const readers = totalsReading(totals, id)
  if (readers.length) return `${readers[0].name} reads ${held.name}: change it first.`
  return withTotals(
    project,
    totals.filter((total) => total.id !== id),
  )
}

/** `project` with total `id` at place `toIndex` of the list, or why not. */
export function moveProjectTotal(
  project: ProjectDocument,
  id: string,
  toIndex: number,
): ProjectDocument | string {
  const totals = projectTakeoffOf(project).totals ?? []
  const held = totals.find((total) => total.id === id)
  if (!held) return `There is no total "${id}" in this project.`
  const rest = totals.filter((total) => total.id !== id)
  rest.splice(Math.max(0, Math.min(toIndex, rest.length)), 0, held)
  return withTotals(project, rest)
}
