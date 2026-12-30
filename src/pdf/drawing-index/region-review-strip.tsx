/**
 * Takeoff › Detect slab regions (`DI-13` design): the review of the regions pass's proposals on
 * this page or the selected pages, for the PDF app to mount over its pages.
 *
 * - **Overlay** (`regionOverlayItems`): each proposal's region tinted by its thickness (a colour per
 *   group), open ones dashed, rejected ones left out, and the X'd openings; drawn with the drawing
 *   index's overlay. Nothing enters the document until accepted (R1).
 * - **Strip** (`RegionReviewStrip`): the proposals grouped by thickness; each group maps to a
 *   condition (the one found for its depth, or a new one by name; remapping applies to the group).
 *   Per proposal: a check (high confidence pre-checked), Accept, Adjust (accept and select its Area
 *   to drag its vertices), Next candidate (mats), Reject; Accept checked and Accept all high. Each
 *   accept is one undo step of the PDF (`../drawing-index/region-takeoff.ts`); a rejection is an
 *   exclusion finding of the set.
 * - **State** (`useRegionReview`): open, pages, the checked and selected proposals, each one's
 *   candidate, the groups' conditions, and Pick region's mode and pending face.
 * - **Stage 1 of region detection**: the match lines drawn in their own colour, "Continues on
 *   S2.B7B" on a proposal bounded by one (R2), and Pick region (R6, R7): a click in a face, Close
 *   gaps up to N m and Draw edge for a face that leaks, then Accept (`./region-pick.ts`).
 */
import { conditionSizes } from '../model/measurement-type'
import { ChevronRight, MousePointerClick, Pencil, Slash, Spline, X } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import { cn } from '../../ui/lib/utils'
import type { PdfDocument } from '../model/document'
import { Input } from '../../ui/components/input'
import type { Point2 } from '../../geometry/vec2'
import type { IndexedPageMatchLine, IndexedPageOpening } from './index-view'
import type { OverlayItem } from './panel-model'
import { pointsBox } from './point-box'
import {
  fromStepText,
  groupKey,
  proposalKey,
  proposalsOfKeys,
  REGION_TINTS,
  type RegionProposal,
  type ThicknessGroup,
  thicknessGroups,
} from './region-review'
import { PICK_DEFAULT_GAP_M, pickChoice, type RegionPickState } from './region-pick'
import { EDGE_CLASS_LABELS, EDGE_CLASS_TINTS, EDGE_GAP_TINT } from './edges-overlay'
import { planRegionTakeoff, type RegionTakeoffPlan } from './region-takeoff'
import {
  REVIEW_NEW_CONDITION,
  ReviewConditionSelect,
  ReviewRowActions,
  ReviewStripFrame,
  ReviewSwatch,
} from './review-strip-parts'

const OPENING_TINT = '#868e96'
/** Match lines and a picked face's drawn edges: apart from every group tint. */
export const MATCH_LINE_TINT = '#7048e8'
const PICK_TINT = '#495057'

export interface RegionReviewState {
  open: boolean
  /** The pages reviewed. */
  pageIds: string[]
  /**
   * Checked proposals by `proposalKey` (page and entry, R9: twin floors share entry ids); null: the
   * high ones (the default).
   */
  checked: ReadonlySet<string> | null
  /** The selected proposal's `proposalKey`. */
  selectedId: string | null
  /** Each proposal's candidate (mats: Next candidate) by `proposalKey`, default 0. */
  candidateOf: Readonly<Record<string, number>>
  /** A group's condition chosen by the user, by group key. */
  mapping: Readonly<Record<string, string>>
  message: string | null
  /** Pick region (R6): a click on the page fills the face there. */
  picking: boolean
  /** Draw edge (R7): clicks on the page draw an edge for the pending pick, two per edge. */
  drawingEdge: boolean
  edgeStart: { pageId: string; at: Point2 } | null
  /** The face picked and not yet accepted. */
  pick: RegionPickState | null
  /**
   * The Edges overlay: the page's lines drawn by class; Alt-click or right-click › Not an edge on a
   * line ignores it.
   */
  showEdges: boolean
}

