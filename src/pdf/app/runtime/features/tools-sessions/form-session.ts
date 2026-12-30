/**
 * The Edit form session (`FA-d`): one hosted tool per session (`createPdfEditFormTool`), whose
 * commands run on the document it started on, inside one history session that Finish squashes and
 * Cancel undoes. The feature holds what the root kept in refs (the session's document, the Preview
 * port, the armed Tool Chest tool); the tool's ports read the latest render's form fields, page
 * text and Table fill through `deps()`, where the root kept two refs in step during render.
 *
 * It also binds `runningCommand` on the command port: the command a workspace switch asks about
 * (WS10), a sketch session (Edit sketch, Fill area, a measure's run) or Edit form, finished and
 * cancelled as their status bar does.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import type { HistoryMutation } from '../../../../../shell/history/document-history'
import type { FormAuthoringTool } from '../../../../../config/form-authoring-policy'
import {
  createPdfEditFormTool,
  type EditFormChestTool,
  type EditFormReadEnv,
  type EditFormState,
  FORM_CHEST_FIELD,
  FORM_TOOL_FIELD,
} from '../../../../forms/authoring/edit-form-tool'
import type { PdfFormPreviewClick } from '../../../../forms/authoring/form-preview'
import { isFormAuthoringTool } from '../../../../forms/authoring/form-tools'
import { pdfCommandRefusal } from '../../../../inspector'
import type { PdfDocument } from '../../../../model/document'
import type { PdfSession } from '../../../../session/pdf-session'
import {
  formFieldsToolTemplate,
  type PdfChestTool,
  type PdfToolUse,
  placeFormFieldsToolMutation,
} from '../../../../tool-chest'
import { drawFormFieldFromToolMutation } from '../../../../tool-chest/form-fields'
import type { PdfToolEvent } from '../../../../tools/common'
import { typed } from '../../../app-helpers'
import type { SheetStores } from '../../../use-sheet-stores'
import { definePdfAppFeature } from '../feature'
import { toolCommandsOf } from './tools-sessions'

type Point = { x: number; y: number }
type ToolBarRun = 'finish' | 'host-cancel'

export interface FormSessionDeps {
  formRuns: boolean
  session: PdfSession | null
  activeId: string | null
  sheetStores: Pick<SheetStores, 'viewOf' | 'run'>
  /** `toolHost.send`. */
  send: (event: PdfToolEvent) => void
  /** A document's form fields (the root's `formFieldsOf`). */
  formFieldsOf: (
    document: PdfDocument | null | undefined,
  ) => ReturnType<EditFormReadEnv['fileFields']>
  pageText: ReturnType<EditFormReadEnv['pageText']>
  latestDocument: { readonly current: PdfDocument | null | undefined }
  /** Declared after the hook in the root: getters. */
  readonly editFormReason: string | null
  readonly runFormTableFill: (pageId: string, point: Point) => void
  /** `toast.error`. */
  error: (message: string) => void
  /** WS10's question: a sketch session runs (`sketchRuns`). */
  sketchRuns: boolean
  runToolBarCommand: (command: { run: ToolBarRun }) => void
}

export interface RunningCommand {
  runs: boolean
  finish(): void
  cancel(): void
}

export interface FormSessionCommands {
  /** The command a workspace switch asks Finish / Cancel / Stay about (WS10). */
  runningCommand(): RunningCommand
}

declare module '../../core' {
  interface PdfAppCommands extends FormSessionCommands {}
}

export interface FormSession extends FormSessionCommands, FeatureInstance {
  /** The document the running session started on. */
  readonly formSessionDocument: { current: string | null }
  /** Preview (FA40, `FA-k`): the session's clicks go to the active pane, which fills them. */
  readonly formPreviewPort: { current: PdfFormPreviewClick | null }
  /** The Tool Chest form fields tool (FA37, `FA-l`) armed in the session, or null. */
  readonly formChest: { current: EditFormChestTool | null }
  /** Runs one command in the running session's history session (Finish squashes, Cancel undoes). */
  runFormSessionCommand(mutation: HistoryMutation<PdfDocument>): string | null
  /**
   * Starts Edit form with `tool` armed (null: Select), `selection` selected and a Tool Chest tool
   * armed, or arms `tool` (and the chest tool) in the running session.
   */
  startFormSession(
    tool: FormAuthoringTool | null,
    extra?: { chest?: EditFormState['chest']; selection?: readonly string[] },
  ): void
  /** A Tool Chest form fields tool (FA37) armed in the session, started when it does not run. */
  armChestFormFields(tool: PdfChestTool, use: PdfToolUse): string | null
}

