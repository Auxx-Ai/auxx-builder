/**
 * The Takeoff in 3D tile: the followed pages tab's sheet drawn read-only by the builder's scene,
 * lent through the router (`src/shell/takeoff-3d.ts`). It reads the page and the selection on its
 * own, so neither a page change nor a click re-renders the app for it, and the camera never does.
 *
 * Live: the scene is rebuilt when the document's records change, and at pointer rest during a drag
 * or Edit sketch from the markups in `./preview-store`, which only this tile re-renders for.
 */
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { modifierMerge, selectionModifiers } from '../../editor/selection-merge'
import { takeoff3dViewer, type Takeoff3dViewer } from '../../shell/takeoff-3d'
import { WorkspaceSurfaceMessage } from '../../shell/ui/workspace/workspace-layout'
import type {
  Takeoff3dCamera,
  Takeoff3dConditionsPanel,
  Takeoff3dPickModifiers,
  Takeoff3dScene,
} from '../../takeoff/contract/takeoff-3d'
import {
  AnimatedCollapsibleContent,
  Collapsible,
  CollapsibleChevron,
  CollapsibleTrigger,
} from '../../ui/components/collapsible'
import { IconButton } from '../../ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { TileToolbar, TileToolbarTitle } from '../../ui/components/tile-toolbar'
import { cn } from '../../ui/lib/utils'
import { pdfSelectionStore, usePdfSelectionContent } from '../interaction/selection'
import { pdfClickMerge, pdfEmptyClickClears } from '../interaction/selection-behaviour'
import { zoneChoiceFields } from '../takeoff/zones'
import { markupBounds } from '../markups/geometry/hits'
import { isMeasurementMarkup, measurementFirstPoint, scaleAt } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { type PdfPageStore, usePdfCurrentPage } from '../workspace/page-store'
import {
  conditionsPanelModel,
  heldAfterToggle,
  notShownParts,
  takeoff3dHiddenMarkupIds,
  takeoff3dPanelEmptyMessage,
  type NotShownLine,
} from './conditions-panel-model'
import {
  readTakeoff3dPreview,
  subscribeTakeoff3dPreview,
  withPreviewedMarkups,
} from './preview-store'
import { takeoff3dRowsNote } from './rows-note'
import { sheetHiddenMarkupIds, sheetTakeoffScene, takeoff3dEmptyMessage } from './sheet-scene'

interface SheetClick {
  pageId: string
  point: { x: number; y: number }
}

/** The last click on the sheet per pages tab (T7): session state, never saved. */
const sheetClicks = new Map<string, SheetClick>()
const clickListeners = new Set<() => void>()

/** A press on a pages tab's sheet (`PdfPane.onPress`). */
export function noteTakeoff3dSheetClick(
  presentationId: string,
  pageId: string,
  point: { x: number; y: number },
): void {
  sheetClicks.set(presentationId, { pageId, point: { x: point.x, y: point.y } })
  for (const listener of [...clickListeners]) listener()
}

const subscribeClicks = (listener: () => void) => {
  clickListeners.add(listener)
  return () => {
    clickListeners.delete(listener)
  }
}

/**
 * The scale region shown (T7): the one holding the selected markup, else the one under the last
 * click on the sheet; null: the page's page scale, if it has one.
 */
export function takeoff3dCalibrationId(
  document: Pick<PdfDocument, 'records'>,
  pageId: string,
  selectedIds: readonly string[],
  click: SheetClick | null,
): string | null {
  const wanted = new Set(selectedIds)
  let selected = null
  if (wanted.size)
    for (const markup of document.records.markups)
      if (markup.pageId === pageId && wanted.has(markup.id)) selected = markup
  let point = click?.pageId === pageId ? click.point : null
  if (selected) {
    if (isMeasurementMarkup(selected)) point = measurementFirstPoint(selected)
    else {
      const box = markupBounds(selected)
      point = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
    }
  }
  return point ? (scaleAt(document, pageId, point)?.id ?? null) : null
}

/** The viewer's chunk, on the first tile drawn; the router lends it from an effect after ours. */
function useLentViewer(): { viewer: Takeoff3dViewer | null; message: string | null } {
  const [state, setState] = useState<{ viewer: Takeoff3dViewer | null; message: string | null }>({
    viewer: null,
    message: null,
  })
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const attempt = (left: number) => {
      const load = takeoff3dViewer()
      if (load)
        load.then(
          (viewer) => {
            if (live) setState({ viewer, message: null })
          },
          () => {
            if (live) setState({ viewer: null, message: 'The 3D view could not be loaded.' })
          },
        )
      else if (left > 0) timer = setTimeout(() => attempt(left - 1), 100)
      else setState({ viewer: null, message: 'The 3D view is not available here.' })
    }
    attempt(3)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [])
  return state
}