const CLOSED: RegionReviewState = {
  open: false,
  pageIds: [],
  checked: null,
  selectedId: null,
  candidateOf: {},
  mapping: {},
  message: null,
  picking: false,
  drawingEdge: false,
  edgeStart: null,
  pick: null,
  showEdges: false,
}

/** The review's state and its changes. */
export function useRegionReview() {
  const [state, setState] = useState<RegionReviewState>(CLOSED)
  const start = useCallback((pageIds: string[]) => setState({ ...CLOSED, open: true, pageIds }), [])
  const close = useCallback(() => setState(CLOSED), [])
  const update = useCallback(
    (patch: Partial<RegionReviewState>) => setState((current) => ({ ...current, ...patch })),
    [],
  )
  return { state, start, close, update }
}

/** The proposals checked: the user's choice, else the high ones not yet decided. */
export const checkedIds = (
  state: RegionReviewState,
  proposals: readonly RegionProposal[],
): Set<string> =>
  state.checked
    ? new Set(state.checked)
    : new Set(
        proposals.filter((p) => p.level === 'high' && !p.rejected && !p.markupId).map(proposalKey),
      )

/** The overlay items of the review, by page (see the file comment). */
export function regionOverlayItems(
  proposals: readonly RegionProposal[],
  openings: readonly IndexedPageOpening[],
  state: RegionReviewState,
  groups: readonly ThicknessGroup[],
  matchLines: readonly IndexedPageMatchLine[] = [],
): Map<string, OverlayItem[]> {
  const out = new Map<string, OverlayItem[]>()
  const add = (pageId: string, item: OverlayItem) => {
    const list = out.get(pageId)
    if (list) list.push(item)
    else out.set(pageId, [item])
  }
  const tintOf = new Map(groups.map((group) => [group.key, group.tint]))
  for (const proposal of proposals) {
    if (proposal.rejected || proposal.markupId) continue
    const candidate =
      proposal.region.candidates[state.candidateOf[proposalKey(proposal)] ?? 0] ??
      proposal.region.candidates[0]
    if (!candidate) continue
    const box = pointsBox(candidate.outline)
    add(proposal.pageId, {
      id: proposalKey(proposal),
      kind: 'region',
      tab: 'issues',
      label: proposal.text,
      boxMm: box,
      atMm: null,
      rejected: candidate.status === 'open',
      outlineMm: candidate.outline,
      tint:
        tintOf.get(groupKey(proposal.role, proposal.thicknessMm, proposal.text)) ?? REGION_TINTS[0],
    })
  }
  const pages = new Set(state.pageIds)
  for (const opening of openings) {
    if (!pages.has(opening.pageId)) continue
    add(opening.pageId, {
      id: opening.id,
      kind: 'opening',
      tab: 'issues',
      label: opening.kind,
      boxMm: pointsBox(opening.outline),
      atMm: null,
      rejected: opening.kind !== 'void',
      outlineMm: opening.outline,
      tint: OPENING_TINT,
    })
  }
  // Match lines: where the plan continues on another sheet (R2).
  matchLines.forEach((line, i) => {
    if (!pages.has(line.pageId)) return
    add(line.pageId, {
      id: `match:${line.pageId}:${i}`,
      kind: 'match-line',
      tab: 'issues',
      label: line.sheet ? `Continues on ${line.sheet}` : 'Match line',
      boxMm: null,
      atMm: null,
      rejected: line.confidence < 0.8,
      pathMm: [line.a, line.b],
      tint: MATCH_LINE_TINT,
    })
  })
  // The pending pick: its face, where it leaks, the edges drawn and an edge being drawn.
  const pick = state.pick
  if (pick) {
    const choice = pickChoice(pick, selectedProposal(proposals, state))
    const group = choice?.startsWith('group:')
      ? groups.find((item) => `group:${item.key}` === choice)
      : null
    if (pick.outline.length > 2)
      add(pick.pageId, {
        id: 'pick',
        kind: 'region',
        tab: 'issues',
        label: 'Picked region',
        boxMm: pointsBox(pick.outline),
        atMm: null,
        rejected: pick.status === 'open',
        outlineMm: pick.outline,
        tint: group?.tint ?? PICK_TINT,
      })
    pick.leaks.forEach((at, i) =>
      add(pick.pageId, {
        id: `pick-leak:${i}`,
        kind: 'leak',
        tab: 'issues',
        label: 'Leaks here',
        boxMm: null,
        atMm: at,
        rejected: false,
      }),
    )
    pick.edges.forEach((edge, i) =>
      add(pick.pageId, {
        id: `pick-edge:${i}`,
        kind: 'pick-edge',
        tab: 'issues',
        label: '',
        boxMm: null,
        atMm: null,
        rejected: false,
        pathMm: [edge.a, edge.b],
        tint: MATCH_LINE_TINT,
      }),
    )
  }
  if (state.edgeStart)
    add(state.edgeStart.pageId, {
      id: 'pick-edge-start',
      kind: 'leak',
      tab: 'issues',
      label: '',
      boxMm: null,
      atMm: state.edgeStart.at,
      rejected: false,
    })
  return out
}

