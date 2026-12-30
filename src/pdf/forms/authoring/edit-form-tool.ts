/**
 * The Edit form session as a hosted tool (`FA-d`), modeled on Edit sketch
 * (`measure/sketch/edit-sketch-tool`): the app starts it as any tool (`createPdfEditFormTool`), the
 * action status bar shows its prompt, its insertion bar and Cancel and Finish.
 *
 * - **One undo step.** Each change is an ordinary command (`commands/form-authoring.ts`, which adopts
 *   the file's form on the first one, FA17), run at once through `EditFormEnv.run`, so the page,
 *   Undo and the other panels follow it; the app keeps them in one history session
 *   (`PdfSession.beginEditSession`) that Finish squashes into one step and Cancel undoes.
 * - **Inside:** a field tool (`FORM_TOOL_ROWS`) or Select. Select: a click selects a field's box,
 *   Shift adds or removes; Delete (`FORM_DELETE_FIELD`) deletes the selected boxes. A field tool:
 *   drag a rectangle (the sketch engine's Rectangle with the page's snapping), click inside a closed
 *   box of the page's linework to fill it, or click elsewhere for the default size (`placing.ts`).
 *   The Text tool over a small square box offers a checkbox: Space switches to the Checkbox tool.
 * - **Names** (`naming.ts`): from the label text, else `Text1` …; the tooltip gets the label. The
 *   inline name badge opens on the placed box (`EditFormState.badge`, drawn by the app's layer);
 *   its value comes back under `FORM_RENAME_FIELD`.
 * - **Radio placing (FA32):** the Radio tool places buttons into one group until Enter, Escape or a
 *   tool change; the bar's Group and Value name the group and the next button.
 * - **Detect and Table fill** (FA30, FA31, `FA-i`): the app runs Detect from the toolbar; Alt-click
 *   with a field tool armed asks the app for Table fill (`EditFormReadEnv.tableFill`).
 * - **Keys:** Enter ends a radio group, else Finishes; Escape steps back (a drag, a radio group, the
 *   armed tool, the badge, the selection), then Cancels.
 *
 * Other packages read the state (`EditFormState`: `selection`, `tool`, `tabOrder`, `preview`) and
 * send typed input (`FORM_*_FIELD`) through the host.
 */
import { FORM_AUTHORING, type FormAuthoringTool } from '../../../config/form-authoring-policy'
import {
  initialRectangleTool,
  type RectangleToolState,
  rectangleToolReducer,
} from '../../../editor/sketch/rectangle-tool'
import type { SketchToolEnv } from '../../../editor/sketch/tool-types'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfTextRun } from '../../../integrations/pdf'
import type { HistoryMutation } from '../../../shell/history/document-history'
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import {
  addFormWidgetMutation,
  createFormFieldMutation,
  DEFAULT_FORM_WIDGET_STYLE,
  deleteFormWidgetsMutation,
  type FormAuthoringContext,
  newFormField,
  renameFormFieldMutation,
} from '../../commands/form-authoring'
import { newPdfId, type PdfDocument } from '../../model/document'
import {
  PDF_FORM_FONTS,
  type PdfFormBox,
  type PdfFormButtonAction,
  type PdfFormFieldRecord,
  type PdfFormFont,
  type PdfFormWidgetRecord,
  type PdfFormWidgetStyle,
} from '../../model/owned-form'
import {
  markupFromDraft,
  OFF_PAGES_MESSAGE,
  PDF_DRAWING_TRAITS,
  PDF_FINISH_FIELD,
  PDF_SPACE_FIELD,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfPagePointer,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
  type PdfToolStatusField,
  type PdfToolStatusRow,
  type PdfToolStep,
  pagePointer,
} from '../../tools/common'
import { inferenceMarks, sketchPointerOf } from '../../tools/shapes/sketch-bridge'
import type { PdfPageTextPort } from '../../tools/text/page-text'
import {
  DEFAULT_FORM_BUTTON_ACTION,
  FORM_BUTTON_ACTION_KINDS,
  FORM_BUTTON_ACTION_LABELS,
  formButtonActionFromInput,
  isFormButtonActionKind,
} from '../buttons'
import { type PdfDocumentForm, documentForm } from '../document-form'
import type { PdfFormFieldIndex } from '../field-cache'
import { formToolIsMark, formToolRow, isFormAuthoringTool } from './form-tools'
import { formFieldLabel, newFormFieldName } from './naming'
import { formOutlineDraft } from './outline-draft'
import {
  beginFormEdit,
  type FormEditEnv,
  type FormEditState,
  formEditPreview,
  formEditPrompt,
  formModifyBarFields,
  formSelectionBarFields,
  FORM_MODIFY_FIELD,
  reduceFormEdit,
} from './session-edit'
import { remapFormSelection } from './widget-edit'
import {
  boxFromDrag,
  CLOSED_BOX_SEARCH_MM,
  clickPlacement,
  closedBoxAround,
  type FormClickPlacement,
  type FormLineworkSegment,
} from './placing'

export const PDF_EDIT_FORM_TOOL_ID = 'pdf-edit-form'

/** Arms a field tool (`FormAuthoringTool`) or Select (`'select'`) inside the session. */
export const FORM_TOOL_FIELD = 'form.tool'
/** Deletes the selected boxes (Delete, Backspace). */
export const FORM_DELETE_FIELD = 'form.delete'
/** The name badge's value: `formRenameValue(widgetId, name)`; null closes the badge. */
export const FORM_RENAME_FIELD = 'form.rename'
/** Selects boxes by id (`\n`-joined; empty clears): the Form fields section (`FA-h`) and tests. */
export const FORM_SELECT_FIELD = 'form.select'
/** The Form toolbar's Tab order switch (FA33; `FA-h` draws the badges): a boolean. */
export const FORM_TAB_ORDER_FIELD = 'form.tabOrder'
/** The Form toolbar's Preview switch (FA40; `FA-k` fills while it is on): a boolean. */
export const FORM_PREVIEW_FIELD = 'form.preview'

