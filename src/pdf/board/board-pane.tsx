/**
 * A board's tab in the PDF app: the board's strip of commands over its canvas. The References list
 * (a live view of the selection's references, `use-board-reference-list.ts`) is read here and shown
 * in the board sidebar's References section, which the pane lends what its sections need
 * (`sidebar/board-sidebar-store.ts`). The board is read from the library and saved back as it is
 * edited (`BoardStore`, shared by every tab of the board); clips read their PDFs through the
 * background reader, live where the PDF is open here (`liveDocument`).
 *
 * The parts: what the clips read (`use-board-sources.ts`), the commands (`use-board-commands.ts`),
 * drops of pages, views and references (`use-board-drop.ts`), the strip (`board-command-strip.tsx`,
 * Clip plan and the References toggle in `board-references-controls.tsx`), the PDF markup tools
 * hosted on the board with their bar, badges and rich text editor (`use-board-pdf-tools.tsx`) and
 * the canvas (`board-view.tsx`). The selection is the tab's (`pdfSelectionStore(presentation.id)`,
 * kept while the tab is hidden); the canvas registers with the app's `BoardControllers`, so the
 * toolbar zooms it.
 *
 * Clips are made by dropping pages and views from the board sidebar's Sources (BW8), the Pages
 * section or the Drawing index on the canvas, and with the Clip tool on a page (`board-clip.ts`). Markups (BA1, BA5 to BA8) are drawn
 * with the PDF's own tools from the strip and styled in the Inspector (`PdfMarkupInspector`). Export (DB14) writes the board or the selection
 * as a PNG or a one-page PDF (`board-export.ts`).
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ownerWindow } from '../../app-windows/owner'
import type { BoardClip } from '../../board/model'
import { usePlatform } from '../../platform/platform-context'
import { ContextMenu, ContextMenuTrigger } from '../../ui/components/context-menu'
import { pdfSelectionStore } from '../interaction/selection'
import type { PdfDocument } from '../model/document'
import { usePdfLiveCamera } from '../workspace/camera-store'
import { pdfPaneSizes } from '../workspace/pane-sizes'
import type { PdfPresentation } from '../workspace/contracts'
import type { PdfWorkspaceOperations } from '../workspace/use-pdf-workspace'
import { BoardCommandStrip } from './board-command-strip'
import type { BoardControllers } from './board-controllers'
import { BoardExportDialog } from './board-export-dialog'
import { type BoardStore, openBoardStore } from './board-store'
import { BoardView, type BoardViewController } from './board-view'
import { ClipPlanDialog } from './clip-plan-dialog'
import type { ClipReaderHandle } from './clip-tiles'
import { ClipVersionBadges } from './clip-version-badges'
import { ConnectorBar } from './connector-bar'
import { deletableIds, deleteItems, editConnectors, setBoardConnectorStyle } from './edits'
import { isBoardPdfToolId } from './board-pdf-tool-ids'
import { BoardPdfToolOverlays, type BoardPdfTools, useBoardPdfTools } from './use-board-pdf-tools'
import { PdfTextFormatBar } from '../app/pdf-text-format-bar'
import { useActiveRichTextEditor } from '../../ui/rich-text-field'
import type { BoardBarCommand } from './board-bar-model'
import { BoardContextMenu } from './board-context-menu'
import type { BoardKeyCommand } from './board-controllers'
import { BoardSelectionBar } from './board-selection-bar'
import { registerClipSketchHandler, useClipSketch } from './clip-sketch/use-clip-sketch'
import { ToolStatusBar } from '../../shell/ui/tool-status-bar'
import { renderPdfStatusField } from '../app/status-fields'
import { translatePdfStatusField } from '../app/status-entries'
import type { PdfDisplayUnits } from '../app/format'
import { BoardReferenceHighlight, useCalloutHover } from './references-highlight'
import { useBoardCommands } from './use-board-commands'
import { useBoardReferenceList } from './use-board-reference-list'
import { useBoardDrop } from './use-board-drop'
import { useBoardSources } from './use-board-sources'
import { usePublishBoardInspectorSources } from './inspector/board-inspector-sources'
import { usePublishBoardSidebar } from './sidebar/board-sidebar-store'
import { boardItemsBox, revealBoxCamera } from './board-camera'
import { usePublishBoardNavigatorSource } from './sidebar/navigator-sources'

/** A field or menu keeps its own Escape. */
const typingIn = (target: EventTarget | null): boolean =>
  !!(target as Element | null)?.closest?.(
    'input, textarea, select, [contenteditable="true"], [role=menu], [role=dialog], [role=listbox]',
  )

