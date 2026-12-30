/**
 * The PDF's own action bar fields (`PdfAppStatusField`), drawn by the Inspector's compound rows in
 * their compact form: the Line row (`PdfLineStyleField`), the Fill (`PdfColorBarField`), the
 * Pattern (`PdfFillPatternField`), the text style row (`PdfTextStyleField`), the Label button
 * (`PdfLabelBarField`), a name typed in place, a switch, the Signature tool's dropdown
 * (`PdfSignatureField`), the **Fields** chip of the measure tools and of selected takeoff objects
 * (the One list picker, `value-list-picker.tsx`, a heading per choice field), its number rows with
 * their override dot, the breadcrumb while drilled into an item or an edge, and a zone's chip, the
 * same picker with one value in all. Passed as `renderField` to every PDF bar. Each part emits on
 * its own field name (`style.lineWidthPt`, `font.bold`, …) with the value the tools' readers take
 * (`applyStyleField`, `applyFontField`): a color of None as `none`.
 */
import { createContext, useContext, useEffect, useRef, useState, type RefObject } from 'react'
import type { HistoryMutation } from '../../shell/history/document-history'
import { Input } from '../../ui/components/input'
import { OverrideDot } from '../../ui/components/override-dot'
import { FieldSourceMark } from '../../ui/field-source-mark'
import { cn } from '../../ui/lib/utils'
import { addFieldChoiceMutation, addFieldMutation, editFieldMutation } from '../commands/field-list'
import { newPdfId, type PdfDocument } from '../model/document'
import { categoryKey } from '../model/zone'
import { fieldOf } from '../takeoff/field-list'
import { fieldNumberText, parseFieldNumber } from './status-entries'
import { ActionBarField } from '../../shell/ui/action-bar-field'
import type { StatusFieldEmit, StatusFieldRenderer } from '../../shell/ui/tool-status-bar'
import type { ColorPopoverOpacity } from '../../ui/color-popover/color-popover'
import { Switch } from '../../ui/components/switch'
import { useCommittedText } from '../../ui/use-committed-text'
import { FILL_PATTERN_BAR_FIELDS, NO_FILL_PATTERN } from '../model/fill-pattern-edit'
import type { PdfLabelLeader } from '../model/label-text'
import { PDF_LINE_ENDS } from '../model/markup'
import {
  PdfColorBarField,
  PdfFillPatternField,
  LineEndPopover,
  PdfLineStyleField,
  PdfNoteIconBarField,
  PdfTextStyleField,
} from '../inspector/fields'
import { lineEndOptions } from '../inspector/line-end-samples'
import { MAX_FONT_SIZE_PT } from '../inspector/markup-fields'
import { fieldRowMark } from '../inspector/field-rows'
import { fieldReadOnlyMessage } from '../model/field'
import {
  PdfFieldSourceActionsContext,
  SlopeArrowIconButton,
  VariesIconButton,
} from '../inspector/field-rows-view'
import { isElement } from '../../app-windows/dom-guards'
import { ARROW_TEXTS } from '../measure/varying-arrow'
import { VARYING_EDITOR_PLACEHOLDER, VARYING_VALUE_NOT_READ } from '../edit/varying-badges'
import { sketchArrowInput, type PdfSketchArrowInput } from '../measure/sketch/arrow-tool'
import { RadioTab, RadioTabItem } from '../../ui/components/radio-tab'
import { defaultUnitFor, formatDisplayLength } from '../../units/display'
import { parseLength } from '../../units/length'
import { formatSignedSlope, parseSignedSlope } from '../../units/slope'
import { PdfLabelBarField } from '../inspector/label-bar-field'
import { PdfRowsBarField } from '../inspector/rows-table-view'
import { PdfMatchFieldsChip } from './match-fields-chip'
import { SketchSimplifyButton } from '../../ui/sketch-simplify-button'
import { pdfSessionSimplify } from './session-simplify'
import { type SketchPointsMergeAt, SketchPointsButtons } from '../../ui/sketch-points-buttons'
import { ActionBarSplitButton } from '../../shell/ui/action-bar-split-button'
import { ActionBarButton } from '../../shell/ui/editor-action-status'
import {
  LABEL_FONT_BAR_PREFIX,
  LABEL_NONE_VALUE,
  LABEL_LEADER_BAR_FIELD,
  LABEL_ROTATION_BAR_FIELD,
  LABEL_TEXT_BAR_FIELD,
  type PdfLabelFontFieldStates,
} from '../markup-types/label-font-fields'
import {
  PdfEditTypeContext,
  PdfQuickConditionContext,
  PdfTypePickerField,
} from '../inspector/type-picker-field'
import {
  END_SIZE_AUTO,
  MEASUREMENT_TYPE_FIELD,
  TYPE_RESET_VALUE,
  TYPE_SAVE_NEW_VALUE,
  TYPE_UPDATE_VALUE,
} from '../selection-bar/resolve'
import { MEASURE_TYPE_FIELD } from '../tools/measure/chain/measure-tool-common'
import { NOTE_ICON_FIELD } from '../tools/note-bar-fields'
import { MARKUP_TOOL_TYPE_FIELD, MARKUP_TYPE_FIELD } from '../markup-types/tool-type'
import {
  categoryChipValue,
  edgeTagChipValue,
  FIELD_RESET_VALUE,
  fieldChipValue,
  type PdfAppStatusField,
  type PdfBarOpacity,
  type PdfBarOverride,
  type PdfCategoryValueStatusField,
  type PdfEdgeTagsStatusField,
  type PdfFieldChipOp,
  type PdfFieldCrumbStatusField,
  type PdfFieldRowsStatusField,
  type PdfFieldNumberStatusField,
  type PdfFieldsStatusField,
  type PdfNameStatusField,
  type PdfSlopeArrowStatusField,
  type PdfToolStatusField,
  FIELD_VARIES_VALUE,
} from '../tools/common'
import { MoveUpRight, SlidersHorizontal, Tag, Tags } from 'lucide-react'
import { IconButton } from '../../ui/components/icon-button'
import { ZONE_NEW_SET_ID } from '../inspector/zone-fields'
import { signatureRequestValue } from '../tools/signature'
import { PdfSignatureField } from './pdf-signature-field'
import { fontBoldUnavailableReason } from '../../geometry/font-family-options'
import {
  type PdfValueListCreated,
  type PdfValueListEdit,
  PdfValueListPicker,
} from './value-list-picker'

