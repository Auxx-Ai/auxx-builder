/**
 * A revision stack unfolded: the revisions of one sheet side by side over the sheets tab, oldest
 * left to newest right (the register's order, read as a timeline), each in a page view of its own
 * over the sheet's revision stack (`revisionStackOf`: its exact revision file and its snapshot
 * markups), labelled `revisionEntryLabel` and marked "read-only" (earlier) or "current". Nothing is
 * picked or edited; Escape or Close folds it back, and the tab under it never moved.
 *
 * Each column draws the clouds the Changes tile's dropdown chooses for its own revision (an older
 * issue's on the revision it brought, never mapped).
 *
 * Revision files are opened only now, and only for the columns in view (`shownColumns`): with many
 * revisions the row scrolls horizontally and at most the columns on screen hold a canvas.
 */
import { ownerWindow } from '../../app-windows/owner'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import type { CompareLayerRegions } from '../compare/project-compare'
import { ProjectCompareLayer } from '../compare/project-compare-layer'
import { Button } from '../../ui/components/button'
import { Dialog, DialogContent, DialogFooter } from '../../ui/components/dialog'
import { DialogNav } from '../../ui/components/dialog-nav'
import { measurementDrawer } from '../markups/render/measurements'
import {
  markupsOn,
  type RevisionStack,
  revisionEntryLabel,
  revisionStackOf,
} from '../revisions/revision-stack'
import { readRevisionSnapshot } from '../revisions/snapshot'
import {
  columnLeftPx,
  shownColumns,
  type UnfoldedRowLayout,
  unfoldedRowLayout,
} from '../revisions/stack-edges'
import type { SheetRevisionPage } from '../store/sheet-revisions'
import type { SheetStore } from '../store/types'
import { PdfPageView, type PdfPageViewController, type PdfPageViewState } from '../view'
import { defaultPdfCamera } from '../workspace/state'

export interface RevisionStackViewerProps {
  /** The sheets tab's store. */
  store: Pick<SheetStore, 'sheetRevisions' | 'viewOf' | 'contentOf' | 'openContent'>
  /** The page of the tab whose stack is unfolded. */
  documentId: string
  pageId: string
  /** The project, for the revisions' snapshots (`readRevisionSnapshot`). */
  projectId: string
  storage: Pick<ProjectSheetStorage, 'getRecords'>
  dark: boolean
  onClose: () => void
  /** Compare's clouds by revision page id (`projectCompareLayer`). */
  compareLayer?: CompareLayerRegions | null
}

/** The sheet's revision stack, made once per page unfolded; null while it is read. */
function useRevisionStack(props: RevisionStackViewerProps): RevisionStack | null | undefined {
  const { documentId, pageId } = props
  const latest = useRef(props)
  latest.current = props
  const [made, setMade] = useState<{ key: string; stack: RevisionStack | null } | null>(null)
  const key = `${documentId}\n${pageId}`
  useEffect(() => {
    const { store, storage, projectId } = latest.current
    let live = true
    void revisionStackOf(
      store,
      { documentId, pageId },
      {
        readSnapshot: (sheetId, revisionPageId) =>
          readRevisionSnapshot(storage, projectId, sheetId, revisionPageId),
      },
    )
      .catch(() => null)
      .then((stack) => {
        if (live) setMade({ key: `${documentId}\n${pageId}`, stack })
      })
    return () => {
      live = false
    }
  }, [documentId, pageId])
  return made?.key === key ? made.stack : undefined
}

export function RevisionStackViewer(props: RevisionStackViewerProps) {
  const stack = useRevisionStack(props)
  const { onClose } = props
  const current = stack?.revisions[stack.revisions.length - 1]
  const sheetNumber = current?.page.label ?? ''
  const title = sheetNumber ? `Revisions of ${sheetNumber}` : 'Revisions'
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent position="tc" innerClassName="p-0" size="3xl" className="max-w-[96vw]">
        <DialogNav title={title} description={title} crumbs={[{ label: title }]} />
        <div className="relative h-[min(72dvh,860px)] w-full" data-testid="revision-stack-view">
          {stack === undefined ? (
            <p className="p-4 text-sm text-muted-foreground" role="status">
              Reading the revisions…
            </p>
          ) : stack === null || stack.revisions.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground" role="status">
              This sheet’s revisions could not be read.
            </p>
          ) : (
            <RevisionRow
              stack={stack}
              dark={props.dark}
              compareLayer={props.compareLayer ?? null}
            />
          )}
        </div>
        <DialogFooter className="shrink-0 border-t px-4 py-1">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The revisions side by side, oldest left; only the columns in view are drawn. */
