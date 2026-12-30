/**
 * Selected perimeter strips in the Inspector: the band height (one undo step for every selected
 * strip), and for one strip its total length and each edge's length, real at the clip page's scale
 * or paper lengths (`formatBoardLength`).
 */
import type { BoardDocument } from '../../../board/document'
import type { BoardItem, BoardStrip } from '../../../board/model'
import { BOARD_STRIPS } from '../../../board/strips'
import type { HistoryMutation } from '../../../shell/history/document-history'
import { InspectorSection } from '../../../ui/inspector-section'
import { PdfOutputRow, PdfSelectField } from '../../inspector/fields'
import type { BoardStore } from '../board-store'
import type { PdfDisplayUnits } from '../../app/format'
import { formatBoardLength } from '../board-units'
import { setStripHeight } from '../edits'
import { sharedState, stripLengths } from './board-inspector-model'
import type { BoardInspectorSources } from './board-inspector-sources'
import { runBoardEdit } from './board-line-rows'

export function StripSection({
  strips,
  items,
  store,
  sources,
  units,
}: {
  strips: readonly BoardStrip[]
  /** The board's items (a strip's clip names its page). */
  items: readonly BoardItem[]
  store: BoardStore
  sources: BoardInspectorSources | null
  units: PdfDisplayUnits
}) {
  const height = sharedState(strips, (strip) => String(strip.heightMm))
  const heights = BOARD_STRIPS.heightsMm.map((mm) => ({
    value: String(mm),
    label: formatBoardLength(mm, units),
  }))
  const one = strips.length === 1 ? strips[0] : null
  const clip = one ? items.find((item) => item.id === one.clipId) : undefined
  const lengths =
    one && clip?.kind === 'clip'
      ? stripLengths(
          one,
          sources?.resolver.document(clip.source.documentId) ?? null,
          clip.source.pageId,
          units,
        )
      : null
  return (
    <InspectorSection title="Perimeter strip">
      <PdfSelectField
        label="Band height"
        description="The band's height on the board."
        state={height}
        options={heights}
        onCommit={(value) => {
          const mutate: HistoryMutation<BoardDocument> = (draft, base) => {
            for (const strip of strips) setStripHeight(strip.id, Number(value))(draft, base)
          }
          return runBoardEdit(store, mutate, 'Band height')
        }}
      />
      {lengths && (
        <>
          <PdfOutputRow
            label="Total length"
            value={lengths.total}
            description="Real at the page's scale where every edge is calibrated, else on paper."
          />
          {lengths.edges.map((edge, index) => (
            <PdfOutputRow key={`edge-${index + 1}`} label={`Edge ${index + 1}`} value={edge} />
          ))}
        </>
      )}
    </InspectorSection>
  )
}
