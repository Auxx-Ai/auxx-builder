/**
 * The Inspector's Snapshot section for selected snapshots: their color mode in words in a read-only
 * text field, with an edit button that opens Colors…, the dialog that changes it. A typed
 * snapshot's own color mode is marked as an own style value is, its reset following the type again.
 */
import { Pencil } from 'lucide-react'
import { FieldIconButton } from '../../ui/field-icon-button'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanelRow } from '../../ui/field-panel'
import { InspectorSection } from '../../ui/inspector-section'
import { normalizePictureColors, type PdfPictureColors } from '../color-processing/colors'
import type { PdfRowOverride } from '../inspector/fields'
import type { PdfMarkup } from '../model/markup'
import {
  colorableSnapshots,
  SNAPSHOT_COLOR_MODE_LABELS,
  snapshotColorsMixed,
  snapshotColorsReason,
} from './commands'

/** "Grayscale, white transparent"; a snapshot without colors reads as drawn. */
export function snapshotColorsText(colors: PdfPictureColors | undefined): string {
  const shown = normalizePictureColors(colors ?? { mode: 'none', whiteTransparent: false })
  const mode = shown.mode === 'none' ? 'As drawn' : SNAPSHOT_COLOR_MODE_LABELS[shown.mode]
  return shown.whiteTransparent ? `${mode}, white transparent` : mode
}

export function PdfSnapshotSection({
  markups,
  onColors,
  override,
}: {
  markups: readonly PdfMarkup[]
  /** Opens Colors… on the selection; absent: no button. */
  onColors?: () => void
  /** The row's mark when typed snapshots set their colors themselves (`markupTypeOverride`). */
  override?: PdfRowOverride
}) {
  const snapshots = colorableSnapshots(markups)
  if (!snapshots.length) return null
  const reason = snapshotColorsReason(markups)
  const text = snapshotColorsMixed(snapshots)
    ? 'Mixed'
    : snapshotColorsText(snapshots[0].geometry.colors)
  return (
    <InspectorSection title="Snapshot">
      <FieldPanelRow
        title="Colors"
        description="How the snapshot's colors are drawn, on the page and on export."
        {...(override ? { override } : {})}
        {...(onColors
          ? {
              trailing: [
                <FieldIconButton
                  key="colors"
                  label="Edit colors"
                  disabled={reason !== null}
                  disabledReason={reason ?? undefined}
                  data-snapshot-colors
                  onClick={onColors}
                >
                  <Pencil />
                </FieldIconButton>,
              ],
            }
          : {})}
      >
        <FieldInputAdapter
          kind="text"
          aria-label="Colors"
          className="min-w-0"
          readOnly
          value={text}
          title={text}
        />
      </FieldPanelRow>
    </InspectorSection>
  )
}