export interface BoardPaneProps {
  presentation: PdfPresentation
  boardId: string
  operations: Pick<PdfWorkspaceOperations, 'updateCamera'>
  dark: boolean
  /** The app's registry of board canvases (its zoom commands reach this tab's canvas). */
  controllers: BoardControllers
  /** A PDF open in this app as it is now, or null; `liveVersion` changes with every edit. */
  liveDocument(documentId: string): PdfDocument | null
  liveVersion: number
  /**
   * The PDF session's reader of a PDF's pages (`PdfSession.sharedReader`), shared with its tabs'
   * page tiles and drawn in workers; absent, clips draw through the background reader.
   */
  sharedReader?(document: PdfDocument, holder: string): ClipReaderHandle | null
  /** Opens the source page of a clip at its region (DB5). */
  onOpenSource(documentId: string, pageId: string, box: BoardClip['source']['region']): void
  /** The board's store, once read (the app's Undo and save status); null when the tab goes. */
  onStore?(store: BoardStore | null): void
  /**
   * Compare (DB12): the PDF opened on Compare of the clip's page version against the current; for a
   * register sheet whose new revision is another file, its page `newerPageId` of `newerDocumentId`.
   */
  onCompareVersion?(
    documentId: string,
    olderPageId: string,
    newerPageId: string,
    newerDocumentId?: string,
  ): void
  /**
   * Clip plan's Draw a polygon: the PDF opened at the page with the Clip tool in its polygon shape,
   * each region drawn sent to this board.
   */
  onDrawClipPlan?(boardId: string, documentId: string, pageId: string | null): void
  /** The display units (BA10, BA11: the project's; mm outside one): every length the board shows. */
  units?: PdfDisplayUnits
  /**
   * The board's tool now, for the app's toolbar to show pressed: `select`, a PDF markup tool's id
   * (`BOARD_PDF_TOOLS`) or `board-<tool>` (Connector, Perimeter strip).
   */
  onTool?(presentationId: string, tool: string): void
  /**
   * The board sidebar's References section is shown (the sidebar open, the section open; BW7):
   * the list reads every clip's references and indexes PDFs in the background then.
   */
  referencesShown?: boolean
  /** Opens the left sidebar at the References section (true) or closes the section (BW7). */
  onShowReferences?(open: boolean): void
}

export function BoardPane(props: BoardPaneProps) {
  const { library, assets, files, projectSheets } = usePlatform()
  const [store, setStore] = useState<BoardStore | null>(null)
  const [error, setError] = useState<string | null>(null)
  const onStore = useRef(props.onStore)
  onStore.current = props.onStore
  useEffect(() => {
    const held = openBoardStore(library, props.boardId)
    let current = true
    held.store.then(
      (opened) => {
        if (!current) return
        setStore(opened)
        onStore.current?.(opened)
      },
      (reason: unknown) => {
        if (current)
          setError(
            reason instanceof Error && reason.message
              ? reason.message
              : 'This board cannot be opened.',
          )
      },
    )
    return () => {
      current = false
      // Released first: another tab of the board keeps the store, which it then reports.
      held.release()
      onStore.current?.(null)
    }
  }, [library, props.boardId])
  if (error)
    return (
      <div
        className="flex h-full items-center justify-center p-6 text-muted-foreground text-sm"
        role="alert"
      >
        {error}
      </div>
    )
  if (!store)
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground text-sm">
        Opening board…
      </div>
    )
  return (
    <OpenBoardPane
      {...props}
      store={store}
      library={library}
      assets={assets}
      files={files}
      projectSheets={projectSheets}
    />
  )
}

