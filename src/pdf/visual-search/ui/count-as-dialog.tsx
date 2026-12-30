/**
 * Count as: the condition the hits that are in become (an existing count condition, or New
 * condition named from the tag or "Symbol 1" with the template's picture beside it), sized when the
 * template is round or rectangular, and how tags split them: One condition per tag (default) or One
 * condition with marks. Apply writes in one undo step; a refusal stays in the dialog.
 */
import { PDF_VISUAL_SEARCH } from '../../../config/pdf-policy'
import { useState } from 'react'
import { Button } from '../../../ui/components/button'
import { DialogFooter } from '../../../ui/components/dialog'
import { DialogNav } from '../../../ui/components/dialog-nav'
import { Kbd, KbdSubmit } from '../../../ui/components/kbd'
import { EditorDialog } from '../../../ui/editor-dialog-frame'
import { FieldInputAdapter } from '../../../ui/field-input-adapter'
import { Checkbox } from '../../../ui/components/checkbox'
import { FieldPanel, FieldPanelRow } from '../../../ui/field-panel'
import type { PdfCountFootprint } from '../../measure/count-footprint'
import { type CountAsCondition, type CountAsMarks, DEFAULT_COUNT_AS_MARKS } from '../count-as'
import { conditionNameFor } from '../marks'
import { SegmentsPicture } from './symbol-picture'

const NEW = '__new__'

export type CountAsApply = (choice: {
  condition: CountAsCondition
  marks: CountAsMarks
}) => Promise<string | null>

export interface CountAsRequest {
  /** The template's segments for its picture. */
  templateSegments: readonly number[]
  /** The document's count conditions. */
  conditions: readonly { id: string; name: string }[]
  /** The hits that are in, their sheets and their marks ("D1" 42…; '' unmarked). */
  hitCount: number
  sheetCount: number
  marks: readonly { mark: string; count: number }[]
  /** The name of New condition: the tag, else "Symbol n". */
  defaultName: string
  /** The template's round or rectangular footprint at the scale of its page; null: none. */
  footprint: PdfCountFootprint | null
}

const footprintText = (footprint: PdfCountFootprint) =>
  footprint.shape === 'round'
    ? `Round, ⌀ ${Math.round(footprint.diameterMm)} mm`
    : `Rectangular, ${Math.round(footprint.widthMm)} × ${Math.round(footprint.lengthMm)} mm`

export function CountAsDialog({
  request,
  onCancel,
  onApply,
}: {
  request: CountAsRequest | null
  onCancel: () => void
  /** Writes; a refusal to show, or null once written (the caller closes the dialog). */
  onApply: CountAsApply
}) {
  return (
    <EditorDialog open={!!request} onOpenChange={(open) => !open && onCancel()}>
      <DialogNav
        title="Count as"
        description="Write the hits that are in as count markups, one per sheet."
        crumbs={[{ label: 'Count as' }]}
      />
      {request && <CountAsContents request={request} onCancel={onCancel} onApply={onApply} />}
    </EditorDialog>
  )
}

function CountAsContents({
  request,
  onCancel,
  onApply,
}: {
  request: CountAsRequest
  onCancel: () => void
  onApply: CountAsApply
}) {
  const [working, setWorking] = useState(false)
  const [conditionId, setConditionId] = useState<string>(NEW)
  const [name, setName] = useState(request.defaultName)
  const [sized, setSized] = useState(!!request.footprint)
  const [marks, setMarks] = useState<CountAsMarks>(DEFAULT_COUNT_AS_MARKS)
  const [failure, setFailure] = useState<string | null>(null)
  const tagged = request.marks.filter((entry) => entry.mark)
  const isNew = conditionId === NEW
  const baseName = isNew
    ? name.trim()
    : (request.conditions.find((c) => c.id === conditionId)?.name ?? '')
  const apply = async () => {
    if (working) return
    if (isNew && !name.trim()) return setFailure('A condition needs a name.')
    const condition: CountAsCondition = isNew
      ? { kind: 'new', name: name.trim(), footprint: sized ? request.footprint : null }
      : { kind: 'existing', typeId: conditionId }
    setWorking(true)
    const refusal = await onApply({ condition, marks })
    setWorking(false)
    setFailure(refusal)
  }
  const sheets = request.sheetCount === 1 ? '1 sheet' : `${request.sheetCount} sheets`
  return (
    <>
      <div className="flex items-start gap-4 px-5 py-3">
        <SegmentsPicture
          segments={request.templateSegments}
          sizePx={PDF_VISUAL_SEARCH.ui.templatePicturePx}
          label="Template"
        />
        <div className="min-w-0 flex-1">
          <p className="mb-2 text-sm" data-testid="pdf-visual-search-count-summary">
            {request.hitCount} {request.hitCount === 1 ? 'hit' : 'hits'} on {sheets}
            {tagged.length
              ? `: ${tagged
                  .slice(0, 6)
                  .map((entry) => `${entry.mark} ${entry.count}`)
                  .join(', ')}`
              : ''}
          </p>
          <FieldPanel orientation="horizontal" defaultLabelWidth={110}>
            <FieldPanelRow title="Condition">
              <FieldInputAdapter
                kind="select"
                aria-label="Condition"
                value={conditionId}
                onValueChange={setConditionId}
              >
                <option value={NEW}>New condition</option>
                {request.conditions.map((condition) => (
                  <option key={condition.id} value={condition.id}>
                    {condition.name}
                  </option>
                ))}
              </FieldInputAdapter>
            </FieldPanelRow>
            {isNew && (
              <FieldPanelRow title="Name">
                <FieldInputAdapter
                  aria-label="Condition name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </FieldPanelRow>
            )}
            {isNew && request.footprint && (
              <FieldPanelRow
                title="Sized count"
                description={`The symbol's outline: ${footprintText(request.footprint)}.`}
              >
                <div className="flex h-7 items-center px-2">
                  <Checkbox
                    aria-label="Sized count"
                    checked={sized}
                    onCheckedChange={(checked) => setSized(checked === true)}
                  />
                </div>
              </FieldPanelRow>
            )}
            {tagged.length > 0 && (
              <FieldPanelRow
                title="Tags"
                description={
                  marks === 'per-mark'
                    ? `Counted as ${tagged
                        .slice(0, 3)
                        .map((entry) => conditionNameFor(baseName || 'Symbol', entry.mark))
                        .join(', ')}${tagged.length > 3 ? '…' : ''}; each point keeps its mark.`
                    : 'Every hit in one condition; each point keeps its mark.'
                }
              >
                <FieldInputAdapter
                  kind="select"
                  aria-label="Tags"
                  value={marks}
                  onValueChange={(value) => setMarks(value as CountAsMarks)}
                >
                  <option value="per-mark">One condition per tag</option>
                  <option value="with-marks">One condition with marks</option>
                </FieldInputAdapter>
              </FieldPanelRow>
            )}
          </FieldPanel>
        </div>
      </div>
      <DialogFooter className="shrink-0 border-t px-4 py-1 sm:flex-col sm:items-stretch">
        {failure && (
          <p role="alert" className="error">
            {failure}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" size="sm" aria-label="Cancel" onClick={onCancel}>
            Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
          <Button
            data-dialog-submit
            variant="outline"
            size="sm"
            aria-label="Count"
            disabled={working}
            onClick={() => void apply()}
          >
            Count <KbdSubmit variant="outline" size="sm" />
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}
