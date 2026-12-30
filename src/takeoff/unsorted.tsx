/**
 * Moving out of Unsorted: one line per condition with a Family dropdown, for imports above all, its
 * rows behind an arrow, and for several chosen a bar floating over the grid, so choosing moves
 * nothing. One Move is one undo step per history, and the workbook's Undo walks it. A family takes
 * a condition onto its tab, even an empty one (there is no "not priced yet"). A Default stays out
 * of families.
 */
import { useEffect, useState } from 'react'
import { RowSelectionBar } from '../ui/components/row-selection-bar'
import { SearchMenuSelectTrigger } from '../ui/components/search-menu'
import { FamilyPicker } from '../ui/family-picker'
import type { TakeoffUndoTarget } from './contract/write-port'
import { familyPickerFamilies } from './family-label'
import type { TakeoffFamilyChoice } from './reader'
import type { TakeoffScope } from './contract/row'
import type { TakeoffWorkbookPorts } from './workbook-ports'
import { requestWorkbookCondition } from './workbook-selection'

const MOVE_LABEL = 'Move out of Unsorted'

/** How a dropdown reads a family: its label (WB75). */
export const familyChoiceText = ({ name }: TakeoffFamilyChoice) => name

/** What a move says, in a line. */
export function movedText(
  moved: readonly { keeps: readonly string[] }[],
  refused: readonly { message: string }[],
  family: string,
): string {
  const parts = moved.length
    ? [`Moved ${moved.length === 1 ? '1 condition' : `${moved.length} conditions`} to ${family}.`]
    : []
  if (refused.length)
    parts.push(
      `${refused.length === 1 ? 'One was' : `${refused.length} were`} refused: ${refused[0]!.message}`,
    )
  return parts.join(' ')
}

/** What the dropdown offers beyond the families: each picks a way forward, never a dead end. */
export const NEW_FAMILY_CHOICE = { id: 'new', name: 'New family…' } as const
export const APPLY_TEMPLATE_CHOICE = { id: 'template', name: 'Apply a template…' } as const

/** A row of the dropdown: `name` as the list reads, `family` as a sentence does. */
export interface FamilyMenuEntry {
  id: string
  name: string
  family?: TakeoffFamilyChoice
}

/** The project's families, then what makes one. With no family yet, a template too (decision 7). */
export const familyMenu = (families: readonly TakeoffFamilyChoice[]): FamilyMenuEntry[] => [
  ...families.map((family) => ({ id: family.id, name: familyChoiceText(family), family })),
  NEW_FAMILY_CHOICE,
  ...(families.length ? [] : [APPLY_TEMPLATE_CHOICE]),
]

/** The project's families, asked again when the conditions move or the reader says so. */
export function useFamilyChoices(
  ports: TakeoffWorkbookPorts | null,
  projectId: string,
  revision: string | undefined,
): readonly TakeoffFamilyChoice[] {
  const [families, setFamilies] = useState<readonly TakeoffFamilyChoice[]>([])
  useEffect(() => {
    if (!ports) return
    let current = true
    const ask = () =>
      void ports.reader.familyChoices(projectId).then((answer) => {
        if (current && !('refusal' in answer)) setFamilies(answer)
      })
    const stop = ports.reader.subscribe(projectId, ask)
    ask()
    return () => {
      current = false
      stop()
    }
  }, [ports, projectId, revision])
  return families
}

/** One condition to move. */
export interface UnsortedCondition {
  scope: TakeoffScope
  conditionId: string
}

/**
 * Runs a pick of the dropdown for `conditions`: a family moves them, New family and Apply a template
 * go to the app's own dialogs.
 */
export async function moveConditions(
  ports: TakeoffWorkbookPorts,
  projectId: string,
  conditions: readonly UnsortedCondition[],
  choice: FamilyMenuEntry,
  onDone: (undo: readonly TakeoffUndoTarget[], text: string) => void,
): Promise<void> {
  if (!conditions.length) return
  if (choice.id === NEW_FAMILY_CHOICE.id) {
    requestWorkbookCondition({
      kind: 'new-family',
      projectId,
      conditions: conditions.map(({ scope, conditionId }) => ({
        scopeId: scope.id,
        conditionId,
      })),
      onDone,
    })
    return
  }
  if (choice.id === APPLY_TEMPLATE_CHOICE.id) {
    requestWorkbookCondition({ kind: 'apply-template', projectId })
    return
  }
  const outcome = await ports.writes.moveToFamily({
    projectId,
    familyId: choice.id,
    label: MOVE_LABEL,
    conditions: conditions.map(({ scope, conditionId }) => ({ scope, conditionId })),
  })
  if ('code' in outcome) return onDone([], outcome.message)
  onDone(
    outcome.undo,
    movedText(outcome.moved, outcome.refused, choice.family?.name ?? choice.name),
  )
}

/** Several conditions chosen: the bar floating over the grid. Its parent is `relative`. */
export function UnsortedMoveBar({
  count,
  families,
  onPick,
  onClear,
}: {
  count: number
  families: readonly TakeoffFamilyChoice[]
  onPick(choice: FamilyMenuEntry): void
  onClear(): void
}) {
  const menu = familyMenu(families)
  return (
    <RowSelectionBar label="Selected conditions" count={count} onClear={onClear}>
      <FamilyPicker
        aria-label="Family"
        families={familyPickerFamilies(families)}
        value=""
        onValueChange={(id) => {
          const choice = menu.find((entry) => entry.id === id)
          if (choice) onPick(choice)
        }}
        actions={menu
          .filter((entry) => !entry.family)
          .map((entry) => ({ label: entry.name, onSelect: () => onPick(entry) }))}
        trigger={
          <SearchMenuSelectTrigger
            label="Family"
            value="Move to…"
            className="w-44"
            data-testid="takeoff-unsorted-move"
          />
        }
      />
    </RowSelectionBar>
  )
}
