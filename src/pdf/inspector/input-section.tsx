/**
 * The Inspector's **Belongs to** section: which condition the selected objects belong to, over
 * their condition's. The Inputs section that lived here is the Fields section now
 * (`field-section.tsx`).
 */
import { InspectorSection } from '../../ui/inspector-section'
import { setMarkupHostMutation } from '../commands/inputs'
import { PdfSelectField } from './fields'
import type { PdfHostFieldState } from './input-fields'
import type { PdfRunCommand } from './run-command'

/** Which condition the selected objects belong to, over their condition's. */
export function PdfHostSection({ host, run }: { host: PdfHostFieldState; run: PdfRunCommand }) {
  return (
    <InspectorSection title="Belongs to">
      <PdfSelectField
        label="Condition"
        description="What this deducts from. Its size is read from that condition."
        state={{ value: host.value, mixed: host.value === undefined }}
        options={host.options}
        disabled={host.locked}
        override={{
          active: host.own,
          label: 'Belongs to',
          from: 'condition',
          disabled: host.locked,
          onReset: () => void run(setMarkupHostMutation(host.ids, null)),
        }}
        onCommit={(value) => run(setMarkupHostMutation(host.ids, value))}
      />
    </InspectorSection>
  )
}
