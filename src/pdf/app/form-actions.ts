/**
 * Edit form and the Form toolbar (`FA-d`): Document › Edit form (`FE`), the field tools with their
 * chords (`FT`, `FC`, `FR`, `FD`, `FL`, `FA`, `FN`, `FS`, `FB`), Select inside the session, and
 * Detect (`FA-i`: the proposal strip and overlay), Tab order (`FA-h`: the badges' switch,
 * `pdfFormTabOrderStore`) and Preview (`FA-k`). A field chord outside the session starts Edit form
 * with that tool armed. Spread into `PDF_ACTION_DEFINITIONS` (`actions.ts`); the `form*` groups are
 * the Edit form contextual tab of the ribbon, shown while the session runs.
 */
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import type { FormAuthoringTool } from '../../config/form-authoring-policy'
import { FORM_TOOL_ROWS } from '../forms/authoring/form-tools'
import type { PdfActionDefinition, PdfActionState } from './actions'

/** The Edit form session as the actions read it (`PdfActionState.form`). */
export interface PdfFormActionState {
  /** Edit form runs in the active tab. */
  session: boolean
  /** The armed field tool; null: Select (or no session). */
  tool: FormAuthoringTool | null
  tabOrder: boolean
  preview: boolean
  /** Why Edit form cannot start now (an encrypted file, a view-only PDF), or null. */
  reason: string | null
  /** Detect is wired (`FA-i`). */
  detect: boolean
  /** Selected field boxes in the session (FA21: the Edit commands act on them). */
  selectionCount?: number
  /** The form field clipboard holds boxes (FA21). */
  canPaste?: boolean
  /** A right-click outside the session landed on a field box: Edit form selects it. */
  contextField?: boolean
}

/** What the form actions run (`PdfActionRuntime.form`). */
export interface PdfFormRuntime {
  /** Document › Edit form (`FE`): enters the session (Select armed). */
  editForm(): void
  /** A field tool (`null`: Select): armed in the session, or the session started with it. */
  tool(tool: FormAuthoringTool | null): void
  toggleTabOrder(): void
  togglePreview(): void
  /** Detect (`FA-i`); absent: not offered yet. */
  detect?(): void
  /** The field context menu's Edit form: the session with the right-clicked field selected. */
  editField?(): void
}

const ICONS: Record<FormAuthoringTool, ColourIconId> = {
  text: 'form-text',
  checkbox: 'form-checkbox',
  radio: 'form-radio',
  dropdown: 'form-dropdown',
  listbox: 'form-list-box',
  date: 'form-date',
  number: 'form-number',
  signature: 'form-signature',
  button: 'form-button',
}

const COMMAND = ['menu'] as const

/**
 * The Edit form contextual tab: the Form toolbar's groups, shown and opened while the session runs
 * (`ribbon-tabs.ts`); every form tool's button names it.
 */
export const PDF_FORM_RIBBON_TAB = 'edit-form'

/**
 * Field chords another command holds outside the session (`FL`, Fillet/Chamfer; `FA`, Fill area;
 * `FS`, Filter selection): inside it the app routes them to the field tool
 * (`formSessionChordRoute`).
 */
const SESSION_ONLY_CHORDS: ReadonlySet<string> = new Set(['fl', 'fa', 'fs'])

/**
 * What a key of another command runs while Edit form runs instead of that command (the session's
 * routed chords, read through `pdfSessionKeys(state).route`): Fillet's `FL` arms List box; Fill
 * area's `FA` arms Date field; Filter selection's `FS` arms Signature field; `FP`, Match
 * properties' alias outside the session, toggles Preview (FA41), while `MP` (and the menu, no
 * chord) stays Match properties on field boxes (FA21). Null: the command's own.
 */
export function formSessionChordRoute(
  actionId: string,
  chord?: string,
): ((runtime: { form?: Pick<PdfFormRuntime, 'tool' | 'togglePreview'> }) => void) | null {
  if (actionId === 'modify-fillet') return (runtime) => runtime.form?.tool('listbox')
  if (actionId === 'pdf-fill-area') return (runtime) => runtime.form?.tool('date')
  if (actionId === 'filter-selection') return (runtime) => runtime.form?.tool('signature')
  if (actionId === 'match-properties' && chord === 'fp')
    return (runtime) => runtime.form?.togglePreview()
  return null
}

const NO_DOCUMENT = 'Open a PDF first'
const NO_SESSION = 'Start Edit form first (FE)'
const formStartReason = (state: PdfActionState) =>
  !state.hasDocument
    ? NO_DOCUMENT
    : state.importing
      ? 'The markups are still being imported'
      : (state.form?.reason ?? null)
const inSession = (state: PdfActionState) => !!state.form?.session
const sessionReason = (state: PdfActionState) => (inSession(state) ? null : NO_SESSION)
const hiddenOutside = (state: PdfActionState) => !inSession(state)

