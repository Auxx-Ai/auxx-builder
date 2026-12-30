import type { ReactNode } from 'react'

/** An entry of a Rows block's ⋯ menu. */
export interface RowsMenuItem {
  readonly kind?: 'item' | undefined
  /** React's key; unique in the menu. */
  readonly id: string
  readonly label: ReactNode
  readonly icon?: ReactNode
  /** The shortcut shown at the entry's end, such as `⌘C`. */
  readonly shortcut?: string | undefined
  readonly disabled?: boolean | undefined
  readonly onSelect: () => void
}

export interface RowsMenuSeparator {
  readonly kind: 'separator'
}

export type RowsMenuEntry = RowsMenuItem | RowsMenuSeparator

/** A line between the menu's groups; leading, trailing and doubled lines are dropped. */
export const ROWS_MENU_SEPARATOR: RowsMenuSeparator = { kind: 'separator' }

/**
 * The entries as the menu shows them: absent ones (`null`, `false`, `undefined`) left out, and no line
 * at either end or next to another. Empty: the block shows no ⋯.
 */
export function rowsMenuEntries(
  entries: readonly (RowsMenuEntry | null | false | undefined)[] | undefined,
): RowsMenuEntry[] {
  const shown: RowsMenuEntry[] = []
  for (const entry of entries ?? []) {
    if (!entry) continue
    if (entry.kind === 'separator' && (!shown.length || shown.at(-1)?.kind === 'separator'))
      continue
    shown.push(entry)
  }
  if (shown.at(-1)?.kind === 'separator') shown.pop()
  return shown
}
