/**
 * The board's connector fields and the Connector tool's bar (folded into the board's selection bar
 * in `DB-8`), drawn as the PDF app's selection and tool bars are (`EditorActionStatus`, the Line
 * row of pdf-selection-bar.md S8):
 *
 * - with connectors selected, their style (line width, pattern, color, start and end), routing and
 *   label (`ConnectorFields`, in the selection bar beside Reset bends, Use board style and Set as
 *   board style); each change one undo step;
 * - while the Connector tool runs with nothing selected, the board's connector style (DB9: the
 *   style of every connector without its own) and the tool's prompt (`ConnectorBar`).
 */
import { useMemo } from 'react'
import type { BoardConnector, BoardLineEnd, BoardLineStyle, BoardRouting } from '../../board/model'
import type { PdfLinePattern } from '../../model/sketch'
import { ActionBarField } from '../../shell/ui/action-bar-field'
import { EditorActionStatus } from '../../shell/ui/editor-action-status'
import { StatusFields } from '../../shell/ui/tool-status-bar'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import { useCommittedText } from '../../ui/use-committed-text'
import { PdfLineStyleField } from '../inspector/fields'
import type { BoardConnectorPatch } from './edits'

/** Points per board mm (the Line row's width is in points, as the PDF's markups). */
const PT_PER_MM = 72 / 25.4

const LINE_ENDS: readonly { value: BoardLineEnd; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'arrow', label: 'Arrow' },
  { value: 'open-arrow', label: 'Open arrow' },
  { value: 'dot', label: 'Dot' },
  { value: 'bar', label: 'Bar' },
]

/** A value shared by every connector, or mixed. */
interface Shared<V> {
  value: V | undefined
  mixed: boolean
}
function shared<T, V>(items: readonly T[], read: (item: T) => V): Shared<V> {
  const values = items.map(read)
  const mixed = values.some((value) => value !== values[0])
  return { value: mixed ? undefined : values[0], mixed }
}

export interface ConnectorFieldsProps {
  /** The selected connectors; empty: the board's style while the Connector tool runs. */
  connectors: readonly BoardConnector[]
  boardStyle: BoardLineStyle
  readOnly?: boolean
  onEdit(patch: BoardConnectorPatch, label: string): void
  onBoardStyle(style: BoardLineStyle, label: string): void
}

/**
 * The Connector tool's bar with nothing selected (DB9): the board's connector style and the tool's
 * prompt. Selected connectors show their fields in the board's selection bar
 * (`board-selection-bar.tsx`), with the same `ConnectorFields`.
 */
export function ConnectorBar(props: Omit<ConnectorFieldsProps, 'connectors'>) {
  return (
    <EditorActionStatus
      aria-label="Connector tool"
      className="board-connector-bar"
      rootProps={{ style: { top: 0 }, 'data-board-connector-bar': '' } as never}
      title="Connector"
      description="Press on a clip (on a callout to anchor to it, Alt-drag for an edge), release on the target clip (Alt: at that point). Esc ends."
      options={<ConnectorFields {...props} connectors={[]} />}
    />
  )
}

/**
 * The connectors' fields (the Line row of pdf-selection-bar.md S8, Start, End, Routing, Label);
 * with no connectors, the board's style. Each change one undo step.
 */
