/**
 * How the PDF app names and shows the four draw order commands: one row per command for the
 * actions, the right-click menu, the selection bar's dropdown, the Inspector's Arrange row and the
 * top toolbar's split button.
 */
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  type LucideIcon,
} from 'lucide-react'
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import type { PdfAlignCommand, PdfAlignEdge, PdfAlignReasons } from '../commands/align'
import type { PdfArrangeCommand } from '../commands/arrange'
import { effectiveBindings, formatBinding, type KeyPress } from '../../shell/actions/keys'

export interface PdfArrangeRow {
  command: PdfArrangeCommand
  /** The PDF action id. */
  id: string
  label: string
  /** The Inspector's Arrange row's icon (its body keeps Lucide). */
  icon: LucideIcon
  /** The action's colour icon id (CI9): menus, ribbon and selection bar. */
  iconId: ColourIconId
  /**
   * Its key (`ActionDefinition.bindings`): ⌘/Ctrl and a bracket, matched by `KeyboardEvent.code` so
   * Shift does not change it; printed by `formatBinding`.
   */
  binding: KeyPress
}

/**
 * A row's shortcut as shown: the first key of its action in effect (the user's keymap), printed;
 * undefined when the person removed every key.
 */
export function arrangeRowShortcut(row: Pick<PdfArrangeRow, 'id' | 'binding'>): string | undefined {
  const [first] = effectiveBindings('pdf', { id: row.id, bindings: [row.binding] })
  return first ? formatBinding(first) : undefined
}

/** The commands in the menus' order: front, forward, backward, back. */
export const PDF_ARRANGE_ROWS: readonly PdfArrangeRow[] = [
  {
    command: 'front',
    id: 'pdf.bringToFront',
    label: 'Bring to Front',
    icon: ArrowUpToLine,
    iconId: 'move-up',
    binding: { mod: true, shift: true, key: ']', code: 'BracketRight' },
  },
  {
    command: 'forward',
    id: 'pdf.bringForward',
    label: 'Bring Forward',
    icon: ArrowUp,
    iconId: 'move-up',
    binding: { mod: true, key: ']', code: 'BracketRight' },
  },
  {
    command: 'backward',
    id: 'pdf.sendBackward',
    label: 'Send Backward',
    icon: ArrowDown,
    iconId: 'move-down',
    binding: { mod: true, key: '[', code: 'BracketLeft' },
  },
  {
    command: 'back',
    id: 'pdf.sendToBack',
    label: 'Send to Back',
    icon: ArrowDownToLine,
    iconId: 'move-down',
    binding: { mod: true, shift: true, key: '[', code: 'BracketLeft' },
  },
]

/** The row of an action id, if it is one of the four. */
export const pdfArrangeRowOf = (id: string): PdfArrangeRow | undefined =>
  PDF_ARRANGE_ROWS.find((row) => row.id === id)

/**
 * Align and Distribute (agent-control-v2.md decision 5): the rows after the draw order commands in
 * Edit › Arrange, the right-click menu, the selection bar's Arrange dropdown and the toolbar's
 * Arrange split button. No shortcut.
 */
export interface PdfAlignRow {
  command: PdfAlignCommand
  /** The PDF action id. */
  id: string
  label: string
  /** The Inspector's Align row's icon (its body keeps Lucide, CI16). */
  icon: LucideIcon
  /** The action's colour icon id (CI9). */
  iconId: ColourIconId
  /** A separator above it (the first Align row, the first Distribute row). */
  separator?: boolean
}

const alignRow = (edge: PdfAlignEdge, id: string, label: string, icon: LucideIcon) => ({
  command: { kind: 'align' as const, edge },
  id,
  label,
  icon,
  iconId: 'align' as const,
})

export const PDF_ALIGN_ROWS: readonly PdfAlignRow[] = [
  { ...alignRow('left', 'pdf.alignLeft', 'Align Left', AlignStartVertical), separator: true },
  alignRow('center', 'pdf.alignCenter', 'Align Center', AlignCenterVertical),
  alignRow('right', 'pdf.alignRight', 'Align Right', AlignEndVertical),
  alignRow('top', 'pdf.alignTop', 'Align Top', AlignStartHorizontal),
  alignRow('middle', 'pdf.alignMiddle', 'Align Middle', AlignCenterHorizontal),
  alignRow('bottom', 'pdf.alignBottom', 'Align Bottom', AlignEndHorizontal),
  {
    command: { kind: 'distribute', axis: 'horizontal' },
    id: 'pdf.distributeHorizontally',
    label: 'Distribute Horizontally',
    icon: AlignHorizontalDistributeCenter,
    iconId: 'align',
    separator: true,
  },
  {
    command: { kind: 'distribute', axis: 'vertical' },
    id: 'pdf.distributeVertically',
    label: 'Distribute Vertically',
    icon: AlignVerticalDistributeCenter,
    iconId: 'align',
  },
]

/** Why the row's command is not offered (`alignAvailability`'s reasons), or null. */
export const alignRowReason = (
  reasons: PdfAlignReasons,
  command: PdfAlignCommand,
): string | null =>
  command.kind === 'align' ? reasons.align[command.edge] : reasons.distribute[command.axis]
