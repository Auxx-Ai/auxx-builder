/**
 * New condition / Edit condition: kind (fixed after creation), name, folder; appearance (color,
 * line width and style, fill and opacity for areas, Draw as, Thickness and Justification for
 * Linear, count symbol and size, the subject, text size, color, bold and italic, Label, Label
 * quantity and label prefix); Fields (`field-defaults-section.tsx`): the default of each field its
 * family uses, a constant or a formula, over the family's, and per field Use zones or Always
 * default, with Edit fields… opening the Fields dialog on the field; on a family, the fields it
 * uses (Used by from the family's side); how it is measured (`src/takeoff/setup-editor.tsx`), its
 * pickers listing fields (F8), with the quantities this condition will show previewed. Make family
 * from this (WB49) is at the foot, for a condition with no family. The fields edit a draft; OK
 * writes it as one undoable command (`addConditionMutation`, `editConditionMutation`), every object
 * of the condition following.
 *
 * No pricing is shown or edited here (the Pricing table does it). The saved pricing stays in the
 * draft all the same (PO2): OK writes it back. The Fields section reads nothing of it: a field a
 * formula default calculates is a read-only row (WE23).
 *
 * Duplicate (footer, left, as
 * Edit type's Duplicate type) turns the draft into a copy created on OK, named the next free
 * "<name> <n>" unless a name was typed; the original condition stays as it is.
 *
 * The page itself is `ConditionPage`: drawn in this dialog for every entry point (the Takeoff
 * panel, the Markups List, a folder's commands), and in the PDF Types dialog's pane as a drilled
 * subpage (`placement="pane"`: no title bar, the pane's crumbs name it, the body scrolls with the
 * pane and the OK/Cancel footer stays at its foot). One draft, one OK, one command either way; the
 * host decides where OK and Cancel lead (`onSaved`, `onCancel`).
 *
 * A condition can have hundreds of field rows, so what a key or an edit redraws is kept small: the
 * Name's text is in its own store (`typedText`), read by its row, the crumb and the buttons it
 * enables; an edit keeps every unchanged part of the draft the same object (`keepUnchanged`), and
 * the long sections are memoized over stable props.
 */
