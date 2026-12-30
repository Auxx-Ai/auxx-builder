/**
 * The Inspector's section of the edges selected in Edit sketch, above the object's read-only rows
 * and editable although they are not, its values held by the session until Finish (SI1). The rows
 * are a list: a package adds a row component to `SKETCH_EDGE_ROWS`, wrapping its control in
 * `SketchEdgeRow` and sending through `sendSketchEdges`.
 */
import { type ComponentType, Fragment, memo, type ReactNode, useEffect, useRef } from 'react'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldNote, FieldPanelRow } from '../../ui/field-panel'
import { InspectorSection } from '../../ui/inspector-section'
import { MIXED_PLACEHOLDER } from '../../ui/measurement-field'
import { defaultUnitFor, type DisplayPreferences } from '../../units/display'
import { useCommittedText } from '../../ui/use-committed-text'
import { SIDE_SLOPE_NOT_READ } from '../edit/side-slope-overlay'
import { readVaryingEntry, VARYING_ENTRY_TEXTS } from '../edit/varying-badges'
import { VARYING_TEXTS } from '../commands/varying-fields'
import { VariesIconButton } from '../inspector/field-rows-view'
import { edgeCountLabel } from '../inspector/edge-fields'
import { NO_EDGE_SETS_NOTE } from '../inspector/edge-section'
import { parseSideSlope } from '../measure/side-slope'
import type { PdfSketchSegmentRef } from '../measure/sketch/chains'
import {
  type PdfSketchEdgeDepthField,
  type PdfSketchEdgeDepthRow,
  type PdfSketchEdgeStates,
  SketchEdgeTarget,
} from '../measure/sketch/sketch-edges'
import {
  type PdfSketchEdgePoints,
  SKETCH_EDGE_POINTS_FIELD,
  SKETCH_EDGE_SIDE_SLOPE_FIELD,
  SKETCH_EDGE_VARIES_FIELD,
  SKETCH_EDGE_TAGS_FIELD,
  SKETCH_HOLE_SIDE_SLOPE_MESSAGE,
  sketchEdgesInput,
} from '../measure/sketch/sketch-session'
import type { PdfToolEvent } from '../tools/common'
import { PdfEdgeTagsPicker } from './status-fields'

/** What every row of the section gets. */
export interface SketchEdgeRowProps {
  edges: PdfSketchEdgeStates
  /** The running tool's `send`. */
  send: (event: PdfToolEvent) => void
}

/** A row's value to the session, on the edges it names (`SketchEdgeRowTarget.refs`). */
export const sendSketchEdges = (
  send: SketchEdgeRowProps['send'],
  field: string,
  refs: readonly PdfSketchSegmentRef[],
  value: unknown,
): void => send({ type: 'typed', input: { field, value: sketchEdgesInput(refs, value) } })

export interface SketchEdgeRowTarget {
  /** The edges a commit writes to now: read them in the commit, not at render. */
  refs(): readonly PdfSketchSegmentRef[]
  /** On the row's value cell (`SketchEdgeRow`); a popover's focus bubbles here through React. */
  focusProps: { onFocus: () => void; onBlur: () => void }
}

/**
 * Risk 1: the row's edges, captured at focus (`SketchEdgeTarget`). `draftOpen`: a typed row's open
 * draft (`useCommittedText`'s `draft !== null`), without which it follows the selection while it
 * keeps the focus; a row that commits at once leaves it out. React's blur bubbles, so the control's
 * commit on blur reads `refs` before the row lets go.
 */
export function useSketchEdgeRowTarget(
  refs: readonly PdfSketchSegmentRef[],
  draftOpen = true,
): SketchEdgeRowTarget {
  const target = useRef<SketchEdgeTarget | null>(null)
  target.current ??= new SketchEdgeTarget(refs)
  const current = target.current
  current.update(refs, draftOpen)
  return {
    refs: () => current.refs,
    focusProps: { onFocus: () => current.focused(), onBlur: () => current.blurred() },
  }
}

