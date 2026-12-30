/**
 * The badges of a selected area's holes on the sheet: each hole's value of the first holes field,
 * where the shared pass stands it. A click opens a pick of the field's choices and Inherited, and
 * each pick is one undo step on that hole. A badge another blocks is a tick at the hole's middle
 * (size alone never does), which shows the full badge while the pointer is on the hole's outline
 * (EB4). A seam notch has no outline of its own to hover, so its tick does not peek; it is written
 * from the Inspector.
 */
import { useEffect, useMemo, useReducer } from 'react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import type { PdfFormScene } from '../forms/form-layer'
import { holeFieldMenu, HOLE_MENU_INHERITED } from '../inspector/hole-field-menu'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import type { PdfMeasurementMarkup } from '../model/markup'
import { PdfEdgeBadge, PdfEdgeBadgeTicks } from './edge-badge'
import type { EdgeBadgeTick } from './edge-badge-inputs'
import type { ArrangedEdgeBadge } from './edge-badge-layout'
import {
  EDGE_BADGE_PEEK_LINGER_MS,
  edgeBadgePeekLingers,
  NO_EDGE_BADGE_PEEK,
  stepEdgeBadgePeek,
} from './edge-badge-peek'
import { usePressTravelled } from './edge-badge-peeks'
import { type HoleBadge, holeBadgeKey, type HoleBadges } from './hole-badges'

export function PdfHoleBadgesOverlay(props: {
  markup: PdfMeasurementMarkup
  document: PdfDocument
  scene: PdfFormScene
  run: PdfRunCommand
  /** A click opens a pick (the Select tool, not locked). */
  editable: boolean
  holes: HoleBadges
  /** The hole whose pick is open. */
  open: number | null
  setOpen(loop: number | null): void
  /** Where the shared pass stands each badge. */
  arranged: ReadonlyMap<string, ArrangedEdgeBadge>
  ticks: readonly EdgeBadgeTick[]
  /** The loop whose edge is under the pointer. Never an input to the pass. */
  hoveredLoop: number | null
  moving: boolean
  onMessage(message: string | null): void
}) {
  const { holes, arranged, ticks, editable, open, setOpen, hoveredLoop, moving } = props
  const canOpen = editable && !holes.field.readOnly
  const [peek, send] = useReducer(stepEdgeBadgePeek, NO_EDGE_BADGE_PEEK)

  const hoveredKey = hoveredLoop === null ? null : holeBadgeKey(hoveredLoop)
  const tickHovered =
    hoveredKey && ticks.some((tick) => tick.edge === hoveredKey) ? hoveredKey : null
  useEffect(() => send({ type: 'hover', edge: tickHovered }), [tickHovered])
  const lingers = edgeBadgePeekLingers(peek)
  useEffect(() => {
    if (!lingers) return
    const timer = setTimeout(() => send({ type: 'expire' }), EDGE_BADGE_PEEK_LINGER_MS)
    return () => clearTimeout(timer)
  }, [lingers, peek.edge])
  useEffect(() => send({ type: 'hide' }), [props.markup.id])
  const travelled = usePressTravelled()
  const held = moving || travelled
  const isFull = (badge: HoleBadge) => arranged.get(holeBadgeKey(badge.loop))?.state === 'full'
  const peeking = held
    ? []
    : holes.badges.filter((badge) => holeBadgeKey(badge.loop) === peek.edge && !isFull(badge))
  // A peek taken off the sheet sends no leave, so nothing holds it from here.
  const gone = held || (peek.onPeek && !peeking.length)
  useEffect(() => {
    if (gone) send({ type: 'hide' })
  }, [gone])

  const badgeOf = (badge: HoleBadge, attributes: Record<`data-${string}`, string>) => {
    const place = arranged.get(holeBadgeKey(badge.loop))
    if (!place) return null
    return (
      <PdfEdgeBadge
        key={badge.loop}
        text={badge.text}
        at={place.at}
        label={`${holes.field.name} of this hole`}
        muted={badge.tone !== 'saved'}
        marked={badge.loop === open}
        onOpen={canOpen ? () => setOpen(badge.loop) : undefined}
        onPointerEnter={() => send({ type: 'enter' })}
        onPointerLeave={() => send({ type: 'leave' })}
        attributes={{
          'data-hole-badge': String(badge.loop),
          'data-hole-badge-tone': badge.tone,
          ...attributes,
        }}
      />
    )
  }
  const openBadge = open === null ? undefined : holes.badges.find((badge) => badge.loop === open)
  const openAt = openBadge && arranged.get(holeBadgeKey(openBadge.loop))?.at
  return (
    <>
      <div
        className="pointer-events-none absolute inset-0 z-[4] overflow-hidden"
        data-hole-badges={props.markup.id}
      >
        {ticks.length > 0 && (
          <svg className="absolute inset-0 h-full w-full text-primary" aria-hidden>
            <PdfEdgeBadgeTicks ticks={ticks} />
          </svg>
        )}
        {holes.badges.map((badge) => (isFull(badge) ? badgeOf(badge, {}) : null))}
      </div>
      {peeking.length > 0 && (
        <div className="pointer-events-none absolute inset-0 z-[6] overflow-hidden">
          {peeking.map((badge) => badgeOf(badge, { 'data-edge-badge-peek': peek.edge ?? '' }))}
        </div>
      )}
      {canOpen && openBadge && openAt && (
        <HoleBadgePick
          document={props.document}
          markup={props.markup}
          loop={openBadge.loop}
          at={openAt}
          canvas={props.scene.canvas}
          run={props.run}
          onClose={() => setOpen(null)}
          onMessage={props.onMessage}
        />
      )}
    </>
  )
}

/** The open pick, at the badge; a tags field stays open so several can be ticked. */
function HoleBadgePick(props: {
  document: PdfDocument
  markup: PdfMeasurementMarkup
  loop: number
  at: { x: number; y: number }
  canvas: HTMLCanvasElement | null
  run: PdfRunCommand
  onClose(): void
  onMessage(message: string | null): void
}) {
  const { document, markup, loop, at, canvas, run, onClose, onMessage } = props
  const menu = useMemo(() => holeFieldMenu(document, markup, [loop]), [document, markup, loop])
  if (!menu) return null
  const write = (id: string) => onMessage(run(menu.choose(id)))
  return (
    <DropdownMenu open modal={false} onOpenChange={(open) => !open && onClose()}>
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute z-[4] size-0"
          style={{ left: at.x, top: at.y + 9 }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="center"
        data-hole-badge-pick={String(loop)}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          canvas?.focus({ preventScroll: true })
        }}
      >
        <DropdownMenuLabel>{menu.fieldName}</DropdownMenuLabel>
        {menu.rows.map((row) => {
          const inherited = row.id === HOLE_MENU_INHERITED
          const on = menu.tags && !inherited ? menu.checked.includes(row.id) : menu.value === row.id
          return (
            <DropdownMenuCheckboxItem
              key={row.id}
              checked={on}
              data-hole-badge-choice={row.label}
              onSelect={(event) => {
                if (menu.tags && !inherited) event.preventDefault()
                write(row.id)
              }}
            >
              {row.label}
            </DropdownMenuCheckboxItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
