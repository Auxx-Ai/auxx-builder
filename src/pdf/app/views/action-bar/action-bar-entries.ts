/**
 * Which bar the PDF action bar shows: the ordered entries that replace the root's 7-way ternary.
 * The first entry whose `applies` holds is shown; none, no bar. The open text editor's format bar
 * takes the place of all of them (`PdfTextFormatBarOr`).
 *
 * Plain TypeScript: the gates are the values the ternary tested, read with the same truthiness.
 * The renders are in `pdf-action-bar-entries.tsx`.
 */

/** What the entries' `applies` read, as the root has them. */
export interface PdfActionBarGates {
  /** A special tool of Simplify's ▾ is open (`simplifyToolOpen`). */
  simplifyToolOpen: unknown
  activeId: string | null
  /** The running tool's status row (`toolHost.statusRow`). */
  toolStatusRow: unknown
  /** A modify tool runs (`modifyStatus`). */
  modifyStatus: unknown
  /** Edit group runs: the group's name ('' when it has none), else null. */
  editedGroupName: string | null
  /** Match properties runs (`painter.active`). */
  painterActive: boolean
  /** A followed link's target is missing (`links.missing`). */
  linkMissing: unknown
  selectionBar: unknown
  activeDocument: unknown
}

export interface PdfActionBarGate<Id extends string = string> {
  id: Id
  applies: (gates: PdfActionBarGates) => boolean
}

/** The bars in the order they take precedence. */
export const PDF_ACTION_BAR_GATES = [
  // A special tool of Simplify's ▾.
  { id: 'simplify', applies: (g) => !!g.simplifyToolOpen && !!g.activeId },
  { id: 'tool', applies: (g) => !!g.toolStatusRow },
  { id: 'modify', applies: (g) => !!g.modifyStatus },
  { id: 'edit-group', applies: (g) => g.editedGroupName !== null },
  { id: 'match-properties', applies: (g) => g.painterActive },
  { id: 'link-missing', applies: (g) => !!g.linkMissing },
  { id: 'selection', applies: (g) => !!g.selectionBar && !!g.activeDocument },
] as const satisfies readonly PdfActionBarGate[]

export type PdfActionBarEntryId = (typeof PDF_ACTION_BAR_GATES)[number]['id']

/** The first of `entries` whose `applies` holds, else null. */
export function pdfActionBarEntryOf<E extends PdfActionBarGate>(
  entries: readonly E[],
  gates: PdfActionBarGates,
): E | null {
  return entries.find((entry) => entry.applies(gates)) ?? null
}