/** A row of the section: its title, and the focus of its control held for its edges. */
export function SketchEdgeRow({
  title,
  target,
  error,
  description,
  children,
}: {
  title: string
  target: SketchEdgeRowTarget
  /** What a typed row could not read. */
  error?: string | null
  /** The row's hint. */
  description?: string
  children: ReactNode
}) {
  return (
    <FieldPanelRow
      title={title}
      error={error}
      description={description}
      valueCell={{ contentProps: target.focusProps }}
    >
      {children}
    </FieldPanelRow>
  )
}

/** The count and the length, read only: one edge's or the total of several (SI2). */
function SketchEdgeLengthRow({ edges }: SketchEdgeRowProps) {
  return (
    <FieldPanelRow title="Selected">
      <output data-sketch-edge-selection="">
        {edgeCountLabel(edges.refs.length)} · {edges.length}
      </output>
    </FieldPanelRow>
  )
}

/** Edge tags, beside the bar's chip (SI9): its field and its step, so Undo and Cancel work the same. */
function SketchEdgeTagsRow({ edges, send }: SketchEdgeRowProps) {
  const target = useSketchEdgeRowTarget(edges.refs)
  if (!edges.tags) return <FieldNote>{NO_EDGE_SETS_NOTE}</FieldNote>
  return (
    <SketchEdgeRow title="Edge tags" target={target}>
      <PdfEdgeTagsPicker
        look="field"
        field={edges.tags}
        emit={(value) => sendSketchEdges(send, SKETCH_EDGE_TAGS_FIELD, target.refs(), value)}
      />
    </SketchEdgeRow>
  )
}

/**
 * Side slope, typed as on the sheet's badges: `1:2`, Vertical. Blank shows what the object gives
 * and goes back to it; a hole's edges among the selected are not written to. An area's only.
 */
function SketchEdgeSideSlopeRow({ edges, send }: SketchEdgeRowProps) {
  const slope = edges.sideSlope
  const text = useCommittedText({
    value: slope?.value ?? '',
    apply: (typed) => {
      const blank = !typed.trim()
      const run = blank ? null : parseSideSlope(typed)
      if (!blank && run === null) return SIDE_SLOPE_NOT_READ
      // Nothing typed over Mixed leaves each edge its own, as the Inspector's text rows do.
      if (typed.trim() === slope?.value || (blank && slope?.mixed)) return null
      sendSketchEdges(send, SKETCH_EDGE_SIDE_SLOPE_FIELD, target.refs(), run)
      return null
    },
    enter: { preventDefault: true, commit: false, blur: true },
    escape: { preventDefault: true, stopPropagation: true },
    ignoreComposing: true,
    clearErrorOnChange: true,
  })
  const target = useSketchEdgeRowTarget(slope?.refs ?? edges.refs, text.draft !== null)
  // What could not be read was for the edges of its focus: the blur let them go.
  useEffect(() => {
    if (text.error) text.cancel()
  }, [edges.refs])
  if (!slope) return null
  if (!slope.refs.length) return <FieldNote>{SKETCH_HOLE_SIDE_SLOPE_MESSAGE}</FieldNote>
  return (
    <SketchEdgeRow title="Side slope" target={target} error={text.error}>
      <FieldInputAdapter
        kind="text"
        aria-label="Side slope"
        aria-invalid={!!text.error}
        spellCheck={false}
        placeholder={slope.mixed ? MIXED_PLACEHOLDER : slope.inherited}
        {...text.inputProps}
      />
    </SketchEdgeRow>
  )
}

const SHARED_END_HINT = 'This end is shared with the edge that meets it: that edge changes too.'
const SHARED_ENDS_HINT =
  'On every point of the selected edges. Each end is shared with the edge that meets it: those edges change too.'