function RevisionRow({
  stack,
  dark,
  compareLayer,
}: {
  stack: RevisionStack
  dark: boolean
  compareLayer: CompareLayerRegions | null
}) {
  const scroller = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)
  const [scrollLeft, setScrollLeft] = useState(0)
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    setWidth(element.clientWidth)
    const observer = new (ownerWindow(element).ResizeObserver)(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const count = stack.revisions.length
  const layout = useMemo(() => unfoldedRowLayout(count, width), [count, width])
  // Opens on the newest revisions (the right end) when they do not all fit.
  const started = useRef(false)
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element || !width || started.current) return
    started.current = true
    if (layout.scrolls) {
      element.scrollLeft = layout.contentPx - width
      setScrollLeft(element.scrollLeft)
    }
  }, [layout, width])
  const shown = width ? shownColumns(layout, scrollLeft, width) : { first: 0, last: -1 }
  return (
    <div
      ref={scroller}
      className="h-full w-full overflow-x-auto overflow-y-hidden"
      data-testid="revision-stack-row"
      onScroll={(event) => setScrollLeft(event.currentTarget.scrollLeft)}
    >
      <div className="relative h-full" style={{ width: Math.max(layout.contentPx, width) }}>
        {width > 0 &&
          stack.revisions.map((revision, index) => (
            <RevisionColumn
              key={revision.pageId}
              stack={stack}
              revision={revision}
              index={index}
              layout={layout}
              drawn={index >= shown.first && index <= shown.last}
              dark={dark}
              compareLayer={compareLayer}
            />
          ))}
      </div>
    </div>
  )
}

function RevisionColumn(props: {
  stack: RevisionStack
  revision: SheetRevisionPage
  index: number
  layout: UnfoldedRowLayout
  drawn: boolean
  dark: boolean
  compareLayer: CompareLayerRegions | null
}) {
  const { stack, revision, layout } = props
  const label = revisionEntryLabel(revision)
  return (
    <div
      role="group"
      className="absolute top-3 bottom-3 flex flex-col overflow-hidden rounded-md border bg-background"
      style={{ left: columnLeftPx(layout, props.index), width: layout.columnPx }}
      aria-label={label}
      data-testid="revision-stack-column"
      data-revision-index={props.index}
      data-revision-page={revision.pageId}
      data-revision-current={revision.current ? 'true' : 'false'}
      data-revision-drawn={props.drawn ? 'true' : 'false'}
    >
      <header className="flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3 text-sm">
        <span className="truncate font-medium" data-testid="revision-stack-label">
          {label}
        </span>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${revision.current ? 'bg-primary-100 text-primary-700 dark:text-primary-300' : 'bg-muted text-muted-foreground'}`}
          data-testid="revision-stack-mark"
        >
          {revision.current ? 'current' : 'read-only'}
        </span>
      </header>
      <div className="relative min-h-0 flex-1">
        {props.drawn && (
          <RevisionPage
            stack={stack}
            pageId={revision.pageId}
            label={label}
            dark={props.dark}
            compareLayer={props.compareLayer}
          />
        )}
      </div>
    </div>
  )
}

/** One revision's page, read-only: opened now (`open`), fitted, panned and zoomed only. */
function RevisionPage(props: {
  stack: RevisionStack
  pageId: string
  label: string
  dark: boolean
  compareLayer: CompareLayerRegions | null
}) {
  const { stack, pageId } = props
  const tileWindow = useTileWindow()
  const clouds = props.compareLayer?.get(pageId)?.length ? props.compareLayer : null
  const page = useMemo(
    () => stack.document.pages.find((each) => each.id === pageId) ?? null,
    [stack, pageId],
  )
  const pages = useMemo(() => (page ? [page] : []), [page])
  const markups = useMemo(() => markupsOn(stack, pageId), [stack, pageId])
  const drawMarkup = useMemo(() => measurementDrawer(stack.document), [stack])
  const hiddenLayers = useMemo(
    () => new Set(stack.document.layers.filter((layer) => !layer.visible).map((layer) => layer.id)),
    [stack],
  )
  const [view, setView] = useState<PdfPageViewState>(() => ({
    camera: defaultPdfCamera(),
    // None yet: the view fits the page's width once it has a size, then the whole page (below).
    pageId: null,
    rotation: 0,
    pageMode: 'single',
    coverPage: false,
    layerVisibility: {},
  }))
  const controller = useRef<PdfPageViewController | null>(null)
  const [opened, setOpened] = useState(() => !!stack.contentOf(pageId))
  useEffect(() => {
    if (opened) return
    let live = true
    void stack
      .open(pageId)
      .catch(() => null)
      .then(() => live && setOpened(true))
    return () => {
      live = false
    }
  }, [stack, pageId, opened])
  // Once sized (the first page id reported), the whole page.
  const sized = view.pageId !== null
  useEffect(() => {
    if (!sized) return
    const frame = tileWindow.window.requestAnimationFrame(() => controller.current?.fitPage())
    return () => tileWindow.window.cancelAnimationFrame(frame)
  }, [sized, tileWindow])
  if (!page) return null
  return (
    <div
      className="absolute inset-0"
      data-testid="revision-stack-page"
      data-revision-opened={opened ? 'true' : 'false'}
    >
      <PdfPageView
        contentOf={stack.contentOf}
        pages={pages}
        view={view}
        onChange={(change) => setView((was) => ({ ...was, ...change }))}
        panMode
        interactive={false}
        dark={props.dark}
        controllerRef={controller}
        label={props.label}
        markups={markups}
        drawMarkup={drawMarkup}
        hiddenMarkupLayerIds={hiddenLayers}
        {...(clouds && {
          overlays: {
            tool: <ProjectCompareLayer regions={clouds} testId="revision-stack-compare-clouds" />,
          },
        })}
      />
    </div>
  )
}