/** Emits `value` for the part `name` of a compound field. */
const emitPart =
  (emit: StatusFieldEmit<PdfAppStatusField>, field: PdfAppStatusField) =>
  (name: string, value: number | string | boolean): null => {
    emit({ ...field, field: name } as PdfToolStatusField, value)
    return null
  }

/** A color's opacity part as its popover's slider. */
const popoverOpacity = (
  opacity: PdfBarOpacity,
  part: ReturnType<typeof emitPart>,
): ColorPopoverOpacity => ({
  percent: opacity.value,
  mixed: opacity.mixed,
  min: opacity.min,
  onCommit: (percent) => part(opacity.field, percent),
})

export const renderPdfStatusField: StatusFieldRenderer<PdfAppStatusField> = (field, emit) => {
  if (field.kind === 'line-style') {
    const part = emitPart(emit, field)
    return (
      <PdfLineStyleField
        bar
        disabled={field.disabled}
        widthPt={field.widthPt}
        pattern={field.pattern}
        color={field.color}
        colorLabel={field.colorLabel}
        allowNone={field.allowNone}
        {...(field.opacity ? { opacity: popoverOpacity(field.opacity, part) } : {})}
        onCommitWidth={(pt) => part('style.lineWidthPt', pt)}
        onCommitPattern={(pattern) => part('style.linePattern', pattern)}
        onCommitColor={(color) => part('style.strokeColor', color ?? 'none')}
      />
    )
  }
  if (field.kind === 'fill')
    return (
      <PdfColorBarField
        label={field.label}
        name={field.colorName ?? `${field.label} color`}
        state={field.value}
        disabled={field.disabled}
        allowNone={!field.noNone}
        {...(field.opacity
          ? { opacity: popoverOpacity(field.opacity, emitPart(emit, field)) }
          : {})}
        onCommit={(color) => {
          emit(field, color ?? 'none')
          return null
        }}
      />
    )
  if (field.kind === 'fill-pattern') {
    const part = emitPart(emit, field)
    return (
      <PdfFillPatternField
        bar
        label={field.label}
        state={field.value}
        disabled={field.disabled}
        {...(field.opacity ? { opacity: popoverOpacity(field.opacity, part) } : {})}
        onCommit={(patch) => {
          // One part per change (FILL_PATTERN_BAR_FIELDS), as the Line row's.
          if (patch.pattern !== undefined)
            return part(FILL_PATTERN_BAR_FIELDS.pattern, patch.pattern ?? NO_FILL_PATTERN)
          if (patch.color !== undefined) return part(FILL_PATTERN_BAR_FIELDS.color, patch.color)
          if (patch.spacingMm !== undefined)
            return part(FILL_PATTERN_BAR_FIELDS.spacingMm, patch.spacingMm)
          if (patch.angleDeg !== undefined)
            return part(FILL_PATTERN_BAR_FIELDS.angleDeg, patch.angleDeg)
          return null
        }}
      />
    )
  }
  if (field.kind === 'label') {
    // The Label button: one part per change, as the Pattern's.
    const part = emitPart(emit, field)
    const mark = (override: PdfBarOverride | undefined) =>
      override && {
        active: override.state === 'all',
        some: override.state === 'some',
        label: override.label,
        from: 'type',
        disabled: override.disabled,
        onReset: () => void part(override.field, override.value),
      }
    const textMark = mark(field.text?.override)
    const fontMark = mark(field.override)
    // Reset to type of every own field shown, as one emitted part (comma-separated fields).
    const owned = [field.text?.override, field.override].filter(
      (override): override is PdfBarOverride => !!override && override.state !== 'none',
    )
    return (
      <PdfLabelBarField
        label={field.label}
        font={field.font as PdfLabelFontFieldStates}
        {...(field.text
          ? {
              text: {
                state: field.text.state,
                badges: field.text.badges,
                result: field.text.result,
                ...(textMark ? { override: textMark } : {}),
              },
            }
          : {})}
        {...(fontMark ? { override: fontMark } : {})}
        {...(field.lineColor ? { lineColor: field.lineColor } : {})}
        disabled={field.disabled}
        {...(field.rotation
          ? {
              rotation: {
                state: field.rotation,
                onCommit: (degrees: number | null) => {
                  part(LABEL_ROTATION_BAR_FIELD, degrees ?? LABEL_NONE_VALUE)
                  return null
                },
              },
            }
          : {})}
        {...(field.leader
          ? {
              leader: {
                state: field.leader,
                onCommit: (leader: PdfLabelLeader | null) => {
                  part(LABEL_LEADER_BAR_FIELD, leader ?? LABEL_NONE_VALUE)
                  return null
                },
              },
            }
          : {})}
        onCommitText={(text) => part(LABEL_TEXT_BAR_FIELD, text)}
        onCommitFont={(patch) => {
          for (const [name, value] of Object.entries(patch))
            if (value !== undefined)
              part(`${LABEL_FONT_BAR_PREFIX}.${name}`, value === null ? LABEL_NONE_VALUE : value)
          return null
        }}
        {...(field.text?.override || field.override
          ? {
              onResetAll: () => {
                const [first] = owned
                if (first) part(first.field, owned.map((override) => override.value).join(','))
              },
            }
          : {})}
      />
    )
  }
  if (field.kind === 'text-style') {
    const part = emitPart(emit, field)
    const override = field.override
    // A label's font emits its parts under its own prefix.
    const prefix = field.prefix ?? 'font'
    const colorNone = field.colorNone
    return (
      <PdfTextStyleField
        bar
        {...(field.label ? { label: field.label } : {})}
        {...(colorNone
          ? { colorNone: { label: colorNone, onCommit: () => part(`${prefix}.color`, 'none') } }
          : {})}
        disabled={field.disabled}
        // A typed markup's own font: Reset to type as a part.
        override={
          override && {
            active: override.state === 'all',
            some: override.state === 'some',
            label: override.label,
            from: 'type',
            disabled: override.disabled,
            onReset: () => void part(override.field, override.value),
          }
        }
        sizePt={field.sizePt}
        bold={field.bold}
        boldUnavailableReason={field.family ? fontBoldUnavailableReason(field.family) : null}
        italic={field.italic}
        underline={field.underline}
        strike={field.strike}
        color={field.color}
        maxSizePt={MAX_FONT_SIZE_PT}
        onCommitSize={(pt) => part(`${prefix}.sizePt`, pt)}
        onCommitBold={(on) => part(`${prefix}.bold`, on)}
        onCommitItalic={(on) => part(`${prefix}.italic`, on)}
        onCommitUnderline={(on) => part(`${prefix}.underline`, on)}
        onCommitStrike={(on) => part(`${prefix}.strike`, on)}
        onCommitColor={(color) => part(`${prefix}.color`, color)}
      />
    )
  }
  if (field.kind === 'line-end') {
    // The shape and its size (ES3), as the Inspector's popover.
    const shape = PDF_LINE_ENDS.find((end) => end === field.value)
    return (
      <LineEndPopover
        bar
        label={field.label}
        options={lineEndOptions(field.side)}
        shape={{ value: shape, mixed: !!field.mixed }}
        size={field.size}
        autoSizeMm={field.autoSizeMm}
        disabled={field.disabled}
        onCommitShape={(end) => {
          emit(field, end)
          return null
        }}
        onCommitSize={(size) => {
          emit({ ...field, field: field.sizeField }, size ?? END_SIZE_AUTO)
          return null
        }}
      />
    )
  }
  if (field.kind === 'choice' && field.field === NOTE_ICON_FIELD)
    return (
      <PdfNoteIconBarField
        label={field.label}
        value={field.value}
        mixed={field.mixed}
        disabled={field.disabled}
        onCommit={(icon) => emit(field, icon)}
      />
    )
  if (
    field.kind === 'choice' &&
    (field.field === MEASURE_TYPE_FIELD ||
      field.field === MEASUREMENT_TYPE_FIELD ||
      field.field === MARKUP_TYPE_FIELD ||
      field.field === MARKUP_TOOL_TYPE_FIELD)
  )
    return <TypeField field={field} emit={emit} />
  if (field.kind === 'name') return <NameField key={field.value} field={field} emit={emit} />
  if (field.kind === 'toggle' && field.as === 'button')
    return (
      <IconButton
        size="xs"
        variant={field.on ? 'secondary' : 'ghost'}
        aria-pressed={field.on}
        label={field.label}
        tooltip={field.tooltip}
        disabledReason={field.disabledReason}
        wrap
        onClick={() => emit(field, !field.on)}
      >
        {field.label}
      </IconButton>
    )
  if (field.kind === 'toggle')
    return (
      <ActionBarField label={field.label} width="count" title={field.tooltip}>
        <Switch
          size="sm"
          aria-label={field.label}
          checked={field.on}
          onCheckedChange={(on) => emit(field, on)}
        />
      </ActionBarField>
    )
  if (field.kind === 'signature')
    return (
      <PdfSignatureField
        field={field}
        onRequest={(request) => emit(field, signatureRequestValue(request))}
      />
    )
  if (field.kind === 'fields') return <FieldsChip field={field} emit={emit} />
  if (field.kind === 'field-number') return <FieldNumberRow field={field} emit={emit} />
  if (field.kind === 'slope-arrow') return <SlopeArrowFields field={field} emit={emit} />
  if (field.kind === 'field-crumb') return <FieldCrumb field={field} />
  if (field.kind === 'field-rows') return <FieldRowsBar field={field} />
  if (field.kind === 'match-fields') return <PdfMatchFieldsChip field={field} emit={emit} />
  if (field.kind === 'category-value') return <ZoneCategoryField field={field} emit={emit} />
  if (field.kind === 'edge-tags') return <EdgeTagsChip field={field} emit={emit} />
  if (field.kind === 'simplify') return <SessionSimplify field={field} emit={emit} />
  if (field.kind === 'sketch-issues') return <SessionShowIssue field={field} emit={emit} />
  if (field.kind === 'sketch-fix') return <SessionFix field={field} emit={emit} />
  if (field.kind === 'sketch-points') return <SessionSketchPoints field={field} emit={emit} />
  if (field.kind === 'detect') return <DetectSplitButton field={field} emit={emit} />
  return undefined
}

