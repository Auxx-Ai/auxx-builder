import { useRef, type ComponentType } from 'react'
import {
  ArrowLeft,
  ChevronRight,
  Hash,
  Minus,
  PenLine,
  RulerDimensionLine,
  Scan,
  Shapes,
  Spline,
  Tag,
  Type,
  X,
} from 'lucide-react'
import {
  AnchoredCard,
  AnchoredCardFooter,
  AnchoredCardHeader,
} from '../../../ui/components/anchored-card'
import { Button } from '../../../ui/components/button'
import { actionIcon } from '../../../ui/colour-icons/action-icon'
import { IconButton } from '../../../ui/components/icon-button'
import { Kbd } from '../../../ui/components/kbd'
import { VisibilityToggle } from '../../../ui/components/layer-toggles'
import { Notice } from '../../../ui/components/notice'
import { ScrollArea } from '../../../ui/components/scroll-area'
import { Spinner } from '../../../ui/components/spinner'
import { TreeRow } from '../../../ui/components/tree-row'
import type { SimilarRefine } from '../../drawing/similar'
import type { SimilarGroup } from '../../drawing/similar-types'
import { CardGrip, cardKeyDown, INSPECT_CARD_MAX_HEIGHT } from '../inspect/inspect-card'
import { INSPECT_CARD_WIDTH } from '../inspect/inspect-overlay-model'
import { groupTakes, hideSimilarIsClick } from './hide-similar-model'
import type { HideSimilarSession } from './use-hide-similar'

const NOTHING_HERE = 'Nothing here to hide'
const READING = 'Reading this page…'
const linkClass = 'h-auto shrink-0 p-0 text-xs underline'

const KIND_ICON: Record<SimilarGroup['kind'], ComponentType<{ className?: string }>> = {
  dimension: RulerDimensionLine,
  grid: Hash,
  tag: Tag,
  symbol: Shapes,
  text: Type,
  hatch: PenLine,
  line: Minus,
  structure: Spline,
  unknown: Scan,
}

function KindIcon({ kind }: { kind: SimilarGroup['kind'] }) {
  const Icon = KIND_ICON[kind]
  return <Icon aria-hidden className="size-3.5 shrink-0" />
}

export interface HideSimilarCardProps {
  session: HideSimilarSession
  onClose(): void
  /** `HH` or `HI` on what the card shows, by the app's own commands. */
  onCommand(command: 'hide-element' | 'isolate-element'): void
  /** A row's eye. */
  onHideRow(group: SimilarGroup): void
}

/** The card of a gesture, on Inspect's parts: a click's group, or a window's list of groups. */
export function HideSimilarCard(props: HideSimilarCardProps) {
  const { session } = props
  const { gesture, answer, block, reading, current, open, left } = session
  const root = useRef<HTMLDivElement>(null)
  if (!gesture) return null
  const click = hideSimilarIsClick(gesture)
  const groups = answer?.groups ?? []
  const listed = !click && !open
  const detail = open ?? (click ? current : null)
  // A page still being read has found nothing yet, which is not the same as nothing being there.
  const title =
    detail?.label ??
    (groups.length ? `${groups.length} groups` : reading ? 'Hide similar' : NOTHING_HERE)
  const where = session.refine.onlyInWindow ? 'In this window' : 'On this page'
  const place = current
    ? listed
      ? where
      : `${where} · ${groupTakes(current)}`
    : reading
      ? READING
      : where
  const reason = reading ? READING : (block ?? (current ? null : NOTHING_HERE))
  return (
    <AnchoredCard
      ref={root}
      role="dialog"
      aria-label="Hide similar"
      tabIndex={-1}
      data-hide-similar-card=""
      style={{ maxHeight: INSPECT_CARD_MAX_HEIGHT, width: INSPECT_CARD_WIDTH }}
      className="pointer-events-auto max-w-full"
      onKeyDown={(event) => cardKeyDown(event, root.current, props.onClose)}
      onClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onPointerLeave={() => session.previewRow(null)}
    >
      <AnchoredCardHeader className="h-7.5 gap-0.5 pr-1 pl-1">
        <CardGrip label="Move Hide similar card" />
        {open && (
          <IconButton
            size="icon-2xs"
            label="Back to the groups"
            onClick={() => session.openRow(null)}
          >
            <ArrowLeft />
          </IconButton>
        )}
        {detail && <KindIcon kind={detail.kind} />}
        <strong className="min-w-0 flex-1 truncate px-1 text-[13px] font-semibold">{title}</strong>
        <IconButton size="icon-2xs" label="Close Hide similar" onClick={props.onClose}>
          <X />
        </IconButton>
      </AnchoredCardHeader>
      <div className="flex shrink-0 items-center px-2.5 pb-1.5 text-[11px] text-muted-foreground tabular-nums">
        <span className="min-w-0 flex-1 truncate">{place}</span>
      </div>
      <ScrollArea
        className="flex min-h-0 flex-1 flex-col"
        viewportClassName="min-h-0 flex-1"
        scrollbarClassName="w-1 mr-0.5 my-1"
        noFade
      >
        <div className="border-t [&>[data-slot=notice]]:border-t-0">
          {reading && (
            <Notice
              tone="neutral"
              action={<Spinner aria-label="Reading the page" className="size-3 shrink-0" />}
            >
              {READING}
            </Notice>
          )}
          {block && <Notice>{block}</Notice>}
          {!!left && (
            <Notice
              tone="neutral"
              action={
                <Button
                  variant="link"
                  size="xs"
                  className={linkClass}
                  onClick={() => session.takeBack()}
                >
                  Take back
                </Button>
              }
            >
              {left} left out by hand. Shift-click one to take it back.
            </Notice>
          )}
        </div>
        {!block && !reading && !!answer && <Chips {...props} />}
        {listed && !!groups.length && (
          <div className="px-1 pb-1">
            {groups.map((group) => (
              <TreeRow
                key={group.id}
                compact
                icon={<KindIcon kind={group.kind} />}
                title={group.label}
                trailing={
                  <span className="flex items-center gap-0.5">
                    <VisibilityToggle
                      state="shown"
                      name={group.label}
                      onToggle={() => props.onHideRow(group)}
                    />
                    <ChevronRight aria-hidden className="size-3 text-muted-foreground" />
                  </span>
                }
                onRowClick={() => session.openRow(group)}
                onPreviewChange={(active) => session.previewRow(active ? group : null)}
              />
            ))}
          </div>
        )}
      </ScrollArea>
      <AnchoredCardFooter>
        <FooterButton {...props} label="Hide" chord="HH" command="hide-element" reason={reason} />
        <FooterButton
          {...props}
          label="Isolate"
          chord="HI"
          command="isolate-element"
          reason={reason}
        />
      </AnchoredCardFooter>
    </AnchoredCard>
  )
}

