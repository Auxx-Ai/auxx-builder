/**
 * The Inspector's Form field section (`FORM-e`): with a form field focused on the page, its full
 * name, kind, Required and Read-only flags, and a value control that makes the same edit as the
 * field layer (one undo step, nothing when unchanged). It is the list-like route to a field's value
 * on small screens.
 */
import type { PdfFormField } from '../forms/field-cache'
import {
  commitFormValue,
  formFieldEditable,
  formValueChecked,
  formValueChoices,
  formValueRadio,
  formValueText,
  SIGNATURE_FIELD_TOOLTIP,
  shownFormValue,
} from '../forms/field-values'
import type { PdfFormValue, PdfFormValues } from '../model/form'
import { InspectorSection } from '../../ui/inspector-section'
import {
  PdfCheckboxField,
  type PdfFieldOption,
  PdfOutputRow,
  PdfSelectField,
  PdfTextField,
} from './fields'
import type { PdfRunCommand } from './run-command'

const KIND_LABELS: Record<PdfFormField['kind'], string> = {
  text: 'Text',
  checkbox: 'Checkbox',
  radio: 'Radio buttons',
  dropdown: 'Dropdown',
  listbox: 'List box',
  signature: 'Signature',
  button: 'Button',
}

const one = <V,>(value: V) => ({ value, mixed: false })

export function PdfFormFieldSection({
  field,
  values,
  run,
  readOnly = false,
  readOnlyReason,
}: {
  field: PdfFormField
  /** The document's form values (`records.formValues`). */
  values: PdfFormValues | undefined
  run: PdfRunCommand
  /** The document is view only, or the form cannot be filled. */
  readOnly?: boolean
  /** Why the form cannot be filled (an encrypted file, F11), shown with the Read-only flag. */
  readOnlyReason?: string
}) {
  const disabled = readOnly || !formFieldEditable(field)
  const value = shownFormValue(field, values)
  const commit = (next: PdfFormValue) => commitFormValue(run, field, values, next)
  const options: PdfFieldOption<string>[] = (field.options ?? []).map((option) => ({
    value: option.exportValue,
    label: option.label || option.exportValue,
  }))
  const radios: PdfFieldOption<string>[] = [
    ...new Set(field.widgets.flatMap((widget) => (widget.onValue ? [widget.onValue] : []))),
  ].map((onValue) => ({ value: onValue, label: onValue }))
  return (
    <InspectorSection title="Form field">
      <PdfOutputRow label="Field name" value={field.name} />
      <PdfOutputRow label="Field kind" value={KIND_LABELS[field.kind]} />
      <PdfOutputRow label="Required" value={field.required ? 'Yes' : 'No'} />
      <PdfOutputRow
        label="Read-only"
        value={field.readOnly || readOnlyReason ? 'Yes' : 'No'}
        description={readOnlyReason ?? 'A read-only field is shown but cannot be filled.'}
      />
      {field.kind === 'text' && (
        <PdfTextField
          label="Value"
          state={one(formValueText(value))}
          disabled={disabled}
          onCommit={(text) => commit(text)}
        />
      )}
      {field.kind === 'checkbox' && (
        <PdfCheckboxField
          label="Checked"
          state={one(formValueChecked(value))}
          disabled={disabled}
          onCommit={(checked) => commit(checked)}
        />
      )}
      {field.kind === 'radio' && (
        <PdfSelectField
          label="Value"
          state={one(formValueRadio(value) ?? '')}
          options={radios}
          disabled={disabled}
          onCommit={(radio) => commit({ radio })}
        />
      )}
      {field.kind === 'dropdown' && (
        <PdfSelectField
          label="Value"
          state={one(formValueText(value))}
          options={options}
          disabled={disabled}
          onCommit={(choice) => commit(choice)}
        />
      )}
      {field.kind === 'dropdown' && field.editable && (
        <PdfTextField
          label="Typed value"
          description="This dropdown also takes text that is not one of its choices."
          state={one(formValueText(value))}
          disabled={disabled}
          onCommit={(text) => commit(text)}
        />
      )}
      {field.kind === 'listbox' && !field.multiSelect && (
        <PdfSelectField
          label="Value"
          state={one(formValueChoices(value)[0] ?? '')}
          options={options}
          disabled={disabled}
          onCommit={(choice) => commit([choice])}
        />
      )}
      {field.kind === 'listbox' &&
        field.multiSelect &&
        options.map((option) => {
          const chosen = formValueChoices(value)
          return (
            <PdfCheckboxField
              key={option.value}
              label={option.label}
              state={one(chosen.includes(option.value))}
              disabled={disabled}
              onCommit={(checked) =>
                commit(
                  checked
                    ? [...chosen.filter((v) => v !== option.value), option.value]
                    : chosen.filter((v) => v !== option.value),
                )
              }
            />
          )
        })}
      {(field.kind === 'signature' || field.kind === 'button') && (
        <PdfOutputRow
          label="Value"
          value="Not fillable"
          description={
            field.kind === 'signature'
              ? SIGNATURE_FIELD_TOOLTIP
              : 'Buttons run form scripts, which Auxx does not run.'
          }
        />
      )}
    </InspectorSection>
  )
}