/**
 * Detect · *option* ▾: the shell's split command as Simplify draws it. The main part is Detect's
 * switch (pressed while on, `field.field`); the ▾ lists the options with their description lines,
 * the chosen one checked, a pick emitting on `field.optionField`.
 */
function DetectSplitButton({
  field,
  emit,
}: {
  field: Extract<PdfAppStatusField, { kind: 'detect' }>
  emit: StatusFieldEmit<PdfAppStatusField>
}) {
  const chosen = field.choices.find((choice) => choice.value === field.option)
  return (
    <ActionBarSplitButton
      label={field.label}
      text={`${field.label} · ${chosen?.label ?? field.option}`}
      pressed={field.on}
      hint={field.tooltip}
      commandId="detect"
      menuLabel="Detect options"
      {...(field.disabledReason ? { disabledReason: field.disabledReason } : {})}
      onRun={() => emit(field, !field.on)}
      entries={field.choices.map((choice) => ({
        id: `detect-${choice.value}`,
        label: choice.label,
        description: choice.description,
        checked: choice.value === field.option,
        run: () => emit({ ...field, field: field.optionField }, choice.value),
      }))}
    />
  )
}

/**
 * Simplify *n* ▾ of a sketch session's bar: the builder's session button, shown while the ribbon's
 * buttons do not show (`PdfToolBar`).
 */
function SessionSimplify({
  field,
  emit,
}: {
  field: Extract<PdfAppStatusField, { kind: 'simplify' }>
  emit: StatusFieldEmit<PdfAppStatusField>
}) {
  return <SketchSimplifyButton simplify={pdfSessionSimplify(field, emit)} />
}

/**
 * **Show issue *n* of *m*** beside a session's refused Finish: a click steps to the next problem
 * and the view frames it; Tab and ⇧Tab do the same on the canvas.
 */
function SessionShowIssue({
  field,
  emit,
}: {
  field: Extract<PdfAppStatusField, { kind: 'sketch-issues' }>
  emit: StatusFieldEmit<PdfAppStatusField>
}) {
  return (
    <ActionBarButton
      label={field.label}
      tooltipContent={field.tooltip}
      side="bottom"
      data-sketch-show-issue={field.index}
      data-sketch-issue-count={field.count}
      onClick={() => emit(field, 1)}
    />
  )
}

