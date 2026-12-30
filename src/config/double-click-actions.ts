/**
 * Double-click actions: the rows of Settings › Selection & mouse › Double-click, each a category of
 * items with its choices in menu order and its default. Data only, so the shell's preferences
 * registry and the editor's dispatcher read the same rows (the shell may not import the apps).
 */

/** What a double-click can do. `ask` is a row's value only, never a chooser's choice. */
export type DoubleClickAction =
  | 'ask'
  | 'edit-sketch'
  | 'edit-shape'
  | 'edit-profile'
  | 'edit'
  | 'edit-group'
  | 'edit-family'
  | 'edit-type'
  | 'open-view'
  | 'nothing'

/** The categories of DCA2. */
export type DoubleClickRowId =
  | 'sketch'
  | 'wall'
  | 'object'
  | 'group'
  | 'detailComponent'
  | 'sheetView'

export interface DoubleClickRow {
  id: DoubleClickRowId
  /** The row's label in Settings and the chooser's "Remember for {plural}". */
  label: string
  /** The kinds the row covers, as Settings describes them. */
  description: string
  /** The choices in menu order, Do nothing last; `ask` is offered before them in Settings. */
  choices: readonly Exclude<DoubleClickAction, 'ask'>[]
  default: DoubleClickAction
}

/** The rows in Settings order (DCA2's table). */
export const DOUBLE_CLICK_ROWS: readonly DoubleClickRow[] = [
  {
    id: 'sketch',
    label: 'Sketch-based items',
    description: 'Floors, roofs, filled regions, cut openings, toposolids and pads.',
    choices: ['edit-sketch', 'edit-shape', 'edit-type', 'nothing'],
    default: 'ask',
  },
  {
    id: 'wall',
    label: 'Walls',
    description: 'Edit profile opens in an elevation, a section or Isometric.',
    choices: ['edit-profile', 'edit-type', 'nothing'],
    default: 'ask',
  },
  {
    id: 'object',
    label: '3D objects and lifts',
    description: 'Edit opens the item’s edit mode.',
    choices: ['edit', 'edit-family', 'edit-type', 'nothing'],
    default: 'edit',
  },
  {
    id: 'group',
    label: 'Groups',
    description: 'A double-click on any member of a group.',
    choices: ['edit-group', 'nothing'],
    default: 'edit-group',
  },
  {
    id: 'detailComponent',
    label: 'Detail components',
    description: 'Placed 2D families.',
    choices: ['edit-family', 'edit-type', 'nothing'],
    default: 'ask',
  },
  {
    id: 'sheetView',
    label: 'Views on sheets',
    description: 'A selected viewport or schedule on a sheet.',
    choices: ['open-view', 'nothing'],
    default: 'open-view',
  },
]

/** The words of each action in Settings and the chooser. */
export const DOUBLE_CLICK_ACTION_LABELS: Readonly<Record<DoubleClickAction, string>> = {
  ask: 'Ask',
  'edit-sketch': 'Edit sketch',
  'edit-shape': 'Edit shape',
  'edit-profile': 'Edit profile',
  edit: 'Edit',
  'edit-group': 'Edit group',
  'edit-family': 'Edit family',
  'edit-type': 'Edit type',
  'open-view': 'Open view',
  nothing: 'Do nothing',
}

export function doubleClickRow(id: DoubleClickRowId): DoubleClickRow {
  const row = DOUBLE_CLICK_ROWS.find((candidate) => candidate.id === id)
  if (!row) throw new Error(`Unknown double-click row ${id}`)
  return row
}

/** A row's preference id (`doubleClick.sketch`). */
export const doubleClickPreferenceId = <R extends DoubleClickRowId>(row: R) =>
  `doubleClick.${row}` as const

/** The values a row's preference accepts: Ask, then its choices. */
export const doubleClickValues = (row: DoubleClickRow): readonly DoubleClickAction[] => [
  'ask',
  ...row.choices,
]