/** Insertion bar fields (plan, "Insertion bar"). */
export const FORM_NAME_MODE_FIELD = 'form.nameMode'
export const FORM_FONT_FIELD = 'form.font'
export const FORM_FONT_SIZE_FIELD = 'form.fontSize'
export const FORM_REQUIRED_FIELD = 'form.required'
export const FORM_MULTILINE_FIELD = 'form.multiline'
export const FORM_GROUP_FIELD = 'form.group'
export const FORM_VALUE_FIELD = 'form.value'
/** The Button tool's bar (FA28, `FA-k`): Label, Action and its Link or Page. */
export const FORM_BUTTON_LABEL_FIELD = 'form.buttonLabel'
export const FORM_BUTTON_ACTION_FIELD = 'form.buttonAction'
export const FORM_BUTTON_TARGET_FIELD = 'form.buttonTarget'

/** The name badge's typed value for `widgetId`. */
export const formRenameValue = (widgetId: string, name: string): string =>
  JSON.stringify({ widgetId, name })

const FONT_LABELS: Record<PdfFormFont, string> = {
  helvetica: 'Helvetica',
  times: 'Times',
  courier: 'Courier',
  inter: 'Inter',
}
/** The bar's Size choices (Inspector: Auto, 6 to 24). */
const FONT_SIZES = ['auto', '6', '8', '9', '10', '11', '12', '14', '16', '18', '20', '24'] as const

/** What a field tool places with, chosen in its insertion bar (kept for the session). */
export interface FormToolOptions {
  /** `label`: the name from the label text (FA24); `numbered`: `Text1`, `Check2` … */
  nameMode: 'label' | 'numbered'
  style: PdfFormWidgetStyle
  required: boolean
  /** Text, Date and Number. */
  multiline: boolean
}

export const defaultFormToolOptions = (): FormToolOptions => ({
  nameMode: 'label',
  style: { ...DEFAULT_FORM_WIDGET_STYLE, borderWidth: FORM_AUTHORING.defaultBorderWidthPt },
  required: false,
  multiline: false,
})

/** Where the pointer is with a field tool armed: the box a click would place. */
export interface EditFormHover {
  pageId: string
  point: Point2
  placement: FormClickPlacement
}

/** A radio group being placed (FA32). */
export interface EditFormRadioRun {
  fieldId: string
  name: string
  /** Buttons placed so far. */
  count: number
}

export interface EditFormState extends FormEditState {
  /** The armed field tool; null: Select inside the session. */
  tool: FormAuthoringTool | null
  options: Partial<Record<FormAuthoringTool, FormToolOptions>>
  /** Selected widget ids (FA21). */
  selection: string[]
  hover: EditFormHover | null
  /** The drag of a field tool: the sketch engine's Rectangle on the page of the press. */
  drag: { pageId: string; sketch: RectangleToolState } | null
  /** The snapped cursor of a field tool (`move`), for the marker and guides. */
  cursor: { pageId: string; sketch: RectangleToolState } | null
  radio: EditFormRadioRun | null
  /** The bar's Group (the next radio group's name; '' from the label) and Value ('' from label). */
  radioGroup: string
  radioValue: string
  /** The box whose name badge is open (after placing). */
  badge: { widgetId: string } | null
  /** The Button tool's bar (FA28): the label ('' the field's name), the action and its target. */
  buttonLabel: string
  buttonAction: PdfFormButtonAction['kind']
  /** Open link: the address; Go to page: the page's label or number. */
  buttonTarget: string
  /** The Form toolbar's switches (FA33, FA40): read by `FA-h` and `FA-k`. */
  tabOrder: boolean
  /** Preview (FA40): clicks fill the form (`EditFormEnv.previewClick`); nothing is placed. */
  preview: boolean
  /**
   * A Tool Chest form fields tool armed (FA37, `FA-l`): its name and use (Place puts its group at
   * a click; Draw places its one field where the armed field tool would). The tool itself is
   * the app's (`EditFormReadEnv.chestTool`).
   */
  chest: { name: string; use: 'place' | 'draw' } | null
  /** How the session ended (Finish or Cancel), once it did. */
  ended: 'finish' | 'cancel' | null
  error: string
}

/** What the session reads besides the tool context (the app's ports, read at each event). */
export interface EditFormReadEnv {
  /** The source's form fields (the field cache's index), or null. */
  fileFields(): PdfFormFieldIndex | null
  /** The page text port (label names, FA24), or null. */
  pageText(): PdfPageTextPort | null
  /**
   * Table fill (FA31, `FA-i`): Alt-click with a field tool armed proposes the fields of the ruled
   * table around `point` (the app reads the page and shows the proposal strip); absent: Alt-click
   * places as a click.
   */
  tableFill?(pageId: string, point: Point2): void
  /**
   * The armed Tool Chest form fields tool (FA37, `FA-l`) as commands: Place puts its group centred
   * on a point, Draw its one field in a box (named from the label when given); null: none armed.
   */
  chestTool?(): EditFormChestTool | null
  /**
   * The session's document as it is now (after a command run in this step); absent: the tool
   * context's, which the app renews only at its next render.
   */
  document?(): PdfDocument | undefined
}

/** A Tool Chest form fields tool as the session places it (the app wraps `FA-l`'s commands). */
export interface EditFormChestTool {
  use: 'place' | 'draw'
  place(pageId: string, center: Point2): HistoryMutation<PdfDocument>
  draw(pageId: string, box: PdfFormBox, name?: string): HistoryMutation<PdfDocument>
}

/** Arms a Tool Chest tool in the session: `JSON.stringify({ name, use })`; '' disarms it. */
export const FORM_CHEST_FIELD = 'form.chest'

/** A step of the session: the tool step, and the commands to run now. */
export interface EditFormStep extends PdfToolStep<EditFormState> {
  mutations?: HistoryMutation<PdfDocument>[]
  /** The state to take when a command is refused (the step's changes that depend on it undone). */
  refused?: EditFormState
  /** Hears the step's refusal, or null once its commands ran (a queued command's caller). */
  report?: (refusal: string | null) => void
  /** Preview (FA40): a click to fill at this page point (`EditFormEnv.previewClick`). */
  previewClick?: { pageId: string; point: Point2 }
  /** Preview was switched on (`EditFormEnv.previewOn`). */
  previewOn?: boolean
}

