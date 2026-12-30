/**
 * The page pane's Inspect overlay: Hide Similar's card, else Inspect's windows and cards while the
 * tool runs or holds, over the active pane only.
 */
import { PDF_INSPECT_TOOL_ID } from '../../../tools/inspect/inspect-tool'
import { InspectPageOverlay } from '../../../tools/inspect/inspect-overlay'
import type { PdfPaneProps } from '../../pdf-pane'
import { HideSimilarOverlay } from '../hide-similar-overlay'
import { InspectCardHost } from '../inspect-card-host'
import type { PdfTileInput, PdfTileView } from './tile-input'

export function paneInspectProps({ isActive }: PdfTileView, input: PdfTileInput) {
  const { hideSimilarState, toolHost, hiddenDrawing, inspections, inspectHold } = input
  return {
    inspectOverlay:
      isActive && hideSimilarState ? (
        <HideSimilarOverlay
          hideSimilar={input.hideSimilar}
          cardOffset={input.hideSimilarCardOffset}
          setCardOffset={input.setHideSimilarCardOffset}
          toolHost={toolHost}
          onCommand={input.runHideIsolate}
          hiddenDrawing={hiddenDrawing}
        />
      ) : isActive && (input.tool === PDF_INSPECT_TOOL_ID || inspectHold.stays) ? (
        <InspectPageOverlay
          windows={inspections.entries
            .filter((entry) => entry.visible)
            .map((entry) => ({
              id: entry.id,
              pageId: entry.window.pageId,
              boxMm: entry.window.boxMm,
              pinned: entry.pinned,
              label: entry.result?.place.sheet ?? 'Inspect',
              cardOffset: entry.cardOffset,
              card: (
                <InspectCardHost
                  entry={entry}
                  inspections={inspections}
                  formatLength={input.inspectLength}
                  formatArea={input.inspectArea}
                  levelIndexes={input.levelIndexes}
                  toolHost={toolHost}
                  inspectHold={inspectHold}
                  setOneOff={input.setOneOff}
                  setTool={input.setTool}
                  openInspectEvidence={input.openInspectEvidence}
                  readInspectLevels={input.readInspectLevels}
                  chooseScale={input.chooseScale}
                  runInspectAction={input.runInspectAction}
                  openHideSimilar={input.openHideSimilar}
                  indexControls={input.indexControls}
                  inspectTakeoff={input.inspectTakeoff}
                  hiddenDrawing={hiddenDrawing}
                  hasSet={!!input.indexData.set}
                />
              ),
            }))}
          evidence={
            inspections.evidence
              ? [inspections.evidence]
              : input.inspectHover
                ? [{ ...input.inspectHover, label: '' }]
                : []
          }
          activeId={inspections.activeId ?? undefined}
          onResize={(id, box) => inspections.session.resize(id, box)}
          onMoveCard={(id, offset) => inspections.session.moveCard(id, offset)}
        />
      ) : undefined,
  } satisfies Partial<PdfPaneProps>
}
