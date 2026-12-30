/**
 * The References list (replacing the saved tray of `DB-3`): a live view of the selection's
 * references, the body of the board sidebar's References section (`sidebar/references-section.tsx`;
 * docked on the board tab's right before). Nothing in it is saved and browsing it never changes the
 * board.
 *
 * - One group per selected clip: its references as a tree (a row expands into the references inside
 *   its view), each **On the board** (a click selects that clip and brings it into view), **Not
 *   placed** (a click previews it: its callout highlighted on the clip and a larger picture here;
 *   Place, or drag it onto the board) or **Unresolved** (the reason). The header's Place all is
 *   Arrange references for that clip.
 * - Nothing selected: one row per clip with its count of references not placed (a click selects
 *   it), and on an Element board the element's occurrences.
 * - Hovering a row highlights its callout on the clip; hovering a callout on the canvas highlights
 *   its row (`highlightedRows`).
 * - While PDFs are read or indexed, the progress line says so and the rows fill in.
 */
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  LayoutGrid,
  Loader2,
  MapPin,
  Plus,
} from 'lucide-react'
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react'
import { regionBounds } from '../../board/geometry'
import type { BoardClipSource } from '../../board/model'
import { cn } from '../../ui/lib/utils'
import { DragCard } from '../../ui/components/drag-ghost'
import { IconButton } from '../../ui/components/icon-button'
import { useDragSource } from '../../ui/drag/drag-session'
import { EXPAND_ROW_ATTRIBUTE } from '../../ui/lib/expand/scope'
import { findPdfPage } from '../model/page-versions'
import { BOARD_CLIP_PAYLOAD, boardClipPayloadId } from './board-drop'
import { drawClipPicture } from './clip-pictures'
import type { ClipSourceResolver } from './clip-sources'
import { referenceName } from './references-read'
import type { ReferenceRow } from './references-states'
import type { BoardReferenceList, ReferenceGroup } from './use-board-reference-list'

/** A row's thumbnail, px (CSS); the preview's longer side. */
const THUMB_PX = 48
// Fits the narrowest sidebar (240 px) with its padding.
const PREVIEW_PX = 208
/** Indent per tree level, px. */
const INDENT_PX = 14

export interface BoardReferencesPanelProps {
  boardId: string
  list: BoardReferenceList
  sources: ClipSourceResolver
  /** Redraws when a source PDF is read (thumbnails wait for it). */
  drawVersion: number
  hasClips: boolean
}

export function BoardReferencesPanel(props: BoardReferencesPanelProps) {
  const { list } = props
  const count = list.count
  return (
    <div
      data-board-references=""
      data-references-count={count ?? ''}
      className="flex min-w-0 flex-col pb-1"
    >
      {list.progress && (
        <div
          className="flex shrink-0 items-center gap-2 border-b px-2 py-1.5 text-muted-foreground text-xs"
          role="status"
          data-references-progress=""
        >
          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{list.progress.message}</span>
          {list.progress.total ? (
            <span className="tabular-nums">
              {list.progress.done ?? 0}/{list.progress.total}
            </span>
          ) : null}
        </div>
      )}
      <div className="min-w-0">
        {list.nothingSelected ? (
          <ClipSummary {...props} />
        ) : !list.groups.length ? (
          <p className="panel-empty p-3 text-muted-foreground text-xs">
            Select a clip to see the views its callouts name.
          </p>
        ) : null}
        {list.groups.map((group) => (
          <Group key={group.id} group={group} {...props} />
        ))}
      </div>
    </div>
  )
}