function FooterButton(
  props: HideSimilarCardProps & {
    label: string
    chord: string
    command: 'hide-element' | 'isolate-element'
    reason: string | null
  },
) {
  const { session } = props
  return (
    <IconButton
      variant="ghost"
      size="xs"
      label={props.label}
      disabledReason={props.reason ?? undefined}
      wrap
      onPointerEnter={() => session.previewRow(session.current)}
      onPointerLeave={() => session.previewRow(null)}
      onFocus={() => session.previewRow(session.current)}
      onBlur={() => session.previewRow(null)}
      onClick={() => props.onCommand(props.command)}
    >
      {/* The command's colour icon: its id is the command's. */}
      {actionIcon(props.command, 14)}
      {props.label}
      <Kbd variant="inline" size="sm">
        {props.chord}
      </Kbd>
    </IconButton>
  )
}

/** The chips of HS2: widen or narrow what matches. Each says why when it cannot apply. */
function Chips({ session }: HideSimilarCardProps) {
  const { gesture, answer, refine } = session
  if (!gesture || !answer) return null
  const { chips } = answer
  const click = hideSimilarIsClick(gesture)
  const rows: readonly {
    chip: keyof SimilarRefine
    label: string
    tooltip: string
    reason?: string
  }[] = [
    { chip: 'anyColor', label: 'Any color', tooltip: 'Match this kind in every color' },
    { chip: 'anyWidth', label: 'Any width', tooltip: 'Match this kind in every line width' },
    {
      chip: 'sameShape',
      label: 'Same shape',
      tooltip: 'Match only the same shape',
      ...(chips.sameShape ? {} : { reason: 'Text has no shape to match' }),
    },
    {
      chip: 'sameText',
      label: 'Same text',
      tooltip: 'Match only the same words',
      ...(chips.sameText ? {} : { reason: 'This item has no text' }),
    },
    ...(chips.sameLayer
      ? [{ chip: 'sameLayer' as const, label: 'PDF layer', tooltip: 'Match only this PDF layer' }]
      : []),
    {
      chip: 'onlyInWindow',
      label: 'Only in window',
      tooltip: 'Match only what lies in the window',
      ...(click ? { reason: 'Draw a window to limit a match to it' } : {}),
    },
  ]
  return (
    <div role="group" aria-label="Match" className="flex flex-wrap gap-0.5 p-1">
      {rows.map(({ chip, label, tooltip, reason }) => (
        <IconButton
          key={chip}
          size="xs"
          variant={refine[chip] ? 'secondary' : 'ghost'}
          aria-pressed={!!refine[chip]}
          label={label}
          tooltip={tooltip}
          disabledReason={reason}
          wrap
          onClick={() => session.setChip(chip, !refine[chip])}
        >
          {label}
        </IconButton>
      ))}
    </div>
  )
}
