/**
 * A formula row of the PDF Inspector and dialogs: the shared `FormulaField` (names as badges, the
 * `[` picker, live problems, a preview) on a `FieldPanelRow`, with `PdfTextField`'s contract: one
 * value or Mixed (empty, placeholder "Mixed"), `onCommit` on Enter or blur only for a real edit,
 * its returned refusal shown under the field. The text is saved as typed (UI11). The tokens, syntax
 * and check are built by the caller (`src/pdf`); the field in `src/ui/formula-field` knows nothing
 * of the PDF app.
 */
import type { ReactNode } from 'react'
import type { FormulaFunctionDialect, FormulaSyntax } from '../../formula/formula'
import { FieldPanelRow } from '../../ui/field-panel'
import {
  FormulaField,
  type FormulaFieldProblem,
  type FormulaToken,
} from '../../ui/formula-field/formula-field'
import { MIXED_PLACEHOLDER } from '../../ui/measurement-field'
import type { PdfFieldState } from './markup-fields'

export interface PdfFormulaFieldProps {
  label: string
  state: PdfFieldState<string>
  disabled?: boolean
  /** A short hint; the picker lists the names and functions. */
  description?: string
  syntax: FormulaSyntax
  tokens: readonly FormulaToken[]
  functions: FormulaFunctionDialect
  check?: (text: string) => readonly FormulaFieldProblem[]
  preview?: (text: string) => ReactNode
  placeholder?: string
  /** A real edit; answers the refusal or null. */
  onCommit: (text: string) => string | null
}

export function PdfFormulaField({
  label,
  state,
  disabled,
  description,
  syntax,
  tokens,
  functions,
  check,
  preview,
  placeholder,
  onCommit,
}: PdfFormulaFieldProps) {
  const shown = state.mixed ? '' : (state.value ?? '')
  return (
    <FieldPanelRow title={label} description={description}>
      <FormulaField
        aria-label={label}
        value={shown}
        syntax={syntax}
        tokens={tokens}
        functions={functions}
        check={check}
        preview={preview}
        disabled={disabled}
        look="row"
        placeholder={state.mixed ? MIXED_PLACEHOLDER : placeholder}
        onCommit={onCommit}
      />
    </FieldPanelRow>
  )
}