/** The proposal selected in the review, or null. */
export const selectedProposal = <P extends Pick<RegionProposal, 'pageId' | 'entryId'>>(
  proposals: readonly P[],
  state: Pick<RegionReviewState, 'selectedId'>,
): P | null => proposals.find((p) => proposalKey(p) === state.selectedId) ?? null

/**
 * The takeoff of the proposals `ids` (`proposalKey`s) as the review has them (candidates,
 * conditions).
 */
export function reviewTakeoff(
  document: PdfDocument,
  proposals: readonly RegionProposal[],
  ids: readonly string[],
  state: RegionReviewState,
  openings: readonly IndexedPageOpening[],
  author: string,
): RegionTakeoffPlan {
  // The tints the overlay shows, so a new condition keeps its group's colour.
  const tintOf = new Map(
    thicknessGroups(
      proposals.filter((proposal) => !proposal.rejected),
      document,
      state.mapping,
    ).map((group) => [group.key, group.tint]),
  )
  return planRegionTakeoff(
    document,
    proposalsOfKeys(proposals, ids).map((proposal) => {
      const key = groupKey(proposal.role, proposal.thicknessMm, proposal.text)
      const conditionId = state.mapping[key]
      const candidate = state.candidateOf[proposalKey(proposal)]
      const tint = tintOf.get(key)
      return {
        proposal,
        ...(candidate !== undefined ? { candidate } : {}),
        ...(conditionId ? { conditionId } : {}),
        ...(tint ? { tint } : {}),
      }
    }),
    openings,
    { author, now: new Date().toISOString() },
  )
}

export interface RegionReviewStripProps {
  state: RegionReviewState
  document: PdfDocument | null
  proposals: readonly RegionProposal[]
  /** "Reading 2 of 5 pages…" while the regions pass runs, else null. */
  reading: string | null
  /** Pages of the review whose regions are not read (and no run is going). */
  unread: number
  /** The callouts on the pages that close no region (R5: also in the Issues tab). */
  withoutRegion: number
  onUpdate(patch: Partial<RegionReviewState>): void
  onDetect(): void
  /**
   * Accepts `ids` (`proposalKey`s); `adjust`: then selects the Area to edit. The refusal, or null.
   */
  onAccept(ids: readonly string[], adjust?: boolean): Promise<string | null>
  /** Rejects `ids` (`proposalKey`s); the refusal, or null. */
  onReject(ids: readonly string[]): Promise<string | null>
  /** Goes to a proposal on its page. */
  onShow(proposal: RegionProposal): void
  /** Fills the pending pick's face again with its gaps closed up to `gapsM` (m). */
  onCloseGaps(gapsM: number): void
  /** Accepts the pending pick; the refusal, or null. */
  onAcceptPick(): Promise<string | null>
  onClose(): void
}

