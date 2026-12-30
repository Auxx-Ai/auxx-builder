/**
 * Fold lines on the sheet and the fold prompt. Over the page view's canvas, positioned from the
 * scene a `PdfFormSceneBridge` hands it, as the label button:
 *
 * - The selected area's folds drawn dashed, each with a button that removes it (one undo step).
 * - An area whose values are not on one plane and that has no fold asks, in an anchored card beside it
 *   (`foldPromptOf`): Fold A and Fold B with each volume, and Draw fold, which opens Edit sketch on the
 *   Fold tool. Hovering a choice shows its line. Past four points the card offers Draw fold only.
 * - The app never picks. Closing the card leaves the question open: a warning button stands on every
 *   such area on the pages shown, and selecting it asks again.
 */
import { Slash, TriangleAlert, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Point2 } from '../../geometry/vec2'
import {
  AnchoredCard,
  AnchoredCardFooter,
  AnchoredCardGrip,
  AnchoredCardHeader,
} from '../../ui/components/anchored-card'
import { IconButton } from '../../ui/components/icon-button'
import { Notice } from '../../ui/components/notice'
import { useAnchoredCardMove } from '../../ui/components/use-anchored-card-move'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { ViewportActionButton } from '../../ui/viewport-action-button'
import { setFoldMutation } from '../commands/varying-fields'
import type { PdfFormSceneStore } from '../forms/form-layer'
import type { PdfRunCommand } from '../inspector/run-command'
import { formatMeasureLength, formatMeasureVolume } from '../measure/format'
import { measureValue } from '../measure/scale'
import {
  FOLD_TEXTS,
  foldNeededField,
  foldPromptOf,
  type PdfFoldChoice,
} from '../measure/varying-folds'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfFoldLine } from '../model/measurement'
import { fieldOf } from '../takeoff/field-list'
import { cssPxPerMm, pageToStack } from '../view/page-layout'
import {
  FOLD_CARD_WIDTH,
  type FoldCardBar,
  type FoldCardRoom,
  foldCardOffset,
  foldCardPlace,
} from './fold-card-place'

type PdfMeasureAreaMarkup = Extract<PdfMarkup, { kind: 'measure-area' }>

/** What the overlay draws: the selected area, and the areas still waiting for a fold. */
export interface PdfFoldOverlayItems {
  selected: PdfMeasureAreaMarkup | null
  flagged: PdfMeasureAreaMarkup[]
}

/** The items of a document and selection; null when there is nothing to draw. */
export function foldOverlayItems(
  document: Pick<PdfDocument, 'records'>,
  selectedIds: readonly string[],
  hiddenLayerIds: ReadonlySet<string>,
  hiddenMarkupIds: ReadonlySet<string>,
): PdfFoldOverlayItems | null {
  const areas = document.records.markups.filter(
    (markup): markup is PdfMeasureAreaMarkup =>
      markup.kind === 'measure-area' &&
      (!!markup.geometry.varyingFieldIds?.length || !!markup.geometry.folds?.length) &&
      !hiddenLayerIds.has(markup.layerId) &&
      !hiddenMarkupIds.has(markup.id),
  )
  if (!areas.length) return null
  const selected =
    selectedIds.length === 1 ? (areas.find((area) => area.id === selectedIds[0]) ?? null) : null
  const flagged = areas.filter((area) => foldNeededField(area.geometry))
  return selected || flagged.length ? { selected, flagged } : null
}

export interface PdfFoldOverlayProps {
  items: PdfFoldOverlayItems
  document: PdfDocument
  scene: PdfFormSceneStore
  run: PdfRunCommand
  onSelect(markupId: string): void
  onMessage(message: string | null): void
  onDrawFold?: (markupId: string) => void
}