function NotShownLines({ lines }: { lines: readonly NotShownLine[] }) {
  return (
    <ul className="flex flex-col divide-y divide-border text-xs">
      {lines.map((line) => (
        <li key={`${line.markupId}\n${line.why}`} className="flex flex-col gap-0.5 px-3 py-1.5">
          <span className="truncate">{line.name}</span>
          <span className="text-muted-foreground">{line.why}</span>
        </li>
      ))}
    </ul>
  )
}

/** The list's second part (TP8), closed at first. */
function NoSizeLines({ lines, ruled }: { lines: readonly NotShownLine[]; ruled: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <Collapsible open={open} onOpenChange={setOpen} data-takeoff-3d-not-shown-part="no-size">
      <CollapsibleTrigger
        className={cn(
          'flex w-full items-center gap-1 px-3 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent',
          ruled && 'border-t border-border',
        )}
      >
        <span className="min-w-0 flex-1 truncate">No size on its condition</span>
        <span className="tabular-nums">{lines.length}</span>
        <CollapsibleChevron open={open} className="size-3.5" />
      </CollapsibleTrigger>
      <AnimatedCollapsibleContent open={open}>
        <NotShownLines lines={lines} />
      </AnimatedCollapsibleContent>
    </Collapsible>
  )
}

/** What the tile lists (TP8): what should draw and does not first, then, closed, what has no size. */
function NotShownButton({
  scene,
  hidden,
}: {
  scene: Pick<Takeoff3dScene, 'notShown' | 'noHost' | 'slopeLeftOut'>
  hidden: ReadonlySet<string>
}) {
  const { attention, noSize } = notShownParts(scene, hidden)
  const notDrawn = scene.notShown.length
  // An object with no host or without its slope draws, so it is not counted as not shown.
  const noSlope = (scene.slopeLeftOut ?? []).filter((each) => !hidden.has(each.markupId)).length
  const noHost = attention.length + noSize.length - notDrawn - noSlope
  if (!notDrawn && !noHost && !noSlope) return null
  const text = [
    notDrawn > 0 && `${notDrawn} not shown`,
    noHost > 0 && `${noHost} no host`,
    noSlope > 0 && `${noSlope} no slope`,
  ]
    .filter(Boolean)
    .join(', ')
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton
          variant="ghost"
          size="xs"
          label={text}
          tooltip="Takeoff on this sheet not drawn in 3D, or drawn without its host or its Side slope, with the reasons"
          data-takeoff-3d-not-shown=""
        >
          {text}
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-72 w-72 overflow-auto p-0">
        {attention.length > 0 && (
          <div data-takeoff-3d-not-shown-part="attention">
            <NotShownLines lines={attention} />
          </div>
        )}
        {noSize.length > 0 && <NoSizeLines lines={noSize} ruled={attention.length > 0} />}
      </PopoverContent>
    </Popover>
  )
}

const toLists = (
  values: Readonly<Record<string, readonly string[]>> | undefined,
): Record<string, string[]> =>
  Object.fromEntries(Object.entries(values ?? {}).map(([field, keys]) => [field, [...keys]]))

export interface Takeoff3dTileProps {
  /** The followed pages tab's document (its view on a project's sheets). */
  document: PdfDocument
  /** The followed pages tab. */
  presentationId: string | null
  pageStore: PdfPageStore
  /** The sheet's temporary hide and isolate (T10). */
  hiddenMarkupIds: ReadonlySet<string> | null
  colorBy: string | undefined
  /** Colors the followed tab by a category set (View › Color by); null: by condition. */
  onColorBy?(setId: string | null): void
  /** The Select Multiple switch, for the click's merge. */
  selectMultiple: boolean
  /** Sets it from the tile's toolbar. */
  onSelectMultiple?(on: boolean): void
  /** A click on a solid selects nothing (a sketch session owns the selection). */
  picksOff: boolean
  /** The tile's camera in the workspace preference (T13), its reader and writer. */
  camera?: Takeoff3dCamera
  onCamera?(camera: Takeoff3dCamera): void
  /** The solids' opacity in the workspace preference, its reader and writer. */
  solidOpacity?: number
  onSolidOpacity?(opacity: number): void
  /** What the Conditions panel switched off, in the workspace preference, its readers and writers. */
  hiddenConditions?: readonly string[]
  onHiddenConditions?(ids: string[]): void
  hiddenColorValues?: Readonly<Record<string, readonly string[]>>
  onHiddenColorValues?(values: Record<string, string[]>): void
}