/**
 * **Fix *n* issues ▾** beside a session's refused Finish: the main part runs every fix, the ▾ one
 * kind; the pointer or focus on either previews it on the page (`field.hoverField`).
 */
function SessionFix({
  field,
  emit,
}: {
  field: Extract<PdfAppStatusField, { kind: 'sketch-fix' }>
  emit: StatusFieldEmit<PdfAppStatusField>
}) {
  const hover = (value: string, on: boolean) =>
    emit({ ...field, field: field.hoverField }, on ? value : '')
  // The session drops the preview at its next event, so a bar that changes under the pointer
  // leaves none behind.
  return (
    <ActionBarSplitButton
      label={field.label}
      commandId="sketch-fix"
      menuLabel="Fix one kind"
      hint={field.tooltip}
      {...(field.disabledReason ? { disabledReason: field.disabledReason } : {})}
      onRun={() => emit(field, 'all')}
      onHoverChange={(on) => hover('all', on)}
      entries={field.kinds.map((entry) => ({
        id: `sketch-fix-${entry.kind}`,
        label: entry.label,
        run: () => emit(field, entry.kind),
        onHoverChange: (on: boolean) => hover(entry.kind, on),
      }))}
    />
  )
}

/**
 * Connect (`J`) and Merge points ▾ (`⇧J`) of a sketch session's bar: the builder's buttons; a hover
 * previews the command on the page (`field.hoverField`).
 */
function SessionSketchPoints({
  field,
  emit,
}: {
  field: Extract<PdfAppStatusField, { kind: 'sketch-points' }>
  emit: StatusFieldEmit<PdfAppStatusField>
}) {
  const command = (kind: 'connect' | SketchPointsMergeAt) =>
    kind === 'connect' ? 'connect' : kind === 'first' ? 'merge' : 'merge-center'
  return (
    <SketchPointsButtons
      points={{
        reasons: { connect: field.connect, merge: field.merge },
        connect: () => emit(field, 'connect'),
        merge: (at) => emit(field, command(at)),
        preview: (kind) => emit({ ...field, field: field.hoverField }, kind ? command(kind) : ''),
      }}
    />
  )
}

/** The chip's Edit: a value renamed in force in the chip is the new name there too. */
const editedValue =
  (
    editCategory: (setId: string, name: string, edit: PdfValueListEdit) => string | null,
    follow: (setId: string, from: string, to: string) => void,
  ) =>
  (setId: string, name: string, edit: PdfValueListEdit): string | null => {
    const refusal = editCategory(setId, name, edit)
    if (!refusal && edit.name) follow(setId, name, edit.name)
    return refusal
  }

// ── Fields ───────────────────────────────────────────────────────────

/**
 * What the Fields chip and the zone's chip do to the project's field list (F16): a new value of a
 * choice field (no Used by of its own, so it never vanishes from the list it was made in), a new
 * choice field used by the selection's families, a value renamed or recolored, and Edit fields… (the
 * Fields dialog). Each returns its refusal; an absent one is not offered. The app provides it
 * (`pdfFieldChipActions`).
 */
export interface PdfFieldChipActions {
  createChoice?(fieldId: string, name: string): PdfValueListCreated
  createField?(
    name: string,
    familyIds: readonly string[],
  ): { fieldId: string; name: string } | { error: string }
  editChoice?(fieldId: string, name: string, edit: PdfValueListEdit): string | null
  manage?(fieldId: string | null): void
}

/** The chips' field list actions; none: no Create, no Edit, no Edit fields…. */
export const PdfFieldChipActionsContext = createContext<PdfFieldChipActions | null>(null)

/** The first "<stem> N" not in `taken` (keys by `categoryKey`). */
const freeName = (stem: string, taken: ReadonlySet<string>): string => {
  for (let n = 1; ; n++) if (!taken.has(categoryKey(`${stem} ${n}`))) return `${stem} ${n}`
}

/**
 * The chips' actions on the open document: each a command of stream H's (`commands/field-list.ts`)
 * run through `run` (the app's `runCommand`, which returns the refusal), one undo step each. A blank
 * name is "Value N" for a value, "Category N" for a field.
 */
export function pdfFieldChipActions(port: {
  document(): PdfDocument | null
  run(mutation: HistoryMutation<PdfDocument>): string | null
  manage?(fieldId: string | null): void
}): PdfFieldChipActions {
  const choiceField = (fieldId: string) => {
    const document = port.document()
    const field = document ? fieldOf(document, fieldId) : undefined
    return field?.kind === 'choice' ? field : undefined
  }
  return {
    createChoice(fieldId, name) {
      const field = choiceField(fieldId)
      if (!field) return { error: 'This field takes no new values.' }
      const taken = new Set((field.choices ?? []).map((choice) => categoryKey(choice.name)))
      const typed = name.trim()
      if (typed && taken.has(categoryKey(typed)))
        return { error: `${field.name} has a value “${typed}” already.` }
      const chosen = typed || freeName('Value', taken)
      const refusal = port.run(addFieldChoiceMutation(fieldId, chosen))
      return refusal ? { error: refusal } : { name: chosen }
    },
    createField(name, familyIds) {
      const document = port.document()
      if (!document) return { error: 'Open a document first.' }
      const taken = new Set((document.records.fields ?? []).map((field) => categoryKey(field.name)))
      const fieldId = newPdfId()
      const value = name.trim() || 'Value 1'
      const refusal = port.run(
        addFieldMutation({
          id: fieldId,
          name: freeName('Category', taken),
          kind: 'choice',
          choices: [{ id: newPdfId(), name: value }],
          // F16: a new field is used by the selection's families; F21: it splits rows.
          ...(familyIds.length ? { usedBy: [...familyIds] } : {}),
          splitRows: true,
        }),
      )
      return refusal ? { error: refusal } : { fieldId, name: value }
    },
    editChoice(fieldId, name, edit) {
      const field = choiceField(fieldId)
      const choices = field?.choices ?? []
      if (!field || !choices.some((choice) => choice.name === name)) return 'This value is gone.'
      const renamed = edit.name?.trim()
      if (
        renamed &&
        choices.some(
          (choice) => choice.name !== name && categoryKey(choice.name) === categoryKey(renamed),
        )
      )
        return `${field.name} has a value “${renamed}” already.`
      // `editFieldMutation` carries the rename to every value held of the choice.
      return port.run(
        editFieldMutation(fieldId, {
          choices: choices.map((choice) =>
            choice.name === name
              ? {
                  ...choice,
                  ...(renamed ? { name: renamed } : {}),
                  ...(edit.color ? { color: edit.color } : {}),
                }
              : choice,
          ),
        }),
      )
    },
    ...(port.manage ? { manage: port.manage } : {}),
  }
}

