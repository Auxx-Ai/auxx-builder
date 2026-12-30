/**
 * Hide similar's window and card on the active page: the gesture's window with its card, resized
 * and moved through the running tool's typed fields.
 */
import type { PdfPoint } from '../../../integrations/pdf'
import type { PdfToolHost } from '../../tools/host'
import { HideSimilarCard } from '../../tools/hide-similar/hide-similar-card'
import { HideSimilarPageOverlay } from '../../tools/hide-similar/hide-similar-overlay'
import {
  HIDE_SIMILAR_BOX_FIELD,
  HIDE_SIMILAR_CLEAR_FIELD,
} from '../../tools/hide-similar/hide-similar-tool'
import type { HideSimilarSession } from '../../tools/hide-similar/use-hide-similar'
import type { HideIsolateCommand } from '../../view/hide-isolate'
import type { HiddenDrawing } from '../use-hidden-drawing'

/** Where the card was moved to, for the gesture it was moved on. */
export interface HideSimilarCardOffset {
  gestureId: string
  offset: PdfPoint
}

export function HideSimilarOverlay({
  hideSimilar,
  cardOffset,
  setCardOffset,
  toolHost,
  onCommand,
  hiddenDrawing,
}: {
  hideSimilar: HideSimilarSession
  cardOffset: HideSimilarCardOffset | null
  setCardOffset: (offset: HideSimilarCardOffset) => void
  toolHost: Pick<PdfToolHost, 'send'>
  onCommand: (command: HideIsolateCommand) => void
  hiddenDrawing: Pick<HiddenDrawing, 'hidePick'>
}) {
  return (
    <HideSimilarPageOverlay
      window={
        hideSimilar.gesture
          ? {
              id: hideSimilar.gesture.id,
              pageId: hideSimilar.gesture.pageId,
              boxMm: hideSimilar.gesture.boxMm,
              label: 'Hide similar',
              ...(cardOffset?.gestureId === hideSimilar.gesture.id
                ? { cardOffset: cardOffset.offset }
                : {}),
              card: (
                <HideSimilarCard
                  session={hideSimilar}
                  onClose={() =>
                    toolHost.send({
                      type: 'typed',
                      input: { field: HIDE_SIMILAR_CLEAR_FIELD, value: true },
                    })
                  }
                  onCommand={onCommand}
                  onHideRow={(group) => {
                    const pageId = hideSimilar.gesture?.pageId
                    if (pageId) void hiddenDrawing.hidePick('hide-element', { pageId, group })
                  }}
                />
              ),
            }
          : null
      }
      resizable={!hideSimilar.gesture?.point}
      highlight={hideSimilar.highlight}
      hitAt={hideSimilar.hitAt}
      onResize={(box) =>
        toolHost.send({
          type: 'typed',
          input: { field: HIDE_SIMILAR_BOX_FIELD, value: JSON.stringify(box) },
        })
      }
      onMoveCard={(offset) => {
        const gestureId = hideSimilar.gesture?.id
        if (gestureId) setCardOffset({ gestureId, offset })
      }}
    />
  )
}
