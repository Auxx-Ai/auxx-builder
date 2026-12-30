/**
 * The Inspector's **Edges** section for areas, perimeters and Linears (`edge-fields.ts`). With
 * edges picked on the canvas: their count and total length; their values are the Fields section's
 * rows (the target then the edges). With no edge picked: the selected markups' edge length per tag
 * and untagged, read only, and how to pick edges.
 */
import { Fragment } from 'react'
import { FieldNote, FieldPanelRow } from '../../ui/field-panel'
import { InspectorSection } from '../../ui/inspector-section'
import { edgeCountLabel, type PdfEdgeFieldStates } from './edge-fields'

export const EDGE_PICK_HINT = 'Click an edge to tag it; ⇧ adds, ⇧ double-click takes its loop.'
export const NO_EDGE_SETS_NOTE =
  'No field applies to edges. In Fields, turn on edges for a choice field with tags.'

export function PdfEdgeSection({ fields }: { fields: PdfEdgeFieldStates }) {
  if (fields.mode === 'summary')
    return (
      <InspectorSection title="Edges">
        {fields.lines.map((line, index) => (
          <Fragment key={`${line.set ?? ''}\u0000${line.label}\u0000${index}`}>
            <FieldPanelRow title={line.set ? `${line.set}: ${line.label}` : line.label}>
              <output data-edge-length={line.label}>
                {line.color && (
                  <span
                    aria-hidden="true"
                    className="me-1.5 inline-block size-2.5 rounded-sm border"
                    style={{ background: line.color }}
                  />
                )}
                {line.length}
              </output>
            </FieldPanelRow>
          </Fragment>
        ))}
        <FieldNote>{fields.hasSets ? EDGE_PICK_HINT : NO_EDGE_SETS_NOTE}</FieldNote>
      </InspectorSection>
    )
  // The picked edges' values are the Fields section's rows.
  return (
    <InspectorSection title="Edges">
      <FieldPanelRow title="Selected">
        <output data-edge-selection="">
          {edgeCountLabel(fields.edges.length)} · {fields.length}
        </output>
      </FieldPanelRow>
    </InspectorSection>
  )
}
