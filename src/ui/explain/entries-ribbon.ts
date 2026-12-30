/**
 * Ribbon tools' extended tooltips, keyed `action:<id>`. Owned by `EC-4`.
 *
 * Pilot: Modify › Modify › Trim (`trim`, its `toolbar` slot in `src/app/editor-actions.ts`;
 * the tool in `src/app/tools/align.ts`). Facts' chords are the actions' `bindings`, shown as the
 * ribbon shows chords (upper case).
 *
 * Join, Unjoin and Switch join order (`geometry-join-wiring.ts`, `geometry-join-command.ts`,
 * chords `GEOMETRY_JOIN_CHORDS`) are selection bar commands, not ribbon buttons: their entries are
 * not shown yet and wait for the selection bar's cards.
 */
import type { ExplainEntry, ExplainId } from './types'

export const RIBBON_EXPLAIN_ENTRIES: Readonly<Record<ExplainId, ExplainEntry>> = {
  'action:trim': {
    sentence:
      'Trims or extends two walls, beams or lines so they meet at a corner: click the part of each one to keep. With Single on, the first click picks a boundary and the next trims or extends one element to it.',
    picture: { kind: 'still', key: 'ribbon/trim' },
    facts: [{ label: 'Shortcut', value: 'TR' }],
  },
  'action:join-geometry': {
    sentence:
      'Joins the selected walls, floors, roofs, beams or solid objects where they overlap, so the shared part is cut once and the line between them disappears. One of each pair keeps the overlap: a wall before a floor, unless you switch the order.',
    picture: { kind: 'still', key: 'ribbon/join-geometry' },
    facts: [{ label: 'Shortcut', value: 'JG' }],
  },
  'action:unjoin-geometry': {
    sentence:
      'Keeps the selected elements apart where they overlap: each keeps its whole shape and both outlines show. It also stops a join the types would make on their own.',
    picture: { kind: 'still', key: 'ribbon/unjoin-geometry' },
    facts: [{ label: 'Shortcut', value: 'UJ' }],
  },
  'action:switch-geometry-join-order': {
    sentence:
      'Swaps which of two joined elements keeps the overlap and cuts the other, such as a floor running through a wall instead of stopping at it.',
    picture: { kind: 'still', key: 'ribbon/switch-geometry-join-order' },
    facts: [{ label: 'Shortcut', value: 'SJ' }],
  },
}