export const Takeoff3dTile = memo(function Takeoff3dTile({
  document,
  presentationId,
  pageStore,
  hiddenMarkupIds,
  colorBy,
  onColorBy,
  selectMultiple,
  onSelectMultiple,
  picksOff,
  camera,
  onCamera,
  solidOpacity,
  onSolidOpacity,
  hiddenConditions,
  onHiddenConditions,
  hiddenColorValues,
  onHiddenColorValues,
}: Takeoff3dTileProps) {
  const { viewer: Viewer, message } = useLentViewer()
  const livePageId = usePdfCurrentPage(pageStore, presentationId)
  const selection = presentationId ? pdfSelectionStore(presentationId) : null
  const selectedIds = usePdfSelectionContent(selection).ids
  const readClick = () => (presentationId ? (sheetClicks.get(presentationId) ?? null) : null)
  const click = useSyncExternalStore(subscribeClicks, readClick, readClick)

  const preview = useSyncExternalStore(
    subscribeTakeoff3dPreview,
    readTakeoff3dPreview,
    readTakeoff3dPreview,
  )
  const shownDocument = useMemo(() => withPreviewedMarkups(document, preview), [document, preview])

  const page = document.pages.find((entry) => entry.id === livePageId) ?? document.pages[0] ?? null
  const pageId = page?.id ?? null
  const calibrationId = useMemo(
    () => (pageId ? takeoff3dCalibrationId(shownDocument, pageId, selectedIds, click) : null),
    [shownDocument, pageId, selectedIds, click],
  )

  const hidden = useMemo(
    () => sheetHiddenMarkupIds(document, hiddenMarkupIds),
    [document.layers, document.records.markups, hiddenMarkupIds],
  )

  const panelModel = useMemo(
    () =>
      pageId
        ? conditionsPanelModel({
            document: shownDocument,
            pageId,
            colorBy,
            sheetHiddenMarkupIds: hidden,
            hiddenConditions,
            hiddenColorValues,
          })
        : null,
    [shownDocument, pageId, colorBy, hidden, hiddenConditions, hiddenColorValues],
  )
  const hiddenInScene = useMemo(
    () => takeoff3dHiddenMarkupIds(hidden, panelModel?.panelHiddenMarkupIds ?? new Set()),
    [hidden, panelModel],
  )

  // The same content keeps the same scene, so an edit elsewhere in the records redraws nothing.
  const last = useRef<{ signature: string; scene: Takeoff3dScene; count: number } | null>(null)
  const scene = useMemo(() => {
    if (!page) return null
    const colorOverrides = panelModel?.colorOverrides
    const built = sheetTakeoffScene({
      document: shownDocument,
      page,
      calibrationId,
      hiddenMarkupIds: hiddenInScene,
      ...(colorOverrides && { colorOverrides }),
      revision: '',
    })
    const signature = JSON.stringify([
      built.key,
      built.sheet,
      built.solids,
      built.notShown,
      built.noHost,
      built.slopeLeftOut,
    ])
    if (last.current?.signature === signature) return last.current.scene
    const count = (last.current?.count ?? 0) + 1
    const next = { ...built, revision: String(count) }
    last.current = { signature, scene: next, count }
    return next
  }, [shownDocument, page, calibrationId, hiddenInScene, panelModel])

  // The plan's Limits: said once, for what is drawn.
  const rowsNote = useMemo(() => {
    if (!scene) return null
    const drawn = new Set(scene.solids.map((solid) => solid.markupId))
    return takeoff3dRowsNote(
      shownDocument,
      shownDocument.records.markups.filter((markup) => drawn.has(markup.id)),
    )
  }, [scene, shownDocument])

  const onPick = (markupIds: readonly string[], modifiers: Takeoff3dPickModifiers) => {
    if (!selection || picksOff) return
    const held = modifierMerge(
      { shiftKey: modifiers.shift, ctrlKey: false, metaKey: modifiers.meta },
      'add',
      selectionModifiers('pdf'),
    )
    if (markupIds.length) selection.selectPicked(markupIds, pdfClickMerge(held, { selectMultiple }))
    else if (pdfEmptyClickClears(held, { selectMultiple })) selection.clear()
  }

  const colorByChoices = useMemo(
    () => [
      { value: '', label: 'Condition' },
      ...zoneChoiceFields(document).map((field) => ({ value: field.id, label: field.name })),
    ],
    [document.records],
  )
  const colorByMenu =
    onColorBy && colorByChoices.length > 1
      ? {
          value: colorBy ?? '',
          label: colorByChoices.find((choice) => choice.value === colorBy)?.label ?? 'Condition',
          choices: colorByChoices,
          onChange: (value: string) => onColorBy(value || null),
        }
      : undefined

  const writeHeld = (held: string[]) => {
    if (colorBy) onHiddenColorValues?.({ ...toLists(hiddenColorValues), [colorBy]: held })
    else onHiddenConditions?.(held)
  }
  const conditionsPanel: Takeoff3dConditionsPanel | undefined =
    panelModel && (colorBy ? onHiddenColorValues : onHiddenConditions)
      ? {
          title: colorBy
            ? (colorByChoices.find((choice) => choice.value === colorBy)?.label ?? 'Color by')
            : 'Conditions',
          rows: panelModel.rows,
          hiddenCount: panelModel.panelOnlyHiddenCount,
          onToggle: (key) => writeHeld(heldAfterToggle(panelModel, key)),
          onShowAll: () => writeHeld([]),
        }
      : undefined

  const title = scene
    ? [scene.sheet.sheetLabel, scene.sheet.regionName].filter(Boolean).join(' · ')
    : '3D view'
  const uncalibrated = !!scene && scene.sheet.realMmPerPaperMm === null
  // Hidden by the panel alone, the viewer stays: its toolbar holds the way back, and a panel left
  // open stays open as the last eye goes off.
  const panelEmptied =
    scene?.solids.length === 0 && panelModel?.panelOnlyHiddenCount ? panelModel : null
  return (
    <div className="relative h-full min-h-0 text-xs" data-pdf-takeoff-3d="">
      {/* Under a displaced action bar this row moves down over the canvas; the canvas keeps its size. */}
      <TileToolbar
        className="absolute inset-x-0 top-(--editor-action-bar-height,0px) z-[2]"
        data-testid="pdf-takeoff-3d-header"
      >
        <TileToolbarTitle className="min-w-0 flex-1 truncate">{title}</TileToolbarTitle>
        {rowsNote && (
          <span
            data-takeoff-3d-rows-note=""
            title={rowsNote.title}
            className="shrink truncate px-1 text-xs text-muted-foreground"
          >
            {rowsNote.short}
          </span>
        )}
        {scene && <NotShownButton scene={scene} hidden={hiddenInScene} />}
      </TileToolbar>
      <div className="absolute inset-x-0 top-[30px] bottom-0">
        {message ? (
          <WorkspaceSurfaceMessage kind="error">{message}</WorkspaceSurfaceMessage>
        ) : !scene ? (
          <WorkspaceSurfaceMessage kind="empty">No sheet to show.</WorkspaceSurfaceMessage>
        ) : uncalibrated ? (
          <WorkspaceSurfaceMessage kind="empty">
            This sheet has no scale. Calibrate it to see its takeoff in 3D.
          </WorkspaceSurfaceMessage>
        ) : scene.solids.length === 0 && !panelEmptied ? (
          <WorkspaceSurfaceMessage kind="empty">
            {takeoff3dEmptyMessage(scene.notShown)}
          </WorkspaceSurfaceMessage>
        ) : !Viewer ? (
          <WorkspaceSurfaceMessage kind="loading">Loading the 3D view…</WorkspaceSurfaceMessage>
        ) : (
          <>
            <Viewer
              previewing={!!preview}
              scene={scene}
              {...(camera && { initialCamera: camera })}
              {...(onCamera && { onCameraRest: onCamera })}
              {...(solidOpacity !== undefined && { initialSolidOpacity: solidOpacity })}
              {...(onSolidOpacity && { onSolidOpacityRest: onSolidOpacity })}
              selectedMarkupIds={selectedIds}
              onPick={onPick}
              {...(colorByMenu && { colorBy: colorByMenu })}
              {...(onSelectMultiple && {
                selectMultiple: { on: selectMultiple, onChange: onSelectMultiple },
              })}
              {...(conditionsPanel && { conditionsPanel })}
            />
            {panelEmptied && (
              <div className="pointer-events-none absolute inset-0" data-takeoff-3d-panel-empty="">
                <WorkspaceSurfaceMessage kind="empty">
                  {takeoff3dPanelEmptyMessage(scene.notShown, panelEmptied)}
                </WorkspaceSurfaceMessage>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
})