export function ConnectorFields(props: ConnectorFieldsProps) {
  const { connectors, boardStyle } = props
  const tool = connectors.length === 0
  const styles = useMemo(
    () => (tool ? [boardStyle] : connectors.map((item) => item.style ?? boardStyle)),
    [tool, connectors, boardStyle],
  )
  const width = shared(styles, (style) => Math.round(style.widthMm * PT_PER_MM * 100) / 100)
  const dash = shared(styles, (style) => style.dash)
  const color = shared(styles, (style) => style.color)
  const opacity = shared(styles, (style) => Math.round((style.opacity ?? 1) * 100))
  const startEnd = shared(styles, (style) => style.startEnd ?? 'none')
  const endEnd = shared(styles, (style) => style.endEnd ?? 'none')
  const routing = shared(connectors, (item) => item.routing)
  const style = (part: Partial<BoardLineStyle>, label: string) => {
    if (tool) props.onBoardStyle({ ...boardStyle, ...part }, label)
    else props.onEdit({ style: part }, label)
    return null
  }
  return (
    <div
      className="contents"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') event.stopPropagation()
      }}
    >
      <PdfLineStyleField
        bar
        disabled={props.readOnly}
        widthPt={width}
        pattern={{
          value: dash.value as PdfLinePattern | undefined,
          mixed: dash.mixed,
        }}
        color={color}
        colorLabel="Color"
        opacity={{
          percent: opacity.value,
          mixed: opacity.mixed,
          // The board's style draws the next connector: nothing invisible, as a PDF tool's (BP1).
          min: tool ? 1 : 0,
          onCommit: (percent) => style({ opacity: percent / 100 }, 'Line opacity'),
          onCommitWithColor: (next, percent) =>
            style({ color: next, opacity: percent / 100 }, 'Line color'),
        }}
        onCommitWidth={(pt) => style({ widthMm: pt / PT_PER_MM }, 'Line width')}
        onCommitPattern={(pattern) =>
          style({ dash: pattern === 'hidden' ? 'dashed' : pattern }, 'Line pattern')
        }
        onCommitColor={(next) => (next ? style({ color: next }, 'Line color') : null)}
      />
      <LineEndField
        label="Start"
        state={startEnd}
        disabled={props.readOnly}
        onCommit={(end) => style({ startEnd: end }, 'Line start')}
      />
      <LineEndField
        label="End"
        state={endEnd}
        disabled={props.readOnly}
        onCommit={(end) => style({ endEnd: end }, 'Line end')}
      />
      {!tool && (
        <>
          <StatusFields
            row={{
              fields: [
                {
                  kind: 'choice',
                  field: 'routing',
                  label: 'Routing',
                  as: 'buttons',
                  value: routing.value ?? '',
                  mixed: routing.mixed,
                  options: [
                    {
                      value: 'straight',
                      label: 'Straight',
                      tooltip: 'Straight lines through the bends',
                    },
                    {
                      value: 'orthogonal',
                      label: 'Orthogonal',
                      tooltip: 'Horizontal and vertical legs through the bends',
                    },
                  ],
                },
              ],
            }}
            emit={(_field, value) =>
              props.onEdit({ routing: value as BoardRouting }, 'Connector routing')
            }
            run={() => {}}
          />
          <LabelField connectors={connectors} onEdit={props.onEdit} />
        </>
      )}
    </div>
  )
}

function LineEndField({
  label,
  state,
  disabled,
  onCommit,
}: {
  label: string
  state: Shared<BoardLineEnd>
  disabled?: boolean
  onCommit(end: BoardLineEnd): void
}) {
  return (
    <ActionBarField label={label} width="select">
      <Select
        value={state.mixed ? '' : (state.value ?? 'none')}
        disabled={disabled}
        onValueChange={(next) => {
          const chosen = LINE_ENDS.find((entry) => entry.value === next)
          if (chosen) onCommit(chosen.value)
        }}
      >
        <SelectTrigger size="xs" aria-label={`Line ${label.toLowerCase()}`}>
          <SelectValue placeholder={state.mixed ? 'Mixed' : undefined} />
        </SelectTrigger>
        <SelectContent>
          {LINE_ENDS.map((entry) => (
            <SelectItem key={entry.value} value={entry.value}>
              {entry.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </ActionBarField>
  )
}

/** The label: typed text, or (blank) the callout's reference. */
function LabelField({
  connectors,
  onEdit,
}: {
  connectors: readonly BoardConnector[]
  onEdit: ConnectorFieldsProps['onEdit']
}) {
  const label = shared(connectors, (item) => item.label ?? '')
  const reference =
    connectors.length === 1 && connectors[0].from.kind === 'callout'
      ? connectors[0].from.reference
      : ''
  const text = useCommittedText({
    value: label.value ?? '',
    apply: (value) => {
      if (label.mixed || value.trim() !== (label.value ?? ''))
        onEdit({ label: value.trim() || null }, 'Connector label')
      return null
    },
    enter: { preventDefault: true, commit: false, blur: true },
    escape: { preventDefault: true, stopPropagation: true },
    ignoreComposing: true,
  })
  return (
    <ActionBarField label="Label" width="select">
      <input
        aria-label="Connector label"
        className="builder-field-input"
        placeholder={label.mixed ? 'Mixed' : reference || 'None'}
        spellCheck={false}
        {...text.inputProps}
      />
    </ActionBarField>
  )
}