/** The dot of the chip: a value held at the level edited, by all (filled) or some (hollow). */
const ChipDot = ({ own }: { own: 'some' | 'all' }) => (
  <span
    aria-hidden="true"
    data-field-own={own}
    className={cn(
      'size-1.5 shrink-0 rounded-full',
      own === 'all' ? 'bg-info' : 'border border-info',
    )}
  />
)

/**
 * The **Fields** chip (F19): the values in force, the One list picker inside with a heading per
 * choice field, each value's origin on its row, Clear per field held here, Create (the new value
 * picked at once), Edit and Edit fields…. A field of several values (F11) is checked per row.
 */
function FieldsChip({
  field,
  emit,
}: {
  field: PdfFieldsStatusField
  emit: StatusFieldEmit<PdfAppStatusField>
}) {
  const actions = useContext(PdfFieldChipActionsContext)
  const send = (fieldId: string, op: PdfFieldChipOp, name = '') =>
    emit(field, fieldChipValue(fieldId, op, name))
  const rowOf = (fieldId: string) => field.rows.find((row) => row.id === fieldId)
  /** A value picked (`on`) or taken off. */
  const pick = (fieldId: string, name: string, on: boolean) => {
    if (rowOf(fieldId)?.readOnly) return
    if (rowOf(fieldId)?.several) send(fieldId, on ? 'add' : 'remove', name)
    else send(fieldId, on ? 'set' : 'clear', name)
  }
  const { createChoice, createField, editChoice, manage } = actions ?? {}
  const links = useContext(PdfFieldSourceActionsContext)
  return (
    <ActionBarField width="select" data-pdf-fields-chip="">
      <PdfValueListPicker
        label={field.label}
        noun="value"
        manageLabel="Edit fields…"
        emptyLabel="No fields yet"
        summary={field.summary}
        icon={<SlidersHorizontal aria-hidden="true" />}
        {...(field.own !== 'none'
          ? { mark: <ChipDot own={field.own} /> }
          : field.source
            ? {
                // Inside the chip's own button, so a plain mark; each field's value says its origin.
                mark: (
                  <FieldSourceMark
                    {...fieldRowMark(field.source)}
                    label={`${field.label}: some come from a place or a formula`}
                  />
                ),
              }
            : {})}
        title={
          field.scope
            ? `The values of ${field.scope}.`
            : 'The values set here; a value with a dot is set by hand.'
        }
        sets={field.rows.map((row) => ({
          id: row.id,
          name: row.name,
          options: row.options,
          chosen: row.chosen,
          ...(row.fixed ? { fixed: true } : {}),
          ...(row.several ? { multi: true } : {}),
          // Clear goes one level down: only a value held here has one.
          clearable: row.own !== 'none' && !row.readOnly,
          ...(row.origin ? { title: row.origin } : {}),
          ...(row.readOnly ? { readOnlyReason: fieldReadOnlyMessage(row.name) } : {}),
          // Its own mark and chain per field (F26, F27), as the Inspector's row has.
          ...(row.source !== undefined
            ? {
                mark: (
                  <FieldSourceMark
                    {...fieldRowMark(row.source)}
                    label={row.origin ? `${row.name}: ${row.origin}` : row.name}
                    revealWhenNone
                    {...(row.chain
                      ? {
                          chain: () =>
                            row.chain!({
                              ...links,
                              ...(field.disabled || row.readOnly
                                ? {}
                                : { reset: () => send(row.id, 'clear') }),
                              ...(manage ? { editField: manage } : {}),
                            }),
                        }
                      : {})}
                  />
                ),
              }
            : {}),
        }))}
        disabled={field.disabled}
        onPick={pick}
        onClear={(row) => send(row.id, 'clear')}
        {...(createChoice
          ? {
              onCreate: (fieldId: string, name: string) => {
                const made = createChoice(fieldId, name)
                // The new value is the one in force, as a pick would be.
                if ('name' in made) pick(fieldId, made.name, true)
                return made
              },
            }
          : {})}
        {...(createField
          ? {
              onCreateInNewSet: (name: string) => {
                const made = createField(name, field.familyIds)
                if ('error' in made) return made
                send(made.fieldId, 'set', made.name)
                return { setId: made.fieldId, name: made.name }
              },
            }
          : {})}
        {...(manage ? { onManage: manage } : {})}
        {...(editChoice
          ? {
              onEdit: (fieldId: string, name: string, edit: PdfValueListEdit) => {
                const refusal = editChoice(fieldId, name, edit)
                // A renamed value held here is the new name there too.
                const row = rowOf(fieldId)
                if (!refusal && edit.name && row && row.own !== 'none') {
                  if (row.several) {
                    send(fieldId, 'remove', name)
                    send(fieldId, 'add', edit.name.trim())
                  } else send(fieldId, 'set', edit.name.trim())
                }
                return refusal
              },
            }
          : {})}
      />
    </ActionBarField>
  )
}

/**
 * A number or length row of the bar (F19): the source mark before the name (F26), opening the
 * value's chain with Reset, one level down (F27); the override dot while a measure tool runs, which
 * has no chain. The value typed in place (Enter or blur commits, Escape restores, a refused value is
 * marked with the field's reason).
 */