/** How a session starts: the armed tool, a selection, a Tool Chest tool (FA37). */
export interface EditFormInitial {
  tool?: FormAuthoringTool | null
  selection?: readonly string[]
  chest?: EditFormState['chest']
}

export function beginEditForm(initial: EditFormInitial = {}): EditFormState {
  return {
    tool: initial.tool ?? null,
    options: {},
    selection: [...(initial.selection ?? [])],
    hover: null,
    drag: null,
    cursor: null,
    radio: null,
    radioGroup: '',
    radioValue: '',
    badge: null,
    buttonLabel: '',
    buttonAction: DEFAULT_FORM_BUTTON_ACTION.kind,
    buttonTarget: '',
    tabOrder: false,
    preview: false,
    chest: initial.chest ?? null,
    ended: null,
    error: '',
    ...beginFormEdit(),
  }
}

export const editFormOptions = (state: EditFormState, tool: FormAuthoringTool): FormToolOptions =>
  state.options[tool] ?? defaultFormToolOptions()

/** The document's form in the session (owned, or the file's until the first change). */
export const sessionForm = (context: PdfToolContext, env: EditFormReadEnv): PdfDocumentForm =>
  documentForm(sessionDocument(context, env), env.fileFields())

/** The session's document now (see `EditFormReadEnv.document`). */
export const sessionDocument = (context: PdfToolContext, env: EditFormReadEnv): PdfDocument =>
  env.document?.() ?? context.document

/** The authoring commands' context: the file's fields for adoption, the tool context's ids. */
const commandContext = (context: PdfToolContext, env: EditFormReadEnv): FormAuthoringContext => ({
  fileFields: env.fileFields()?.form ?? null,
  ...(context.newId ? { newId: context.newId } : {}),
})

let sketchCounter = 0
const sketchEnv = (context: PdfToolContext): SketchToolEnv => ({
  newId: context.newId ?? (() => `f${++sketchCounter}`),
})

/** The page's linework segments near `point` (closed boxes, FA23), from the snap content. */
export function lineworkNear(
  context: Pick<PdfToolContext, 'snapContent'>,
  pageId: string,
  point: Point2,
): FormLineworkSegment[] {
  const state = context.snapContent?.linework?.(pageId)
  if (state?.status !== 'ready') return []
  const { index } = state
  const r = CLOSED_BOX_SEARCH_MM
  const segments: FormLineworkSegment[] = []
  const coords = index.linework.coords
  for (const i of index.segmentsInBox({
    minX: point.x - r,
    minY: point.y - r,
    maxX: point.x + r,
    maxY: point.y + r,
  })) {
    if (!index.visible[i]) continue
    const k = i * 4
    segments.push({
      a: { x: coords[k], y: coords[k + 1] },
      b: { x: coords[k + 2], y: coords[k + 3] },
    })
  }
  return segments
}

/** What a click of `tool` at the sample would place. */
function placementAt(
  tool: FormAuthoringTool,
  sample: PdfPagePointer,
  context: PdfToolContext,
): FormClickPlacement {
  const closed = closedBoxAround(
    sample.point,
    lineworkNear(context, sample.page.pageId, sample.point),
  )
  return clickPlacement(tool, sample.point, closed)
}

/** The widget under `point` of `pageId`, topmost (last in Tab order) first, or null. */
export function widgetAt(
  form: PdfDocumentForm,
  pageId: string,
  point: Point2,
  toleranceMm = 0,
): string | null {
  const widgets = form.pageWidgets(pageId)
  for (let i = widgets.length - 1; i >= 0; i--) {
    const { widget } = widgets[i]
    if (widget.hidden) continue
    const box = widget.box
    if (
      point.x >= box.minX - toleranceMm &&
      point.x <= box.maxX + toleranceMm &&
      point.y >= box.minY - toleranceMm &&
      point.y <= box.maxY + toleranceMm
    )
      return widget.id
  }
  return null
}

const runsOf = (env: EditFormReadEnv, pageId: string): readonly PdfTextRun[] | null =>
  env.pageText()?.runs(pageId) ?? null

/** The selection without boxes the document no longer has. */
function liveSelection(state: EditFormState, form: PdfDocumentForm): string[] {
  const kept = state.selection.filter((id) => form.widgetById(id))
  return kept.length === state.selection.length ? state.selection : kept
}

/** The radio run, if its group is still in the document. */
function liveRadio(state: EditFormState, form: PdfDocumentForm): EditFormRadioRun | null {
  return state.radio && form.fieldById(state.radio.fieldId)?.kind === 'radio' ? state.radio : null
}

/**
 * Places a field of the armed tool in `box` of `pageId` (a new field, or a button of the radio
 * group being placed): the commands, the new selection and the badge.
 */
