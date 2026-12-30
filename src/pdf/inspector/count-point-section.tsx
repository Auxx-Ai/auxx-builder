/**
 * The Inspector's Count section: the condition's Shape and size (read-only) and, for the selected
 * points of the count, Mark and Rotation. The fields come from `countPointFieldStates`; each edit
 * is one `setCountPointValuesMutation`.
 */
import { InspectorSection } from '../../ui/inspector-section'
import { setCountPointValuesMutation } from '../commands/count-points'
import { PdfNumberField, PdfOutputRow, PdfTextField } from './fields'
import { type PdfCountPointFieldStates, rotationRadOfDegrees } from './count-point-fields'
import type { PdfRunCommand } from './run-command'

export function PdfCountPointSection({
  fields,
  run,
}: {
  fields: PdfCountPointFieldStates
  run: PdfRunCommand
}) {
  const selection = { markupId: fields.markupId, indexes: fields.indexes }
  const readOnly = fields.locked
  return (
    <InspectorSection title="Count">
      <PdfOutputRow
        label="Shape"
        value={fields.shape}
        description="The condition's: change it in the condition."
      />
      {fields.size && (
        <PdfOutputRow label="Size" value={fields.size} description="The condition's real size." />
      )}
      {fields.pointsText && <PdfOutputRow label="Selected" value={fields.pointsText} />}
      {fields.mark && (
        <PdfTextField
          label="Mark"
          description="A name for the selected point, such as B-4."
          state={fields.mark}
          disabled={readOnly}
          onCommit={(mark) => run(setCountPointValuesMutation(selection, { mark }))}
        />
      )}
      {fields.rotationDeg && (
        <PdfNumberField
          label="Rotation"
          description="Counterclockwise from the page's horizontal; the width runs along it."
          state={fields.rotationDeg}
          unit="°"
          step={15}
          disabled={readOnly}
          onCommit={(degrees) =>
            run(
              setCountPointValuesMutation(selection, {
                rotationRad: rotationRadOfDegrees(degrees),
              }),
            )
          }
        />
      )}
    </InspectorSection>
  )
}
