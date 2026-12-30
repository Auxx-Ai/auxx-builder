/**
 * The review of Takeoff › Detect rooms and walls: a panel at the right of the pages, so the drawing
 * stays in view. The proposals, their sections and their overlay are `./room-review.ts`; adding
 * them is `./room-takeoff.ts`.
 *
 * - **Tabs** by output when several were asked for: the shown one is the one drawn
 *   (`focusedRoomGroups`); the others show only their selected proposals.
 * - **Rooms** in sections: "Check these" first, each with the reason in words, then the named rooms,
 *   then those without a name. A section's check box takes all of its rows. What is checked is added.
 * - A click on a row shows it on the drawing; a click on a room on the drawing takes it in or out
 *   (`roomClicked`). Shift adds to the selection, for **Merge**; one selected room has **Split**.
 *    ↑ and ↓ step through the rows,
 *   Space checks, F2 (or a double-click) names a room.
 * - **Footer:** the condition the shown output is added to, and the one button that adds everything
 *   checked, of every output, in one undo step.
 */
import { Combine, Pencil, Plus, RefreshCw, Scissors, X } from 'lucide-react'
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import { Input } from '../../ui/components/input'
import { Notice } from '../../ui/components/notice'
import { sectionChecked } from '../../ui/components/section-row'
import { cn } from '../../ui/lib/utils'
import type { PdfDocument } from '../model/document'
import {
  checkedRoomIds,
  conditionsFor,
  openRoomProposals,
  type RoomDecision,
  type RoomOutput,
  type RoomProposal,
  type RoomReviewGroup,
  type RoomTarget,
  type RoomTextFormat,
  renameRoom,
  roomGroups,
  roomSections,
  roomsInWords,
  UNNAMED_ROOM,
  withRoomsChecked,
} from './room-review'
import { drawnPageScale } from './room-takeoff'
import { REVIEW_NEW_CONDITION, ReviewConditionSelect, ReviewSwatch } from './review-strip-parts'

export interface RoomReviewState {
  open: boolean
  /** The PDF read. */
  documentId: string | null
  /** The pages read. */
  pageIds: string[]
  /** The outputs asked for. */
  outputs: RoomOutput[]
  /** The run's progress while it goes, else null. */
  reading: { done: number; total: number } | null
  proposals: RoomProposal[]
  /** What was not read, in words ("Page 3: elevation view"). */
  notes: string[]
  /**
   * The scale of each uncalibrated page read: `drawing`, the drawing's own (the index read it; the
   * pass used it, the page stays uncalibrated), or `none` (no rooms read there).
   */
  scales: RoomPageScale[]
  /** Checked proposals; null: all but the ones to check (the default, RM6). */
  checked: ReadonlySet<string> | null
  /** Selected proposals (the drawing shows them; Merge takes them). */
  selected: string[]
  /** The output drawn on the pages; null: the first group with proposals. */
  focus: RoomOutput | null
  targets: Partial<Record<RoomOutput, RoomTarget>>
  decisions: Readonly<Record<string, RoomDecision>>
  message: string | null
}

/** How an uncalibrated page was measured (`RoomReviewState.scales`). */
export interface RoomPageScale {
  pageId: string
  /** "Page 133". */
  label: string
  kind: 'drawing' | 'none'
  /** The drawing's scale as written ("1/16\" = 1'-0\""), for `drawing`. */
  scale?: string
}

const CLOSED: RoomReviewState = {
  open: false,
  documentId: null,
  pageIds: [],
  outputs: [],
  reading: null,
  proposals: [],
  notes: [],
  scales: [],
  checked: null,
  selected: [],
  focus: null,
  targets: {},
  decisions: {},
  message: null,
}