export function placeFormField(
  state: EditFormState,
  pageId: string,
  box: PdfFormBox,
  context: PdfToolContext,
  env: EditFormReadEnv,
): EditFormStep {
  const tool = state.tool
  if (!tool) return { state }
  const row = formToolRow(tool)
  const options = editFormOptions(state, tool)
  const form = sessionForm(context, env)
  const runs = runsOf(env, pageId)
  const chest = state.chest?.use === 'draw' ? (env.chestTool?.() ?? null) : null
  if (chest) {
    // A Tool Chest field (FA37): its own kind, style and options, named from the label (FA24).
    const label =
      options.nameMode === 'label'
        ? formFieldLabel(box, runs, { mark: formToolIsMark(tool) })
        : null
    const name = label
      ? newFormFieldName(
          label,
          row.stem,
          form.fields.map((f) => f.name),
        )
      : undefined
    return {
      state: { ...state, selection: [], badge: null, error: '' },
      mutations: [chest.draw(pageId, box, name)],
    }
  }
  const newId = context.newId ?? newPdfId
  const cmd = commandContext(context, env)
  const mark = formToolIsMark(tool)
  const style = { ...options.style }
  const radio = tool === 'radio' ? liveRadio(state, form) : null

  if (radio) {
    // FA32: the next button of the group, its value from the bar or the label beside it.
    const field = form.fieldById(radio.fieldId)
    const taken = new Set(field?.widgets.map((widget) => widget.onValue ?? '') ?? [])
    const label = formFieldLabel(box, runs, { mark: true, above: false })
    let value = state.radioValue.trim() || label || ''
    if (!value || taken.has(value)) {
      let n = radio.count + 1
      while (taken.has(`Choice${n}`)) n++
      value = value && !taken.has(value) ? value : `Choice${n}`
    }
    const widget: PdfFormWidgetRecord = {
      id: newId(),
      pageId,
      box: { ...box },
      rotation: 0,
      style,
      onValue: value,
    }
    const next: EditFormState = {
      ...state,
      radio: { ...radio, count: radio.count + 1 },
      radioValue: '',
      selection: [widget.id],
      badge: null,
      error: '',
    }
    return {
      state: next,
      mutations: [addFormWidgetMutation(radio.fieldId, widget, cmd)],
      refused: { ...state, radio: null },
    }
  }

  const taken = form.fields.map((field) => field.name)
  // A radio group is named from the label beside or above its first button; its value from the
  // label on its right (FA32). Other fields from their label (FA24).
  const label =
    tool === 'radio'
      ? formFieldLabel(box, runs, { mark: false })
      : formFieldLabel(box, runs, { mark })
  const typedGroup = tool === 'radio' ? state.radioGroup.trim() : ''
  const name = typedGroup
    ? typedGroup
    : newFormFieldName(options.nameMode === 'label' ? label : null, row.stem, taken)
  const value =
    tool === 'radio'
      ? state.radioValue.trim() ||
        formFieldLabel(box, runs, { mark: true, above: false }) ||
        'Choice1'
      : undefined
  const field: PdfFormFieldRecord = newFormField(
    { kind: row.kind, pageId, box, name, style, ...(value ? { onValue: value } : {}) },
    taken,
    newId,
  )
  if (label && options.nameMode === 'label') field.tooltip = label
  if (options.required) field.required = true
  if (row.kind === 'text' && options.multiline) field.text = { align: 'left', multiline: true }
  if (row.format) field.format = structuredClone(row.format)
  if (row.kind === 'button') {
    // FA28: the bar's label (else the field's name) and action.
    const action = formButtonActionFromInput(
      state.buttonAction,
      state.buttonTarget,
      context.document.pages,
    )
    if ('error' in action) return { state: { ...state, error: action.error }, error: action.error }
    field.button = { label: state.buttonLabel.trim() || field.name, action }
  }
  const widgetId = field.widgets[0].id
  const next: EditFormState = {
    ...state,
    selection: [widgetId],
    // The badge names the field; later buttons of a radio group are named by the group.
    badge: { widgetId },
    radio: tool === 'radio' ? { fieldId: field.id, name: field.name, count: 1 } : null,
    radioGroup: '',
    radioValue: '',
    error: '',
  }
  return {
    state: next,
    mutations: [createFormFieldMutation(field, cmd)],
    refused: { ...state, badge: null, radio: null },
  }
}

/** Arms `tool` (null: Select): a radio group ends, a drag is dropped. */
function arm(state: EditFormState, tool: FormAuthoringTool | null): EditFormState {
  return {
    ...state,
    tool,
    chest: null,
    drag: null,
    cursor: null,
    hover: null,
    radio: null,
    radioGroup: '',
    radioValue: '',
    error: '',
  }
}

const ended = (state: EditFormState, how: 'finish' | 'cancel'): EditFormStep => ({
  state: { ...state, ended: how, drag: null, hover: null, cursor: null, badge: null, error: '' },
  done: true,
})

function withOptions(
  state: EditFormState,
  tool: FormAuthoringTool,
  change: (options: FormToolOptions) => FormToolOptions | null,
): EditFormState | null {
  const options = change(editFormOptions(state, tool))
  return options ? { ...state, options: { ...state.options, [tool]: options } } : null
}

const HEX = /^#[0-9a-f]{6}$/

/** A typed bar value for the armed tool's options, or null when the field is not an option. */
function typedOption(state: EditFormState, field: string, value: unknown): EditFormState | null {
  const tool = state.tool
  if (!tool) return null
  const text = typeof value === 'string' ? value : String(value)
  switch (field) {
    case FORM_NAME_MODE_FIELD:
      return text === 'label' || text === 'numbered'
        ? withOptions(state, tool, (o) => ({ ...o, nameMode: text }))
        : null
    case FORM_FONT_FIELD:
      return (PDF_FORM_FONTS as readonly string[]).includes(text)
        ? withOptions(state, tool, (o) => ({
            ...o,
            style: { ...o.style, font: text as PdfFormFont },
          }))
        : null
    case FORM_FONT_SIZE_FIELD: {
      const size = text === 'auto' ? 'auto' : Number(text)
      if (size !== 'auto' && !(Number.isFinite(size) && size > 0)) return null
      return withOptions(state, tool, (o) => ({ ...o, style: { ...o.style, fontSize: size } }))
    }
    case FORM_REQUIRED_FIELD:
      return withOptions(state, tool, (o) => ({ ...o, required: value === true }))
    case FORM_MULTILINE_FIELD:
      return withOptions(state, tool, (o) => ({ ...o, multiline: value === true }))
    case 'style.lineWidthPt': {
      const pt = Number(value)
      return Number.isFinite(pt) && pt >= 0
        ? withOptions(state, tool, (o) => ({ ...o, style: { ...o.style, borderWidth: pt } }))
        : null
    }
    case 'style.strokeColor':
    case 'style.fillColor': {
      const key = field === 'style.strokeColor' ? 'borderColor' : 'fillColor'
      const color = text.toLowerCase()
      if (color !== 'none' && !HEX.test(color)) return null
      return withOptions(state, tool, (o) => {
        const style = { ...o.style }
        if (color === 'none') delete style[key]
        else style[key] = color
        return { ...o, style }
      })
    }
    case FORM_GROUP_FIELD:
      return { ...state, radioGroup: text }
    case FORM_VALUE_FIELD:
      return { ...state, radioValue: text }
    case FORM_BUTTON_LABEL_FIELD:
      return { ...state, buttonLabel: text }
    case FORM_BUTTON_ACTION_FIELD:
      return isFormButtonActionKind(text)
        ? { ...state, buttonAction: text, buttonTarget: '', error: '' }
        : null
    case FORM_BUTTON_TARGET_FIELD:
      return { ...state, buttonTarget: text, error: '' }
    default:
      return null
  }
}