export function PdfFoldOverlay({
  items,
  document,
  scene: sceneStore,
  run,
  onSelect,
  onMessage,
  onDrawFold,
}: PdfFoldOverlayProps) {
  const scene = useSyncExternalStore(sceneStore.subscribe, sceneStore.get, sceneStore.get)
  const [closedFor, setClosedFor] = useState<string | null>(null)
  const [shownChoice, setShownChoice] = useState<PdfFoldLine | null>(null)
  if (!scene) return null
  const scale = cssPxPerMm(scene.camera.zoom)
  const toScreen = (pageId: string, at: Point2): Point2 | null => {
    const slot = scene.stack.byId.get(pageId)
    if (!slot) return null
    const s = pageToStack(slot, at)
    return {
      x: (s.x - scene.camera.pan.x) * scale + scene.size.width / 2,
      y: scene.size.height / 2 - (s.y - scene.camera.pan.y) * scale,
    }
  }
  const { selected, flagged } = items
  const fold = (folds: readonly PdfFoldLine[]) => {
    if (!selected) return
    onMessage(run(setFoldMutation({ markupId: selected.id, folds })))
  }
  const lines = selected?.geometry.folds ?? []
  const screenLine = (line: PdfFoldLine) => {
    const a = selected && toScreen(selected.pageId, line.a)
    const b = selected && toScreen(selected.pageId, line.b)
    return a && b ? { a, b } : null
  }
  const value = selected ? measureValue(document, selected) : null
  const prompt = selected ? foldPromptOf(selected.geometry, value?.scale?.ratio ?? null) : null
  const asking = !!selected && !!prompt && closedFor !== selected.id
  const corners = selected
    ? selected.geometry.loops.flat().flatMap((point) => toScreen(selected.pageId, point) ?? [])
    : []
  const shown = shownChoice && asking ? screenLine(shownChoice) : null
  return (
    <>
      <svg
        aria-hidden="true"
        data-pdf-fold-lines=""
        width={scene.size.width}
        height={scene.size.height}
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 4 }}
      >
        {lines.map((line) => {
          const at = screenLine(line)
          return (
            at && <FoldStroke key={`${line.a.x},${line.a.y},${line.b.x},${line.b.y}`} {...at} />
          )
        })}
        {shown && <FoldStroke {...shown} />}
      </svg>
      {selected &&
        !selected.locked &&
        lines.map((line, index) => {
          const at = screenLine(line)
          if (!at) return null
          return (
            <ViewportActionButton
              key={`${line.a.x},${line.a.y},${line.b.x},${line.b.y}`}
              label="Remove fold"
              data-pdf-fold-remove={index}
              style={{
                position: 'absolute',
                left: (at.a.x + at.b.x) / 2,
                top: (at.a.y + at.b.y) / 2,
                transform: 'translate(-50%, -50%)',
                zIndex: 5,
              }}
              onClick={() => fold(lines.filter((_, at2) => at2 !== index))}
            >
              <X size={11} aria-hidden="true" />
            </ViewportActionButton>
          )
        })}
      {flagged.map((area) => {
        if (area.id === selected?.id && asking) return null
        const points = area.geometry.loops[0] ?? []
        const at = points.length
          ? toScreen(area.pageId, {
              x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
              y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
            })
          : null
        if (!at) return null
        return (
          <ViewportActionButton
            key={area.id}
            variant="warning"
            label={FOLD_TEXTS.needed}
            data-pdf-fold-flag={area.id}
            style={{
              position: 'absolute',
              left: at.x,
              top: at.y,
              transform: 'translate(-50%, -50%)',
              zIndex: 5,
            }}
            onClick={() => {
              setClosedFor(null)
              onSelect(area.id)
            }}
          >
            <TriangleAlert size={11} aria-hidden="true" />
          </ViewportActionButton>
        )
      })}
      {asking && selected && prompt && corners.length > 0 && (
        <FoldPromptCard
          name={
            document.records.measurementTypes.find((type) => type.id === selected.typeId)?.name ??
            'Area'
          }
          place={`${fieldOf(document, prompt.fieldId)?.name ?? 'Field'} · ${prompt.pointCount} points`}
          choices={prompt.choices}
          format={value?.format ?? null}
          locked={!!selected.locked}
          owner={selected.id}
          corners={corners}
          room={scene.size}
          onChoose={(choice) => {
            setShownChoice(null)
            fold([choice.fold])
          }}
          onShow={setShownChoice}
          onClose={() => {
            setShownChoice(null)
            setClosedFor(selected.id)
          }}
          {...(onDrawFold ? { onDrawFold: () => onDrawFold(selected.id) } : {})}
        />
      )}
    </>
  )
}

function FoldStroke({ a, b }: { a: Point2; b: Point2 }) {
  return (
    <line
      x1={a.x}
      y1={a.y}
      x2={b.x}
      y2={b.y}
      stroke="var(--info)"
      strokeWidth={1.5}
      strokeDasharray="6 4"
    />
  )
}

/**
 * The floating toolbar over the card's view, in the card's coordinates. There is one in a workspace,
 * placed over the active tile, so null while it is over another tile.
 */