/** One Start, End or several-edges row of a varying field; its edges as of its focus. */
function SketchEdgeDepthRow({
  field,
  row,
  length,
  send,
}: {
  field: PdfSketchEdgeDepthField
  row: PdfSketchEdgeDepthRow
  length: DisplayPreferences
  send: SketchEdgeRowProps['send']
}) {
  const held = !!field.held
  const text = useCommittedText({
    value: row.value,
    apply: (typed) => {
      const blank = !typed.trim()
      // Nothing typed over Mixed or a worked-out value leaves them, as the sheet's editor does.
      if (typed.trim() === row.value || (blank && !row.value)) return null
      const entry = readVaryingEntry(
        typed,
        defaultUnitFor(length),
        row.end === 'both' ? 'several' : 'point',
      )
      if (entry.kind === 'refused') return entry.message
      if (entry.kind === 'slope') return VARYING_ENTRY_TEXTS.slopeOnSeveral
      if (entry.kind === 'length' && entry.millimeters < 0) return VARYING_TEXTS.negative
      const value: PdfSketchEdgePoints = {
        fieldId: field.fieldId,
        end: row.end,
        value: entry.kind === 'blank' ? null : entry.millimeters,
      }
      sendSketchEdges(send, SKETCH_EDGE_POINTS_FIELD, target.refs(), value)
      return null
    },
    enter: { preventDefault: true, commit: false, blur: true },
    escape: { preventDefault: true, stopPropagation: true },
    ignoreComposing: true,
    clearErrorOnChange: true,
  })
  const target = useSketchEdgeRowTarget(field.refs, text.draft !== null)
  // What could not be read was for the edges of its focus: the blur let them go.
  useEffect(() => {
    if (text.error) text.cancel()
  }, [field.refs])
  return (
    <SketchEdgeRow
      title={row.title}
      target={target}
      error={text.error ?? row.flagged}
      description={held ? undefined : row.end === 'both' ? SHARED_ENDS_HINT : SHARED_END_HINT}
    >
      {held ? (
        <FieldInputAdapter
          kind="text"
          aria-label={row.title}
          readOnly
          placeholder={row.placeholder}
          value={row.value}
        />
      ) : (
        <FieldInputAdapter
          kind="text"
          aria-label={row.title}
          aria-invalid={!!text.error}
          spellCheck={false}
          placeholder={row.placeholder}
          {...text.inputProps}
        />
      )}
    </SketchEdgeRow>
  )
}

/**
 * Varies depths: each varying field's rows, read only where a slope arrow holds it, and the fields
 * that can vary with Varies to turn on, held until Finish. An area's only. The rows do not offer
 * picking a neighbour.
 */
function SketchEdgeDepthRows({ edges, send }: SketchEdgeRowProps) {
  const depths = edges.depths
  if (!depths) return null
  return (
    <>
      {depths.fields.map((field) => (
        <Fragment key={field.fieldId}>
          {field.rows.map((row) => (
            <SketchEdgeDepthRow
              key={row.title}
              field={field}
              row={row}
              length={depths.length}
              send={send}
            />
          ))}
          {field.held ? <FieldNote>{field.held}</FieldNote> : null}
        </Fragment>
      ))}
      {depths.offers.map(({ fieldId, name }) => (
        <FieldPanelRow
          key={fieldId}
          title={name}
          labelActions={
            <VariesIconButton
              name={name}
              on={false}
              locked={false}
              onToggle={() =>
                send({ type: 'typed', input: { field: SKETCH_EDGE_VARIES_FIELD, value: fieldId } })
              }
            />
          }
        >
          <output data-sketch-edge-constant={fieldId}>Constant</output>
        </FieldPanelRow>
      ))}
    </>
  )
}

/** The rows in order. A row with nothing to show returns null. */
const SKETCH_EDGE_ROWS: readonly ComponentType<SketchEdgeRowProps>[] = [
  SketchEdgeLengthRow,
  SketchEdgeTagsRow,
  SketchEdgeSideSlopeRow,
  SketchEdgeDepthRows,
]

/** A memo: the app renders on every pointer move of a session, and `edges` changes on a commit. */
export const PdfSketchEdgeSection = memo(function PdfSketchEdgeSection({
  edges,
  send,
}: SketchEdgeRowProps) {
  return (
    <InspectorSection title="Selected edges">
      {SKETCH_EDGE_ROWS.map((Row, index) => (
        <Row key={index} edges={edges} send={send} />
      ))}
    </InspectorSection>
  )
})