/** The session's rename of the field of `widgetId` to `name` (the badge). */
function renameStep(
  state: EditFormState,
  widgetId: string,
  name: string,
  context: PdfToolContext,
  env: EditFormReadEnv,
): EditFormStep {
  const closed: EditFormState = { ...state, badge: null, error: '' }
  const form = sessionForm(context, env)
  const entry = form.widgetById(widgetId)
  const wanted = name.trim()
  if (!entry || !wanted || wanted === entry.field.name) return { state: closed }
  const other = form.byName.get(wanted)
  // FA20: a box renamed to another field's name joins it; to a field of another kind is refused
  // here (the confirmation of a kind change belongs to the Inspector, `FA-e`).
  if (other && other.id !== entry.field.id && other.kind !== entry.field.kind) {
    const error = `"${wanted}" is a field of another kind.`
    return { state: { ...closed, error }, error }
  }
  const radio =
    state.radio && state.radio.fieldId === entry.field.id
      ? { ...state.radio, name: wanted }
      : state.radio
  return {
    state: { ...closed, radio },
    mutations: [
      renameFormFieldMutation(
        entry.field.id,
        wanted,
        { join: !!other && other.id !== entry.field.id },
        commandContext(context, env),
      ),
    ],
    refused: closed,
  }
}

function parsedRename(value: unknown): { widgetId: string; name: string } | null {
  if (typeof value !== 'string') return null
  try {
    const parsed = JSON.parse(value) as { widgetId?: unknown; name?: unknown }
    return typeof parsed.widgetId === 'string' && typeof parsed.name === 'string'
      ? { widgetId: parsed.widgetId, name: parsed.name }
      : null
  } catch {
    return null
  }
}

/** The cursor's sketch sample (snapped point and glyph) of a field tool. */
function cursorAt(
  state: EditFormState,
  sample: PdfPagePointer,
  context: PdfToolContext,
): EditFormState['cursor'] {
  const sketch =
    state.cursor?.pageId === sample.page.pageId ? state.cursor.sketch : initialRectangleTool()
  const step = rectangleToolReducer(
    sketch,
    { type: 'move', pointer: sketchPointerOf(sample) },
    sketchEnv(context),
  )
  return { pageId: sample.page.pageId, sketch: step.state }
}

/** What `session-edit.ts` reads of the session (FA21). */
function formEditEnv(context: PdfToolContext, env: EditFormReadEnv): FormEditEnv {
  const fileFields = env.fileFields()
  return {
    form: sessionForm(context, env),
    document: sessionDocument(context, env),
    authoring: commandContext(context, env),
    fileFields,
  }
}