/** The review's state and its changes. */
export function useRoomReview() {
  const [state, setState] = useState<RoomReviewState>(CLOSED)
  /**
   * Opens the review for a run. `keep` (Detect again): the open review of the same PDF keeps its
   * proposals of the pages and outputs asked until each page arrives again (`withPageProposals`),
   * its decisions, checks, selection and conditions.
   */
  const start = useCallback(
    (
      patch: Pick<RoomReviewState, 'documentId' | 'pageIds' | 'outputs' | 'targets'>,
      keep = false,
    ) =>
      setState((current) => {
        const reading = { done: 0, total: patch.pageIds.length }
        if (!keep || !current.open || current.documentId !== patch.documentId)
          return { ...CLOSED, ...patch, open: true, reading }
        const pages = new Set(patch.pageIds)
        const outputs = new Set(patch.outputs)
        return {
          ...current,
          ...patch,
          targets: { ...patch.targets, ...current.targets },
          proposals: current.proposals.filter(
            (proposal) => pages.has(proposal.pageId) && outputs.has(proposal.output),
          ),
          reading,
          notes: [],
          scales: [],
          message: null,
        }
      }),
    [],
  )
  const close = useCallback(() => setState(CLOSED), [])
  const update = useCallback(
    (patch: Partial<RoomReviewState> | ((current: RoomReviewState) => Partial<RoomReviewState>)) =>
      setState((current) => ({
        ...current,
        ...(typeof patch === 'function' ? patch(current) : patch),
      })),
    [],
  )
  return { state, start, close, update }
}

/** The output drawn: the one chosen, else the first group with proposals. */
export function focusedRoomOutput(
  groups: readonly RoomReviewGroup[],
  focus: RoomOutput | null,
): RoomOutput | null {
  if (focus && groups.some((group) => group.output.id === focus)) return focus
  return groups.find((group) => group.proposals.length)?.output.id ?? null
}

/**
 * The groups as the drawing shows them (see the file comment): the focused output whole, the
 * others with their selected proposals only.
 */
export function focusedRoomGroups(
  groups: readonly RoomReviewGroup[],
  focus: RoomOutput | null,
  selected: readonly string[],
): RoomReviewGroup[] {
  const drawn = focusedRoomOutput(groups, focus)
  const chosen = new Set(selected)
  return groups.map((group) =>
    group.output.id === drawn
      ? group
      : { ...group, proposals: group.proposals.filter((proposal) => chosen.has(proposal.id)) },
  )
}

export interface RoomReviewPanelProps {
  state: RoomReviewState
  document: PdfDocument | null
  /** Lengths and areas in the document's units. */
  format: RoomTextFormat
  onUpdate(patch: Partial<RoomReviewState>): void
  /** Adds `ids` to the takeoff, one undo step: the refusal, or null. */
  onAccept(ids: readonly string[]): Promise<string | null>
  /** Takes proposals off the list. */
  onReject(ids: readonly string[]): void
  /** Merges the selected rooms (RM1): the refusal, or null. */
  onMerge(ids: readonly string[]): string | null
  /** Cuts a room in two at its narrowest place: the refusal, or null. */
  onSplit(id: string): string | null
  /** Fill area on the page in view (a room the pass missed). */
  onPick(): void
  /** Goes to a proposal on its page. */
  onShow(proposal: RoomProposal): void
  /** Runs the pass again with the same choices. */
  onDetectAgain(): void
  /** Calibrate a page (Choose a scale): a page read without a scale. */
  onCalibrate(pageId: string): void
  onClose(): void
}

const totalText = (
  group: RoomReviewGroup,
  format: RoomTextFormat,
  checked: ReadonlySet<string>,
) => {
  const total = group.proposals
    .filter((proposal) => checked.has(proposal.id))
    .reduce((sum, proposal) => sum + proposal.quantity, 0)
  // Door openings are Linears with a Height: their total is their wall area.
  return group.output.kind === 'measure-area' || group.output.id === 'doors-area'
    ? format.area(total)
    : group.output.kind === 'measure-count'
      ? String(total)
      : format.length(total)
}

const isRoom = (proposal: RoomProposal) => proposal.output === 'net' || proposal.output === 'gross'