const LEVEL_TEXT = { high: 'High', medium: 'Medium', low: 'Low' } as const

/** The sheets a proposal's candidate continues on (R2), or null. */
const continuesOn = (proposal: RegionProposal, at: number): string | null => {
  const sheets = (proposal.region.candidates[at]?.continues ?? []).flatMap((item) =>
    item.sheet ? [item.sheet] : [],
  )
  return proposal.region.candidates[at]?.continues?.length
    ? sheets.join(', ') || 'another sheet'
    : null
}

/** The review strip (see the file comment). */
export function RegionReviewStrip(props: RegionReviewStripProps) {
  const { state, proposals } = props
  const groups = useMemo(
    () =>
      thicknessGroups(
        proposals.filter((proposal) => !proposal.rejected),
        props.document,
        state.mapping,
      ),
    [proposals, props.document, state.mapping],
  )
  const checked = checkedIds(state, proposals)
  const open = proposals.filter((proposal) => !proposal.rejected && !proposal.markupId)
  const high = open.filter((proposal) => proposal.level === 'high')
  const areaConditions = (props.document?.records.measurementTypes ?? []).filter(
    (type) => type.kind === 'measure-area',
  )
  const say = (message: string | null) => props.onUpdate({ message })
  const [gapText, setGapText] = useState(String(PICK_DEFAULT_GAP_M))
  const pick = state.pick
  const choice = pick ? pickChoice(pick, selectedProposal(proposals, state)) : null
  const togglePicking = () =>
    props.onUpdate({
      picking: !state.picking,
      drawingEdge: false,
      edgeStart: null,
      ...(state.picking ? { pick: null } : {}),
    })
  const closeGaps = () => {
    const gapsM = Number.parseFloat(gapText.replace(',', '.'))
    if (!(gapsM > 0)) return say('Gaps are closed up to a length in meters, more than 0.')
    props.onCloseGaps(gapsM)
  }
  const acceptPick = async () => say(await props.onAcceptPick())
  const accept = async (ids: readonly string[], adjust = false) => {
    if (!ids.length) return
    const refusal = await props.onAccept(ids, adjust)
    say(refusal)
    if (!refusal) {
      const next = new Set(checked)
      for (const id of ids) next.delete(id)
      props.onUpdate({ checked: next })
    }
  }
  const reject = async (ids: readonly string[]) => {
    if (!ids.length) return
    say(await props.onReject(ids))
  }
  const toggle = (id: string, on: boolean) => {
    const next = new Set(checked)
    if (on) next.add(id)
    else next.delete(id)
    props.onUpdate({ checked: next })
  }
  return (
    <ReviewStripFrame label="Slab regions" data-pdf-region-review="">
      <div className="flex flex-wrap items-center gap-2 px-2 py-1">
        <span className="font-medium">Slab regions</span>
        <span role="status" data-pdf-region-review-status="">
          {props.reading ??
            (props.unread
              ? `${props.unread} page${props.unread === 1 ? '' : 's'} not read`
              : `${open.length} proposed${props.withoutRegion ? `, ${props.withoutRegion} callout${props.withoutRegion === 1 ? '' : 's'} without a region (Issues)` : ''}`)}
        </span>
        {!props.reading && props.unread > 0 && (
          <Button size="sm" onClick={props.onDetect}>
            Detect
          </Button>
        )}
        {state.message && (
          <span role="alert" className="text-destructive">
            {state.message}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1">
          <Button
            size="sm"
            variant={state.showEdges ? 'secondary' : 'ghost'}
            aria-pressed={state.showEdges}
            title="Show each line by its class (Alt-click a line: Not an edge)"
            data-pdf-region-edges-toggle=""
            onClick={() => props.onUpdate({ showEdges: !state.showEdges })}
          >
            <Spline className="size-3.5" />
            Edges
          </Button>
          <Button
            size="sm"
            variant={state.picking ? 'secondary' : 'ghost'}
            aria-pressed={state.picking}
            title="Click inside a face on the page to take it off"
            onClick={togglePicking}
          >
            <MousePointerClick className="size-3.5" />
            Pick region
          </Button>
          <Button
            size="sm"
            disabled={!high.length}
            onClick={() => void accept(high.map(proposalKey))}
          >
            Accept all high
          </Button>
          <Button
            size="sm"
            variant="default"
            disabled={!checked.size}
            onClick={() => void accept([...checked])}
          >
            Accept checked
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={props.onClose}>
            <X className="size-4" />
          </Button>
        </span>
      </div>
      {state.showEdges && <EdgesLegend />}
      {state.picking && (
        <div
          className="flex flex-wrap items-center gap-2 border-t px-2 py-1"
          data-pdf-region-pick=""
        >
          {!pick ? (
            <span className="text-muted-foreground">
              {state.drawingEdge
                ? 'Click the two ends of the edge.'
                : 'Click inside a face on the page.'}
            </span>
          ) : (
            <>
              <span className="font-medium">Picked region</span>
              <span className="text-muted-foreground" data-pdf-region-pick-status="">
                {pick.status === 'open'
                  ? 'Open: it leaks where marked'
                  : pick.from
                    ? `From “${pick.from.text}”`
                    : 'Closed'}
                {pick.continues.some((item) => item.sheet)
                  ? `, continues on ${pick.continues.flatMap((item) => (item.sheet ? [item.sheet] : [])).join(', ')}`
                  : ''}
              </span>
              <Select
                value={choice ?? ''}
                onValueChange={(value) => props.onUpdate({ pick: { ...pick, choice: value } })}
              >
                <SelectTrigger
                  size="sm"
                  aria-label="Thickness of the picked region"
                  className="w-52"
                >
                  <SelectValue placeholder="Thickness or condition…" />
                </SelectTrigger>
                <SelectContent>
                  {groups.map((group) => (
                    <SelectItem key={group.key} value={`group:${group.key}`}>
                      {group.label}: {group.condition.name}
                    </SelectItem>
                  ))}
                  {areaConditions.map((type) => (
                    <SelectItem key={type.id} value={type.id}>
                      {type.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="flex items-center gap-1">
                <Button size="sm" variant="ghost" onClick={closeGaps}>
                  Close gaps up to
                </Button>
                <Input
                  aria-label="Close gaps up to, meters"
                  className="h-7 w-14"
                  value={gapText}
                  onChange={(event) => setGapText(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') closeGaps()
                  }}
                />
                <span className="text-muted-foreground">m</span>
              </span>
              <Button
                size="sm"
                variant={state.drawingEdge ? 'secondary' : 'ghost'}
                aria-pressed={state.drawingEdge}
                title="Draw the missing edge: click its two ends"
                onClick={() => props.onUpdate({ drawingEdge: !state.drawingEdge, edgeStart: null })}
              >
                <Slash className="size-3.5" />
                Draw edge
              </Button>
              <span className="ml-auto flex items-center gap-1">
                <Button
                  size="sm"
                  disabled={pick.status !== 'closed' || !choice}
                  onClick={() => void acceptPick()}
                >
                  Accept
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    props.onUpdate({ pick: null, drawingEdge: false, edgeStart: null })
                  }
                >
                  Discard
                </Button>
              </span>
            </>
          )}
        </div>
      )}
      <div className="overflow-y-auto border-t px-2 py-1" data-pdf-region-groups="">
        {groups.map((group) => (
          <div key={group.key} className="py-0.5" data-pdf-region-group={group.key}>
            <div className="flex items-center gap-2">
              <ReviewSwatch tint={group.tint} />
              <span className="font-medium">{group.label}</span>
              <ReviewConditionSelect
                label={`Condition of ${group.label}`}
                value={group.condition.existing ? group.condition.id : REVIEW_NEW_CONDITION}
                newName={group.condition.existing ? null : group.condition.name}
                options={areaConditions.map((type) => ({
                  id: type.id,
                  label: `${type.name}${
                    typeof conditionSizes(type, props.document?.records).depthMm === 'number'
                      ? ` (${Math.round(conditionSizes(type, props.document?.records).depthMm!)} mm)`
                      : ''
                  }`,
                }))}
                onChange={(value) =>
                  props.onUpdate({
                    mapping: Object.fromEntries(
                      Object.entries({ ...state.mapping, [group.key]: value }).filter(
                        ([, id]) => id !== REVIEW_NEW_CONDITION,
                      ),
                    ),
                  })
                }
              />
            </div>
            {group.proposals.map((proposal) => {
              const key = proposalKey(proposal)
              const candidates = proposal.region.candidates.length
              const at = state.candidateOf[key] ?? 0
              const done = !!proposal.markupId
              return (
                <div
                  key={key}
                  data-pdf-region-proposal={proposal.entryId}
                  aria-selected={state.selectedId === key}
                  className={cn(
                    'flex items-center gap-2 rounded-sm py-0.5 pl-4',
                    state.selectedId === key && 'bg-accent',
                  )}
                >
                  <Checkbox
                    aria-label={`Check ${proposal.text}`}
                    checked={checked.has(key)}
                    disabled={done}
                    onCheckedChange={(value) => toggle(key, value === true)}
                  />
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-left hover:underline"
                    onClick={() => {
                      props.onUpdate({ selectedId: key })
                      props.onShow(proposal)
                    }}
                  >
                    {proposal.text}
                  </button>
                  <span className="text-muted-foreground">
                    {done
                      ? 'Accepted'
                      : `${LEVEL_TEXT[proposal.level]}${proposal.region.candidates[at]?.status === 'open' ? ', open' : ''}`}
                  </span>
                  {continuesOn(proposal, at) && (
                    <span
                      className="rounded-sm px-1 text-[11px]"
                      style={{ background: `${MATCH_LINE_TINT}22`, color: MATCH_LINE_TINT }}
                      data-pdf-region-continues=""
                    >
                      Continues on {continuesOn(proposal, at)}
                    </span>
                  )}
                  {proposal.region.fromStep && (
                    <span
                      className="rounded-sm bg-muted px-1 text-[11px] text-muted-foreground"
                      data-pdf-region-from-step=""
                      title={fromStepText(proposal.region.fromStep)}
                    >
                      From step
                    </span>
                  )}
                  {!done && (
                    <>
                      {candidates > 1 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Next candidate of ${proposal.text}`}
                          onClick={() =>
                            props.onUpdate({
                              candidateOf: {
                                ...state.candidateOf,
                                [key]: (at + 1) % candidates,
                              },
                            })
                          }
                        >
                          <ChevronRight className="size-3.5" />
                          {at + 1}/{candidates}
                        </Button>
                      )}
                      <ReviewRowActions
                        text={proposal.text}
                        onAccept={() => void accept([key])}
                        onReject={() => void reject([key])}
                      >
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Adjust ${proposal.text}`}
                          title="Accept and select its Area to drag its vertices"
                          onClick={() => void accept([key], true)}
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                      </ReviewRowActions>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        ))}
        {!groups.length && !props.reading && (
          <div className="py-1 text-muted-foreground">No slab callouts with a region here.</div>
        )}
      </div>
    </ReviewStripFrame>
  )
}

/** The Edges overlay's colors in words (S10). */
export function EdgesLegend() {
  const swatch = (color: string, label: string, pattern?: 'dashed' | 'dotted') => (
    <span key={label} className="flex items-center gap-1">
      <span
        aria-hidden
        className="inline-block h-0 w-3"
        style={{ borderTop: `2px ${pattern ?? 'solid'} ${color}` }}
      />
      {label}
    </span>
  )
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-t px-2 py-1 text-muted-foreground"
      data-pdf-region-edges-legend=""
    >
      {EDGE_CLASS_LABELS.map(([name, label]) => swatch(EDGE_CLASS_TINTS[name], label))}
      {swatch(EDGE_GAP_TINT, 'Chord', 'dashed')}
      {swatch(EDGE_GAP_TINT, 'Extension', 'dotted')}
      <span>Alt-click a line: Not an edge</span>
    </div>
  )
}