export function reduceEditForm(
  state: EditFormState,
  event: PdfToolEvent,
  context: PdfToolContext,
  env: EditFormReadEnv,
): EditFormStep {
  if (state.preview) {
    const preview = reducePreview(state, event, context)
    if (preview) return preview
  }
  // The boxes already placed as items (FA21; `session-edit.ts`), not while Preview fills.
  if (!state.preview || event.type === 'typed') {
    // A modify tool, Align or Match properties arms Select.
    const armed =
      event.type === 'typed' &&
      event.input.field === FORM_MODIFY_FIELD &&
      event.input.value !== 'cancel' &&
      state.tool
        ? arm(state, null)
        : state
    const edit = reduceFormEdit(armed, event, context, formEditEnv(context, env))
    if (edit) return edit
  }
  switch (event.type) {
    case 'move': {
      const tool = state.tool
      if (!tool)
        return state.hover || state.cursor
          ? { state: { ...state, hover: null, cursor: null } }
          : { state }
      const sample = pagePointer(event.pointer, context, null)
      if (!sample) return { state: { ...state, hover: null, cursor: null } }
      // Start reading the page's text for the label names (the port loads it once).
      env.pageText()?.runs(sample.page.pageId)
      return {
        state: {
          ...state,
          hover: {
            pageId: sample.page.pageId,
            point: sample.point,
            placement: placementAt(tool, sample, context),
          },
          cursor: cursorAt(state, sample, context),
        },
      }
    }
    case 'click': {
      const sample = pagePointer(event.pointer, context, null)
      if (!sample)
        return { state: { ...state, error: OFF_PAGES_MESSAGE }, error: OFF_PAGES_MESSAGE }
      const form = sessionForm(context, env)
      const chest = state.chest ? (env.chestTool?.() ?? null) : null
      if (chest?.use === 'place')
        return {
          state: { ...state, selection: [], badge: null, error: '' },
          mutations: [chest.place(sample.page.pageId, sample.point)],
        }
      if (!state.tool) {
        const hit = widgetAt(form, sample.page.pageId, sample.point, sample.mmPerPixel * 3)
        const selection = liveSelection(state, form)
        const next = !hit
          ? []
          : event.pointer.shift
            ? selection.includes(hit)
              ? selection.filter((id) => id !== hit)
              : [...selection, hit]
            : [hit]
        return { state: { ...state, selection: next, badge: null, error: '' } }
      }
      if (event.pointer.alt && env.tableFill) {
        env.tableFill(sample.page.pageId, sample.point)
        return { state: { ...state, badge: null, error: '' } }
      }
      const placement = placementAt(state.tool, sample, context)
      return placeFormField(state, sample.page.pageId, placement.box, context, env)
    }
    case 'drag-start': {
      if (!state.tool) return { state }
      const sample = pagePointer(event.pointer, context, null)
      if (!sample)
        return { state: { ...state, error: OFF_PAGES_MESSAGE }, error: OFF_PAGES_MESSAGE }
      const step = rectangleToolReducer(
        initialRectangleTool(),
        { type: 'drag-start', pointer: sketchPointerOf(sample) },
        sketchEnv(context),
      )
      return {
        state: {
          ...state,
          drag: { pageId: sample.page.pageId, sketch: step.state },
          hover: null,
          error: '',
        },
      }
    }
    case 'drag': {
      const drag = state.drag
      if (!drag) return { state }
      const sample = pagePointer(event.pointer, context, drag.pageId)
      if (!sample) return { state }
      const step = rectangleToolReducer(
        drag.sketch,
        { type: 'move', pointer: sketchPointerOf(sample) },
        sketchEnv(context),
      )
      return { state: { ...state, drag: { ...drag, sketch: step.state } } }
    }
    case 'drag-end': {
      const drag = state.drag
      if (!drag || !state.tool) return { state: { ...state, drag: null } }
      const sample = pagePointer(event.pointer, context, drag.pageId)
      const first = drag.sketch.first
      const dropped: EditFormState = { ...state, drag: null }
      if (!sample || !first) return { state: dropped }
      const step = rectangleToolReducer(
        drag.sketch,
        { type: 'move', pointer: sketchPointerOf(sample) },
        sketchEnv(context),
      )
      const box = boxFromDrag(first, step.state.live ?? sample.point)
      if (!box) return { state: dropped }
      return placeFormField(dropped, drag.pageId, box, context, env)
    }
    case 'double-click':
    case 'step-back':
    case 'step-forward':
      return { state }
    case 'enter':
      if (state.drag) return { state }
      if (state.radio) return { state: { ...state, radio: null, radioGroup: '', radioValue: '' } }
      return ended(state, 'finish')
    case 'escape':
      if (state.drag) return { state: { ...state, drag: null } }
      if (state.radio) return { state: { ...state, radio: null, radioGroup: '', radioValue: '' } }
      if (state.badge) return { state: { ...state, badge: null } }
      if (state.tool) return { state: arm(state, null) }
      if (state.selection.length) return { state: { ...state, selection: [] } }
      return ended(state, 'cancel')
    case 'finish':
      return ended(state, 'finish')
    // The bar offers no Drop: the state stays.
    case 'drop-draft':
      return { state }
    case 'cancel':
      return ended(state, 'cancel')
    case 'typed': {
      const { field, value } = event.input
      if (field === PDF_FINISH_FIELD) return ended(state, 'finish')
      if (field === PDF_SPACE_FIELD) {
        if (state.tool === 'text' && state.hover?.placement.offersCheckbox)
          return { state: { ...arm(state, 'checkbox'), hover: state.hover } }
        return { state }
      }
      if (field === FORM_TOOL_FIELD) {
        const shown = state.preview ? { ...state, preview: false } : state
        if (value === 'select') return { state: arm(shown, null) }
        return isFormAuthoringTool(value) ? { state: arm(shown, value) } : { state }
      }
      if (field === FORM_TAB_ORDER_FIELD) return { state: { ...state, tabOrder: value === true } }
      if (field === FORM_CHEST_FIELD) {
        let chest: EditFormState['chest'] = null
        try {
          const parsed = typeof value === 'string' && value ? JSON.parse(value) : null
          if (parsed && (parsed.use === 'place' || parsed.use === 'draw'))
            chest = { name: String(parsed.name ?? ''), use: parsed.use }
        } catch {
          chest = null
        }
        return { state: { ...state, chest, badge: null, error: '' } }
      }
      if (field === FORM_PREVIEW_FIELD) return previewSwitched(state, value === true)
      if (field === FORM_SELECT_FIELD) {
        const ids = typeof value === 'string' && value ? value.split('\n') : []
        const form = sessionForm(context, env)
        return {
          state: { ...state, selection: ids.filter((id) => form.widgetById(id)), badge: null },
        }
      }
      if (field === FORM_DELETE_FIELD) {
        const form = sessionForm(context, env)
        const ids = liveSelection(state, form)
        if (!ids.length) return { state }
        const next: EditFormState = { ...state, selection: [], badge: null, error: '' }
        const goneRadio =
          state.radio &&
          form.fieldById(state.radio.fieldId)?.widgets.every((w) => ids.includes(w.id))
        if (goneRadio) next.radio = null
        return {
          state: next,
          mutations: [deleteFormWidgetsMutation(ids, commandContext(context, env))],
          refused: state,
        }
      }
      if (field === FORM_RENAME_FIELD) {
        if (value === null) return { state: { ...state, badge: null } }
        const rename = parsedRename(value)
        return rename ? renameStep(state, rename.widgetId, rename.name, context, env) : { state }
      }
      const option = field ? typedOption(state, field, value) : null
      return option ? { state: option } : { state }
    }
  }
}

// ── Preview (FA40) ───────────────────────────────────────────────────────────────────────────

/**
 * Preview on or off: on clears the selection, the badge, a drag, the hover and a radio run (the
 * armed tool stays for after); the step says so (`previewOn`), so the app opens the session's
 * history for the values typed.
 */
function previewSwitched(state: EditFormState, on: boolean): EditFormStep {
  if (on === state.preview) return { state }
  if (!on) return { state: { ...state, preview: false, error: '' } }
  return {
    state: {
      ...state,
      preview: true,
      selection: [],
      badge: null,
      drag: null,
      hover: null,
      cursor: null,
      radio: null,
      modify: null,
      align: null,
      match: null,
      press: null,
      pointer: null,
      error: '',
    },
    previewOn: true,
  }
}

/**
 * The session's pointer and Escape while Preview is on: a click fills (`previewClick`), drags and
 * hovers do nothing, Escape turns Preview off. Null: the event acts as without Preview (keys,
 * typed bar values, Finish and Cancel).
 */
function reducePreview(
  state: EditFormState,
  event: PdfToolEvent,
  context: PdfToolContext,
): EditFormStep | null {
  switch (event.type) {
    case 'move':
      return state.hover || state.cursor
        ? { state: { ...state, hover: null, cursor: null } }
        : { state }
    case 'click': {
      const sample = pagePointer(event.pointer, context, null)
      if (!sample) return { state }
      return { state, previewClick: { pageId: sample.page.pageId, point: sample.point } }
    }
    case 'drag-start':
    case 'drag':
    case 'drag-end':
    case 'double-click':
      return { state: state.drag ? { ...state, drag: null } : state }
    case 'escape':
      return previewSwitched(state, false)
    default:
      // Keys, typed bar values (arming a tool or Select leaves Preview), Finish and Cancel.
      return null
  }
}

// ── Preview and bar ──────────────────────────────────────────────────────────────────────────

const rubberBand = formOutlineDraft