function FieldNumberRow({
  field,
  emit,
}: {
  field: PdfFieldNumberStatusField
  emit: StatusFieldEmit<PdfAppStatusField>
}) {
  const [text, setText] = useState<string | null>(null)
  const shown = text ?? fieldNumberText(field, field.value)
  const parsed = text === null ? null : parseFieldNumber(field, text)
  const invalid = parsed !== null && 'error' in parsed ? parsed.error : null
  const commit = () => {
    if (parsed && 'value' in parsed && (field.mixed || parsed.value !== field.value))
      emit(field, parsed.value)
    setText(null)
  }
  // Enter commits and then blurs, in one event: the blur's commit has this render's value still, and
  // would only ask the document again for the same write.
  const committedByEnter = useRef(false)
  const blocked = field.disabled || !!field.disabledReason
  const links = useContext(PdfFieldSourceActionsContext)
  const manage = useContext(PdfFieldChipActionsContext)?.manage
  const { chain } = field
  return (
    <span
      className="group/field-row inline-flex items-center gap-1"
      data-pdf-field-row={field.fieldId}
      title={field.disabledReason ?? (chain ? undefined : field.origin)}
    >
      {field.source !== undefined ? (
        <FieldSourceMark
          {...fieldRowMark(field.source)}
          label={field.origin ? `${field.label}: ${field.origin}` : field.label}
          revealWhenNone
          {...(chain
            ? {
                chain: () =>
                  chain({
                    ...links,
                    ...(blocked ? {} : { reset: () => emit(field, FIELD_RESET_VALUE) }),
                    ...(manage ? { editField: manage } : {}),
                  }),
              }
            : {})}
        />
      ) : (
        field.own !== 'none' && (
          <OverrideDot
            state={field.own}
            label={field.label}
            tooltip={field.origin ? `${field.origin}. Click to reset.` : undefined}
            name={`Reset ${field.label}`}
            disabled={blocked}
            onReset={() => emit(field, FIELD_RESET_VALUE)}
          />
        )
      )}
      <ActionBarField label={field.label} width="length">
        <Input
          size="sm"
          numericKind={field.numberKind === 'length' ? 'length' : undefined}
          aria-label={field.label}
          value={shown}
          placeholder={field.mixed ? 'Mixed' : '(No value)'}
          disabled={blocked}
          aria-invalid={!!invalid}
          title={invalid ?? undefined}
          onFocus={(event) => event.target.select()}
          onBlur={() => {
            if (!committedByEnter.current) commit()
          }}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // The keys stay in the field: a letter is no chord here.
            event.stopPropagation()
            if (event.key === 'Escape') {
              event.preventDefault()
              setText(null)
              event.currentTarget.blur()
            } else if (event.key === 'Enter') {
              event.preventDefault()
              commit()
              committedByEnter.current = true
              event.currentTarget.blur()
              committedByEnter.current = false
            }
          }}
        />
      </ActionBarField>
      {field.varies && (
        <>
          <SlopeArrowIconButton
            name={field.label}
            fieldId={field.fieldId}
            markupId={field.varies.markupId}
            locked={!!field.disabled}
          />
          <VariesIconButton
            name={field.label}
            on={field.varies.on}
            locked={!!field.disabled}
            onToggle={() => emit(field, FIELD_VARIES_VALUE)}
          />
        </>
      )}
    </span>
  )
}

/** A value of the arrow's fields as typed: null for blank, or why it is refused. */
type ArrowEntry = { value: number | null } | { error: string }

/**
 * One typed field of the arrow's: Enter or blur commits, Escape restores, a refused value stays
 * marked with its reason. Tail and Head also name the end a click on a neighbour fills.
 */
function ArrowValueInput({
  label,
  ariaLabel,
  text: saved,
  placeholder,
  title,
  parse,
  commit,
  inputRef,
  onFocus,
  onLeave,
  onEnter,
  onFinish,
  row,
}: {
  label: string
  ariaLabel: string
  text: string
  placeholder: string
  title?: string
  parse(text: string): ArrowEntry
  commit(value: number | null): void
  inputRef?: RefObject<HTMLInputElement | null>
  onFocus(): void
  /** Focus went from the row: `elsewhere` to another control or with a value typed just now. */
  onLeave(elsewhere: boolean): void
  /** Enter with a value typed: it is saved, then this. */
  onEnter(input: HTMLInputElement): void
  /** Enter with nothing typed: the sketch finishes, as Enter on the sheet. */
  onFinish(): void
  row: string
}) {
  const [text, setText] = useState<string | null>(null)
  const typed = useRef<string | null>(null)
  const entry = text === null ? null : parse(text)
  const commitTyped = (): boolean => {
    const now = typed.current
    if (now === null) return false
    const read = parse(now)
    if ('error' in read) return true
    typed.current = null
    setText(null)
    commit(read.value)
    return true
  }
  return (
    <ActionBarField label={label} width="length" data-varying-arrow-row={row}>
      <Input
        ref={inputRef}
        size="sm"
        aria-label={ariaLabel}
        value={text ?? saved}
        placeholder={placeholder}
        aria-invalid={!!entry && 'error' in entry}
        title={(entry && 'error' in entry ? entry.error : title) ?? undefined}
        onFocus={(event) => {
          event.target.select()
          onFocus()
        }}
        onBlur={(event) => {
          // A press on the sheet takes the focus too.
          const to = event.relatedTarget
          const control = isElement(to) && !!to.closest('input, button, select, textarea')
          onLeave(commitTyped() || control)
        }}
        onChange={(event) => {
          typed.current = event.target.value
          setText(event.target.value)
        }}
        onKeyDown={(event) => {
          // The keys stay in the field: a letter is no chord, and Enter does not end the sketch yet.
          event.stopPropagation()
          if (event.key === 'Escape') {
            event.preventDefault()
            typed.current = null
            setText(null)
            onLeave(true)
            event.currentTarget.blur()
          } else if (event.key === 'Enter') {
            event.preventDefault()
            const before = typed.current
            if (before === null) return onFinish()
            commitTyped()
            if (!('error' in parse(before))) onEnter(event.currentTarget)
          }
        }}
      />
    </ActionBarField>
  )
}

/**
 * A drawn slope arrow's fields in Edit sketch's bar (VF39). The head's click puts the cursor in Tail.
 * Enter with a value typed saves it, going from Tail to Head or Slope and from there out of the fields;
 * Enter with nothing typed finishes the sketch, as on the sheet. Exactly 0 is a value (VF36).
 */
