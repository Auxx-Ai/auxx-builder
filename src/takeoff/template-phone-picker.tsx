/**
 * The takeoff template editor's pages and family tree as one picker in its bar on a phone, where
 * the sidebar that holds them is not drawn.
 */
import { DialogSidebarNarrow } from '../ui/dialog-sidebar-phone'
import { templateTreeRows } from './contract/template-edits'
import type { TakeoffTemplate } from './contract/template'
import { CATEGORIES, SUMMARY, type TemplateEditing } from './template-editing'

/** The pages above the family tree. */
export const TEMPLATE_PAGES = [
  { value: SUMMARY, label: 'Summary' },
  { value: CATEGORIES, label: 'Fields' },
]

export function TemplatePhonePicker({
  template,
  editing,
}: {
  template: TakeoffTemplate
  editing: TemplateEditing
}) {
  return (
    <DialogSidebarNarrow
      aria-label="Takeoff template"
      items={[
        ...TEMPLATE_PAGES,
        ...templateTreeRows(template).map((row) => ({
          value: row.id,
          label: `${'\u2003'.repeat(row.depth)}${row.name}`,
        })),
      ]}
      value={editing.picked.node?.id ?? editing.picked.shown}
      onValueChange={(id) =>
        TEMPLATE_PAGES.some((page) => page.value === id)
          ? editing.showPane(id)
          : editing.selectNode(id)
      }
    />
  )
}