const draftMarkup = (draft: PdfMarkupDraft) =>
  markupFromDraft(draft, { id: 'pdf-form-draft', author: '', now: '' })

export function editFormPreview(
  state: EditFormState,
  context?: PdfToolContext,
  env?: EditFormReadEnv,
): PdfToolPreview | null {
  if (context && env) {
    const edit = formEditPreview(state, context, formEditEnv(context, env))
    if (edit) return edit
  }
  if (state.drag) {
    const { first, live, inference } = state.drag.sketch
    const box = first && live ? boxFromDrag(first, live) : null
    const marks = inferenceMarks(inference, live)
    return {
      pageId: state.drag.pageId,
      drafts: box ? [draftMarkup(rubberBand(state.drag.pageId, box, false))] : [],
      markers: [
        ...(first ? [{ at: first, role: 'vertex' as const }] : []),
        ...(marks.cursor ? [marks.cursor] : []),
      ],
      guides: marks.guides,
      measurements:
        first && live
          ? [
              {
                field: 'width',
                label: 'Width',
                kind: 'length' as const,
                value: Math.abs(live.x - first.x),
                at: { x: (first.x + live.x) / 2, y: first.y },
                paper: true,
              },
              {
                field: 'height',
                label: 'Height',
                kind: 'length' as const,
                value: Math.abs(live.y - first.y),
                at: { x: live.x, y: (first.y + live.y) / 2 },
                paper: true,
              },
            ]
          : [],
    }
  }
  const hover = state.hover
  if (!state.tool || !hover) return null
  const cursor =
    state.cursor?.pageId === hover.pageId
      ? inferenceMarks(state.cursor.sketch.inference, state.cursor.sketch.live)
      : null
  return {
    pageId: hover.pageId,
    drafts: [draftMarkup(rubberBand(hover.pageId, hover.placement.box, !hover.placement.filled))],
    markers: cursor?.cursor ? [cursor.cursor] : [],
    guides: cursor?.guides ?? [],
    measurements: [],
  }
}

function prompt(state: EditFormState): string {
  if (state.preview)
    return 'Preview: fill the fields as outside the session. Escape or Preview ends it'
  if (state.radio)
    return `Radio group ${state.radio.name}: click for the next button. Enter or Escape ends the group`
  if (!state.tool) return 'Click a field to select it, or pick a field tool'
  if (state.tool === 'text' && state.hover?.placement.offersCheckbox)
    return 'A small square box: press Space to place a checkbox instead'
  return 'Drag a box, click inside a box, or click for the default size'
}

const choice = (
  field: string,
  label: string,
  value: string,
  options: readonly { value: string; label: string }[],
): PdfToolStatusField => ({
  kind: 'choice',
  field,
  label,
  as: 'select',
  value,
  options: options.map((option) => ({ ...option, tooltip: option.label })),
})

const toggle = (field: string, label: string, on: boolean): PdfToolStatusField => ({
  kind: 'toggle',
  field,
  label,
  tooltip: label,
  on,
})

/** The insertion bar of the armed tool (plan, "Insertion bar"). */
export function editFormBarFields(state: EditFormState): PdfToolStatusField[] {
  const tool = state.tool
  if (!tool || state.preview) return []
  const options = editFormOptions(state, tool)
  const { style } = options
  const fields: PdfToolStatusField[] = []
  if (tool === 'radio') {
    fields.push(
      {
        kind: 'name',
        field: FORM_GROUP_FIELD,
        label: 'Group',
        value: state.radio?.name ?? state.radioGroup,
        placeholder: 'From label',
        short: true,
        ...(state.radio ? { disabled: true } : {}),
      },
      {
        kind: 'name',
        field: FORM_VALUE_FIELD,
        label: 'Value',
        value: state.radioValue,
        placeholder: 'From label',
        short: true,
      },
    )
  } else
    fields.push(
      choice(FORM_NAME_MODE_FIELD, 'Name', options.nameMode, [
        { value: 'label', label: 'Auto: from label' },
        { value: 'numbered', label: 'Numbered' },
      ]),
    )
  if (tool === 'button') {
    // FA28: Label, Action and, for Open link and Go to page, its target.
    fields.push(
      {
        kind: 'name',
        field: FORM_BUTTON_LABEL_FIELD,
        label: 'Label',
        value: state.buttonLabel,
        placeholder: 'Field name',
        short: true,
      },
      choice(
        FORM_BUTTON_ACTION_FIELD,
        'Action',
        state.buttonAction,
        FORM_BUTTON_ACTION_KINDS.map((kind) => ({
          value: kind,
          label: FORM_BUTTON_ACTION_LABELS[kind],
        })),
      ),
    )
    if (state.buttonAction === 'uri' || state.buttonAction === 'goto')
      fields.push({
        kind: 'name',
        field: FORM_BUTTON_TARGET_FIELD,
        label: state.buttonAction === 'uri' ? 'Link' : 'Page',
        value: state.buttonTarget,
        placeholder: state.buttonAction === 'uri' ? 'https://…' : 'Label or number',
        short: state.buttonAction === 'goto',
      })
  }
  if (tool !== 'checkbox' && tool !== 'radio' && tool !== 'signature')
    fields.push(
      choice(
        FORM_FONT_FIELD,
        'Font',
        style.font,
        PDF_FORM_FONTS.map((font) => ({ value: font, label: FONT_LABELS[font] })),
      ),
      choice(
        FORM_FONT_SIZE_FIELD,
        'Size',
        String(style.fontSize),
        FONT_SIZES.map((size) => ({ value: size, label: size === 'auto' ? 'Auto' : `${size} pt` })),
      ),
    )
  fields.push(
    {
      kind: 'line-style',
      field: 'style.line',
      widthPt: { value: style.borderWidth, mixed: false },
      pattern: null,
      color: { value: style.borderColor ?? null, mixed: false },
      colorLabel: 'Border',
      allowNone: true,
      opacity: null,
    },
    {
      kind: 'fill',
      field: 'style.fillColor',
      label: 'Fill',
      value: { value: style.fillColor ?? null, mixed: false },
    },
  )
  if (tool !== 'button') fields.push(toggle(FORM_REQUIRED_FIELD, 'Required', options.required))
  if (tool === 'text' || tool === 'date' || tool === 'number')
    fields.push(toggle(FORM_MULTILINE_FIELD, 'Multiline', options.multiline))
  return fields
}

