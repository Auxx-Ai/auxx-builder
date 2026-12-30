/**
 * The Sets menu (PDF-5 plan; P5-l; renamed from Set by the Sets dialog): Sets… first (the dialog,
 * ⇧⌘E, SD12), then the active PDF's sets (document sets plan: Add to set…, Remove from this set and
 * "Open a document's set automatically", none of which needs a set open), then Previous and Next
 * sheet across the members (Alt Page Up and Alt Page Down: Page Up and Page Down alone stay in the
 * document), Export set… (P5-o), Slip sheet… (P5-n; listed in `actions.ts`; the menu's order and
 * separators are `PDF_MENU_LAYOUT`'s), Close set and Save set (desktop). New set, New set from this
 * PDF, Open set, Add open PDFs and Add PDFs… are in the dialog. Spread into
 * `PDF_ACTION_DEFINITIONS` (`actions.ts`).
 */
import type { PdfActionDefinition, PdfActionState } from './actions'
import { SHARED_COMMAND_ICONS } from '../../shell/actions/shared-icons'

const NO_SET = 'Open a project with Projects… first'
const NO_PDF = 'Open a PDF first'
const COMMAND = ['menu'] as const

// A project's Sheets tab is the project's own view, never a member to add or remove.
const notOwnProject = (state: PdfActionState) => !state.documentSet?.ownProject
const noSetReason = (state: PdfActionState) => (state.set ? null : NO_SET)
const noPdfReason = (state: PdfActionState) => (state.documentSet ? null : NO_PDF)
const removeActiveReason = (state: PdfActionState) =>
  noPdfReason(state) ??
  noSetReason(state) ??
  (state.documentSet?.inShownSet ? null : 'This PDF is not in the shown project')
const peopleReason = (state: PdfActionState) =>
  noSetReason(state) ??
  (state.set?.cloud ? null : 'Move the project to a workspace to give people roles on it')
const stepReason = (state: PdfActionState, step: -1 | 1) => {
  const set = state.set
  if (!set) return NO_SET
  if (!set.memberActive) return 'Show a PDF of the project first'
  const can = step < 0 ? set.previousSheet : set.nextSheet
  return can
    ? null
    : step < 0
      ? 'This is the first sheet of the project'
      : 'This is the last sheet of the project'
}

export const PDF_SET_ACTIONS: readonly PdfActionDefinition[] = [
  // Every set in one place: the Sets dialog, on the shown set.
  {
    id: 'sets-dialog',
    menu: 'Project',
    label: 'Projects…',
    bindings: [{ mod: true, key: 'e', shift: true }],
    help: { text: 'Projects: every project of the library' },
    icon: 'projects',
    surfaces: COMMAND,
    run: (rt) => rt.set.openDialog(),
  },
  // People and roles of a cloud project.
  {
    id: 'set-people',
    menu: 'Project',
    label: 'People and roles…',
    icon: 'vendors',
    surfaces: COMMAND,
    disabled: (s) => peopleReason(s) !== null,
    disabledReason: peopleReason,
    run: (rt) => rt.set.people?.(),
  },
  // The active PDF's sets: offered with any PDF tab active, a set open or not.
  {
    id: 'set-add-active',
    menu: 'Project',
    label: 'Add to project…',
    visible: notOwnProject,
    icon: 'doc-project',
    surfaces: COMMAND,
    disabled: (s) => noPdfReason(s) !== null,
    disabledReason: noPdfReason,
    run: (rt) => rt.set.addActiveToSet(),
  },
  {
    id: 'set-remove-active',
    menu: 'Project',
    label: 'Remove from this project',
    visible: notOwnProject,
    icon: 'delete',
    surfaces: COMMAND,
    disabled: (s) => removeActiveReason(s) !== null,
    disabledReason: removeActiveReason,
    run: (rt) => rt.set.removeActiveFromSet(),
  },
  {
    id: 'set-previous-sheet',
    menu: 'Project',
    label: 'Previous sheet',
    bindings: [
      { alt: true, key: 'PageUp' },
      { alt: true, shift: true, key: 'ArrowLeft' },
    ],
    help: {
      text: 'Previous or next sheet of the project',
    },
    icon: 'page-previous',
    surfaces: COMMAND,
    disabled: (s) => stepReason(s, -1) !== null,
    disabledReason: (s) => stepReason(s, -1),
    run: (rt) => rt.set.step(-1),
  },
  {
    id: 'set-next-sheet',
    menu: 'Project',
    label: 'Next sheet',
    bindings: [
      { alt: true, key: 'PageDown' },
      { alt: true, shift: true, key: 'ArrowRight' },
    ],
    icon: 'page-next',
    surfaces: COMMAND,
    disabled: (s) => stepReason(s, 1) !== null,
    disabledReason: (s) => stepReason(s, 1),
    run: (rt) => rt.set.step(1),
  },
  // Export set…: every member as a PDF, links between them kept.
  {
    id: 'set-export',
    menu: 'Project',
    label: 'Export project…',
    icon: 'export-project',
    surfaces: COMMAND,
    disabled: (s) => noSetReason(s) !== null,
    disabledReason: noSetReason,
    run: (rt) => rt.set.exportSet(),
  },
  {
    id: 'set-close',
    menu: 'Project',
    label: 'Close project',
    icon: SHARED_COMMAND_ICONS.close,
    surfaces: COMMAND,
    disabled: (s) => noSetReason(s) !== null,
    disabledReason: noSetReason,
    run: (rt) => rt.set.close(),
  },
  // Desktop: the set's `.auxx` file now (it is also written with the interval, on close and quit).
  {
    id: 'set-save',
    menu: 'Project',
    label: 'Save project',
    icon: 'save-revision',
    surfaces: COMMAND,
    visible: (s) => !!s.userFiles,
    disabled: (s) => noSetReason(s) !== null,
    disabledReason: noSetReason,
    run: (rt) => rt.set.save(),
  },
]
