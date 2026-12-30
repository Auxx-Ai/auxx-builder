import type { ReactNode } from 'react'
import { Section, type SectionProps } from './components/section'
import { FieldPanel } from './field-panel'
import { inspectorFieldPanel } from './field-panel-presets'

/**
 * An inspector `<Section>`, normally around one field panel with the inspector preset. List-like
 * sections can opt out of the panel while keeping the shared section header and collapse behavior.
 */
export function InspectorSection({
  children,
  fieldPanel = true,
  ...section
}: SectionProps & { fieldPanel?: boolean }) {
  return (
    <Section {...section}>
      {fieldPanel ? <FieldPanel {...inspectorFieldPanel}>{children}</FieldPanel> : children}
    </Section>
  )
}

/**
 * A titled part of a section, laid out as the `InspectorSection` it stands in for (In this view,
 * Layers and Drawing inside View and source): a small heading with its actions at the end, then the
 * content, in a field panel unless `fieldPanel` is false. Not collapsible: the section around it
 * is.
 */
export function InspectorSubgroup({
  title,
  actions,
  fieldPanel = true,
  children,
}: {
  title: string
  actions?: ReactNode
  fieldPanel?: boolean
  children?: ReactNode
}) {
  return (
    <div data-slot="inspector-subgroup" data-subgroup={title} className="flex flex-col">
      <div className="flex h-7 items-center justify-between gap-2 px-1 text-xs font-medium text-muted-foreground">
        <span role="heading" aria-level={4}>
          {title}
        </span>
        {actions && <div className="flex items-center gap-1">{actions}</div>}
      </div>
      {fieldPanel ? <FieldPanel {...inspectorFieldPanel}>{children}</FieldPanel> : children}
    </div>
  )
}