export function editFormStatusRow(state: EditFormState, form?: PdfDocumentForm): PdfToolStatusRow {
  const running = formEditPrompt(state)
  if (running)
    return {
      label: 'Edit form',
      className: 'pdf-form-session-status',
      slot: 'after',
      title: `Edit form · ${running.title}`,
      keys: 'FE',
      prompt: running.prompt,
      error: state.error || null,
      row: { fields: formModifyBarFields(state) },
      cancel: { label: `Cancel ${running.title.toLowerCase()}`, command: { run: 'reset-draft' } },
      accept: {
        label: `Finish ${running.title.toLowerCase()}`,
        text: 'Done',
        command: { run: 'enter', focus: true },
      },
    }
  const selectionFields =
    !state.tool && form && state.selection.length ? formSelectionBarFields(state, form) : []
  if (selectionFields.length)
    return {
      label: 'Edit form',
      className: 'pdf-form-session-status',
      slot: 'after',
      title: 'Edit form',
      keys: 'FE',
      prompt:
        state.selection.length === 1
          ? '1 form field selected'
          : `${state.selection.length} form fields selected`,
      error: state.error || null,
      row: { fields: selectionFields },
      cancel: { label: 'Cancel edit form', command: { run: 'end' } },
      accept: { label: 'Finish edit form', text: 'Finish', command: { run: 'finish' } },
    }
  const title = state.chest
    ? `Edit form · ${state.chest.name}`
    : state.tool
      ? `Edit form · ${formToolRow(state.tool).label}`
      : 'Edit form'
  return {
    label: 'Edit form',
    className: 'pdf-form-session-status',
    slot: 'after',
    title,
    keys: 'FE',
    prompt: prompt(state),
    error: state.error || null,
    row: { fields: editFormBarFields(state) },
    cancel: { label: 'Cancel edit form', command: { run: 'end' } },
    accept: { label: 'Finish edit form', text: 'Finish', command: { run: 'finish' } },
  }
}

// ── The hosted tool ──────────────────────────────────────────────────────────────────────────

/** What the app gives the session: its ports, the command runner and the end. */
export interface EditFormEnv extends EditFormReadEnv {
  /** Runs one command on the session's document; the refusal, or null. */
  run(mutation: HistoryMutation<PdfDocument>): string | null
  /** The session ended: Finish (keep, one undo step) or Cancel (undo everything it did). */
  onEnd(how: 'finish' | 'cancel'): void
  /** Preview went on (FA40): the values typed from now on belong to the session's history. */
  previewOn?(): void
  /** Preview (FA40): fills at a page point as a click outside the session would. */
  previewClick?(pageId: string, point: Point2): void
}

/**
 * The step `reduceEditForm` gives with its commands run through `env.run`: a refusal takes the
 * step's `refused` state with the message as the bar's error; the end is reported to `env.onEnd`.
 */
export function runEditFormStep(step: EditFormStep, env: EditFormEnv): PdfToolStep<EditFormState> {
  const { mutations, refused, report, previewClick, previewOn, ...rest } = step
  if (previewOn) env.previewOn?.()
  if (previewClick) env.previewClick?.(previewClick.pageId, previewClick.point)
  let result: PdfToolStep<EditFormState> = rest
  let refusal: string | null = null
  for (const mutation of mutations ?? []) {
    refusal = env.run(mutation)
    if (refusal) {
      result = { state: { ...(refused ?? step.state), error: refusal }, error: refusal }
      break
    }
  }
  report?.(refusal)
  if (result.done && result.state.ended) env.onEnd(result.state.ended)
  return result
}

/** The session's ids of boxes and fields after an adoption (FA17) turned them into records. */
export function remapEditForm(
  state: EditFormState,
  before: PdfDocumentForm,
  after: PdfDocumentForm,
): EditFormState {
  const one = (id: string) => remapFormSelection(before, after, [id])[0]
  const selection = remapFormSelection(before, after, state.selection)
  const badgeId = state.badge ? one(state.badge.widgetId) : undefined
  const sourceId = state.match?.sourceId ? one(state.match.sourceId) : undefined
  const radioField = state.radio ? before.fieldById(state.radio.fieldId) : undefined
  const radioId = radioField ? after.byName.get(radioField.name)?.id : undefined
  return {
    ...state,
    selection,
    badge: badgeId ? { widgetId: badgeId } : null,
    ...(state.match ? { match: { sourceId: sourceId ?? null } } : {}),
    ...(state.radio ? { radio: radioId ? { ...state.radio, fieldId: radioId } : null } : {}),
  }
}

/**
 * The Edit form session as a hosted tool (`FE`; a field chord arms its tool, FA41). One object per
 * session: the app keeps it while the session runs (a new object restarts the tool).
 */
export function createPdfEditFormTool(
  env: EditFormEnv,
  initial: EditFormInitial = {},
): PdfHostedTool<EditFormState> {
  return withTraits(
    {
      id: PDF_EDIT_FORM_TOOL_ID,
      label: 'Edit form',
      begin: () => beginEditForm(initial),
      reduce: (state, event, context) => {
        const before = sessionForm(context, env)
        const step = reduceEditForm(state, event, context, env)
        const result = runEditFormStep(step, env)
        // The first change adopts the file's form (FA17): the selection follows to the records.
        if (!before.owned && step.mutations?.length && env.document) {
          const after = documentForm(sessionDocument(context, env), env.fileFields())
          if (after.owned) result.state = remapEditForm(result.state, before, after)
        }
        return result
      },
      preview: (state, context) => editFormPreview(state, context, env),
      busy: (state) =>
        !state.preview &&
        (!!state.drag ||
          !!state.radio ||
          !!state.modify ||
          !!state.press ||
          !!state.align ||
          !!state.match),
      statusRow: (state, context) => editFormStatusRow(state, sessionForm(context, env)),
      space: (state) => state.tool === 'text' && !!state.hover?.placement.offersCheckbox,
    } satisfies Omit<PdfHostedTool<EditFormState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}
