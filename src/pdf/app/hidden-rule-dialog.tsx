/**
 * Apply to sheets: a preset hidden on one sheet goes on others as a rule of the tab's set. All
 * pages stays live, so a sheet added later takes it too. The picker does not start on All: a notes
 * or schedule sheet loses all its text to Hide tags and text.
 */
import { useState } from 'react'
import { Notice } from '../../ui/components/notice'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { type PdfPageTarget, resolvePageTarget } from '../commands/page-target'
import type { PdfDocument } from '../model/document'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import { PdfPagePicker } from './page-picker'

/** What opens the dialog: a preset's row. */
export interface PdfHiddenRuleRequest {
  key: string
  label: string
}

export interface PdfHiddenRuleDialogProps {
  request: PdfHiddenRuleRequest | null
  onClose: () => void
  document: Pick<PdfDocument, 'pages'>
  currentPageId: string | null
  selectedPageIds: readonly string[]
  onApply: (key: string, pages: 'all' | readonly string[]) => void
}

export function PdfHiddenRuleDialog(props: PdfHiddenRuleDialogProps) {
  const { request, onClose } = props
  return (
    <PdfDialog
      open={!!request}
      onOpenChange={(open) => open || onClose()}
      title="Apply to sheets"
      description="Hide the same kind of items on other sheets, in this tab, until you reset it."
    >
      {request && <Contents {...props} request={request} />}
    </PdfDialog>
  )
}

function Contents({
  request,
  onClose,
  document,
  currentPageId,
  selectedPageIds,
  onApply,
}: PdfHiddenRuleDialogProps & { request: PdfHiddenRuleRequest }) {
  const [target, setTarget] = useState<PdfPageTarget>(
    selectedPageIds.length ? { kind: 'selected' } : { kind: 'picked', pageIds: [] },
  )
  const [error, setError] = useState('')
  const submit = () => {
    if (target.kind === 'all') {
      onApply(request.key, 'all')
      return onClose()
    }
    const pages = resolvePageTarget(document, target, {
      currentPageId: currentPageId ?? '',
      selectedPageIds,
    })
    if (!pages.ok) return setError(pages.error)
    onApply(request.key, pages.pageIds)
    onClose()
  }
  return (
    <>
      <PdfDialogBody>
        <FieldPanel orientation="horizontal">
          <FieldPanelRow title="Hide">
            <span className="text-sm">{request.label}</span>
          </FieldPanelRow>
          <FieldPanelRow title="On">
            <PdfPagePicker
              value={target}
              onChange={setTarget}
              selectedCount={selectedPageIds.length}
              selectedPageIds={selectedPageIds}
              hideThisPage
            />
          </FieldPanelRow>
        </FieldPanel>
        {target.kind === 'all' && (
          <Notice>Notes and schedule sheets lose what this hides too.</Notice>
        )}
      </PdfDialogBody>
      <PdfDialogActions error={error} onCancel={onClose} submitLabel="Apply" onSubmit={submit} />
    </>
  )
}
