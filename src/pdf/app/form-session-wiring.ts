/**
 * The app's side of field boxes as items in Edit form (`FA-e`): the Edit commands (Delete, Cut,
 * Copy, Paste, Select All), the modify chords, Match properties, the arrows and Tab, the
 * Inspector's and the bar's changes, all sent to the session as typed input; and the confirmations
 * a change of kind and a regrouping ask for first.
 */
import type { Point2 } from '../../geometry/vec2'
import { FORM_GROUP_VALUES_MESSAGE } from '../commands/form-authoring'
import type { PdfDocumentForm } from '../forms/document-form'
import { type EditFormState, FORM_DELETE_FIELD } from '../forms/authoring/edit-form-tool'
import {
  type FormSessionCommand,
  formRenameKind,
  groupCommand,
  queueFormCommand,
  renameCommand,
} from '../forms/authoring/session-commands'
import {
  FORM_BAR_NAME_FIELD,
  FORM_CLIPBOARD_FIELD,
  FORM_COMMAND_FIELD,
  FORM_CYCLE_FIELD,
  FORM_GROUPING_FIELD,
  FORM_MODIFY_FIELD,
  FORM_NUDGE_FIELD,
  FORM_SELECT_ALL_FIELD,
  formCycleValue,
  formNudgeValue,
  formPasteValue,
  isFormModifyTool,
} from '../forms/authoring/session-edit'
import { FORM_KIND_LABELS } from '../inspector/form-widget-inspector'

type Value = string | number | boolean | null

/** What the wiring reads of the app now. */
export interface FormSessionWiringDeps {
  /** Sends typed input to the running session. */
  send(field: string, value: Value): void
  state(): EditFormState | null
  /** The session document's form now. */
  form(): PdfDocumentForm | null
  /** The current page of the active tab. */
  pageId(): string | null
  /** The cursor over a page of the active tab, or null. */
  pointer(): { pageId: string; point: Point2 } | null
  confirm(options: {
    title: string
    description: string
    confirmText: string
  }): Promise<boolean | 'alternate'>
  error(message: string): void
}

export interface FormSessionWiring {
  /** Runs a command in the session; its refusal, or null. */
  run(build: FormSessionCommand['build']): string | null
  /** Renames the field of a box; a name of another kind asks first (FA20). */
  rename(widgetId: string, name: string): string | null
  /** A bar field the wiring takes (Name, Group); false: send it as it is. */
  barField(field: string, value: Value): boolean
  delete(): void
  copy(): void
  cut(): void
  paste(): void
  selectAll(): void
  /** A modify chord or menu entry; false when the session does not offer it for boxes. */
  modify(tool: string): boolean
  matchProperties(): void
  cycle(step: 1 | -1): void
  nudge(delta: Point2): void
}

export function formSessionWiring(deps: FormSessionWiringDeps): FormSessionWiring {
  const run = (build: FormSessionCommand['build']): string | null => {
    let refusal: string | null = null
    const token = queueFormCommand({
      build,
      onResult: (result) => {
        refusal = result
      },
    })
    deps.send(FORM_COMMAND_FIELD, token)
    return refusal
  }
  const rename = (widgetId: string, name: string): string | null => {
    const form = deps.form()
    if (!form) return null
    const what = formRenameKind(form, widgetId, name)
    if (what.kind === 'unchanged') return null
    if (what.kind !== 'convert') return run(renameCommand(widgetId, name))
    const kind = FORM_KIND_LABELS[what.otherKind].toLowerCase()
    void deps
      .confirm({
        title: 'Change the field kind?',
        description: `Make this a ${kind} like “${name.trim()}”? It joins that field and shares its value.`,
        confirmText: `Make it a ${kind}`,
      })
      .then((answer) => {
        if (answer !== true) return
        const refusal = run(renameCommand(widgetId, name, true))
        if (refusal) deps.error(refusal)
      })
    return null
  }
  const group = (ids: readonly string[]) => {
    const refusal = run(groupCommand(ids))
    if (refusal !== FORM_GROUP_VALUES_MESSAGE) return
    void deps
      .confirm({
        title: 'Group these buttons?',
        description: `${FORM_GROUP_VALUES_MESSAGE} Grouping clears the values their groups hold.`,
        confirmText: 'Group',
      })
      .then((answer) => {
        if (answer !== true) return
        const again = run(groupCommand(ids, true))
        if (again) deps.error(again)
      })
  }
  const selection = () => deps.state()?.selection ?? []
  return {
    run,
    rename,
    barField(field, value) {
      if (field === FORM_BAR_NAME_FIELD && typeof value === 'string') {
        const [first] = selection()
        if (first) {
          const refusal = rename(first, value)
          if (refusal) deps.error(refusal)
        }
        return true
      }
      if (field === FORM_GROUPING_FIELD && value === 'group') {
        group(selection())
        return true
      }
      return false
    },
    delete: () => deps.send(FORM_DELETE_FIELD, true),
    copy: () => deps.send(FORM_CLIPBOARD_FIELD, 'copy'),
    cut: () => deps.send(FORM_CLIPBOARD_FIELD, 'cut'),
    paste() {
      const at = deps.pointer()
      const pageId = at?.pageId ?? deps.pageId()
      if (pageId) deps.send(FORM_CLIPBOARD_FIELD, formPasteValue(pageId, at?.point ?? null))
    },
    selectAll() {
      const pageId = deps.pageId()
      if (pageId) deps.send(FORM_SELECT_ALL_FIELD, pageId)
    },
    modify(tool) {
      if (!isFormModifyTool(tool)) return false
      deps.send(FORM_MODIFY_FIELD, tool)
      return true
    },
    matchProperties: () => deps.send(FORM_MODIFY_FIELD, 'match'),
    cycle(step) {
      const pageId = deps.pageId()
      if (pageId) deps.send(FORM_CYCLE_FIELD, formCycleValue(step, pageId))
    },
    nudge: (delta) => deps.send(FORM_NUDGE_FIELD, formNudgeValue(delta)),
  }
}

/** Whether the session rests in Select (Tab steps through boxes, the arrows nudge them). */
export const formSessionRests = (state: EditFormState | null): boolean =>
  !!state &&
  !state.tool &&
  !state.modify &&
  !state.align &&
  !state.match &&
  !state.press &&
  !state.preview &&
  !state.badge