import { isFieldNames } from '../model/field'
import { LABEL_LEADER_GALLERY_OPTIONS } from '../inspector/pictured-options'
import { appMeasureTypeMemory } from '../tools/measure/dimension/measure-type-memory'
import { measurementTypeLabelLook } from '../inspector/measurement-fields'
import { Copy } from 'lucide-react'
import { memo, useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { PDF_SIZED_COUNT } from '../../config/pdf-policy'
import { defaultLabelText } from '../model/label-text'
import { Button } from '../../ui/components/button'
import { Dialog, DialogContent, DialogFooter } from '../../ui/components/dialog'
import { DialogNav } from '../../ui/components/dialog-nav'
import { Kbd, KbdSubmit } from '../../ui/components/kbd'
import { Section } from '../../ui/components/section'
import { galleryPicture } from '../../ui/gallery-pictures'
import { LengthInput } from '../../ui/length-input'
import type { MeasurementContext } from '../../ui/measurement-field'
import { TooltipProvider } from '../../ui/components/tooltip'
import { cn } from '../../ui/lib/utils'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { FamilyPicker } from '../../ui/family-picker'
import { typeDialogFieldPanel } from '../../ui/field-panel-presets'
import { defaultUnitFor, type DisplayPreferences } from '../../units/display'
import { MM_PER_POINT } from '../../units/paper'
import { defaultSlopeFormat, formatSlope, parseSlope } from '../../units/slope'
import {
  applyLengthFormatPatch,
  applyQuantityFormatPatch,
  measurementTypeCopyName,
  measurementTypeSettings,
  setMeasurementsTypeMutation,
} from '../commands/measurement-types'
import { typeSelection, typeSelectionNote } from '../types-dialog/types-dialog-model'
import {
  addConditionMutation,
  addTakeoffFolderMutation,
  conditionValuesPatch,
  duplicateConditionMutation,
  editConditionMutation,
  makeFamilyFromConditionMutation,
  setTakeoffFamilyMutation,
} from '../commands/takeoff'
import {
  canHoldHost,
  canHost,
  familySource,
  familyValuesFor,
  folderChain,
  familyGivesValues,
  isChainReadFamilyField,
} from '../model/condition-family'
import {
  PdfCheckboxField,
  PdfColorField,
  PdfFillPatternField,
  PdfLineStyleField,
  PdfSelectField,
  PdfTextField,
} from '../inspector/fields'
import { applyFillPatternPatch, fillPatternFieldState } from '../model/fill-pattern-edit'
import {
  lineWidthPt,
  opacityOfPercent,
  opacityPercent,
  type PdfFieldState,
} from '../inspector/markup-fields'
import {
  PdfTypeLengthFormatFields,
  PdfTypeQuantityFormatFields,
} from '../inspector/length-format-fields'
import { PdfPaperLengthField } from '../inspector/paper-length-field'
import type { PdfRunCommand } from '../inspector/run-command'
import type { ConditionSwatch } from '../../config/swatches'
import type { HistoryMutation } from '../../shell/history/document-history'
import { Notice } from '../../ui/components/notice'
import type { PdfMeasurementValuesPatch } from '../commands/measurement-types'
import type { PdfDocument } from '../model/document'
import { PDF_COUNT_SYMBOLS, type PdfCountSymbol } from '../model/measurement'
import {
  conditionSizes,
  defaultMeasurementType,
  isSizedCountType,
  PDF_ATTACHED_FACES,
  PDF_BAND_JUSTIFICATIONS,
  PDF_COUNT_QUANTITIES,
  PDF_COUNT_SHAPES,
  PDF_LINEAR_DRAW_AS,
  type PdfCountQuantity,
  type PdfCountShape,
  type PdfMeasurementType,
  QUANTITY_FORMAT_KINDS,
} from '../model/measurement-type'
import {
  CONDITION_KIND_NAMES,
  conditionKindOf,
  isTakeoffKind,
  PDF_FAMILY_FIELDS,
  PDF_SCHEDULE_TARGET_LABELS,
  PDF_SCHEDULE_TARGETS,
  type PdfConditionFamily,
  type PdfConditionKind,
  type PdfFamilyField,
  type PdfScheduleTarget,
  type PdfTakeoffKind,
} from '../model/takeoff'
import { familyConditionKind, takeoffFolderSubtree } from '../model/takeoff-tree'
import { conditionParent, conditionsOf } from '../model/takeoff-tree'
import { conditionQuantityDefs } from '../measure/condition-quantities'
import { COUNT_QUANTITY_LABELS, countSlotQuantities } from '../measure/count-footprint'
import { BAND_JUSTIFICATION_LABELS, LINEAR_DRAW_AS_LABELS } from '../measure/label-options'
import { PdfTypeLabelField } from '../inspector/label-field'
import { isMeasurementMarkup } from '../measure/scale'
import {
  applySetup,
  familyDraftType,
  familyOfDraft,
  familyPickerFamilies,
  ruleFieldOptions,
  setupOfType,
  takeFamilyOf,
} from './condition-setup'
import { shownFamilyName } from '../../takeoff/family-label'
import { SetupRulesSection } from '../../takeoff/setup-editor'
import type { SetupRulesDraft } from '../../takeoff/setup-model'
import { useFamilyNames } from './use-family-names'
import {
  adoptOneList,
  applyDrawFrom,
  applySimplePreset,
  type DrawnSizeKey,
  writeConditionSize,
  writeDrawnSize,
} from '../model/condition-inputs'
import {
  FIXED_INPUT_IDS,
  FIXED_INPUT_KEYS,
  presetFormulas,
} from '../../project-records/fixed-fields'
import type { PdfFieldDefault, PdfFieldValue } from '../model/field'
import { FieldDefaultsSection } from './field-defaults-section'
import { fieldsInContext } from './field-list'
import { ConditionGuideEntries } from './guide-entries-section'
import { keepUnchanged, type TypedText, typedText } from './draft-stability'
import { ConditionSwatchField } from './swatch-field'
import { NewSizesDialog } from './new-sizes-dialog'
import { formatLength, parseLength } from '../../units/length'
import {
  applyConditionSwatch,
  applySwatchColors,
  conditionSwatchOf,
  giveBandFill,
  measurementTypeSwatchFills,
  nextConditionSwatch,
  usedConditionColors,
} from './swatches'

/** A new condition's draft from the quick form. */
export interface ConditionDraftSeed {
  name: string
  values: PdfMeasurementValuesPatch
  swatch: ConditionSwatch
  /** Made with the condition unless another folder is chosen. */
  newFolderName?: string
  /** Where the draft came from, as the top of the page says it. */
  note?: string
  onCreated?(typeId: string): void
}

/**
 * What the dialog opens on: a new condition (in a folder), a condition to edit, or a folder's
 * family (the folder's Categories, Inputs, Guide entries and its Family section).
 */
export type ConditionDialogRequest =
  | { mode: 'new'; folderId: string | null; kind?: PdfConditionKind; seed?: ConditionDraftSeed }
  | { mode: 'edit'; typeId: string }
  /**
   * A family's setup. With `create`, the family does not exist yet (New family): `folderId` is only
   * the page's key, OK hands the setup to `create.save`, which makes the family, and Cancel makes
   * nothing.
   */
  | { mode: 'family'; folderId: string; create?: NewFamilySave }
  /** New sizes… on a family (its own dialog, `NewSizesDialog`). */
  | { mode: 'sizes'; folderId: string }

/** New family's OK: the family `name` with `family` set, made in one step; a refusal, else null. */
export interface NewFamilySave {
  name: string
  save(family: PdfConditionFamily): string | null
}

export interface ConditionDialogProps {
  request: ConditionDialogRequest | null
  onClose: () => void
  document: PdfDocument
  run: PdfRunCommand
  /** The Conditions crumb: leaves for the list of every type and condition, at this kind. */
  onShowAll?: (kind: PdfTakeoffKind) => void
  /** A new condition was added (the panel makes it active). */
  onAdded?: (typeId: string) => void
  /** Units of real lengths (height, depth); default feet and inches. */
  realLength?: DisplayPreferences
  /**
   * Opens the Categories dialog on a category set over this one; `onValueChanged` reports a value
   * renamed (`to`) or deleted (`null`) there. Absent: Edit categories… is not offered.
   */
  onEditCategories?: (
    setId: string,
    onValueChanged: (setId: string, from: string, to: string | null) => void,
  ) => void
}

// The long sections redraw only when what they read changes.
const MemoSetupRules = memo(SetupRulesSection) as typeof SetupRulesSection
const MemoGuideEntries = memo(ConditionGuideEntries)

const DEFAULT_REAL_LENGTH: DisplayPreferences = {
  displayUnits: 'imperial',
  imperialDenominator: 16,
}
const TOP_LEVEL = '\u0000top'
const COUNT_SYMBOL_LABELS: Readonly<Record<PdfCountSymbol, string>> = {
  circle: 'Circle',
  square: 'Square',
  check: 'Check',
  cross: 'Cross',
  triangle: 'Triangle',
  diamond: 'Diamond',
}
const COUNT_SHAPE_LABELS: Readonly<Record<PdfCountShape, string>> = {
  symbol: 'Symbol',
  round: 'Round',
  rectangular: 'Rectangular',
}

/**
 * A count type with shape `shape`: the size fields of the new shape (kept when set, else the first
 * sizes of `PDF_SIZED_COUNT`), the others dropped; a Symbol count drops its Height and Quantity 2/3
 * choice too.
 */
function setCountShape(type: PdfMeasurementType, shape: PdfCountShape): void {
  if (shape === 'symbol') delete type.countShape
  else type.countShape = shape
  if (shape === 'round') type.countDiameterMm ??= PDF_SIZED_COUNT.defaultDiameterMm
  else delete type.countDiameterMm
  if (shape === 'rectangular') {
    type.countWidthMm ??= PDF_SIZED_COUNT.defaultWidthMm
    type.countLengthMm ??= PDF_SIZED_COUNT.defaultLengthMm
  } else {
    delete type.countWidthMm
    delete type.countLengthMm
    // TF1, TF2: attached faces are a rectangle's only.
    delete type.attachedFaces
    delete type.sizeIsProjection
  }
  if (shape === 'symbol') {
    delete type.countQuantities
    delete type.quantities.heightMm
    delete type.quantities.deductMm
    // A Symbol count has no size: its Height, Deduct and the formulas reading them go.
    const size = new Set<string>([
      FIXED_INPUT_IDS.heightMm,
      FIXED_INPUT_IDS.deductMm,
      ...presetFormulas('measure-count', true).map((formula) => formula.id),
    ])
    const kept = Object.entries(type.fieldDefaults ?? {}).filter(([id]) => !size.has(id))
    if (kept.length) type.fieldDefaults = Object.fromEntries(kept)
    else delete type.fieldDefaults
  } else applySimplePreset(type)
}

/** A condition or family ignoring zones and views for field `fieldId` (F9), or not. */
function setFieldZoneOptOut(type: PdfMeasurementType, fieldId: string, on: boolean): void {
  const rest = (type.fieldZoneOptOut ?? []).filter((id) => id !== fieldId)
  const next = on ? [...rest, fieldId] : rest
  if (next.length) type.fieldZoneOptOut = next
  else delete type.fieldZoneOptOut
}

/** The draft's own default of field `fieldId` set, or with null cleared (F4, F5 levels 5 and 6). */
function setFieldDefault(
  type: PdfMeasurementType,
  fieldId: string,
  value: PdfFieldDefault | null,
): void {
  const defaults = { ...type.fieldDefaults }
  if (value === null) delete defaults[fieldId]
  else defaults[fieldId] = value
  if (Object.keys(defaults).length) type.fieldDefaults = defaults
  else delete type.fieldDefaults
}

/**
 * A constant default after choice `from` became `to` (null: deleted): the same value when it does not
 * hold the choice, null when nothing is left of it.
 */
function choiceDefaultAfter(
  value: PdfFieldValue,
  from: string,
  to: string | null,
): PdfFieldValue | null {
  if (value === from) return to
  if (!isFieldNames(value) || !value.includes(from)) return value
  const names = value.flatMap((name) => (name !== from ? [name] : to === null ? [] : [to]))
  return names.length ? names : null
}

/** Sets Quantity 2 or 3 of a sized count (SC6); picking the other slot's quantity swaps them. */
function setCountSlot(type: PdfMeasurementType, slot: 0 | 1, quantity: PdfCountQuantity): void {
  const current = countSlotQuantities(type)
  if (!current) return
  const next: [PdfCountQuantity, PdfCountQuantity] = [current[0], current[1]]
  if (next[1 - slot] === quantity) next[1 - slot] = next[slot]
  next[slot] = quantity
  type.countQuantities = next
}

const KINDS: readonly PdfTakeoffKind[] = [
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
  'measure-count',
]
const KIND_CHOICES: Readonly<Record<PdfTakeoffKind, string>> = {
  'measure-polylength': 'Linear',
  'measure-area': 'Area',
  'measure-perimeter': 'Perimeter',
  'measure-count': 'Count',
}

const known = <V,>(value: V): PdfFieldState<V> => ({ value, mixed: false })
/** TF1: the Attached faces choices, 0 to 4. */
const ATTACHED_FACE_OPTIONS = ['0', ...PDF_ATTACHED_FACES.map(String)].map((value) => ({
  value,
  label: value === '0' ? 'None' : value,
  // A box with the faces against a wall (Tier 1).
  picture: galleryPicture(`attached-faces/${value}`),
}))
const options = <V extends string>(values: readonly V[], labels: Readonly<Record<V, string>>) =>
  values.map((value) => ({ value, label: labels[value] }))
/** `options` with each value's gallery picture, `<prefix>/<value>`. */
const pictured = <V extends string>(
  values: readonly V[],
  labels: Readonly<Record<V, string>>,
  prefix: string,
) =>
  values.map((value) => ({
    value,
    label: labels[value],
    picture: galleryPicture(`${prefix}/${value}`),
  }))

/** The requests a condition page draws (New sizes… is a dialog of its own). */
export type ConditionPageRequest = Exclude<ConditionDialogRequest, { mode: 'sizes' }>

export interface ConditionPageProps
  extends Omit<ConditionDialogProps, 'request' | 'onClose' | 'onAdded'> {
  request: ConditionPageRequest
  /** OK wrote the draft; `addedId`: the condition it created (new or duplicate), else null. */
  onSaved: (addedId: string | null) => void
  /** Cancel: the draft is dropped. */
  onCancel: () => void
  /**
   * `dialog` (default): the Condition dialog's page, with its title bar and a body that scrolls
   * above the footer. `pane`: a subpage of a `DialogSidebarPane` (the PDF Types dialog, TD17).
   */
  placement?: 'dialog' | 'pane'
  /**
   * The selection the PDF Types dialog was opened from (TD28, TD30): OK on a new condition or a
   * duplicate also switches the takeoff measurements of its kind among them to it, in the same
   * command, and the page names them. Absent: OK only makes the condition.
   */
  switchMarkupIds?: readonly string[]
  /**
   * Opens an edit request as its Duplicate draft (TD26: the Types pane's header Duplicate), the
   * copy named the next free "<name> <n>"; the footer's Duplicate is not shown in the pane, whose
   * header has it.
   */
  startDuplicate?: boolean
}

/** The page's key: a new page per condition, family or new request. */
export function conditionPageKey(request: ConditionPageRequest): string {
  return request.mode === 'edit'
    ? request.typeId
    : request.mode === 'family'
      ? `family:${request.folderId}`
      : `new:${request.kind ?? ''}`
}

export function ConditionDialog(props: ConditionDialogProps) {
  if (props.request?.mode === 'sizes')
    return (
      <NewSizesDialog
        folderId={props.request.folderId}
        document={props.document}
        run={props.run}
        onClose={props.onClose}
        realLength={props.realLength ?? DEFAULT_REAL_LENGTH}
      />
    )
  const open = !!props.request
  return (
    <Dialog open={open} onOpenChange={(next) => !next && props.onClose()}>
      <DialogContent
        position="tc"
        innerClassName="p-0"
        size="xxl"
        aria-label="Condition"
        backdropBlur={false}
      >
        {props.request && (
          <ConditionPage
            key={conditionPageKey(props.request)}
            {...props}
            request={props.request}
            onSaved={(added) => {
              props.onClose()
              if (added) props.onAdded?.(added)
              if (added && props.request?.mode === 'new') props.request.seed?.onCreated?.(added)
            }}
            onCancel={props.onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

/** A draft condition: the type's values as the dialog edits them. */
interface Draft {
  kind: PdfTakeoffKind
  name: string
  folderId: string | null
  type: PdfMeasurementType
}

/**
 * The family fields' names in the Family section. Field defaults and zone opt-outs are named here
 * too, but their rows are the Fields section's, never the Family section's
 * (`CHAIN_READ_FAMILY_FIELDS`).
 */
const FAMILY_FIELD_LABELS: Readonly<Record<PdfFamilyField, string>> = {
  fieldDefaults: 'Field defaults',
  fieldZoneOptOut: 'Fields that ignore zones',
  fieldVaryingDefaults: 'Fields that start on Varies',
  hiddenQuantities: 'Quantities shown',
  guideEntryIds: 'Guide entries',
  drawFrom: 'What the drawing reads',
  measureTo: 'Measure to',
  perimeterReads: 'Perimeter rule',
}

/** The kind a family's draft and a new condition in it read by; Area with nothing to say. */
function familyKind(document: PdfDocument, folderId: string): PdfTakeoffKind {
  return familyConditionKind(document.records, folderId) ?? 'measure-area'
}

function initialDraft(document: PdfDocument, request: ConditionPageRequest): Draft | null {
  if (request.mode === 'family') {
    const folder = document.records.takeoffFolders.find((f) => f.id === request.folderId)
    if (!folder && request.create) {
      const type = defaultMeasurementType('measure-area')
      return { kind: 'measure-area', name: request.create.name, folderId: null, type }
    }
    if (!folder) return null
    const kind = familyKind(document, folder.id)
    return {
      kind,
      name: folder.name,
      folderId: folder.parentId,
      type: familyDraftType(kind, folder.family),
    }
  }
  const folders = document.records.takeoffFolders
  if (request.mode === 'edit') {
    const type = document.records.measurementTypes.find((t) => t.id === request.typeId)
    if (!type || !isTakeoffKind(type.kind)) return null
    const copy = structuredClone(type)
    // One that still saves fixed sizes opens on its fields (`adoptOneList`); the fields it would
    // need are made when it is saved (`ensureSizeFields`).
    adoptOneList(copy, draftRecords(document))
    return {
      kind: type.kind,
      name: type.name,
      folderId: conditionParent(document.records, type),
      type: copy,
    }
  }
  const kind: PdfTakeoffKind =
    request.kind === 'area'
      ? 'measure-area'
      : request.kind === 'perimeter'
        ? 'measure-perimeter'
        : request.kind === 'count'
          ? 'measure-count'
          : request.kind === 'linear'
            ? 'measure-polylength'
            : request.folderId
              ? familyKind(document, request.folderId)
              : 'measure-area'
  const type = defaultMeasurementType(kind)
  applyConditionSwatch(type, nextConditionSwatch(document))
  // A new condition of a family starts with the family's values.
  Object.assign(type, familyValuesFor(folders, request.folderId, kind))
  const at = request.folderId ?? undefined
  applyDrawFrom(document.records, type, at)
  const seed = request.mode === 'new' ? request.seed : undefined
  if (seed) {
    const { quantities, ...values } = seed.values
    applyConditionSwatch(type, seed.swatch)
    Object.assign(type, values)
    applySimplePreset(type, document.records, at)
    const records = draftRecords(document)
    for (const key of FIXED_INPUT_KEYS)
      if (quantities?.[key] != null) writeConditionSize(records, type, key, quantities[key])
  } else applySimplePreset(type, document.records, at)
  return { kind, name: seed?.name ?? '', folderId: request.folderId, type }
}

/**
 * The records a draft writes its sizes against: the document's folders and a copy of its fields,
 * so a field a size would make stays out of the document until the draft is saved
 * (`ensureSizeFields`).
 */
const draftRecords = (document: PdfDocument) => ({
  fields: structuredClone(document.records.fields ?? []),
  takeoffFolders: document.records.takeoffFolders,
})

/** `kind`'s default type in the colors of `from` (its swatch, else the document's next). */
function kindDefault(document: PdfDocument, kind: PdfTakeoffKind, from: PdfMeasurementType) {
  const type = defaultMeasurementType(kind)
  applyConditionSwatch(type, conditionSwatchOf(from) ?? nextConditionSwatch(document))
  applySimplePreset(type, document.records)
  return type
}

/**
 * `draft` (of condition `typeId`) turned into its Duplicate draft: a name already typed is kept,
 * otherwise the next free "<name> <n>"; a copy in a family takes a color of its own (CF6).
 */
function duplicateDraft(document: PdfDocument, typeId: string, draft: Draft): Draft {
  const original = document.records.measurementTypes.find((t) => t.id === typeId)
  const name =
    original && draft.name === original.name
      ? measurementTypeCopyName(document, draft.kind, original.name)
      : draft.name
  const next = structuredClone(draft.type)
  if (folderChain(document.records.takeoffFolders, draft.folderId).some(familyGivesValues))
    applySwatchColors(next, nextConditionSwatch(document))
  return { ...draft, name, type: next }
}

/**
 * A condition's page (TD17): the fields over its draft and the Duplicate / Cancel / OK footer. OK
 * writes the draft as one command and calls `onSaved`; Cancel calls `onCancel`.
 */
export function ConditionPage(props: ConditionPageProps) {
  const { document, request, startDuplicate } = props
  const [initial] = useState(() => {
    const opened = initialDraft(document, request)
    return opened && startDuplicate && request.mode === 'edit'
      ? duplicateDraft(document, request.typeId, opened)
      : opened
  })
  if (!initial) return <p className="panel-empty">This condition no longer exists.</p>
  return <ConditionPageBody {...props} initial={initial} />
}

/** The Name row: its text is the store's, so a key redraws this row and not the page. */
function ConditionNameField({ name }: { name: TypedText }) {
  const text = useSyncExternalStore(name.subscribe, name.get, name.get)
  return (
    <PdfTextField
      label="Name"
      state={known(text)}
      onDraft={name.set}
      onCommit={(next) => {
        name.set(next)
        return null
      }}
    />
  )
}

/** The dialog's title bar; a crumb that names the condition follows the Name as it is typed. */
function ConditionPageNav({
  name,
  title,
  familyMode,
  nameInCrumb,
  onShowAll,
}: {
  name: TypedText
  title: (name: string) => string
  familyMode: boolean
  nameInCrumb: boolean
  onShowAll: (() => void) | undefined
}) {
  const text = useSyncExternalStore(name.subscribe, name.get, name.get)
  return (
    <DialogNav
      title={title(text)}
      description={
        familyMode
          ? 'A condition family: what every condition in it takes unless it sets the value itself.'
          : 'A takeoff condition: a named linear, area, perimeter or count with its quantities.'
      }
      crumbs={[
        { label: 'Conditions', ...(onShowAll ? { onClick: onShowAll } : {}) },
        { label: nameInCrumb ? text : title(text) },
      ]}
    />
  )
}

/** A part of the page that follows only whether the Name is blank (OK, Make family). */
function WhenNameBlank({
  name,
  children,
}: {
  name: TypedText
  children: (blank: boolean) => ReactNode
}) {
  const blank = () => !name.get().trim()
  return children(useSyncExternalStore(name.subscribe, blank, blank))
}

function ConditionPageBody({
  request,
  initial,
  onSaved,
  onCancel,
  placement = 'dialog',
  document,
  run,
  onShowAll,
  realLength = DEFAULT_REAL_LENGTH,
  onEditCategories,
  switchMarkupIds,
  startDuplicate,
}: ConditionPageProps & { initial: Draft }) {
  const inPane = placement === 'pane'
  const [name] = useState(() => typedText(initial.name))
  const [draft, setDraft] = useState<Omit<Draft, 'name'>>(() => ({
    kind: initial.kind,
    folderId: initial.folderId,
    type: initial.type,
  }))
  const [error, setError] = useState<string | null>(null)
  const [duplicating, setDuplicating] = useState(!!startDuplicate && request.mode === 'edit')
  const [ramp, setRamp] = useState<string | null>(() =>
    request.mode === 'family'
      ? (document.records.takeoffFolders.find((f) => f.id === request.folderId)?.family?.shadeBySize
          ?.color ?? null)
      : null,
  )
  // The schedules whose new conditions land in this family (the family's own, not inherited).
  const [scheduleKinds, setScheduleKinds] = useState<PdfScheduleTarget[]>(() =>
    request.mode === 'family'
      ? (document.records.takeoffFolders.find((f) => f.id === request.folderId)?.family
          ?.scheduleKinds ?? [])
      : [],
  )
  // WE23: the family's Extras mark (its own, not inherited).
  const [extra, setExtra] = useState<boolean>(
    () =>
      request.mode === 'family' &&
      document.records.takeoffFolders.find((f) => f.id === request.folderId)?.family?.extra ===
        true,
  )
  const editing = request.mode === 'edit'
  const familyMode = request.mode === 'family'
  const { kind, type } = draft
  const conditionKind = conditionKindOf(kind)
  // What the stable callbacks below read when they are called.
  const latest = useRef({ document, onEditCategories })
  latest.current = { document, onEditCategories }
  const update = useCallback((change: (type: PdfMeasurementType) => void): null => {
    setDraft((current) => {
      const next = structuredClone(current.type)
      change(next)
      // WB57: a draft shows what saving it will draw.
      applyDrawFrom(latest.current.document.records, next, current.folderId ?? undefined)
      return { ...current, type: keepUnchanged(current.type, next) }
    })
    return null
  }, [])
  const setDrawnSize = (key: DrawnSizeKey, mm: number) =>
    update((t) => writeDrawnSize(document.records, t, key, mm, draft.folderId ?? undefined))
  const setQuantity = <K extends keyof PdfMeasurementType['quantities']>(
    key: K,
    value: PdfMeasurementType['quantities'][K] | null,
  ) =>
    update((t) => {
      if (value === null || value === undefined) delete t.quantities[key]
      else t.quantities[key] = value
    })
  const setSetup = useCallback(
    (setup: SetupRulesDraft) => update((t) => applySetup(t, setup)),
    [update],
  )
  // takeoff-fields.md F4, F9: the draft's own field defaults and opt-outs; a default cleared keeps
  // no opt-out of its own, since there is nothing to keep to.
  const setDraftFieldDefault = useCallback(
    (fieldId: string, value: PdfFieldDefault | null) =>
      update((t) => {
        setFieldDefault(t, fieldId, value)
        if (value === null) setFieldZoneOptOut(t, fieldId, false)
      }),
    [update],
  )
  const setDraftFieldOptOut = useCallback(
    (fieldId: string, on: boolean) => update((t) => setFieldZoneOptOut(t, fieldId, on)),
    [update],
  )
  const setDraftFieldVaries = useCallback(
    (fieldId: string, on: boolean) =>
      update((t) => {
        const rest = (t.fieldVaryingDefaults ?? []).filter((id) => id !== fieldId)
        const next = on ? [...rest, fieldId] : rest
        if (next.length) t.fieldVaryingDefaults = next
        else delete t.fieldVaryingDefaults
      }),
    [update],
  )
  const setBarFields = useCallback(
    (ids: string[] | null) =>
      update((t) => {
        if (ids) t.barFields = ids
        else delete t.barFields
      }),
    [update],
  )
  // A choice renamed or deleted in the Fields dialog above: the draft's default follows, so OK saves it.
  const followChoiceChange = useCallback(
    (fieldId: string, from: string, to: string | null) =>
      void update((t) => {
        const own = t.fieldDefaults?.[fieldId]
        if (own?.kind !== 'constant') return
        const value = choiceDefaultAfter(own.value, from, to)
        if (value === own.value) return
        setFieldDefault(t, fieldId, value === null ? null : { kind: 'constant', value })
        if (value === null) setFieldZoneOptOut(t, fieldId, false)
      }),
    [update],
  )
  const chain = measurementTypeSettings(type)
  // U1: the fields of this condition's family; a family not made yet is no family (WB49).
  const fieldsFolderId =
    request.mode === 'family' ? (request.create ? null : request.folderId) : draft.folderId
  const contextKind = familyMode ? null : kind
  const contextFields = useMemo(
    () =>
      fieldsInContext(document, {
        familyIds: fieldsFolderId ? [fieldsFolderId] : [],
        kinds: contextKind ? [contextKind] : [],
        target: 'objects',
      }),
    [document.records, fieldsFolderId, contextKind],
  )
  const familyNames = useFamilyNames(document)
  const families = useMemo(
    () => familyPickerFamilies(document.records, familyNames),
    [document.records, familyNames],
  )
  const context: MeasurementContext = {
    preferences: realLength,
    revisionId: document.revisionId,
    isStale: () => false,
  }
  const slopeFormat = defaultSlopeFormat(realLength.displayUnits)
  const band = kind === 'measure-polylength' && type.drawAs === 'band'
  const sized = isSizedCountType(type)
  const countSlots = countSlotQuantities(type)
  const countSlotOptions = options(PDF_COUNT_QUANTITIES, COUNT_QUANTITY_LABELS)
  const sizes = conditionSizes(type, document.records)
  const shows = conditionQuantityDefs(type)
    .filter(
      (q) =>
        !(
          (conditionKind === 'linear' || conditionKind === 'perimeter') &&
          q.quantity === 'wall-area' &&
          !sizes.heightMm
        ) &&
        !(conditionKind === 'area' && q.number === 3 && !sizes.depthMm) &&
        !(
          sized &&
          (q.label === COUNT_QUANTITY_LABELS['contact-area'] ||
            q.label === COUNT_QUANTITY_LABELS.volume) &&
          !sizes.heightMm
        ),
    )
    .map((q) => q.label)
  /** A condition made or edited here is the one its tool opens on (`measure-type-memory.ts`). */
  const remember = (typeId: string | null) => {
    if (typeId) appMeasureTypeMemory.write(document.documentId, kind, typeId)
  }
  const submit = () => {
    if (request.mode === 'family') {
      const held = takeoffFolders.find((folder) => folder.id === request.folderId)?.family
      const family = familyOfDraft(type, {
        ramp,
        scheduleKinds,
        drawnAs: held?.drawnAs,
        extra,
        classRecord: held?.classRecord,
      })
      const refusal = request.create
        ? request.create.save(family)
        : run(setTakeoffFamilyMutation(request.folderId, family))
      setError(refusal)
      if (!refusal) onSaved(null)
      return
    }
    const values = conditionValuesPatch(type)
    const typedName = name.get()
    if (editing && !duplicating) {
      const refusal = run(
        editConditionMutation(request.typeId, {
          name: typedName,
          folderId: draft.folderId,
          values,
        }),
      )
      setError(refusal)
      if (!refusal) {
        remember(request.typeId)
        onSaved(null)
      }
      return
    }
    let added: string | null = null
    const capture = (id: string) => void (added = id)
    const seedFolder = request.mode === 'new' ? request.seed?.newFolderName : undefined
    const add = editing
      ? duplicateConditionMutation(
          request.typeId,
          { onAdded: capture },
          { name: typedName, folderId: draft.folderId, values },
        )
      : (((candidate, base) => {
          let folderId = draft.folderId
          if (seedFolder && folderId === null)
            addTakeoffFolderMutation(seedFolder, null, {
              onAdded: (id) => (folderId = id),
            })(candidate, base)
          addConditionMutation({ kind, name: typedName, folderId, values }, { onAdded: capture })(
            candidate,
            base,
          )
        }) satisfies HistoryMutation<PdfDocument>)
    // TD28: the selected takeoff measurements of its kind switch to it in the same step.
    const switched = switchSelection.ids
    const refusal = run(
      switched.length
        ? (candidate, base) => {
            add(candidate, base)
            if (added) setMeasurementsTypeMutation(switched, added)(candidate, base)
          }
        : add,
    )
    setError(refusal)
    if (!refusal) {
      remember(added)
      onSaved(added)
    }
  }
  const title = (text: string) =>
    familyMode
      ? `Family: ${text}`
      : duplicating
        ? 'Duplicate condition'
        : editing
          ? 'Edit condition'
          : 'New condition'
  // The family fields a folder above the condition gives, with where each comes from.
  const takeoffFolders = document.records.takeoffFolders
  const placed = { folderId: draft.folderId ?? undefined, kind }
  const familyRows = familyMode
    ? []
    : PDF_FAMILY_FIELDS.flatMap((field) => {
        // The Fields section shows these per field, with their own override dots.
        if (isChainReadFamilyField(field)) return []
        const source = familySource(takeoffFolders, placed, field)
        return source ? [{ field, source }] : []
      })
  const resetToFamily = (field: PdfFamilyField) =>
    update((t) => {
      const value = familySource(takeoffFolders, placed, field)?.value
      const record = t as unknown as Record<string, unknown>
      if (value === undefined) delete record[field]
      else record[field] = structuredClone(value)
      const kept = (t.familyOverrides ?? []).filter((entry) => entry !== field)
      if (kept.length) t.familyOverrides = kept
      else delete t.familyOverrides
    })
  // `realLength` is often written inline by the host, so this follows what it holds.
  const realLengthKey = JSON.stringify(realLength)
  const fieldLength = useMemo(
    () => ({
      format: (mm: number) =>
        formatLength(mm, realLength.displayUnits, {
          imperialDenominator: realLength.imperialDenominator,
        }),
      parse: (text: string) => {
        const parsed = parseLength(text, defaultUnitFor(realLength))
        return parsed.ok ? parsed.millimeters : null
      },
    }),
    [realLengthKey],
  )
  const editFields = useCallback(
    (fieldId: string) => latest.current.onEditCategories?.(fieldId, followChoiceChange),
    [followChoiceChange],
  )
  const setupDraft = useMemo(
    () =>
      setupOfType({
        measureTo: type.measureTo,
        drawFrom: type.drawFrom,
        perimeterReads: type.perimeterReads,
        hostConditionId: type.hostConditionId,
      }),
    [type.measureTo, type.drawFrom, type.perimeterReads, type.hostConditionId],
  )
  const ruleOptions = useMemo(
    () => ruleFieldOptions(document, contextFields, Object.values(type.drawFrom ?? {})),
    [document.records, contextFields, type.drawFrom],
  )
  const hostOptions = useMemo(
    () => [
      ...document.records.measurementTypes
        .filter((entry) => isTakeoffKind(entry.kind) && canHost(entry))
        .map((entry) => ({ value: entry.id, label: entry.name })),
      // Its wall was deleted: said here, and it reads on no line until another is picked.
      ...(type.hostConditionId &&
      !document.records.measurementTypes.some((entry) => entry.id === type.hostConditionId)
        ? [{ value: type.hostConditionId, label: 'a deleted condition' }]
        : []),
    ],
    [document.records.measurementTypes, type.hostConditionId],
  )
  const setGuideEntries = useCallback(
    (ids: string[] | undefined) =>
      void update((t) => {
        if (ids) t.guideEntryIds = ids
        else delete t.guideEntryIds
      }),
    [update],
  )
  // WB49: one undo step with the draft, new or edited.
  const makeFamily = () => {
    const values = conditionValuesPatch(type)
    const typedName = name.get()
    let added: string | null = null
    const capture = (id: string) => void (added = id)
    const refusal = run((candidate, base) => {
      if (editing && !duplicating)
        editConditionMutation(request.typeId, { name: typedName, values })(candidate, base)
      else
        addConditionMutation(
          { kind, name: typedName, folderId: draft.folderId, values },
          { onAdded: capture },
        )(candidate, base)
      const id = editing && !duplicating ? request.typeId : (added as string | null)
      if (id) makeFamilyFromConditionMutation(id, typedName)(candidate, base)
    })
    setError(refusal)
    if (!refusal) {
      remember(editing && !duplicating ? request.typeId : added)
      onSaved(added)
    }
  }
  const shownQuantities = [1, 2, 3] as const
  const adding = !familyMode && (!editing || duplicating)
  const switchSelection = typeSelection(document, adding ? switchMarkupIds : undefined, kind)
  return (
    <TooltipProvider>
      {inPane ? (
        // The pane's crumbs name the page; a duplicate says so here.
        adding &&
        (duplicating || switchMarkupIds) && (
          <p className="px-3 pt-2 text-xs text-muted-foreground" data-type-draft-note>
            {duplicating && <span data-condition-duplicating>Duplicate condition. </span>}
            {typeSelectionNote(switchSelection, kind, 'condition')}
          </p>
        )
      ) : (
        <ConditionPageNav
          name={name}
          title={title}
          familyMode={familyMode}
          nameInCrumb={familyMode || (editing && !duplicating)}
          onShowAll={onShowAll ? () => onShowAll(kind) : undefined}
        />
      )}
      {/* In the pane the body scrolls with the pane, the footer kept at its foot. */}
      <div
        className={inPane ? undefined : 'max-h-[min(60dvh,calc(100dvh-220px))] overflow-y-auto'}
        data-condition-page={placement}
      >
        {familyMode && (
          <Section title="Family" collapsible={false}>
            <div data-family-fields="">
              <FieldPanel {...typeDialogFieldPanel}>
                {shownQuantities.map((number) => (
                  <PdfCheckboxField
                    key={number}
                    label={`Show Quantity ${number}`}
                    state={known(!type.hiddenQuantities?.includes(number))}
                    onCommit={(on) =>
                      update((t) => {
                        const hidden = new Set(t.hiddenQuantities ?? [])
                        if (on) hidden.delete(number)
                        else hidden.add(number)
                        if (hidden.size) t.hiddenQuantities = [...hidden].sort()
                        else delete t.hiddenQuantities
                      })
                    }
                  />
                ))}
                <PdfCheckboxField
                  label="Extras"
                  description="Conditions in this family are extras."
                  state={known(extra)}
                  onCommit={(on) => {
                    setExtra(on)
                    return null
                  }}
                />
                <PdfCheckboxField
                  label="Shade by size"
                  description="Its conditions take shades of one color by size, darker for larger; off, each keeps its own color."
                  state={known(ramp !== null)}
                  onCommit={(on) => {
                    const first = conditionsOf(document.records).find(
                      (t) =>
                        t.folderId &&
                        takeoffFolderSubtree(takeoffFolders, request.folderId).has(t.folderId),
                    )
                    setRamp(on ? (first?.style.strokeColor ?? '#1c7ed6') : null)
                    return null
                  }}
                />
                {ramp !== null && (
                  <PdfColorField
                    label="Shade color"
                    state={known(ramp)}
                    onCommit={(color) => {
                      if (color) setRamp(color.toLowerCase())
                      return null
                    }}
                  />
                )}
                {PDF_SCHEDULE_TARGETS.map((target) => (
                  <PdfCheckboxField
                    key={target}
                    label={`From ${PDF_SCHEDULE_TARGET_LABELS[target].toLowerCase()}`}
                    description={`New conditions from the drawing's ${PDF_SCHEDULE_TARGET_LABELS[target].toLowerCase()} land in this family.`}
                    state={known(scheduleKinds.includes(target))}
                    onCommit={(on) => {
                      setScheduleKinds((kinds) =>
                        PDF_SCHEDULE_TARGETS.filter((kind) =>
                          kind === target ? on : kinds.includes(kind),
                        ),
                      )
                      return null
                    }}
                  />
                ))}
              </FieldPanel>
            </div>
          </Section>
        )}
        {familyRows.length > 0 && (
          <Section title="Family" collapsible={false}>
            <div data-condition-family="">
              <FieldPanel {...typeDialogFieldPanel}>
                {familyRows.map(({ field, source }) => {
                  const own = !!type.familyOverrides?.includes(field)
                  return (
                    <FieldPanelRow
                      key={field}
                      title={FAMILY_FIELD_LABELS[field]}
                      override={{
                        active: own,
                        label: FAMILY_FIELD_LABELS[field],
                        from: 'family',
                        onReset: () => resetToFamily(field),
                      }}
                    >
                      <span className="text-sm text-primary-500">
                        {own
                          ? 'Set on this condition'
                          : `From ${shownFamilyName(source.folder, familyNames)}`}
                      </span>
                    </FieldPanelRow>
                  )
                })}
              </FieldPanel>
            </div>
          </Section>
        )}
        {!familyMode && (
          <>
            {request.mode === 'new' && request.seed?.note && (
              <Notice tone="neutral">{request.seed.note}</Notice>
            )}
            <Section title="Condition" collapsible={false}>
              <FieldPanel {...typeDialogFieldPanel}>
                <PdfSelectField
                  label="Kind"
                  description={editing ? 'Fixed after creation.' : undefined}
                  disabled={editing}
                  state={known(kind)}
                  // A gallery of the four kinds' pictures, 2 × 2.
                  gallery={{ columns: 2 }}
                  options={KINDS.map((value) => ({
                    value,
                    label: KIND_CHOICES[value],
                    picture: galleryPicture(`takeoff-kind/${value}`),
                  }))}
                  onCommit={(next) => {
                    setDraft((current) => ({
                      ...current,
                      kind: next,
                      type: {
                        ...kindDefault(document, next, current.type),
                        labelText: current.type.labelText,
                      },
                    }))
                    return null
                  }}
                />
                <ConditionNameField name={name} />
                <FieldPanelRow
                  title="Family"
                  description="The family that sets it up. None: its own setup, on Unsorted."
                >
                  <FamilyPicker
                    aria-label="Family"
                    families={families}
                    none={{ value: TOP_LEVEL, label: 'None' }}
                    value={draft.folderId ?? TOP_LEVEL}
                    onValueChange={(value) => {
                      const folderId = value === TOP_LEVEL ? null : value
                      setDraft((current) => {
                        // WB22: a new condition takes the family asked for, or nothing.
                        if (request.mode !== 'new') return { ...current, folderId }
                        const next = structuredClone(current.type)
                        takeFamilyOf(
                          next,
                          document.records.takeoffFolders,
                          current.folderId,
                          folderId,
                        )
                        return { ...current, folderId, type: next }
                      })
                    }}
                  />
                </FieldPanelRow>
                <ConditionSwatchField
                  current={{
                    stroke: chain.style.strokeColor,
                    fill: chain.style.fillColor,
                    text: chain.textColor,
                    fillOpacity: chain.style.fillOpacity,
                    ...(chain.style.fillPattern ? { pattern: chain.style.fillPattern } : {}),
                  }}
                  selected={conditionSwatchOf(type)}
                  used={usedConditionColors({
                    records: {
                      ...document.records,
                      measurementTypes: document.records.measurementTypes.filter(
                        (t) => !editing || duplicating || t.id !== request.typeId,
                      ),
                    },
                  })}
                  filled={measurementTypeSwatchFills({ ...type, style: chain.style })}
                  onPick={(swatch) => update((t) => applyConditionSwatch(t, swatch))}
                />
                <PdfTextField
                  label="Subject"
                  description="Bluebeam's subject; the Markups List groups by it."
                  state={known(chain.subject)}
                  onCommit={(subject) => {
                    if (!subject.trim()) return 'Enter a subject'
                    return update((t) => void (t.subject = subject.trim()))
                  }}
                />
              </FieldPanel>
            </Section>
            <Section title="Appearance" collapsible={false}>
              <FieldPanel {...typeDialogFieldPanel}>
                <PdfLineStyleField
                  labelled
                  widthPt={known(lineWidthPt(chain.style.lineWidthMm))}
                  pattern={known(chain.style.linePattern)}
                  color={known(chain.style.strokeColor)}
                  colorLabel="Color"
                  allowNone
                  opacity={{
                    percent: opacityPercent(chain.style.opacity),
                    mixed: false,
                    onCommit: (percent) =>
                      update((t) => void (t.style.opacity = opacityOfPercent(percent))),
                  }}
                  onCommitWidth={(pt) =>
                    update((t) => void (t.style.lineWidthMm = pt * MM_PER_POINT))
                  }
                  onCommitPattern={(linePattern) =>
                    update((t) => void (t.style.linePattern = linePattern))
                  }
                  onCommitColor={(strokeColor) =>
                    update((t) => void (t.style.strokeColor = strokeColor))
                  }
                />
                {kind === 'measure-polylength' && (
                  <PdfSelectField
                    label="Draw as"
                    state={known(type.drawAs ?? 'line')}
                    gallery={{ columns: 2 }}
                    options={pictured(PDF_LINEAR_DRAW_AS, LINEAR_DRAW_AS_LABELS, 'draw-as')}
                    onCommit={(drawAs) =>
                      update((t) => {
                        if (drawAs === 'line') delete t.drawAs
                        else {
                          t.drawAs = drawAs
                          giveBandFill(t)
                        }
                      })
                    }
                  />
                )}
                {band && (
                  <LengthInput
                    context={context}
                    label="Thickness"
                    description="Real thickness, scaled by the page's calibration."
                    value={type.thicknessMm}
                    apply={(mm) => {
                      if (mm > 0) return setDrawnSize('thicknessMm', mm)
                      if (type.drawFrom?.band) return 'Needs a size.'
                      return update((t) => void delete t.thicknessMm)
                    }}
                  />
                )}
                {band && (
                  <PdfSelectField
                    label="Justification"
                    description="Which face of the band lies on the drawn path."
                    state={known(type.justification ?? 'center')}
                    options={options(PDF_BAND_JUSTIFICATIONS, BAND_JUSTIFICATION_LABELS)}
                    onCommit={(justification) =>
                      update((t) => {
                        if (justification === 'center') delete t.justification
                        else t.justification = justification
                      })
                    }
                  />
                )}
                {(kind === 'measure-area' || band) && (
                  <PdfColorField
                    label="Fill"
                    state={known(chain.style.fillColor)}
                    allowNone
                    opacity={{
                      percent: opacityPercent(chain.style.fillOpacity),
                      mixed: false,
                      onCommit: (percent) =>
                        update((t) => void (t.style.fillOpacity = opacityOfPercent(percent))),
                    }}
                    onCommit={(fillColor) => update((t) => void (t.style.fillColor = fillColor))}
                  />
                )}
                {(kind === 'measure-area' || (kind === 'measure-count' && sized)) && (
                  <PdfFillPatternField
                    state={fillPatternFieldState([chain.style.fillPattern])!}
                    opacity={{
                      percent: opacityPercent(chain.style.fillOpacity),
                      mixed: false,
                      onCommit: (percent) =>
                        update((t) => void (t.style.fillOpacity = opacityOfPercent(percent))),
                    }}
                    onCommit={(patch) =>
                      update((t) => {
                        // A hatch over the fill; absent is none.
                        const next = applyFillPatternPatch(t.style.fillPattern, patch)
                        if (next) t.style.fillPattern = next
                        else delete t.style.fillPattern
                      })
                    }
                  />
                )}
                {kind === 'measure-count' && (
                  <PdfSelectField
                    label="Shape"
                    description="Symbol: a mark at paper size. Round or Rectangular: each item's real footprint, which gives its areas and volume."
                    state={known(type.countShape ?? 'symbol')}
                    gallery={{ columns: 3 }}
                    options={pictured(PDF_COUNT_SHAPES, COUNT_SHAPE_LABELS, 'count-shape')}
                    onCommit={(shape) => update((t) => setCountShape(t, shape))}
                  />
                )}
                {kind === 'measure-count' && type.countShape === 'round' && (
                  <LengthInput
                    context={context}
                    label="Diameter"
                    description="Real diameter of each item."
                    value={type.countDiameterMm}
                    apply={(mm) => (mm > 0 ? setDrawnSize('countDiameterMm', mm) : 'Needs a size.')}
                  />
                )}
                {kind === 'measure-count' && type.countShape === 'rectangular' && (
                  <LengthInput
                    context={context}
                    label="Width"
                    description="Real width of each item, along its angle."
                    value={type.countWidthMm}
                    apply={(mm) => (mm > 0 ? setDrawnSize('countWidthMm', mm) : 'Needs a size.')}
                  />
                )}
                {kind === 'measure-count' && type.countShape === 'rectangular' && (
                  <LengthInput
                    context={context}
                    label="Length"
                    description="Real length of each item, square to its width."
                    value={type.countLengthMm}
                    apply={(mm) => (mm > 0 ? setDrawnSize('countLengthMm', mm) : 'Needs a size.')}
                  />
                )}
                {kind === 'measure-count' && type.countShape === 'rectangular' && (
                  <PdfSelectField
                    label="Attached faces"
                    description="Faces against a wall, taken width, length, width, length: off the Contact area, shown as the Wall deduction to take off the wall by hand."
                    state={known(String(type.attachedFaces ?? 0))}
                    gallery={{ columns: 3 }}
                    options={ATTACHED_FACE_OPTIONS}
                    onCommit={(value) =>
                      update((t) => {
                        const faces = Number(value)
                        if (faces > 0)
                          t.attachedFaces = faces as PdfMeasurementType['attachedFaces']
                        else {
                          delete t.attachedFaces
                          delete t.sizeIsProjection
                        }
                      })
                    }
                  />
                )}
                {kind === 'measure-count' &&
                  type.countShape === 'rectangular' &&
                  type.attachedFaces !== undefined && (
                    <PdfCheckboxField
                      label="Size is projection only"
                      description="The size is what stands out of the wall; the wall keeps the concrete behind it."
                      state={known(type.sizeIsProjection === true)}
                      onCommit={(on) =>
                        update((t) => {
                          if (on) t.sizeIsProjection = true
                          else delete t.sizeIsProjection
                        })
                      }
                    />
                  )}
                {kind === 'measure-count' && (
                  <PdfSelectField
                    label="Count symbol"
                    state={known(chain.countSymbol)}
                    gallery={{ columns: 3 }}
                    options={pictured(PDF_COUNT_SYMBOLS, COUNT_SYMBOL_LABELS, 'count-symbol')}
                    onCommit={(countSymbol) => update((t) => void (t.countSymbol = countSymbol))}
                  />
                )}
                {kind === 'measure-count' && (
                  <PdfPaperLengthField
                    label="Symbol size"
                    state={known(chain.countSizeMm)}
                    min={0.1}
                    onCommit={(size) => update((t) => void (t.countSizeMm = size))}
                  />
                )}
              </FieldPanel>
            </Section>
            <Section title="Text" collapsible={false}>
              <FieldPanel {...typeDialogFieldPanel}>
                <PdfTypeLabelField
                  document={document}
                  kind={type.kind}
                  type={type}
                  follower={document.records.markups.find(
                    (markup) => isMeasurementMarkup(markup) && markup.typeId === type.id,
                  )}
                  value={chain.labelText}
                  own={type.labelText !== undefined}
                  onCommit={(label) =>
                    update((t) => {
                      if (label === defaultLabelText(t.kind)) delete t.labelText
                      else t.labelText = label
                    })
                  }
                  onReset={() => void update((t) => void delete t.labelText)}
                  // The text style in the row's editor.
                  look={measurementTypeLabelLook(chain)}
                  onCommitLook={(patch) =>
                    update((t) => {
                      if (patch.sizePt !== undefined) t.textSizePt = patch.sizePt
                      if (patch.bold === true) t.textBold = true
                      else if (patch.bold === false) delete t.textBold
                      if (patch.italic === true) t.textItalic = true
                      else if (patch.italic === false) delete t.textItalic
                      if (patch.family === 'inter') delete t.textFamily
                      else if (patch.family) t.textFamily = patch.family
                      if (patch.background === null) delete t.textBackground
                      else if (patch.background) t.textBackground = patch.background
                      if (patch.color === null) t.textFollowsLine = true
                      else if (patch.color) {
                        t.textColor = patch.color
                        delete t.textFollowsLine
                      }
                    })
                  }
                />
                {/* When the objects' moved labels draw a leader (LB19), as every type page. */}
                <PdfSelectField
                  label="Leader"
                  description="When a moved label draws a line back to its object."
                  state={known(chain.labelLeader)}
                  // The Label row's leader icons drawn large (Tier 2).
                  gallery={{ columns: 2 }}
                  options={LABEL_LEADER_GALLERY_OPTIONS}
                  onCommit={(leader) =>
                    update((t) => {
                      if (leader === 'away') delete t.labelLeader
                      else t.labelLeader = leader
                    })
                  }
                />
                {(kind !== 'measure-count' || sized) && (
                  <PdfTypeLengthFormatFields
                    length={type.length}
                    onCommit={(patch) => update((t) => applyLengthFormatPatch(t, patch))}
                  />
                )}
                {QUANTITY_FORMAT_KINDS.includes(kind) && (kind !== 'measure-count' || sized) && (
                  <PdfTypeQuantityFormatFields
                    format={type.quantityFormat}
                    onCommit={(patch) => update((t) => applyQuantityFormatPatch(t, patch))}
                  />
                )}
              </FieldPanel>
            </Section>
            {(sized || kind !== 'measure-count') && (
              <Section title="Drawing" collapsible={false}>
                <FieldPanel {...typeDialogFieldPanel}>
                  {sized && countSlots && (
                    <PdfSelectField
                      label="Quantity 2"
                      state={known(countSlots[0])}
                      options={countSlotOptions}
                      onCommit={(quantity) => update((t) => setCountSlot(t, 0, quantity))}
                    />
                  )}
                  {sized && countSlots && (
                    <PdfSelectField
                      label="Quantity 3"
                      state={known(countSlots[1])}
                      options={countSlotOptions}
                      onCommit={(quantity) => update((t) => setCountSlot(t, 1, quantity))}
                    />
                  )}
                  {kind !== 'measure-count' && !type.drawFrom?.slope && (
                    <PdfTextField
                      label="Slope"
                      description="A pitch such as 6/12, or an angle; empty for none. Or draw it from a field, below."
                      state={known(
                        type.quantities.slopeRad
                          ? formatSlope(type.quantities.slopeRad, slopeFormat)
                          : '',
                      )}
                      onCommit={(text) => {
                        if (!text.trim()) return setQuantity('slopeRad', null)
                        const parsed = parseSlope(text, slopeFormat)
                        return parsed.ok ? setQuantity('slopeRad', parsed.radians) : parsed.error
                      }}
                    />
                  )}
                </FieldPanel>
              </Section>
            )}
          </>
        )}
        <FieldDefaultsSection
          document={document}
          run={run}
          folderId={fieldsFolderId}
          familyMode={familyMode}
          {...(familyMode ? {} : { kind })}
          {...(editing && !duplicating ? { typeId: request.typeId } : {})}
          defaults={type.fieldDefaults}
          optOut={type.fieldZoneOptOut}
          onDefault={setDraftFieldDefault}
          onOptOut={setDraftFieldOptOut}
          {...(familyMode || kind === 'measure-area'
            ? { varies: type.fieldVaryingDefaults ?? [], onVaries: setDraftFieldVaries }
            : {})}
          {...(type.barFields ? { bar: type.barFields } : {})}
          onBar={setBarFields}
          length={fieldLength}
          {...(onEditCategories ? { onEditFields: editFields } : {})}
        />
        <MemoSetupRules
          draft={setupDraft}
          onChange={setSetup}
          fieldOptions={ruleOptions}
          drawnAs={familyMode ? undefined : conditionKind}
          band={band}
          size={type.countShape === 'symbol' ? null : (type.countShape ?? null)}
          {...(!familyMode && canHoldHost(type) ? { hostOptions } : {})}
        />
        <MemoGuideEntries entryIds={type.guideEntryIds} onChange={setGuideEntries} />
        {!familyMode && (
          <p className="px-3 py-2 text-xs text-primary-500" data-condition-preview>
            {CONDITION_KIND_NAMES[conditionKind]} condition · shows {shows.join(', ')}
          </p>
        )}
      </div>
      <DialogFooter
        className={cn(
          'shrink-0 border-t px-4 py-1 sm:flex-col sm:items-stretch',
          inPane && 'sticky bottom-0 z-10 bg-background',
        )}
      >
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <div className="mr-auto flex flex-wrap items-center gap-2">
            {editing && !inPane && (
              <Button
                variant="outline"
                size="sm"
                disabled={duplicating}
                title={duplicating ? 'OK creates the copy.' : undefined}
                onClick={() => {
                  setDuplicating(true)
                  setError(null)
                  const { name: copyName, ...copy } = duplicateDraft(document, request.typeId, {
                    ...draft,
                    name: name.get(),
                  })
                  name.set(copyName)
                  setDraft(copy)
                }}
              >
                <Copy />
                Duplicate
              </Button>
            )}
            {!familyMode && !draft.folderId && (
              <WhenNameBlank name={name}>
                {(blank) => (
                  <Button variant="outline" size="sm" disabled={blank} onClick={makeFamily}>
                    Make family from this
                  </Button>
                )}
              </WhenNameBlank>
            )}
          </div>
          <Button variant="ghost" size="sm" aria-label="Cancel" onClick={onCancel}>
            Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
          <WhenNameBlank name={name}>
            {(blank) => (
              <Button
                data-dialog-submit
                variant="outline"
                size="sm"
                aria-label={inPane && adding ? 'Create' : 'OK'}
                disabled={blank}
                onClick={submit}
              >
                {inPane && adding ? 'Create' : 'OK'} <KbdSubmit variant="outline" size="sm" />
              </Button>
            )}
          </WhenNameBlank>
        </div>
      </DialogFooter>
    </TooltipProvider>
  )
}