function SlopeArrowFields({
  field,
  emit,
}: {
  field: PdfSlopeArrowStatusField
  emit: StatusFieldEmit<PdfAppStatusField>
}) {
  const send = (input: PdfSketchArrowInput) => emit(field, sketchArrowInput(input))
  const tailInput = useRef<HTMLInputElement>(null)
  const nextInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    tailInput.current?.focus()
  }, [field.focus, field.fieldId])
  const lengthText = (value: number | null) =>
    value === null ? '' : formatDisplayLength(value, field.preferences)
  const parseEnd = (text: string): ArrowEntry => {
    const typed = text.trim()
    if (!typed) return { value: null }
    const parsed = parseLength(typed, defaultUnitFor(field.preferences))
    if (!parsed.ok) return { error: parsed.error }
    return parsed.millimeters < 0 ? { error: ARROW_TEXTS.negative } : { value: parsed.millimeters }
  }
  const parseSlope = (text: string): ArrowEntry => {
    if (!text.trim()) return { value: null }
    const parsed = parseSignedSlope(text, field.slopeFormat)
    return parsed.ok ? { value: parsed.radians } : { error: ARROW_TEXTS.slopeRange }
  }
  const leave = (elsewhere: boolean) => {
    if (elsewhere) send({ pick: null })
  }
  const endRow = (end: 'tail' | 'head', label: string) => (
    <ArrowValueInput
      key={`${field.fieldId}:${end}`}
      row={end}
      label={label}
      ariaLabel={`${field.label} at the arrow's ${end}`}
      text={lengthText(field[end])}
      placeholder={VARYING_EDITOR_PLACEHOLDER}
      title={field.linked[end] ? 'Follows the object it was picked from' : VARYING_VALUE_NOT_READ}
      parse={parseEnd}
      commit={(value) => send({ end, value })}
      {...(end === 'tail' ? { inputRef: tailInput } : { inputRef: nextInput })}
      onFocus={() => send({ pick: end })}
      onLeave={leave}
      onEnter={(input) => {
        if (end === 'tail') return nextInput.current?.focus()
        send({ pick: null })
        input.blur()
      }}
      onFinish={() => send({ finish: true })}
    />
  )
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 [&>*]:shrink-0"
      data-varying-arrow-fields={field.fieldId}
    >
      <span className="inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap">
        <MoveUpRight aria-hidden="true" className="size-3.5 shrink-0" />
        {field.label}
      </span>
      <RadioTab
        variant="field"
        size="sm"
        // A set width: a row sized to its content cannot resolve the tabs' own.
        className="h-6 w-28"
        radioGroupClassName="w-full"
        aria-label="Slope arrow specify"
        value={field.specify}
        onValueChange={(value) => send({ specify: value as PdfSlopeArrowStatusField['specify'] })}
      >
        <RadioTabItem value="values" tooltip="Give a value at the tail and at the head">
          Values
        </RadioTabItem>
        <RadioTabItem value="slope" tooltip="Give a value at the tail and a slope">
          Slope
        </RadioTabItem>
      </RadioTab>
      {endRow('tail', 'Tail')}
      {field.specify === 'values' ? (
        endRow('head', 'Head')
      ) : (
        <ArrowValueInput
          key={`${field.fieldId}:slope`}
          row="slope"
          label="Slope"
          ariaLabel={`${field.label} slope`}
          text={
            field.slopeRadians === null
              ? ''
              : formatSignedSlope(field.slopeRadians, field.slopeFormat)
          }
          placeholder="1:12, 2%, 5°"
          parse={parseSlope}
          commit={(slopeRadians) => send({ slopeRadians })}
          inputRef={nextInput}
          onFocus={() => send({ pick: null })}
          onLeave={() => {}}
          onEnter={(input) => input.blur()}
          onFinish={() => send({ finish: true })}
        />
      )}
      <span
        className="text-[11px] whitespace-nowrap text-muted-foreground"
        data-varying-arrow-readout=""
      >
        {field.specify === 'values'
          ? field.slopeRead !== null
            ? `Slope ${formatSignedSlope(field.slopeRead, field.slopeFormat)}`
            : ''
          : field.headRead !== null
            ? `Head ${formatDisplayLength(field.headRead, field.preferences)}`
            : ''}
      </span>
      {field.notice && (
        <span
          role="status"
          className="text-[11px] whitespace-nowrap text-(--severity-warning-fg)"
          data-varying-arrow-notice=""
        >
          {field.notice}
        </span>
      )}
      <IconButton
        size="xs"
        label="Redraw"
        data-varying-arrow-redraw=""
        onClick={() => send({ redraw: true })}
      >
        Redraw
      </IconButton>
      <IconButton
        size="xs"
        label="Remove arrow"
        data-varying-arrow-remove=""
        onClick={() => send({ remove: true })}
      >
        Remove arrow
      </IconButton>
    </span>
  )
}

/** The breadcrumb while drilled in (the mockup's bar): "Columns 600×600 › Item 3 of 12". */
/** A Rows field's bar field, with Edit fields… through the chips' actions. */
function FieldRowsBar({ field }: { field: PdfFieldRowsStatusField }) {
  const manage = useContext(PdfFieldChipActionsContext)?.manage
  return (
    <PdfRowsBarField
      table={field.table}
      disabled={field.disabled}
      {...(manage ? { onEditField: () => manage(field.table.field.id) } : {})}
    />
  )
}

function FieldCrumb({ field }: { field: PdfFieldCrumbStatusField }) {
  return (
    <span
      className="inline-flex h-7 items-center gap-1 rounded-md border bg-muted px-2 text-xs whitespace-nowrap"
      data-pdf-field-crumb=""
    >
      {field.parent && (
        <>
          <span className="text-muted-foreground">{field.parent}</span>
          <span aria-hidden="true" className="text-muted-foreground">
            ›
          </span>
        </>
      )}
      <span className="font-semibold">{field.part}</span>
    </span>
  )
}

/**
 * A zone's chip: the Fields chip's One list picker over every choice field a zone may set, a value
 * per field and at least one in all (`required`: a pick closes the list and Create needs a name). A
 * pick under a field's heading sets that field's value (D1), a click on the chosen one or the
 * heading's Clear clears it, but never a zone's last value (`clearable`). Emitted as
 * `categoryChipValue(fieldId, name)`. Values another zone has on the page are marked and cannot be
 * picked. Create names a value of the chosen field, which the zone that takes it brings into being
 * (no step of its own); with no field yet, Create makes the first with it (`ZONE_NEW_SET_ID`). Edit
 * and Edit fields… as the Fields chip's.
 */
