/**
 * The PDF markup tools hosted on a board tab. `useBoardPdfTools` runs the PDF tool host
 * (`usePdfToolHost`, with the snap assist of the page view) on the board as one PDF page:
 *
 * - **Context:** the board page document (`boardPageDocument`) and its one-page stack
 *   (`boardPageStack`: page mm = board mm, no edges), no hidden layers, the tool's styles
 *   (`boardToolStyles`: the PDF app's, the Note's own) and the board's display units.
 * - **Commits:** `PdfToolCommitEnv.run` is `runBoardMarkupCommand` (BA4), so each markup a tool
 *   draws is one board undo step; the new markups are selected. The author is the PDF app's
 *   (`appMarkupAuthor`, its first-markup prompt).
 * - **The canvas:** `bridge` hands the board's canvas tool (`canvas/tools/pdf-tool.ts`) the host's
 *   `send`, preview and step back; `BoardPdfToolOverlays` draws the badges and the inline rich text
 *   editor over the canvas; the pane draws `statusRow` in the amber action bar (`emit`, `run`).
 * - **Text edited in place:** `editText(item)` opens the PDF's editor on a text box or callout
 *   (double-click, the selection bar's Edit text); its commit is `setMarkupContentMutation` through
 *   the runner (rich text kept; emptied, the markup is deleted in the same step). While it is open
 *   `editedMarkup` is the markup grown to the typed text, drawn instead of the saved one.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { BoardMarkupItem } from '../../board/model'
import { toast } from '../../ui/components/sonner'
import type { PdfDisplayUnits } from '../app/format'
import { setMarkupContentMutation } from '../commands/markups'
import { pdfMeasurementContext } from '../inspector/measurement-context'
import type { PdfSelectionStore } from '../interaction/selection'
import type { PdfRichText } from '../model/markup'
import { usePdfSnapSettings } from '../snap/use-snap-settings'
import {
  appMarkupAuthor,
  PDF_FINISH_FIELD,
  type PdfToolCommitEnv,
  type PdfToolContext,
  type PdfToolStatusRow,
} from '../tools/common'
import { PdfToolBadges } from '../tools/host/pdf-tool-badges'
import { usePdfToolHost } from '../tools/host/use-pdf-tool-host'
import { usePdfToolSnapAssist } from '../tools/host/use-pdf-tool-snap-assist'
import { markupTextEditRequest, markupWithEditedText } from '../tools/text'
import type { PdfTextEditRequest } from '../tools/text/shared'
import type { PdfTextEditValue } from '../tools/text/text-tool-editor'
import { pdfTextEditInput } from '../tools/text/text-tool-editor'
import type { PageStack, ViewportSize } from '../view/page-layout'
import type { PdfCamera } from '../workspace/contracts'
import type { ToolBarCommand } from '../../shell/ui/tool-status-bar'
import { boardPageDocument, boardPageStack, runBoardMarkupCommand } from './board-page-document'
import {
  BOARD_PDF_TOOLS,
  type BoardPdfToolId,
  boardPdfHostedTool,
  boardToolEditRequest,
  boardToolStyles,
} from './board-pdf-tools'
import type { BoardStore } from './board-store'
import { BoardTextEditor } from './board-text-tool-editor'
import type { BoardPdfToolBridge } from './canvas/tools/pdf-tool'
import { itemMarkup, markupHasText, markupItem } from './markups'

const NO_LAYERS: ReadonlySet<string> = new Set()

// ── The markup whose text is typed in place, per board store (the Inspector's Text section) ──

const editingTextIds = new WeakMap<object, string | null>()
const editingListeners = new Set<() => void>()
function setEditingText(store: object, markupId: string | null): void {
  if ((editingTextIds.get(store) ?? null) === markupId) return
  editingTextIds.set(store, markupId)
  for (const listener of editingListeners) listener()
}
const subscribeEditingText = (listener: () => void) => {
  editingListeners.add(listener)
  return () => editingListeners.delete(listener)
}

/**
 * The text box or callout of `store`'s board whose text is open in the editor now, or null: the
 * Inspector's Text section formats its selected characters (`PdfMarkupInspector`'s
 * `editingTextMarkupId`).
 */
export function useBoardEditingText(store: BoardStore | null): string | null {
  return useSyncExternalStore(subscribeEditingText, () =>
    store ? (editingTextIds.get(store) ?? null) : null,
  )
}

// ── The hook ─────────────────────────────────────────────────────────────────────────────────

export interface BoardPdfToolsInput {
  store: BoardStore
  selection: PdfSelectionStore
  /** The armed tool (the strip, the keys), or null: Select. */
  toolId: BoardPdfToolId | null
  /** The tool ended by itself (a text box placed, Escape with nothing pending). */
  onDone(): void
  /** The board's display units (BA10): lengths in the bar and the badges. */
  units?: PdfDisplayUnits
  readOnly?: boolean
}

