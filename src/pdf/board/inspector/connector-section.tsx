/**
 * Selected connectors in the Inspector: routing, line style, line ends and label, Mixed where they
 * differ. A connector without its own style shows the board's; editing it gives it its own
 * (`editConnectors`). Each change one undo step.
 */
import type { BoardConnector, BoardLineStyle, BoardRouting } from '../../../board/model'
import { InspectorSection } from '../../../ui/inspector-section'
import { PdfSelectField, PdfTextField } from '../../inspector/fields'
import type { BoardStore } from '../board-store'
import { editConnectors } from '../edits'
import { connectorFieldStates } from './board-inspector-model'
import { BoardLineRows, runBoardEdit } from './board-line-rows'

const ROUTINGS: readonly { value: BoardRouting; label: string }[] = [
  { value: 'straight', label: 'Straight' },
  { value: 'orthogonal', label: 'Orthogonal' },
]

export function ConnectorSection({
  connectors,
  boardStyle,
  store,
}: {
  connectors: readonly BoardConnector[]
  boardStyle: BoardLineStyle
  store: BoardStore
}) {
  const states = connectorFieldStates(connectors, boardStyle)
  const ids = connectors.map((connector) => connector.id)
  const reference =
    connectors.length === 1 && connectors[0].from.kind === 'callout'
      ? connectors[0].from.reference
      : ''
  return (
    <InspectorSection title="Connector">
      {states.routing && (
        <PdfSelectField<BoardRouting>
          label="Routing"
          description="Straight lines through the bends, or horizontal and vertical legs."
          state={states.routing}
          options={ROUTINGS}
          onCommit={(routing) =>
            runBoardEdit(store, editConnectors(ids, { routing }), 'Connector routing')
          }
        />
      )}
      <BoardLineRows
        states={states}
        onStyle={(style, label) => runBoardEdit(store, editConnectors(ids, { style }), label)}
      />
      {states.label && (
        <PdfTextField
          key={ids.join(' ')}
          label="Label"
          description={
            reference
              ? `Shown at the target end; blank: the callout's reference (${reference}).`
              : 'Shown at the target end; blank: none.'
          }
          state={states.label}
          onCommit={(label) =>
            runBoardEdit(
              store,
              editConnectors(ids, { label: label.trim() || null }),
              'Connector label',
            )
          }
        />
      )}
    </InspectorSection>
  )
}