/** The review panel (see the file comment). */
export function RoomReviewPanel(props: RoomReviewPanelProps) {
  const { state, document, format } = props
  const open = useMemo(
    () => openRoomProposals(state.proposals, state.decisions, document),
    [state.proposals, state.decisions, document],
  )
  const groups = useMemo(
    () => roomGroups(open, document, state.targets, state.outputs),
    [open, document, state.targets, state.outputs],
  )
  const checked = checkedRoomIds(state.checked, open)
  const adding = open.filter((proposal) => checked.has(proposal.id))
  const shown = focusedRoomOutput(groups, state.focus)
  const group = groups.find((item) => item.output.id === shown) ?? null
  const sections = group ? roomSections(group) : []
  const rows = sections.flatMap((section) => section.proposals)
  const selected = new Set(state.selected)
  const mergeable = open.filter((proposal) => selected.has(proposal.id) && isRoom(proposal))
  const single = mergeable.length === 1 ? mergeable[0] : null
  const added = state.proposals.length - open.length
  const [naming, setNaming] = useState<string | null>(null)
  const [adds, setAdds] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const current = state.selected.at(-1) ?? null
  // A room clicked on the drawing brings its row into view.
  useEffect(() => {
    if (current)
      list.current
        ?.querySelector(`[data-pdf-room-proposal="${CSS.escape(current)}"]`)
        ?.scrollIntoView({ block: 'nearest' })
  }, [current])

  const say = (message: string | null) => props.onUpdate({ message })
  const check = (ids: readonly string[], on: boolean) =>
    props.onUpdate({ checked: withRoomsChecked(checked, open, ids, on) })
  const show = (proposal: RoomProposal) => {
    props.onUpdate({ selected: [proposal.id], focus: proposal.output })
    props.onShow(proposal)
  }
  const add = async () => {
    setAdds(true)
    try {
      say(await props.onAccept(adding.map((proposal) => proposal.id)))
    } finally {
      setAdds(false)
    }
  }
  const rename = (proposal: RoomProposal, name: string) => {
    setNaming(null)
    if (name.trim() !== (proposal.subject ?? ''))
      props.onUpdate({ proposals: renameRoom(state.proposals, proposal.id, name, format) })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (naming) return
    const at = rows.findIndex((proposal) => proposal.id === current)
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (step) {
      const next = rows[Math.max(0, Math.min(rows.length - 1, at < 0 ? 0 : at + step))]
      if (next) show(next)
    } else if (event.key === 'F2' && at >= 0 && isRoom(rows[at])) setNaming(rows[at].id)
    else if (event.key === ' ' && at >= 0 && event.target === event.currentTarget)
      check([rows[at].id], !checked.has(rows[at].id))
    else return
    event.preventDefault()
    event.stopPropagation()
  }

  const reading = state.reading
  const status = reading
    ? reading.total > 1
      ? `Reading page ${Math.min(reading.done + 1, reading.total)} of ${reading.total}…`
      : 'Reading the page…'
    : open.length
      ? added
        ? `${roomsInWords(open)} left`
        : `Found ${roomsInWords(open)}`
      : added
        ? 'Everything is added or removed.'
        : 'Nothing found on these pages.'
  const noScale = state.scales.filter((item) => item.kind === 'none')
  // Uncalibrated pages measured at the drawing's own scale: adding sets it on the page.
  const drawnScale = state.scales.filter(
    (item) =>
      item.kind === 'drawing' &&
      !document?.records.calibrations.some((calibration) => calibration.pageId === item.pageId),
  )
  const setsScale =
    !!document &&
    drawnScale.every((item) => drawnPageScale(document, state.proposals, item.pageId, item.scale))
  const first = drawnScale[0]?.scale?.replace(/^SCALE:?\s*/i, '')

  return (
    <div
      role="region"
      aria-label="Rooms and walls"
      data-pdf-room-review=""
      className="absolute top-[calc(var(--editor-action-bar-height,0px)+0.5rem)] right-2 z-[var(--z-control-status)] flex max-h-[calc(100%-var(--editor-action-bar-height,0px)-4.5rem)] w-80 max-w-[calc(100%-1rem)] flex-col overflow-hidden rounded-lg border bg-background text-xs shadow-lg"
    >
      <div className="flex items-center gap-1 py-1 pr-1 pl-2.5">
        <span role="status" data-pdf-room-review-status="" className="min-w-0 flex-1 font-medium">
          {status}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={!!reading}
          title="Detect again with the same choices"
          aria-label="Detect again"
          onClick={props.onDetectAgain}
        >
          <RefreshCw className="size-3.5" />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={props.onClose}>
          <X className="size-4" />
        </Button>
      </div>

      {groups.length > 1 && (
        <div className="flex flex-wrap gap-1 border-t px-2 py-1.5" role="group" aria-label="Show">
          {groups.map((item) => (
            <Button
              key={item.output.id}
              size="xs"
              variant={item.output.id === shown ? 'secondary' : 'ghost'}
              aria-pressed={item.output.id === shown}
              disabled={!item.proposals.length}
              onClick={() => props.onUpdate({ focus: item.output.id, selected: [] })}
            >
              <ReviewSwatch tint={item.tint} />
              {item.output.title}
            </Button>
          ))}
        </div>
      )}

      {noScale.map((item) => (
        <div key={item.pageId} data-pdf-room-review-scale="none">
          <Notice
            action={
              <Button size="xs" variant="link" onClick={() => props.onCalibrate(item.pageId)}>
                Set the scale
              </Button>
            }
          >
            {item.label} has no scale, so its rooms could not be read.
          </Notice>
        </div>
      ))}
      {!!drawnScale.length && (
        <div data-pdf-room-review-scale="drawing">
          <Notice tone="neutral">
            {drawnScale.length === 1
              ? `${drawnScale[0].label} has no scale set. Measured at ${first}, as written on the drawing.`
              : `${drawnScale.length} pages have no scale set. Measured at the scales written on the drawings.`}
            {setsScale ? ' Adding rooms sets it.' : ' Calibrate to see areas after adding.'}
          </Notice>
        </div>
      )}
      {!!state.notes.length && !reading && (
        <Notice tone="neutral">
          {state.notes.slice(0, 2).map((note) => (
            <span key={note} className="block">
              {note}
            </span>
          ))}
          {state.notes.length > 2 && (
            <span className="block" title={state.notes.slice(2).join('\n')}>
              and {state.notes.length - 2} more not read
            </span>
          )}
        </Notice>
      )}
      {state.message && <Notice tone="error">{state.message}</Notice>}

      {!!rows.length && (
        <>
          <div
            ref={list}
            role="listbox"
            aria-multiselectable
            aria-label={group?.output.title}
            tabIndex={0}
            data-pdf-room-group={group?.output.id}
            className="min-h-0 flex-1 overflow-y-auto border-t outline-none focus-visible:ring-1 focus-visible:ring-info focus-visible:ring-inset"
            onKeyDown={onKeyDown}
          >
            {sections.map((section) => {
              const ids = section.proposals.map((proposal) => proposal.id)
              return (
                <div key={section.id} role="group" aria-label={section.title}>
                  <div
                    className={cn(
                      'sticky top-0 z-10 flex items-center gap-2 border-b bg-muted px-2.5 py-1 font-medium',
                      section.id === 'check' && 'text-amber-700 dark:text-amber-400',
                    )}
                  >
                    <Checkbox
                      aria-label={`All of ${section.title}`}
                      checked={sectionChecked(ids, checked)}
                      onCheckedChange={(value) => check(ids, value === true)}
                    />
                    <span className="flex-1">{section.title}</span>
                    <span className="tabular-nums">{ids.length}</span>
                  </div>
                  {section.proposals.map((proposal) => (
                    <RoomRow
                      key={proposal.id}
                      proposal={proposal}
                      checked={checked.has(proposal.id)}
                      selected={selected.has(proposal.id)}
                      reason={section.id === 'check'}
                      naming={naming === proposal.id}
                      onCheck={(on) => check([proposal.id], on)}
                      onSelect={(additive) => {
                        if (!additive) return show(proposal)
                        props.onUpdate({
                          selected: selected.has(proposal.id)
                            ? state.selected.filter((id) => id !== proposal.id)
                            : [...state.selected, proposal.id],
                        })
                      }}
                      onName={() => setNaming(proposal.id)}
                      onNamed={(name) => rename(proposal, name)}
                      onCancelName={() => setNaming(null)}
                      onRemove={() => props.onReject([proposal.id])}
                    />
                  ))}
                </div>
              )
            })}
          </div>

          <div className="flex flex-col gap-1.5 border-t p-2">
            {mergeable.length > 1 ? (
              <Button
                size="sm"
                onClick={() => say(props.onMerge(mergeable.map((proposal) => proposal.id)))}
              >
                <Combine className="size-3.5" />
                Merge {mergeable.length} rooms into one
              </Button>
            ) : single ? (
              <Button
                size="sm"
                title="Cut the room in two at its narrowest place"
                onClick={() => say(props.onSplit(single.id))}
              >
                <Scissors className="size-3.5" />
                <span className="truncate">Split {single.subject ?? 'this room'} in two</span>
              </Button>
            ) : (
              group &&
              group.output.kind === 'measure-area' && (
                <div className="flex items-center gap-1 text-muted-foreground">
                  <span className="flex-1">
                    Click a room on the drawing to add it or leave it out. Shift-click rooms to
                    merge them.
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    title="Fill area on this page: take a room that was not found"
                    onClick={props.onPick}
                  >
                    <Plus className="size-3" />
                    Missing room
                  </Button>
                </div>
              )
            )}
            {group && (
              <div className="flex items-center gap-2">
                <span className="shrink-0 text-muted-foreground">Add to</span>
                <ReviewConditionSelect
                  label={`Condition of ${group.output.title}`}
                  value={group.condition.existing ? group.condition.id : REVIEW_NEW_CONDITION}
                  newName={group.condition.existing ? group.output.label : group.condition.name}
                  options={conditionsFor(document, group.output.kind).map((type) => ({
                    id: type.id,
                    label: type.name,
                  }))}
                  onChange={(value) =>
                    props.onUpdate({
                      targets: {
                        ...state.targets,
                        [group.output.id]:
                          value === REVIEW_NEW_CONDITION
                            ? { newName: group.output.label }
                            : { conditionId: value },
                      },
                    })
                  }
                />
                <span className="ml-auto shrink-0 font-medium tabular-nums">
                  {totalText(group, format, checked)}
                </span>
              </div>
            )}
          </div>
        </>
      )}
      {!!open.length && (
        <div className="px-2 pb-2">
          <Button
            size="sm"
            variant="default"
            className="w-full"
            loading={adds}
            disabled={!adding.length || !!reading || adds}
            data-pdf-room-add=""
            onClick={() => void add()}
          >
            {adding.length ? `Add ${roomsInWords(adding)}` : 'Check what to add'}
          </Button>
        </div>
      )}
      {!open.length && !reading && (
        <div className="flex justify-end gap-1 border-t p-2">
          <Button size="sm" variant="ghost" onClick={props.onPick}>
            <Plus className="size-3.5" />
            Missing room
          </Button>
          <Button size="sm" variant="default" onClick={props.onClose}>
            Done
          </Button>
        </div>
      )}
    </div>
  )
}

