/**
 * An app's menu actions as command line entries: for an app whose command search lists its menu
 * actions only (the PDF app). The builder adds its items to insert (`commandEntries`,
 * `src/ui/command-entries.ts`).
 */
import type { CommandLineEntry } from './rows'
import { runCommand } from '../actions/interaction-telemetry'
import { liveActionState } from '../actions/live-disabled'
import type { ResolvedAction } from '../actions/registry'

/** What an entry reads of a resolved menu action. */
interface MenuAction {
  id: string
  label: string
  menu: string
  run: () => void
  disabled?: boolean
  disabledReason?: string
  liveDisabled?: ResolvedAction['liveDisabled']
  shortcut?: string
}

/**
 * One entry per action, with its chords (`chordsOf` of its definition) and the words of its ribbon
 * place (`placeWords`) to be found by.
 */
export function menuCommandEntries(
  actions: readonly MenuAction[],
  chords: (id: string) => readonly string[],
  placeWords: (id: string) => readonly string[] = () => [],
): CommandLineEntry[] {
  return actions.map((value) => {
    const action = liveActionState(value)
    return {
      id: `action-${action.id}`,
      kind: 'action',
      actionId: action.id,
      label: action.label,
      chords: chords(action.id),
      keywords: [action.menu, ...placeWords(action.id)],
      ...(action.liveDisabled ? { liveDisabled: action.liveDisabled } : {}),
      ...(action.shortcut ? { shortcut: action.shortcut } : {}),
      ...(action.disabled
        ? {
            disabled: true,
            ...(action.disabledReason ? { disabledReason: action.disabledReason } : {}),
          }
        : {}),
      // The box's run is the action's `command.<id>` interaction.
      run: () => {
        if (!liveActionState(value).disabled) runCommand(action.id, value.run)
      },
    }
  })
}
