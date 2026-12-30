/**
 * The behaviour switches of the PDF app's Selection options, as the builder's: how a click, tap,
 * marquee and press of the Select tool merge into the markup selection. Read by the page
 * interactions, the markup drag and the guide-line drag; the pick groups and Allow selecting locked
 * markups are the skip (`./pick-groups`). Pure, but for the clicks' setup signal
 * (`noteModifierSelect`).
 */
import { noteModifierSelect } from '../../shell/setup-moments'
import type { PdfSelectionModifier, PdfSelectionStore } from './selection'

export interface PdfSelectionBehaviour {
  /**
   * Select Multiple (PSO3), session state: a plain click or tap adds the picked unit, a click on a
   * selected one takes it out, a click on nothing keeps the selection, a marquee adds.
   */
  selectMultiple: boolean
  /**
   * Drag on selection (PSO15, `selection.pdfDragOnSelection`): off, a press-and-drag on an
   * unselected item draws a marquee; a selected one still moves.
   */
  dragOnSelection: boolean
  /**
   * Select group members (PSO15, `selection.pdfSelectGroupMembers`): on, a click selects the markup
   * inside a markup group rather than its unit, without opening Edit group; the marquee still takes
   * units and a double-click still opens Edit group.
   */
  selectGroupMembers: boolean
}

/** Today's behaviour: every switch at its default and Select Multiple off. */
export const DEFAULT_PDF_SELECTION_BEHAVIOUR: PdfSelectionBehaviour = Object.freeze({
  selectMultiple: false,
  dragOnSelection: true,
  selectGroupMembers: false,
})

/**
 * How a click merges: the held keys' merge (`pickModifier` with `'pdf'`), else Select Multiple
 * toggles (PSO3), else the pick is alone.
 */
export const pdfClickMerge = (
  held: PdfSelectionModifier | undefined,
  behaviour: Pick<PdfSelectionBehaviour, 'selectMultiple'>,
): PdfSelectionModifier => held ?? (behaviour.selectMultiple ? 'toggle' : 'replace')

/** Whether a plain click on nothing clears the selection: not with keys held or Select Multiple. */
export const pdfEmptyClickClears = (
  held: PdfSelectionModifier | undefined,
  behaviour: Pick<PdfSelectionBehaviour, 'selectMultiple'>,
): boolean => !held && !behaviour.selectMultiple

/**
 * Whether a press on an unselected item may start that item's own drag (a guide line's): only
 * with Drag on selection on (PSO15); a selected item always drags.
 */
export const pdfPressDrags = (
  selected: boolean,
  behaviour: Pick<PdfSelectionBehaviour, 'dragOnSelection'>,
): boolean => selected || behaviour.dragOnSelection

/**
 * Whether a click on a Length takes its whole string: not one a click takes as part of a markup
 * group, which keeps that behavior.
 */
export const takesLengthString = (
  selection: Pick<PdfSelectionStore, 'unitGroupOf'> | null | undefined,
  id: string,
  behaviour: Pick<PdfSelectionBehaviour, 'selectGroupMembers'>,
): boolean => behaviour.selectGroupMembers || !selection?.unitGroupOf(id)

/**
 * Selects a Length's whole string, what a click on one of its segments takes (dimension-string-
 * selection.md): every segment by the rules of a clicked markup, merged by `modifier`.
 */
export function selectClickedString(
  selection: PdfSelectionStore,
  ids: readonly string[],
  modifier: PdfSelectionModifier,
  behaviour: Pick<PdfSelectionBehaviour, 'selectGroupMembers'>,
): void {
  if (modifier !== 'replace') noteModifierSelect()
  // Toggling takes the string as one: all of it out, else what is missing in.
  const merge =
    modifier === 'toggle' ? (ids.every((id) => selection.has(id)) ? 'remove' : 'add') : modifier
  if (behaviour.selectGroupMembers) selection.select(ids, merge)
  else selection.selectPicked(ids, merge)
}

/**
 * Selects a clicked markup: its unit (its group, `selectPicked`), or with Select group members on
 * the markup itself (PSO15), merged by `modifier`.
 */
export function selectClickedMarkup(
  selection: PdfSelectionStore,
  markupId: string,
  modifier: PdfSelectionModifier,
  behaviour: Pick<PdfSelectionBehaviour, 'selectGroupMembers'>,
): void {
  if (modifier !== 'replace') noteModifierSelect()
  if (behaviour.selectGroupMembers) selection.select([markupId], modifier)
  else selection.selectPicked([markupId], modifier)
}