export const PDF_FORM_ACTIONS: readonly PdfActionDefinition[] = [
  {
    id: 'edit-form',
    menu: 'Document',
    label: 'Edit form',
    bindings: [{ chord: 'fe' }],
    help: { text: 'Create and edit form fields (Finish or Cancel in the action bar)' },
    icon: 'edit-form',
    surfaces: ['menu'],
    checked: inSession,
    disabled: (s) => !inSession(s) && formStartReason(s) !== null,
    disabledReason: (s) => (inSession(s) ? null : formStartReason(s)),
    run: (rt) => rt.form?.editForm(),
  },
  {
    // FA21, "Outside the session": a field's context menu enters Edit form with it selected.
    id: 'edit-form-field',
    label: 'Edit form',
    help: { text: 'Edit this form field in Edit form' },
    icon: 'edit-form',
    menu: 'Document',
    surfaces: ['menu', 'context'],
    // Only while a right-click landed on a field box (the Document menu has Edit form itself).
    visible: (s) => !inSession(s) && !!s.form?.contextField,
    disabled: (s) => inSession(s) || !s.form?.contextField || formStartReason(s) !== null,
    disabledReason: (s) => formStartReason(s),
    run: (rt) => rt.form?.editField?.(),
  },
  {
    id: 'form-select',
    label: 'Select fields',
    // V in the session is its Select rest: a bar key, live only while Edit form runs
    // (`pdfKeyLive`), where it takes V from the markup Select (off there).
    barKey: 'v',
    barKeyGroup: 'form',
    // The bar key, shown as its menu shortcut.
    externalKeys: [{ key: 'v' }],
    help: { text: 'In Edit form: select fields instead of placing them' },
    icon: 'modify-select',
    menu: 'Document',
    surfaces: COMMAND,
    toolbar: {
      tab: PDF_FORM_RIBBON_TAB,
      group: 'form-select',
      hidden: hiddenOutside,
      disabled: () => false,
      pressed: (s) => inSession(s) && !s.form?.tool,
    },
    run: (rt) => rt.form?.tool(null),
  },
  ...FORM_TOOL_ROWS.map(
    (row, index): PdfActionDefinition => ({
      id: `form-tool-${row.tool}`,
      label: row.label,
      // `FL` is Fillet's outside the session; inside it arms List box (`SESSION_ONLY_CHORDS`).
      ...(SESSION_ONLY_CHORDS.has(row.chord)
        ? // Routed by the session from another command's chord (`formSessionChordRoute`).
          { externalKeys: [{ chord: row.chord }] }
        : { bindings: [{ chord: row.chord }] }),
      help: {
        text: SESSION_ONLY_CHORDS.has(row.chord)
          ? `In Edit form: ${row.help.toLowerCase()}`
          : `${row.help} (starts Edit form)`,
      },
      icon: ICONS[row.tool],
      menu: 'Document',
      surfaces: COMMAND,
      disabled: (s) => !inSession(s) && formStartReason(s) !== null,
      disabledReason: (s) => (inSession(s) ? null : formStartReason(s)),
      toolbar: {
        tab: PDF_FORM_RIBBON_TAB,
        group: 'form',
        order: index,
        hidden: hiddenOutside,
        disabled: () => false,
        pressed: (s) => s.form?.tool === row.tool,
      },
      run: (rt) => rt.form?.tool(row.tool),
    }),
  ),
  {
    id: 'form-detect',
    label: 'Detect fields',
    help: { text: 'In Edit form: find fields on a flat form' },
    icon: 'detect-fields',
    menu: 'Document',
    surfaces: COMMAND,
    toolbar: {
      tab: PDF_FORM_RIBBON_TAB,
      group: 'form-detect',
      hidden: hiddenOutside,
      disabled: (s) => !s.form?.detect,
      disabledReason: (s) => (s.form?.detect ? null : 'Detect is not available yet'),
    },
    disabled: (s) => !inSession(s) || !s.form?.detect,
    disabledReason: (s) =>
      sessionReason(s) ?? (s.form?.detect ? null : 'Detect is not available yet'),
    run: (rt) => rt.form?.detect?.(),
  },
  {
    id: 'form-tab-order',
    label: 'Tab order',
    help: { text: 'In Edit form: show the fields’ Tab order on the pages' },
    icon: 'tab-order',
    menu: 'Document',
    surfaces: COMMAND,
    toolbar: {
      tab: PDF_FORM_RIBBON_TAB,
      group: 'form-view',
      hidden: hiddenOutside,
      disabled: () => false,
      pressed: (s) => !!s.form?.tabOrder,
    },
    disabled: (s) => !inSession(s),
    disabledReason: sessionReason,
    run: (rt) => rt.form?.toggleTabOrder(),
  },
  {
    id: 'form-preview',
    label: 'Preview',
    // `FP`, Match properties' alias, routed by the session (`formSessionChordRoute`).
    externalKeys: [{ chord: 'fp' }],
    help: {
      text: 'In Edit form: fill the fields as outside the session (Cancel undoes the values)',
    },
    icon: 'form-preview',
    menu: 'Document',
    surfaces: COMMAND,
    toolbar: {
      tab: PDF_FORM_RIBBON_TAB,
      group: 'form-view',
      hidden: hiddenOutside,
      disabled: () => false,
      pressed: (s) => !!s.form?.preview,
    },
    disabled: (s) => !inSession(s),
    disabledReason: sessionReason,
    run: (rt) => rt.form?.togglePreview(),
  },
]

/** The Form tools submenu of Document (after Edit form): Select, the field tools and the view. */
export const PDF_FORM_MENU_IDS: readonly string[] = PDF_FORM_ACTIONS.filter(
  (action) => action.id !== 'edit-form',
).map((action) => action.id)

/** The groups of the Edit form tab, in order (`ribbon-tabs.ts`, R10: the Form toolbar's). */
export const PDF_FORM_TOOLBAR_GROUPS: readonly { group: string; label: string }[] = [
  { group: 'form-select', label: 'Select' },
  { group: 'form', label: 'Form fields' },
  { group: 'form-detect', label: 'Detect' },
  { group: 'form-view', label: 'Form view' },
]