/** What a text editor over the board shows and where its value goes. */
export interface BoardTextEditing {
  request: PdfTextEditRequest
  onChange(value: PdfTextEditValue): void
  onCommit(value: PdfTextEditValue): void
  onCancel(): void
}

export interface BoardPdfTools {
  /** The running tool for the canvas; null when none runs. */
  bridge: BoardPdfToolBridge | null
  /** The running tool's amber bar; null when none runs. */
  statusRow: PdfToolStatusRow | null
  /** A bar field's value. */
  emit(field: string | null, value: unknown): void
  /** A bar button (Cancel, Accept). */
  run(command: ToolBarCommand): void
  /** The text editor open now (a text tool's, or a markup's edited in place); null: none. */
  editing: BoardTextEditing | null
  /** A text box or callout as its text is typed in place, drawn instead of the saved one. */
  editedMarkup: BoardMarkupItem | null
  /** Opens the editor on a text box or callout of the board; false when it cannot. */
  editText(item: BoardMarkupItem): boolean
  /** The board's page as the tools lay it out (`boardPageStack`). */
  stack: PageStack
  /** The badges' inputs (`PdfToolBadges`). */
  badges: {
    preview: ReturnType<typeof usePdfToolHost>['preview']
    context: PdfToolContext
    send: ReturnType<typeof usePdfToolHost>['send']
  } | null
}

