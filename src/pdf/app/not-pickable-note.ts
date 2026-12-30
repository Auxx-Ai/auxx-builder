import { toast } from '../../ui/components/sonner'
import { PDF_PICK_GROUP_LABELS, type PdfPickGroupId } from '../interaction/pick-groups'
import { setPdfPickGroupPickable } from './use-pdf-selection-options'

/**
 * The groups whose note was shown in this app session: each group's note shows once, however many
 * times its items are clicked, until the page reloads, as the builder's `NOTED_PICK_GROUPS`.
 */
export const NOTED_PDF_PICK_GROUPS = new Set<PdfPickGroupId>()

/**
 * The note of a click that hit only skipped items (PSO12): "Guide lines are not pickable", for the
 * first of `groups` not yet in `noted`, which it is added to. Null when every group was noted.
 */
export function notPickableNote(
  groups: readonly PdfPickGroupId[],
  noted: Set<PdfPickGroupId> = NOTED_PDF_PICK_GROUPS,
): { group: PdfPickGroupId; text: string } | null {
  for (const group of groups) {
    if (noted.has(group)) continue
    noted.add(group)
    return { group, text: `${PDF_PICK_GROUP_LABELS[group]} are not pickable` }
  }
  return null
}

/** Shows the note of `groups` (PSO12) with Turn on, which makes the group pickable again. */
export function showNotPickableNote(groups: readonly PdfPickGroupId[]): void {
  const note = notPickableNote(groups)
  if (!note) return
  toast(note.text, {
    id: `pdf-not-pickable-${note.group}`,
    action: { label: 'Turn on', onClick: () => setPdfPickGroupPickable(note.group, true) },
  })
}