function OpenBoardPane(
  props: BoardPaneProps & {
    store: BoardStore
    library: ReturnType<typeof usePlatform>['library']
    assets: ReturnType<typeof usePlatform>['assets']
    files: ReturnType<typeof usePlatform>['files']
    projectSheets: ReturnType<typeof usePlatform>['projectSheets']
  },
) {
  const { store, presentation, library, assets, files } = props
  useSyncExternalStore(store.subscribe, () => store.snapshot)
  const board = store.document
  const camera = usePdfLiveCamera(presentation.id, presentation.camera)
  // The tab's selection: the PDF app's store of the presentation, kept while the tab is hidden.
  const selection = pdfSelectionStore(presentation.id)
  const ids = useSyncExternalStore(selection.subscribe, () => selection.get().ids)
  const sources = useBoardSources({
    presentationId: presentation.id,
    library,
    assets,
    projectSheets: props.projectSheets,
    liveDocument: props.liveDocument,
    liveVersion: props.liveVersion,
    sharedReader: props.sharedReader,
  })
  // The Inspector beside the tab reads the clips' PDFs from these reads.
  usePublishBoardInspectorSources(presentation.id, sources.sources, sources.drawVersion)
  // The References list (BA16 to BA20), live on the selection, shown in the board sidebar (BW7).
  const referencesOpen = !!props.referencesShown
  const showReferences = (open: boolean | ((open: boolean) => boolean)) =>
    props.onShowReferences?.(typeof open === 'function' ? open(referencesOpen) : open)
  // The board Navigator in the sidebar paints the board from its store and these reads (BW15),
  // through its own tile layer: its readers held under its own name.
  const sharedReader = useRef(props.sharedReader)
  sharedReader.current = props.sharedReader
  const navigatorReaderOf = useCallback<Parameters<typeof usePublishBoardNavigatorSource>[3]>(
    (document, source) =>
      sharedReader.current?.(document, `board-navigator:${presentation.id}`) ?? {
        reader: source.reader(),
        release() {},
      },
    [presentation.id],
  )
  usePublishBoardNavigatorSource(
    presentation.id,
    store,
    sources.sources,
    navigatorReaderOf,
    sources.drawVersion,
  )
  const referenceList = useBoardReferenceList({
    store,
    selection,
    ids,
    sources,
    library,
    open: referencesOpen,
    onReveal: (clip) =>
      props.operations.updateCamera(presentation.id, {
        zoom: camera.zoom,
        pan: { x: clip.placement.x, y: clip.placement.y },
      }),
  })
  const commands = useBoardCommands({
    store,
    selection,
    ids,
    sources,
    library,
    assets,
    files,
    references: {
      open: referencesOpen,
      setOpen: showReferences,
      count: referenceList.count,
      placeAll: referenceList.placeAll,
    },
    liveDocument: props.liveDocument,
    onCompareVersion: props.onCompareVersion,
    onDrawClipPlan: props.onDrawClipPlan,
    onOpenSource: (clip) =>
      props.onOpenSource(clip.source.documentId, clip.source.pageId, clip.source.region),
    onEditText: (annotation) => void pdfToolsNow.current?.editText(annotation),
    ...(props.units && { units: props.units }),
  })
  // The PDF markup tools on the board (BA5 to BA7) and text typed in place in the PDF's editor.
  const pdfTools = useBoardPdfTools({
    store,
    selection,
    toolId: commands.tools.pdfTool,
    onDone: () => commands.tools.armPdfTool(null),
    ...(props.units && { units: props.units }),
  })
  const pdfToolsNow = useRef<BoardPdfTools | null>(null)
  pdfToolsNow.current = pdfTools
  // A text box or callout being typed: the format bar replaces the bars (RT-f).
  const richEditor = useActiveRichTextEditor()
  // Edit sketch on a clip in place (DB21 to DB25): the canvas's tool and the amber bar.
  const clipSketch = useClipSketch({
    store,
    selection,
    snapSource: sources.snapSource,
    rotationOf: sources.rotationOf,
  })
  // The bar's Edit sketch, the right-click menu's and `ED` start it through `DB-8`'s commands.
  const registerSketch = commands.clipSketch.register
  const startSketch = clipSketch.start
  useEffect(
    () => registerClipSketchHandler({ register: registerSketch }, { start: startSketch }),
    [registerSketch, startSketch],
  )
  const { tools, selected, versions, clipPlan } = commands
  // The app's toolbar runs the board's markup tools on its tab and shows the one armed here pressed.
  const shownTool = tools.pdfTool ?? (tools.tool === 'select' ? 'select' : `board-${tools.tool}`)
  const onTool = useRef(props.onTool)
  onTool.current = props.onTool
  useEffect(() => onTool.current?.(presentation.id, shownTool), [presentation.id, shownTool])

  // The canvas: drops on it, and the app's zoom commands while its tab is active.
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const focusCanvas = () => canvasRef.current?.focus({ preventScroll: true })
  const controller = useRef<BoardViewController | null>(null)
  const { controllers } = props
  // The app's keys on this board (`src/pdf/app/board-actions.ts`), with the latest commands.
  const keyCommand = useRef<(id: BoardKeyCommand) => boolean>(() => false)
  keyCommand.current = (id) => {
    // Edit sketch running: its own keys (the canvas's tool) and its bar take over.
    if (clipSketch.statusRow) return false
    if (id.startsWith('tool-')) {
      if (id === 'tool-select') {
        tools.armPdfTool(null)
        tools.setTool('select')
      } else if (id === 'tool-connector' || id === 'tool-strip') {
        if (!board.items.some((item) => item.kind === 'clip')) return false
        tools.toggleTool(id === 'tool-connector' ? 'connector' : 'strip')
      } else {
        const toolId = id.slice('tool-'.length)
        if (!isBoardPdfToolId(toolId)) return false
        tools.armPdfTool(toolId)
      }
      focusCanvas()
      return true
    }
    const model = commands.bar.model
    const offered = (command: BoardBarCommand, toggle?: 'on' | 'off') => {
      const entry = model?.commands.find((item) => item.id === command)
      if (!entry || entry.disabledReason) return false
      if (toggle && (entry.toggle === 'on') === (toggle === 'on')) return false
      commands.bar.run(command)
      return true
    }
    switch (id) {
      case 'edit-sketch':
        return offered('edit-sketch')
      case 'references':
        showReferences((open) => !open)
        return true
      case 'arrange':
        return offered('arrange')
      case 'lock':
        return offered('lock', 'off')
      case 'unlock':
        return offered('lock', 'on')
      case 'delete':
        return offered('delete')
      case 'select-all':
        commands.items.selectAll()
        return true
    }
    return false
  }
  useEffect(
    () =>
      controllers.register(presentation.id, {
        fit: () => controller.current?.fit(),
        zoomBy: (factor) => controller.current?.zoomBy(factor),
        zoomTo: (zoom) => controller.current?.zoomTo(zoom),
        command: (id) => keyCommand.current(id),
      }),
    [controllers, presentation.id],
  )
  const { dropRowProps, dropAt } = useBoardDrop({
    store,
    selection,
    sources,
    camera,
    canvasRef,
    referenceOf: referenceList.referenceOf,
  })
  // The drop row's outline joins the canvas's own classes (it would replace them).
  const canvasDropProps = dropRowProps('canvas')

  // The version badges over the canvas follow its size.
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const overlayRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const element = overlayRef.current
    if (!element) return
    const measure = () => {
      const box = element.getBoundingClientRect()
      const size = { width: Math.round(box.width), height: Math.round(box.height) }
      setViewport(size)
      // The board Navigator's rectangle reads the canvas's size (BW15), as a PDF tab's does.
      pdfPaneSizes.set(presentation.id, size)
    }
    measure()
    const observer = new (ownerWindow(element).ResizeObserver)(measure)
    observer.observe(element)
    return () => {
      observer.disconnect()
      pdfPaneSizes.delete(presentation.id)
    }
  }, [presentation.id])
  const connectorIds = selected.connectors.map((item) => item.id)
  // Hovering a callout of a listed clip highlights its row (BA18).
  const calloutHover = useCalloutHover({
    enabled: referencesOpen,
    board,
    clipIds: referenceList.groups.flatMap((group) => (group.clipId ? [group.clipId] : [])),
    camera,
    viewport,
    references: sources.references,
    rotationOf: sources.rotationOf,
    onHover: referenceList.hoverCallout,
  })

  // The board sidebar's sections (BW6): References, Sources' Add to board, Contents' rows.
  const latestCamera = useRef(camera)
  latestCamera.current = camera
  const latestViewport = useRef(viewport)
  latestViewport.current = viewport
  usePublishBoardSidebar(presentation.id, {
    boardId: board.documentId,
    store,
    selection,
    references: referenceList,
    sources: sources.sources,
    drawVersion: sources.drawVersion,
    reveal: (itemIds) => {
      const box = boardItemsBox(store.document.items, itemIds, sources.rotationOf)
      const size = latestViewport.current
      if (!box || !size.width || !size.height) return
      props.operations.updateCamera(
        presentation.id,
        revealBoxCamera(latestCamera.current, size, box),
      )
    },
    addToBoard: (drops) => {
      const element = canvasRef.current
      if (!element) return
      const box = element.getBoundingClientRect()
      dropAt(drops, { x: box.left + box.width / 2, y: box.top + box.height / 2 })
    },
    openSource: (clip) =>
      props.onOpenSource(clip.source.documentId, clip.source.pageId, clip.source.region),
    rename: (id, name) => commands.items.rename(id, name),
    lock: (lockIds, locked) => commands.items.lock(lockIds, locked),
    remove: (removeIds) => {
      const removed = deletableIds(store.document, removeIds)
      if (removed.length) store.run(deleteItems(removed), 'Delete')
    },
  })

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-board-pane={board.documentId}
      // Escape from the bar or the strip (the canvas takes its own): the tool, then the selection.
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || typingIn(event.target)) return
        if (tools.pdfTool || tools.tool !== 'select') {
          tools.armPdfTool(null)
          tools.setTool('select')
        } else if (ids.length) selection.clear()
        else return
        event.stopPropagation()
        focusCanvas()
      }}
    >
      <BoardCommandStrip board={board} store={store} commands={commands} />
      <div className="flex min-h-0 flex-1">
        <div
          {...canvasDropProps}
          className={`relative min-h-0 min-w-0 flex-1 ${canvasDropProps.className ?? ''}`}
          {...calloutHover}
        >
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <div className="h-full w-full" data-board-context-trigger="">
                <BoardView
                  board={board}
                  camera={camera}
                  onCamera={(next) => props.operations.updateCamera(presentation.id, next)}
                  selection={selection}
                  sources={sources.sources}
                  tiles={sources.tiles}
                  // Strip labels show the units (BA10): a units switch draws again.
                  drawVersion={sources.drawVersion * 2 + (props.units === 'in' ? 1 : 0)}
                  dark={props.dark}
                  {...commands.canvas}
                  onOpenSource={(clip) =>
                    props.onOpenSource(
                      clip.source.documentId,
                      clip.source.pageId,
                      clip.source.region,
                    )
                  }
                  tool={tools.tool}
                  pdfTool={pdfTools.bridge}
                  editedMarkup={pdfTools.editedMarkup}
                  onEditText={(annotation) => void pdfTools.editText(annotation)}
                  canvasRef={canvasRef}
                  controllerRef={controller}
                  onNudge={commands.items.nudge}
                  clipSketch={clipSketch.bridge}
                />
              </div>
            </ContextMenuTrigger>
            <BoardContextMenu
              commands={commands}
              hasItems={board.items.length > 0}
              onFit={() => controller.current?.fit()}
              onExport={() => commands.exporting.setOpen(true)}
            />
          </ContextMenu>
          {clipSketch.statusRow && (
            <ToolStatusBar
              row={clipSketch.statusRow}
              emit={(field, value) => clipSketch.emit('field' in field ? field.field : null, value)}
              run={(command) => {
                clipSketch.run(command)
                focusCanvas()
              }}
              renderField={renderPdfStatusField}
              translateField={translatePdfStatusField}
            />
          )}
          {!clipSketch.statusRow && richEditor ? (
            <PdfTextFormatBar editor={richEditor} />
          ) : !clipSketch.statusRow && pdfTools.statusRow ? (
            <ToolStatusBar
              row={pdfTools.statusRow}
              emit={(field, value) => pdfTools.emit('field' in field ? field.field : null, value)}
              run={(command) => {
                pdfTools.run(command)
                focusCanvas()
              }}
              renderField={renderPdfStatusField}
              translateField={translatePdfStatusField}
            />
          ) : null}
          {/* The Connector tool's prompt while it runs, unless connectors are selected. */}
          {clipSketch.statusRow || richEditor || pdfTools.statusRow ? null : commands.bar.model &&
            !(tools.tool === 'connector' && commands.bar.model.kind !== 'connector') ? (
            <BoardSelectionBar
              board={board}
              store={store}
              commands={commands}
              {...(props.units && { units: props.units })}
            />
          ) : (
            tools.tool === 'connector' && (
              <ConnectorBar
                boardStyle={board.settings.connectorStyle}
                onEdit={(patch, label) => store.run(editConnectors(connectorIds, patch), label)}
                onBoardStyle={(style, label) => store.run(setBoardConnectorStyle(style), label)}
              />
            )
          )}
          <div ref={overlayRef} className="pointer-events-none absolute inset-0 overflow-hidden">
            {referencesOpen && referenceList.highlight && (
              <BoardReferenceHighlight
                highlight={referenceList.highlight}
                board={board}
                camera={camera}
                viewport={viewport}
                rotationOf={sources.rotationOf}
              />
            )}
            <div className="pointer-events-auto">
              <ClipVersionBadges
                badges={versions.badges}
                camera={camera}
                viewport={viewport}
                onUpdate={versions.update}
                onKeep={versions.keep}
                onCompare={versions.compare}
              />
            </div>
          </div>
          <BoardPdfToolOverlays
            tools={pdfTools}
            camera={camera}
            viewport={viewport}
            canvas={canvasRef.current?.querySelector('canvas') ?? null}
            focusBoard={focusCanvas}
            {...(props.units && { units: props.units })}
          />
          {!board.items.length && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-8">
              <p className="max-w-sm text-center text-muted-foreground text-sm" data-board-empty="">
                Drag pages or views from Sources in the sidebar here, or clip a part of a page with
                the Clip tool (CB).
              </p>
            </div>
          )}
        </div>
      </div>
      <ClipPlanDialog
        open={clipPlan.open}
        listPdfs={clipPlan.listPdfs}
        zonesOf={clipPlan.zonesOf}
        onPlace={clipPlan.place}
        onDrawPolygon={clipPlan.drawPolygon}
        onCancel={() => clipPlan.setOpen(false)}
        units={props.units ?? 'mm'}
      />
      <BoardExportDialog
        open={commands.exporting.open}
        selectionCount={ids.length}
        onCancel={() => commands.exporting.setOpen(false)}
        onExport={commands.exporting.run}
        units={props.units ?? 'mm'}
      />
    </div>
  )
}