function RoomRow({
  proposal,
  checked,
  selected,
  reason,
  naming,
  onCheck,
  onSelect,
  onName,
  onNamed,
  onCancelName,
  onRemove,
}: {
  proposal: RoomProposal
  checked: boolean
  selected: boolean
  /** Its reasons under its name. */
  reason: boolean
  naming: boolean
  onCheck(on: boolean): void
  onSelect(additive: boolean): void
  onName(): void
  onNamed(name: string): void
  onCancelName(): void
  onRemove(): void
}) {
  const room = isRoom(proposal)
  const name = room ? (proposal.subject ?? UNNAMED_ROOM) : proposal.text
  const quantity = room ? proposal.text.slice(proposal.text.lastIndexOf(' · ') + 3) : null
  return (
    <div
      role="option"
      aria-selected={selected}
      data-pdf-room-proposal={proposal.id}
      className={cn(
        'group flex items-start gap-2 px-2.5 py-1 hover:bg-accent/50',
        selected && 'bg-accent hover:bg-accent',
      )}
    >
      <Checkbox
        aria-label={`Add ${proposal.text}`}
        className="mt-px"
        checked={checked}
        onCheckedChange={(value) => onCheck(value === true)}
      />
      {naming ? (
        <Input
          autoFocus
          aria-label="Room name"
          defaultValue={proposal.subject ?? ''}
          className="h-6 flex-1 text-xs"
          onFocus={(event) => event.target.select()}
          onBlur={(event) => onNamed(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Enter') onNamed(event.currentTarget.value)
            else if (event.key === 'Escape') onCancelName()
          }}
        />
      ) : (
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          onClick={(event) => onSelect(event.shiftKey || event.metaKey || event.ctrlKey)}
          onDoubleClick={() => room && onName()}
        >
          <span
            className={cn(
              'block truncate',
              (!checked || (room && !proposal.subject)) && 'text-muted-foreground',
            )}
          >
            {name}
            {proposal.mergedFrom ? ' (merged)' : ''}
          </span>
          {reason && !!proposal.reasons.length && (
            <span className="block text-amber-700 dark:text-amber-400">
              {proposal.reasons.join(' · ')}
            </span>
          )}
        </button>
      )}
      {quantity && <span className="shrink-0 tabular-nums">{quantity}</span>}
      <span className="-my-0.5 flex shrink-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
        {room && (
          <Button size="icon-2xs" variant="ghost" aria-label={`Rename ${name}`} onClick={onName}>
            <Pencil />
          </Button>
        )}
        <Button
          size="icon-2xs"
          variant="ghost"
          aria-label={`Remove ${name}`}
          title="Take it off the list"
          onClick={onRemove}
        >
          <X />
        </Button>
      </span>
    </div>
  )
}
