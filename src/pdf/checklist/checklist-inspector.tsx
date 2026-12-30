/**
 * The selected checklist item in the Inspector (the Checklist item row): Status (a select of five),
 * Note; for an assumption its allowance (the formula in the shared `FormulaField` with conditions
 * and category sets as badges and the live result as its preview, the condition it is written to,
 * the inputs as number rows with an `OverrideDot` against the guide's values), the qualification
 * text, the linked markups, and the untagged markups as a `FieldNote`, with Select untagged in the
 * panel's footer strip. Every change is one step (the PDF's, or the Set's in a Set).
 */
import { Link2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { PDF_ONLY } from '../../config/app-edition'
import {
  CHECKLIST_STATUS_LABELS,
  CHECKLIST_STATUSES,
  type ChecklistMarkupRef,
  type ChecklistStatus,
} from '../../guides'
import { Button } from '../../ui/components/button'
import { TreeRow } from '../../ui/components/tree-row'
import { FieldNote, FieldPanelFooter } from '../../ui/field-panel'
import type { FormulaToken } from '../../ui/formula-field/formula-field'
import { InspectorSection } from '../../ui/inspector-section'
import { PdfNumberField, PdfOutputRow, PdfSelectField, PdfTextField } from '../inspector/fields'
import { PdfFormulaField } from '../inspector/formula-field-row'
import { isTakeoffKind } from '../model/takeoff'
import { ALLOWANCE_FORMULA_SYNTAX, sameAllowance } from './allowance'
import type { ChecklistRow } from './checklist'
import { ChecklistStatusIcon, formatQuantity } from './checklist-section'
import type { PdfChecklistModel } from './use-checklist'

const known = <V,>(value: V) => ({ value, mixed: false })

export function ChecklistItemInspector({
  checklist,
  row,
  onSelectMarkups,
}: {
  checklist: PdfChecklistModel
  row: ChecklistRow
  onSelectMarkups(ids: string[]): void
}) {
  const [error, setError] = useState<string | null>(null)
  const { item, entry } = row
  const pdf = checklist.owner.pdf
  /** Runs an async write; its refusal shows at the top. */
  const act = (write: Promise<string | null>): null => {
    void write.then(setError)
    return null
  }
  const evaluation = checklist.evaluate(row)
  const tokens = useMemo<FormulaToken[]>(() => {
    const out: FormulaToken[] = []
    const seen = new Set<string>()
    const add = (token: FormulaToken) => {
      const key = `${token.kind}:${token.name.toLowerCase()}`
      if (!seen.has(key)) {
        seen.add(key)
        out.push(token)
      }
    }
    for (const input of entry?.inputs ?? [])
      add({
        kind: 'variable',
        id: input.name,
        name: input.name,
        group: 'Inputs',
        ...(input.unit ? { unit: input.unit } : {}),
        ...(input.note ? { description: input.note } : {}),
      })
    for (const type of pdf.records.measurementTypes)
      if (isTakeoffKind(type.kind))
        add({ kind: 'condition', id: type.id, name: type.name, group: 'Conditions' })
    // The choice fields: what an allowance filters by.
    for (const field of pdf.records.fields ?? [])
      if (field.kind === 'choice')
        add({ kind: 'category', id: field.id, name: field.name, group: 'Fields' })
    for (const set of entry?.categorySets ?? [])
      add({
        kind: 'category',
        id: `guide:${set.name}`,
        name: set.name,
        group: 'Fields',
        description: `Declared by the guide: ${set.values.join(', ')}`,
      })
    return out
  }, [entry, pdf])
  const linked = item.markups ?? []
  const onPdf = (refs: readonly ChecklistMarkupRef[]) =>
    refs.filter((ref) => checklist.onView(ref)).map((ref) => ref.markupId)
  const statuses = CHECKLIST_STATUSES.filter(
    (status) => status !== 'assumed' || entry?.kind === 'assumption' || item.status === 'assumed',
  )
  const resultText = (quantity: number | undefined, unit?: string) =>
    quantity === undefined ? '—' : `${formatQuantity(quantity)}${unit ? ` ${unit}` : ''}`
  const stale =
    item.status === 'assumed' &&
    !!evaluation &&
    evaluation.quantity !== undefined &&
    !sameAllowance(item.allowance, evaluation)
  const conditions = pdf.records.measurementTypes.filter((type) => isTakeoffKind(type.kind))
  return (
    <div data-checklist-inspector={item.id}>
      {error && (
        <FieldNote role="alert" className="px-3 pt-2 text-destructive">
          {error}
        </FieldNote>
      )}
      <InspectorSection title="Item">
        <PdfSelectField<ChecklistStatus>
          label="Status"
          state={known(item.status)}
          options={statuses.map((status) => ({
            value: status,
            label: CHECKLIST_STATUS_LABELS[status],
            sample: <ChecklistStatusIcon status={status} />,
          }))}
          onCommit={(status) => act(checklist.resolve({ itemId: item.id, status }))}
        />
        <PdfTextField
          label="Note"
          state={known(item.note ?? '')}
          description={item.status === 'rfi' ? 'The question to ask.' : undefined}
          onCommit={(note) =>
            act(checklist.resolve({ itemId: item.id, status: item.status, note: note || null }))
          }
        />
        <PdfOutputRow label="Guide" value={`${row.guideName} · ${row.kindLabel}`} />
        {entry && <FieldNote className="px-3 pb-2">{entry.summary}</FieldNote>}
        {row.needsOwner && (
          <FieldNote className="px-3 pb-2 text-[var(--severity-warning-fg)]">
            Placeholder text: the guide’s entry awaits its author.
          </FieldNote>
        )}
      </InspectorSection>
      {entry?.allowance && (
        <InspectorSection title="Allowance">
          <PdfFormulaField
            label="Formula"
            state={known(entry.allowance.formula)}
            syntax={ALLOWANCE_FORMULA_SYNTAX}
            tokens={tokens}
            functions="takeoff"
            preview={() =>
              evaluation?.quantity !== undefined
                ? `= ${resultText(evaluation.quantity, evaluation.unit)} on the takeoff`
                : (evaluation?.error ?? null)
            }
            onCommit={(formula) => act(checklist.setAllowance(row, { formula }))}
          />
          {checklist.allowancesPartial && (
            <FieldNote className="px-3 pb-2">{checklist.allowancesPartial}</FieldNote>
          )}
          <PdfSelectField
            label="Written to"
            description={`The condition the allowance is taken off as${PDF_ONLY ? '' : ' (bound to the estimate)'}.`}
            state={known(entry.allowance.condition ?? '')}
            options={[
              { value: '', label: 'Checklist only' },
              ...conditions.map((type) => ({ value: type.name, label: type.name })),
            ]}
            onCommit={(condition) =>
              act(checklist.setAllowance(row, { condition: condition || null }))
            }
          />
          {(entry.inputs ?? []).map((input) => {
            const project = item.inputs?.[input.name]
            return (
              <PdfNumberField
                key={input.name}
                label={input.name}
                unit={input.unit}
                state={known(project ?? input.value)}
                {...(input.note ? { description: input.note } : {})}
                override={{
                  active: project !== undefined,
                  label: input.name,
                  from: 'guide',
                  onReset: () =>
                    act(
                      checklist.resolve({
                        itemId: item.id,
                        status: item.status,
                        inputs: { [input.name]: null },
                      }),
                    ),
                }}
                onCommit={(value) =>
                  act(
                    checklist.resolve({
                      itemId: item.id,
                      status: item.status,
                      inputs: { [input.name]: value },
                    }),
                  )
                }
              />
            )
          })}
          <PdfOutputRow
            label="Result"
            value={resultText(evaluation?.quantity, evaluation?.unit)}
            description="On the takeoff now."
          />
          {item.allowance && (
            <PdfOutputRow
              label="Saved"
              value={resultText(item.allowance.quantity, item.allowance.unit)}
              description={`Evaluated ${new Date(item.allowance.evaluatedAt).toLocaleString()}`}
            />
          )}
          {evaluation?.error && (
            <FieldNote role="status" className="px-3 pb-2 text-destructive">
              {evaluation.error}
            </FieldNote>
          )}
          {evaluation?.warnings.map((warning) => (
            <FieldNote
              key={warning}
              role="status"
              className="px-3 pb-2 text-[var(--severity-warning-fg)]"
            >
              {warning}
            </FieldNote>
          ))}
          {!!evaluation?.untagged.length && (
            <FieldNote
              role="status"
              data-checklist-untagged=""
              className="px-3 pb-2 text-[var(--severity-warning-fg)]"
            >
              {evaluation.untagged.length} markup(s) have no value in a category set the formula
              filters by: tag them before resolving.
            </FieldNote>
          )}
          {stale && (
            <FieldNote className="px-3 pb-2">
              The takeoff changed since the allowance was saved.
            </FieldNote>
          )}
          <FieldPanelFooter>
            {!!evaluation?.untagged.length && (
              <Button
                variant="ghost"
                size="xs"
                disabled={!onPdf(evaluation.untagged).length}
                onClick={() => onSelectMarkups(onPdf(evaluation.untagged))}
              >
                Select untagged
              </Button>
            )}
            {stale && (
              <Button variant="ghost" size="xs" onClick={() => act(checklist.reevaluate(row))}>
                Re-evaluate
              </Button>
            )}
          </FieldPanelFooter>
        </InspectorSection>
      )}
      {row.qualification !== undefined && (
        <InspectorSection title="Qualification">
          <FieldNote className="px-3 py-2 whitespace-pre-wrap" data-checklist-qualification="">
            {row.qualification}
          </FieldNote>
          {!PDF_ONLY && (
            <FieldNote className="px-3 pb-2">
              Assumed: offered to the bound estimate as a qualification.
            </FieldNote>
          )}
        </InspectorSection>
      )}
      <InspectorSection title="Linked markups" fieldPanel={false}>
        <div className="flex flex-col py-1">
          {linked.map((ref) => {
            const here = checklist.onView(ref)
            const markup = here
              ? pdf.records.markups.find((candidate) => candidate.id === ref.markupId)
              : undefined
            return (
              <TreeRow
                key={`${ref.documentId}:${ref.markupId}`}
                compact
                icon={<Link2 aria-hidden="true" />}
                label={markup ? (markup.subject ?? markup.kind) : ref.markupId}
                secondary={here ? (markup ? undefined : 'deleted') : 'another PDF of the project'}
                onClick={here && markup ? () => onSelectMarkups([ref.markupId]) : undefined}
              />
            )
          })}
          {!linked.length && (
            <FieldNote className="px-3 py-1">
              None. Select markups on the page, then Link selected markups in the item’s ⋯ menu.
            </FieldNote>
          )}
          <div className="flex gap-1 px-3 py-1">
            {linked.length > 0 && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() =>
                  act(checklist.resolve({ itemId: item.id, status: item.status, markups: [] }))
                }
              >
                Unlink all
              </Button>
            )}
          </div>
        </div>
      </InspectorSection>
    </div>
  )
}