/** Nothing selected: each clip with its count of references not placed. */
function ClipSummary(props: BoardReferencesPanelProps) {
  const { list } = props
  if (!props.hasClips)
    return (
      <p className="panel-empty p-3 text-muted-foreground text-xs">
        Place a clip of a plan, then select it: the views its callouts name are listed here.
      </p>
    )
  return (
    <section className="border-b">
      <h3 className="flex h-7 items-center px-2 font-medium text-muted-foreground text-xs uppercase">
        Clips
      </h3>
      <ul className="pb-1">
        {list.summary.map((entry) => (
          <li key={entry.clipId}>
            <button
              type="button"
              className="flex w-full items-center gap-2 px-2 py-1 text-left hover:bg-accent"
              data-reference-clip-summary={entry.clipId}
              onClick={() => list.selectClip(entry.clipId)}
            >
              <span className="min-w-0 flex-1 truncate text-sm">{entry.name}</span>
              <span className="text-muted-foreground text-xs tabular-nums">
                {entry.notPlaced === null ? (
                  <Loader2 className="size-3 animate-spin" aria-label="Reading" />
                ) : entry.notPlaced ? (
                  `${entry.notPlaced} not placed`
                ) : (
                  'all placed'
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Group(props: BoardReferencesPanelProps & { group: ReferenceGroup }) {
  const { group, list } = props
  return (
    <section className="border-b" data-reference-group={group.id}>
      <div className="flex h-7 items-center gap-1 pr-1 pl-2">
        <h3 className="min-w-0 flex-1 truncate font-medium text-xs uppercase">{group.title}</h3>
        {group.notPlaced !== null && (
          <span className="text-muted-foreground text-xs tabular-nums" title="Not placed">
            {group.notPlaced}
          </span>
        )}
        {group.clipId && (
          <IconButton
            label={`Place all around ${group.title}`}
            tooltip="Place all: Arrange the clip’s references not placed around it"
            size="icon-xs"
            data-reference-place-all=""
            disabledReason={group.notPlaced ? undefined : 'Every reference is placed'}
            onClick={() => list.placeAll(group.clipId!)}
          >
            <LayoutGrid />
          </IconButton>
        )}
      </div>
      {group.rows === null ? (
        <div className="flex items-center gap-2 px-2 pb-2 text-muted-foreground text-xs">
          <Loader2 className="size-3.5 animate-spin" aria-hidden /> Reading its callouts…
        </div>
      ) : !group.rows.length ? (
        <p className="px-2 pb-2 text-muted-foreground text-xs">No callouts inside this clip.</p>
      ) : (
        <ul className="pb-1" role="tree" {...list.expandScope}>
          {group.rows.map((row) => (
            <Row key={row.id} row={row} {...props} />
          ))}
        </ul>
      )}
    </section>
  )
}

function Row(props: BoardReferencesPanelProps & { row: ReferenceRow }) {
  const { row, list } = props
  const { startDrag } = useDragSource()
  const reference = row.reference
  const name = referenceName(reference)
  const state = row.state
  const previewing = list.preview?.id === row.id
  const highlighted = list.highlightedRows.has(row.id)
  const start = (event: ReactPointerEvent<HTMLElement>) => {
    if (state.kind !== 'not-placed' || !reference.target) return
    if ((event.target as Element).closest('button')) return
    startDrag(event, {
      type: BOARD_CLIP_PAYLOAD,
      ids: [
        boardClipPayloadId({
          documentId: reference.target.documentId,
          pageId: reference.target.pageId,
          name,
          referenceRow: row.id,
          boardId: props.boardId,
        }),
      ],
      cards: [<DragCard key={row.id} name={name} />],
    })
  }
  return (
    <li
      role="treeitem"
      aria-level={row.depth}
      aria-expanded={row.expand ? row.expanded : undefined}
      aria-selected={previewing}
      data-reference-row={row.id}
      data-reference-state={state.kind}
      data-reference-name={name}
    >
      <div
        {...(row.expand ? { [EXPAND_ROW_ATTRIBUTE]: row.id } : {})}
        className={cn(
          'group/ref flex items-center gap-1.5 py-1 pr-1 hover:bg-accent',
          state.kind === 'not-placed' && 'cursor-grab active:cursor-grabbing',
          (previewing || highlighted) && 'bg-accent',
        )}
        style={{ paddingLeft: 4 + (row.depth - 1) * INDENT_PX }}
        title={
          state.kind === 'not-placed'
            ? 'Click to preview; drag onto the board or Place'
            : state.kind === 'placed'
              ? 'On the board: click to select it'
              : undefined
        }
        onPointerEnter={() => list.hoverRow(row.id)}
        onPointerLeave={() => list.hoverRow(null)}
        onPointerDown={start}
        onClick={(event) => {
          if ((event.target as Element).closest('button')) return
          list.activate(row.id)
        }}
      >
        {row.expand ? (
          <button
            type="button"
            className="flex size-4 shrink-0 items-center justify-center text-muted-foreground"
            aria-label={row.expanded ? `Collapse ${name}` : `Expand ${name}`}
            data-reference-expand=""
            onClick={() => list.toggle(row.id)}
          >
            {row.expanded ? (
              <ChevronDown className="size-3.5" />
            ) : (
              <ChevronRight className="size-3.5" />
            )}
          </button>
        ) : (
          <span className="size-4 shrink-0" aria-hidden />
        )}
        {reference.target ? (
          <Thumbnail
            source={reference.target}
            sources={props.sources}
            drawVersion={props.drawVersion}
            size={THUMB_PX}
          />
        ) : (
          <AlertTriangle
            className="mx-3.5 size-4 shrink-0 text-amber-600"
            aria-label="Not resolved"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm">{name}</div>
          <div className="truncate text-muted-foreground text-xs">
            {state.kind === 'unresolved' ? (
              state.reason
            ) : (
              <>
                <span
                  className={cn(
                    'mr-1 rounded-sm px-1',
                    state.kind === 'placed'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                      : 'bg-muted',
                  )}
                >
                  {state.kind === 'placed' ? 'On the board' : 'Not placed'}
                </span>
                {reference.near ? 'occurrence' : `from ${reference.callout.reference}`}
              </>
            )}
          </div>
        </div>
        {state.kind === 'placed' ? (
          <MapPin className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        ) : state.kind === 'not-placed' ? (
          <IconButton
            label={`Place ${name}`}
            tooltip="Place beside its clip, with its callout’s connector"
            size="icon-xs"
            className="opacity-70 group-hover/ref:opacity-100"
            data-reference-place=""
            onClick={() => list.place(row.id)}
          >
            <Plus />
          </IconButton>
        ) : null}
      </div>
      {row.loading && (
        <div
          className="flex items-center gap-2 py-1 text-muted-foreground text-xs"
          style={{ paddingLeft: 4 + row.depth * INDENT_PX + 16 }}
        >
          <Loader2 className="size-3 animate-spin" aria-hidden /> Reading its callouts…
        </div>
      )}
      {previewing && reference.target && (
        <div className="px-2 pb-2" data-reference-preview="">
          <Thumbnail
            source={reference.target}
            sources={props.sources}
            drawVersion={props.drawVersion}
            size={PREVIEW_PX}
          />
        </div>
      )}
    </li>
  )
}

/** Pictures drawn so far, by source, document revision and size (a session's worth). */
const thumbnails = new Map<string, HTMLCanvasElement>()
const MAX_THUMBNAILS = 300

/** A picture of `source`'s region, drawn off screen through the clip picture path. */
function Thumbnail({
  source,
  sources,
  drawVersion,
  size,
}: {
  source: BoardClipSource
  sources: ClipSourceResolver
  drawVersion: number
  size: number
}) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const [drawn, setDrawn] = useState(false)
  const bounds = regionBounds(source.region)
  const aspect = bounds.width > 0 && bounds.height > 0 ? bounds.width / bounds.height : 1
  const width = aspect >= 1 ? size : Math.max(16, size * aspect)
  const height = aspect >= 1 ? Math.max(16, size / aspect) : size
  useEffect(() => {
    const resolved = sources.get(source.documentId)
    if (!resolved || typeof resolved === 'string') return
    const page = findPdfPage(resolved.document, source.pageId)
    if (!page) return
    const key = `${source.documentId}|${resolved.document.revisionId}|${source.pageId}|${bounds.x},${bounds.y},${bounds.width},${bounds.height}|${size}`
    let live = true
    const paint = (picture: HTMLCanvasElement) => {
      const canvas = ref.current
      if (!live || !canvas) return
      canvas.width = Math.round(width * 2)
      canvas.height = Math.round(height * 2)
      const context = canvas.getContext('2d')
      if (!context) return
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(picture, 0, 0, canvas.width, canvas.height)
      setDrawn(true)
    }
    const held = thumbnails.get(key)
    if (held) {
      paint(held)
      return
    }
    const level = Math.max(0.05, (size * 2) / Math.max(bounds.width, bounds.height, 1))
    void resolved
      .contentOf(page.id)
      .then((content) =>
        drawClipPicture({
          document: resolved.document,
          page,
          content,
          part: bounds,
          level,
          markups: false,
        }),
      )
      .then((picture) => {
        if (thumbnails.size >= MAX_THUMBNAILS) {
          const first = thumbnails.keys().next().value
          if (first !== undefined) thumbnails.delete(first)
        }
        thumbnails.set(key, picture.canvas)
        paint(picture.canvas)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [source, sources, drawVersion, size])
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-sm border bg-white"
      style={
        size > THUMB_PX
          ? { width: '100%', height: height + 2 }
          : { width: size + 2, height: size + 2 }
      }
    >
      <canvas
        ref={ref}
        aria-hidden
        data-reference-thumbnail={drawn ? 'drawn' : 'pending'}
        style={{ width, height }}
      />
    </div>
  )
}