export function useBoardPdfTools(input: BoardPdfToolsInput): BoardPdfTools {
  const latest = useRef(input)
  latest.current = input
  const { store, toolId, units } = input
  const board = store.document
  const document = boardPageDocument(board)
  const stack = boardPageStack(document)
  const styles = boardToolStyles(toolId)
  const tool = toolId && !input.readOnly ? boardPdfHostedTool(toolId) : null
  const [snapSettings] = usePdfSnapSettings()
  const context = useMemo<PdfToolContext>(
    () => ({ document, stack, hiddenLayerIds: NO_LAYERS, styles, paperUnits: units ?? 'mm' }),
    [document, stack, styles, units],
  )
  const row = BOARD_PDF_TOOLS.find((candidate) => candidate.id === toolId)
  const label = row ? `Add ${row.label.toLowerCase()}` : 'Add markup'
  const commit: PdfToolCommitEnv = {
    history: () => null,
    run: (mutate) => runBoardMarkupCommand(latest.current.store, label, mutate),
    author: appMarkupAuthor(),
    styles,
  }
  const host = usePdfToolHost<unknown>({
    tool,
    context,
    commit,
    onDone: () => latest.current.onDone(),
    // The new markups are selected, as a board's drawn items always were.
    onCommit: (result) => {
      if (result.status === 'committed' && result.ids.length)
        latest.current.selection.select(result.ids)
    },
    onLeaveRefused: (message) => toast.error(message),
  })
  const assisted = usePdfToolSnapAssist({
    host,
    context,
    settings: snapSettings,
    active: !!host.toolId,
  })
  const running = !!tool && host.toolId === tool.id

  const preview = host.preview
  const steps = host.steps
  const send = assisted.send
  const bridge = useMemo<BoardPdfToolBridge | null>(
    () =>
      running && toolId
        ? {
            toolId,
            send,
            preview: () => preview,
            stepsBack: () => !!steps?.back,
          }
        : null,
    [running, toolId, send, preview, steps],
  )

  const emit = useCallback(
    (field: string | null, value: unknown) =>
      send({ type: 'typed', input: { field, value: value as string | number | boolean | null } }),
    [send],
  )
  const run = useCallback(
    (command: ToolBarCommand) => {
      if (command.run === 'enter') return send({ type: 'enter' })
      if (command.run === 'finish')
        return send({ type: 'typed', input: { field: PDF_FINISH_FIELD, value: true } })
      if (command.run === 'step-back') return send({ type: 'step-back' })
      // The red Drop of a drawing tool: the draft goes, as in the PDF app; `reset-draft` is
      // Escape's drop there.
      if (command.run === 'drop-draft') return send({ type: 'drop-draft' })
      if (command.run === 'reset-draft') return send({ type: 'escape' })
      send({ type: 'cancel' })
      latest.current.onDone()
    },
    [send],
  )

  // A text tool's editor (its state asks for one).
  const toolRequest = running ? boardToolEditRequest(toolId, host.state) : null
  // The editor is keyed by the request's key (one opening): a new request object each render
  // changes nothing in an open editor.
  const toolEditing: BoardTextEditing | null = toolRequest
    ? {
        request: toolRequest,
        onChange: (value) => send({ type: 'typed', input: pdfTextEditInput(value, false) }),
        onCommit: (value) => send({ type: 'typed', input: pdfTextEditInput(value, true) }),
        onCancel: () => send({ type: 'escape' }),
      }
    : null

  // A text box or callout of the board edited in place.
  const [edit, setEdit] = useState<{
    markupId: string
    request: PdfTextEditRequest
    content: PdfRichText | null
  } | null>(null)
  const editText = useCallback((item: BoardMarkupItem): boolean => {
    const markup = itemMarkup(item)
    if (latest.current.readOnly || markup.locked || !markupHasText(markup)) return false
    const page = boardPageDocument(latest.current.store.document).pages[0]
    const request = page
      ? markupTextEditRequest(markup, {
          pageId: page.id,
          widthMm: page.widthMm,
          heightMm: page.heightMm,
        })
      : null
    if (!request) return false
    setEdit({ markupId: markup.id, request, content: null })
    return true
  }, [])
  const editedItem = edit
    ? board.items.find(
        (item): item is BoardMarkupItem => item.kind === 'markup' && item.id === edit.markupId,
      )
    : undefined
  // The markup went (Undo, another tab): the editor closes.
  useEffect(() => {
    if (edit && !editedItem) setEdit(null)
  }, [edit, editedItem])
  const markupEditing = useMemo<BoardTextEditing | null>(() => {
    if (!edit) return null
    const close = () => setEdit(null)
    return {
      request: edit.request,
      onChange: (value) => {
        if (typeof value !== 'string')
          setEdit((current) =>
            current?.markupId === edit.markupId ? { ...current, content: value } : current,
          )
      },
      onCommit: (value) => {
        close()
        if (typeof value === 'string') return
        const now = latest.current.store.document.items.find(
          (item): item is BoardMarkupItem => item.kind === 'markup' && item.id === edit.markupId,
        )
        if (!now) return
        const markup = itemMarkup(now)
        if (
          'content' in markup.geometry &&
          JSON.stringify(value) === JSON.stringify(markup.geometry.content)
        )
          return
        const result = runBoardMarkupCommand(
          latest.current.store,
          'Edit text',
          setMarkupContentMutation(edit.markupId, value),
        )
        if (result.status === 'rejected')
          toast.error(result.errors[0] ?? 'The text was not changed.')
      },
      onCancel: close,
    }
  }, [edit])
  const editedMarkup = useMemo(
    () =>
      edit?.content && editedItem
        ? markupItem(markupWithEditedText(itemMarkup(editedItem), edit.content))
        : null,
    [edit, editedItem],
  )
  // A tool started closes an edit in place (its blur has committed it).
  useEffect(() => {
    if (running) setEdit(null)
  }, [running])
  const editing = toolEditing ?? markupEditing

  // The Inspector's Text section reads which markup is open in the editor.
  const editingId = markupEditing ? (edit?.markupId ?? null) : null
  useEffect(() => {
    setEditingText(store, editingId)
    return () => setEditingText(store, null)
  }, [store, editingId])

  return {
    bridge,
    statusRow: running ? host.statusRow : null,
    emit,
    run,
    editing,
    editedMarkup,
    editText,
    stack,
    badges: running ? { preview, context, send } : null,
  }
}

// ── What is drawn over the canvas ────────────────────────────────────────────────────────────

/**
 * The running tool's badges and the inline text editor over the board's canvas, inside its
 * positioned box.
 */
export function BoardPdfToolOverlays({
  tools,
  camera,
  viewport,
  canvas,
  units,
  focusBoard,
}: {
  tools: BoardPdfTools
  camera: PdfCamera
  viewport: ViewportSize
  /** The board's canvas element (the badges hand the focus back to it). */
  canvas: HTMLCanvasElement | null
  units?: PdfDisplayUnits
  /** Focuses the board's key host (the text field closed with the focus in it). */
  focusBoard?: () => void
}) {
  const { badges, editing } = tools
  return (
    <>
      {badges && viewport.width > 0 && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <PdfToolBadges
            preview={badges.preview}
            stack={badges.context.stack}
            camera={camera}
            viewport={viewport}
            canvas={canvas}
            context={pdfMeasurementContext(badges.context.document, units ?? 'mm')}
            document={badges.context.document}
            send={badges.send}
          />
        </div>
      )}
      {editing && (
        <BoardTextEditor
          key={editing.request.key}
          request={editing.request}
          camera={camera}
          stack={tools.stack}
          onChange={editing.onChange}
          onCommit={editing.onCommit}
          onCancel={editing.onCancel}
          {...(focusBoard && { onClosed: focusBoard })}
        />
      )}
    </>
  )
}