export const formSessionFeature = definePdfAppFeature<FormSessionDeps, FormSession>(
  'tools-sessions.form',
  ({ runtime, deps }) => {
    const { startHostedTool } = toolCommandsOf(runtime)
    const formSessionDocument: { current: string | null } = { current: null }
    const formPreviewPort: { current: PdfFormPreviewClick | null } = { current: null }
    const formChest: { current: EditFormChestTool | null } = { current: null }
    const runFormSessionCommand = (mutation: HistoryMutation<PdfDocument>): string | null => {
      const { formRuns, session, sheetStores } = deps()
      const documentId = formSessionDocument.current
      if (!formRuns || !documentId || !session) return 'Start Edit form first (FE)'
      if (!session.editSessionOpen(documentId)) session.beginEditSession(documentId)
      return pdfCommandRefusal(sheetStores.run(documentId, mutation))
    }
    const startFormSession: FormSession['startFormSession'] = (tool, extra = {}) => {
      const chest = extra.chest ?? null
      const selection = extra.selection ?? []
      const { formRuns, send, activeId: documentId, session, sheetStores, editFormReason } = deps()
      if (formRuns) {
        send(typed(FORM_TOOL_FIELD, tool ?? 'select'))
        if (chest) send(typed(FORM_CHEST_FIELD, JSON.stringify(chest)))
        return
      }
      if (!documentId || !session) return
      if (editFormReason) return void deps().error(editFormReason)
      formSessionDocument.current = documentId
      const formTool = createPdfEditFormTool(
        {
          fileFields: () => deps().formFieldsOf(session.get(documentId)?.document),
          pageText: () => deps().pageText,
          tableFill: (pageId, point) => deps().runFormTableFill(pageId, point),
          chestTool: () => formChest.current,
          document: () => sheetStores.viewOf(documentId) ?? undefined,
          run: (mutation) => {
            if (!session.editSessionOpen(documentId)) session.beginEditSession(documentId)
            return pdfCommandRefusal(sheetStores.run(documentId, mutation))
          },
          onEnd: (how) => {
            if (how === 'cancel') session.cancelEditSession(documentId)
            else session.acceptEditSession(documentId)
          },
          // Preview (FA40): values typed belong to the session, so Cancel undoes them too.
          previewOn: () => {
            if (!session.editSessionOpen(documentId)) session.beginEditSession(documentId)
          },
          previewClick: (pageId, point) => formPreviewPort.current?.(pageId, point),
        },
        { tool, chest, selection },
      )
      startHostedTool(formTool)
    }
    const armChestFormFields = (tool: PdfChestTool, use: PdfToolUse): string | null => {
      const { editFormReason } = deps()
      if (editFormReason) return editFormReason
      const template = formFieldsToolTemplate(tool)
      const drawn = use === 'draw' && !!template
      const context = () => {
        const { latestDocument, formFieldsOf } = deps()
        const document = latestDocument.current
        return {
          fileFields: document ? (formFieldsOf(document)?.form ?? null) : null,
        }
      }
      formChest.current = {
        use: drawn ? 'draw' : 'place',
        place: (pageId, center) =>
          placeFormFieldsToolMutation(tool, { pageId, center }, { context: context() }),
        draw: (pageId, box, name) =>
          drawFormFieldFromToolMutation(
            tool,
            { pageId, box, ...(name ? { name } : {}) },
            { context: context() },
          ),
      }
      const kind = template?.kind
      const armed = drawn && kind && isFormAuthoringTool(kind) ? kind : drawn ? 'text' : null
      startFormSession(armed, {
        chest: { name: tool.name, use: drawn ? 'draw' : 'place' },
      })
      return null
    }
    const runningCommand = (): RunningCommand => {
      const { sketchRuns, formRuns, runToolBarCommand } = deps()
      return {
        runs: sketchRuns || formRuns,
        finish: () => runToolBarCommand({ run: 'finish' }),
        // Any command but the ones it names: the run's `cancel` and the tool ends.
        cancel: () => runToolBarCommand({ run: 'host-cancel' }),
      }
    }
    runtime.commands.bind({ runningCommand })
    return {
      formSessionDocument,
      formPreviewPort,
      formChest,
      runFormSessionCommand,
      startFormSession,
      armChestFormFields,
      runningCommand,
    }
  },
)
