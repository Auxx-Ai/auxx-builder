/**
 * A board line style in the Inspector: the PDF Inspector's Line row (width in points, pattern,
 * color) and the Start and End selects, for the board's connector style and the selected
 * connectors. Each change is one board undo step through `onStyle`.
 */
import type { BoardLineEnd, BoardLineStyle } from '../../../board/model'
import { galleryPicture } from '../../../ui/gallery-pictures'
import { type PdfFieldOption, PdfLineStyleField, PdfSelectField } from '../../inspector/fields'
import type { HistoryMutation } from '../../../shell/history/document-history'
import type { BoardDocument } from '../../../board/document'
import type { BoardStore } from '../board-store'
import { boardDashOf, boardPtToMm, type ConnectorFieldStates } from './board-inspector-model'

const LINE_ENDS: readonly { value: BoardLineEnd; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'arrow', label: 'Arrow' },
  { value: 'open-arrow', label: 'Open arrow' },
  { value: 'dot', label: 'Dot' },
  { value: 'bar', label: 'Bar' },
]
/** The ends as gallery tiles, the shape at the line's first or last point. */
const endOptions = (side: 'start' | 'end'): readonly PdfFieldOption<BoardLineEnd>[] =>
  LINE_ENDS.map((end) => ({ ...end, picture: galleryPicture(`board-line-${side}/${end.value}`) }))
const START_OPTIONS = endOptions('start')
const END_OPTIONS = endOptions('end')

/** One board edit as one undo step; the refusal, or null. */
export function runBoardEdit(
  store: BoardStore,
  mutate: HistoryMutation<BoardDocument>,
  label: string,
): string | null {
  const result = store.run(mutate, label)
  return result.ok ? null : result.error
}

export function BoardLineRows({
  states,
  disabled,
  minOpacity = 0,
  onStyle,
}: {
  states: Pick<
    ConnectorFieldStates,
    'widthPt' | 'pattern' | 'color' | 'opacity' | 'startEnd' | 'endEnd'
  >
  disabled?: boolean
  /** The lowest opacity, a percentage: the board's style draws the next connector, so 1. */
  minOpacity?: number
  /** Writes part of the style; the refusal, or null. */
  onStyle(part: Partial<BoardLineStyle>, label: string): string | null
}) {
  return (
    <>
      <PdfLineStyleField
        labelled
        disabled={disabled}
        widthPt={states.widthPt}
        pattern={states.pattern}
        color={states.color}
        colorLabel="Color"
        opacity={{
          percent: states.opacity.value,
          mixed: states.opacity.mixed,
          min: minOpacity,
          onCommit: (percent) => onStyle({ opacity: percent / 100 }, 'Line opacity'),
          onCommitWithColor: (color, percent) =>
            onStyle({ color, opacity: percent / 100 }, 'Line color'),
        }}
        onCommitWidth={(pt) => onStyle({ widthMm: boardPtToMm(pt) }, 'Line width')}
        onCommitPattern={(pattern) => onStyle({ dash: boardDashOf(pattern) }, 'Line pattern')}
        onCommitColor={(color) => (color ? onStyle({ color }, 'Line color') : null)}
      />
      <PdfSelectField
        label="Start"
        state={states.startEnd}
        disabled={disabled}
        options={START_OPTIONS}
        gallery={{ columns: 3 }}
        onCommit={(end) => onStyle({ startEnd: end }, 'Line start')}
      />
      <PdfSelectField
        label="End"
        state={states.endEnd}
        disabled={disabled}
        options={END_OPTIONS}
        gallery={{ columns: 3 }}
        onCommit={(end) => onStyle({ endEnd: end }, 'Line end')}
      />
    </>
  )
}