function measureSceneToolbar(card: HTMLElement | null): FoldCardBar | null {
  const view = card?.offsetParent?.getBoundingClientRect()
  const toolbar = card
    ?.closest('.workspace-layout')
    ?.querySelector('.workspace-active-toolbar .scene-toolbar')
  if (!view || !toolbar) return null
  const { top, bottom, left, right } = toolbar.getBoundingClientRect()
  if (bottom <= view.top || top >= view.bottom) return null
  return { top: top - view.top, left: left - view.left, right: right - view.left }
}

function FoldPromptCard(props: {
  name: string
  place: string
  choices: readonly PdfFoldChoice[]
  format: Parameters<typeof formatMeasureVolume>[1] | null
  locked: boolean
  owner: string
  corners: readonly Point2[]
  room: FoldCardRoom
  onChoose(choice: PdfFoldChoice): void
  onShow(line: PdfFoldLine | null): void
  onClose(): void
  onDrawFold?: () => void
}) {
  const { format, locked } = props
  const lockedReason = locked
    ? 'A locked measurement cannot be edited. Unlock it first.'
    : undefined
  const card = useRef<HTMLDivElement>(null)
  const [bar, setBar] = useState<FoldCardBar | null>(null)
  // The toolbar's size follows its tile and its tools, so it is read rather than assumed.
  useLayoutEffect(() => {
    const measured = measureSceneToolbar(card.current)
    setBar((shown) =>
      shown?.top === measured?.top &&
      shown?.left === measured?.left &&
      shown?.right === measured?.right
        ? shown
        : measured,
    )
  })
  const place = foldCardPlace(props.corners, props.room, bar)
  const { offset, grip } = useAnchoredCardMove(props.owner, (wanted) =>
    foldCardOffset(place, wanted, props.room),
  )
  return (
    <AnchoredCard
      ref={card}
      data-pdf-fold-prompt=""
      style={{
        position: 'absolute',
        left: place.left + offset.x,
        top: place.top + offset.y,
        width: FOLD_CARD_WIDTH,
        // Over the toolbar: it opens clear of it, and may be moved or forced there.
        zIndex: 'calc(var(--z-control-toolbar) + 1)',
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <AnchoredCardHeader className="h-7.5 gap-0.5 pr-1 pl-1">
        <AnchoredCardGrip label="Move fold prompt" {...grip} />
        <Slash aria-hidden="true" className="size-3.5 shrink-0" />
        <strong className="min-w-0 flex-1 truncate px-1 text-[13px] font-semibold">
          {props.name}
        </strong>
        <IconButton size="icon-2xs" label="Close fold prompt" onClick={props.onClose}>
          <X />
        </IconButton>
      </AnchoredCardHeader>
      <p className="truncate px-2.5 pb-1.5 text-[11px] text-muted-foreground">{props.place}</p>
      <Notice tone="warning">
        {props.choices.length
          ? 'These points are not on one plane, so the volume depends on where it folds.'
          : 'These points are not on one plane. Draw where it folds.'}
      </Notice>
      {props.choices.length > 0 && (
        <FieldPanel
          appearance="plain"
          density="compact"
          orientation="horizontal"
          defaultLabelWidth={48}
          className="py-1 pr-1.5"
        >
          {props.choices.map((choice) => (
            <FieldPanelRow key={choice.label} title={choice.label}>
              <span
                data-pdf-fold-choice={choice.label}
                className="truncate"
                onPointerEnter={() => props.onShow(choice.fold)}
                onPointerLeave={() => props.onShow(null)}
              >
                {format
                  ? `${formatMeasureLength(choice.fromMm, format)} to ${formatMeasureLength(choice.toMm, format)}`
                  : ''}
                {format && choice.volumeMm3 !== null
                  ? ` · ${formatMeasureVolume(choice.volumeMm3, format)}`
                  : 'Calibrate the page to see the volume.'}
              </span>
            </FieldPanelRow>
          ))}
        </FieldPanel>
      )}
      <AnchoredCardFooter>
        {props.choices.map((choice) => (
          <IconButton
            key={choice.label}
            size="xs"
            label={choice.label}
            data-pdf-fold-take={choice.label}
            {...(lockedReason ? { disabledReason: lockedReason } : {})}
            onPointerEnter={() => props.onShow(choice.fold)}
            onPointerLeave={() => props.onShow(null)}
            onClick={() => props.onChoose(choice)}
          >
            {choice.label}
          </IconButton>
        ))}
        {props.onDrawFold && (
          <IconButton
            size="xs"
            label="Draw fold"
            data-pdf-fold-draw=""
            {...(lockedReason ? { disabledReason: lockedReason } : {})}
            onClick={props.onDrawFold}
          >
            Draw fold
          </IconButton>
        )}
      </AnchoredCardFooter>
    </AnchoredCard>
  )
}