function ZoneCategoryField({
  field,
  emit,
}: {
  field: PdfCategoryValueStatusField
  emit: StatusFieldEmit<PdfAppStatusField>
}) {
  const actions = useContext(PdfFieldChipActionsContext)
  const editCategory = actions?.editChoice
  const manage = actions?.manage
  const choose = (setId: string, name: string) => {
    const set = field.sets.find((row) => row.id === setId)
    const [chosen] = set?.chosen ?? []
    if (chosen && chosen.on !== 'some' && chosen.name === name) return
    emit(field, categoryChipValue(setId, name))
  }
  return (
    <ActionBarField label={field.label} width="select" data-pdf-category-value="">
      <PdfValueListPicker
        required
        label={field.label}
        noun="value"
        manageLabel="Edit fields…"
        emptyLabel="No fields yet"
        summary={field.summary || field.label}
        icon={<Tags aria-hidden="true" />}
        sets={field.sets.map((set) => ({
          ...set,
          chosen: set.chosen.map((value) => ({
            ...value,
            ...(field.color ? { color: field.color } : {}),
          })),
        }))}
        disabled={field.disabled}
        onPick={(setId, name, on) => choose(setId, on ? name : '')}
        onClear={(set) => choose(set.id, '')}
        onCreate={(setId, name) => {
          choose(setId, name.trim())
          return { name: name.trim() }
        }}
        onCreateInNewSet={(name) => {
          choose(ZONE_NEW_SET_ID, name.trim())
          return { setId: ZONE_NEW_SET_ID, name: name.trim() }
        }}
        {...(manage ? { onManage: manage } : {})}
        {...(editCategory
          ? {
              onEdit: editedValue(editCategory, (setId, from, to) => {
                const set = field.sets.find((row) => row.id === setId)
                if (set?.chosen.some((value) => value.name === from)) choose(setId, to)
              }),
            }
          : {})}
      />
    </ActionBarField>
  )
}

/**
 * The Edge tags chip: the tags in force, the One list picker inside with several values per set.
 */
function EdgeTagsChip({
  field,
  emit,
}: {
  field: PdfEdgeTagsStatusField
  emit: StatusFieldEmit<PdfAppStatusField>
}) {
  return (
    <ActionBarField width="select" data-pdf-edge-tags-chip="">
      <PdfEdgeTagsPicker field={field} emit={(value) => emit(field, value)} />
    </ActionBarField>
  )
}

/**
 * The chip's picker, also the Inspector's Edge tags row during Edit sketch (`look="field"`): each
 * change as `edgeTagChipValue`. Its Create, Edit and Edit fields… are
 * `PdfFieldChipActionsContext`'s.
 */
export function PdfEdgeTagsPicker({
  field,
  emit,
  look,
}: {
  field: PdfEdgeTagsStatusField
  emit: (value: string) => void
  look?: 'field'
}) {
  const actions = useContext(PdfFieldChipActionsContext)
  const createChoice = actions?.createChoice
  const editCategory = actions?.editChoice
  const manage = actions?.manage
  const add = (setId: string, name: string) => emit(edgeTagChipValue(setId, 'add', name))
  const remove = (setId: string, name: string) => emit(edgeTagChipValue(setId, 'remove', name))
  return (
    <PdfValueListPicker
      multi
      label="Edge tags"
      {...(look ? { look } : {})}
      summary={field.summary}
      icon={<Tag aria-hidden="true" />}
      title={field.note}
      sets={field.sets.map((row) => ({ ...row, chosen: row.values }))}
      disabled={field.disabled}
      onPick={(setId, name, on) => (on ? add(setId, name) : remove(setId, name))}
      onClear={(row) => {
        for (const value of row.chosen) remove(row.id, value.name)
      }}
      {...(manage ? { onManage: manage } : {})}
      // The new value is a value of the set, then one of the chip's.
      {...(createChoice
        ? {
            onCreate: (setId: string, name: string): PdfValueListCreated => {
              const created = createChoice(setId, name)
              if ('name' in created) add(setId, created.name)
              return created
            },
          }
        : {})}
      {...(editCategory
        ? {
            onEdit: editedValue(editCategory, (setId, from, to) => {
              const row = field.sets.find((each) => each.id === setId)
              if (!row?.values.some((value) => value.name === from)) return
              remove(setId, from)
              add(setId, to)
            }),
          }
        : {})}
    />
  )
}

/** The Type or Condition field: the Inspector's picker, with Edit below the list. */
function TypeField({
  field,
  emit,
}: {
  field: Extract<PdfToolStatusField, { kind: 'choice' }>
  emit: StatusFieldEmit<PdfAppStatusField>
}) {
  const onEdit = useContext(PdfEditTypeContext)
  const renderNew = useContext(PdfQuickConditionContext)
  // A selection's own values (`typeOverridesData`): the badge, and its actions emitted as values.
  const ownCount = Number(field.data?.['data-own-count'] ?? 0)
  const send = (value: string) => () => {
    emit(field, value)
    return null
  }
  return (
    <PdfTypePickerField
      bar
      label={field.label}
      noun={field.label.toLowerCase()}
      state={{ value: field.mixed ? undefined : field.value, mixed: !!field.mixed }}
      options={field.options}
      disabled={field.disabled}
      onCommit={(value) => {
        emit(field, value)
        return null
      }}
      {...(onEdit ? { onEdit } : {})}
      {...(renderNew && field.label === 'Condition' ? { renderNew } : {})}
      {...(ownCount > 0
        ? {
            typeOverrides: {
              count: ownCount,
              others: Number(field.data?.['data-own-others'] ?? 0),
              disabledReason: field.disabled ? 'Unlock the selection first.' : null,
              onUpdate: send(TYPE_UPDATE_VALUE),
              onSaveNew: send(TYPE_SAVE_NEW_VALUE),
              onReset: send(TYPE_RESET_VALUE),
            },
          }
        : {})}
    />
  )
}

function NameField({
  field,
  emit,
}: {
  field: PdfNameStatusField
  emit: StatusFieldEmit<PdfAppStatusField>
}) {
  const text = useCommittedText({
    value: field.value,
    apply: (value) => {
      if (value.trim() !== field.value) emit(field, value.trim())
      return null
    },
    enter: { preventDefault: true, commit: false, blur: true },
    escape: { preventDefault: true, stopPropagation: true },
    ignoreComposing: true,
  })
  return (
    <ActionBarField label={field.label} width={field.short ? 'length' : 'select'}>
      <input
        aria-label={field.label}
        className="builder-field-input"
        placeholder={field.placeholder}
        disabled={field.disabled}
        spellCheck={false}
        {...text.inputProps}
      />
    </ActionBarField>
  )
}
