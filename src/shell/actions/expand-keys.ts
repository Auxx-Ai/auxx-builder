/**
 * The four expand and collapse actions of the PDF app and the Estimator, one table so both offer
 * the same command with the same keys, linked in Preferences by `command`. Each app adds its own
 * surfaces and sharing. They act on one list, the target `src/ui/lib/expand/target.ts` resolves at
 * the press; keys only, because a menu or the command search takes the pointer and the focus off
 * the list.
 *
 * Pure.
 */
import type { ExpandCommand } from '../../ui/lib/expand/levels'
import type { KeyBinding } from './keys'

export interface ExpandActionRow {
  readonly id: string
  readonly command: ExpandCommand
  readonly label: string
  readonly bindings: readonly KeyBinding[]
  readonly help: { readonly text: string }
}

/** The brackets by `code`, as the draw order holds them, so the two share one key. */
export const EXPAND_ACTIONS: readonly ExpandActionRow[] = [
  {
    id: 'list.collapse-level',
    command: 'collapse-level',
    label: 'Collapse one level',
    bindings: [{ key: '[', code: 'BracketLeft' }],
    help: { text: 'Close the deepest open level of the list you are on' },
  },
  {
    id: 'list.expand-level',
    command: 'expand-level',
    label: 'Expand one level',
    bindings: [{ key: ']', code: 'BracketRight' }],
    help: { text: 'Open the shallowest closed level of the list you are on' },
  },
  {
    id: 'list.collapse-all',
    command: 'collapse-all',
    label: 'Fully collapse',
    bindings: [{ mod: true, key: '[', code: 'BracketLeft' }],
    help: { text: 'Close every level of the list you are on' },
  },
  {
    id: 'list.expand-all',
    command: 'expand-all',
    label: 'Fully expand',
    bindings: [{ mod: true, key: ']', code: 'BracketRight' }],
    help: { text: 'Open every level of the list you are on' },
  },
]

/** The command of an action id, if it is one of the four. */
export const expandCommandOf = (id: string): ExpandCommand | undefined =>
  EXPAND_ACTIONS.find((action) => action.id === id)?.command

export const isExpandAction = (id: string) => expandCommandOf(id) !== undefined
