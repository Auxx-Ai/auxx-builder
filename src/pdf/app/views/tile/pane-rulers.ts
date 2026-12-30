/**
 * The page pane's rulers, guide lines and scale regions.
 */
import { startGuideLineRulerDrag } from '../../../guide-lines/session'
import { pdfGuideLinePreferences } from '../../../guide-lines/preferences'
import { pdfSelectionStore } from '../../../interaction/selection'
import type { PdfPaneProps } from '../../pdf-pane'
import type { PdfTileInput, PdfTileView } from './tile-input'

export function paneRulerProps({ presentation, isActive }: PdfTileView, input: PdfTileInput) {
  const { frame, guideLinePrefs } = input
  return {
    // View › Rulers; on project Sheets the origin and units are session only.
    rulers: input.rulersOn
      ? {
          paperUnits: frame.units,
          editRefusal: null,
          // Pulling a guide line out of a ruler: the pane's guide-line layer.
          onRulerDragStart: (edge, event) => {
            startGuideLineRulerDrag(presentation.id, edge, event.nativeEvent)
          },
        }
      : null,
    // Guide lines; on project Sheets session only.
    guideLines: {
      shown: guideLinePrefs.show,
      color: guideLinePrefs.color,
      paperUnits: frame.units,
      editRefusal: null,
      onCreated: () => pdfGuideLinePreferences().set({ show: true }),
    },
    scaleRegions: {
      visible: frame.showScaleRegions || (isActive && input.measureToolRuns),
      selectedId: isActive ? input.selectedRegion : null,
      onSelect: (id) => {
        input.setSelectedRegionId(id)
        if (id) pdfSelectionStore(presentation.id).clear()
      },
    },
  } satisfies Partial<PdfPaneProps>
}
