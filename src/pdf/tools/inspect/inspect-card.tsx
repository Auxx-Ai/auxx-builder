/**
 * The PDF app's Inspect card, composed from the inspection card kit
 * (`src/ui/components/inspect-card.tsx`). What is Inspect's own stays here: the scale and view
 * popover, the takeoff form, the comparison and the tag choice.
 */
import { useRef, useState, type ComponentProps, type ReactNode, type RefObject } from 'react'
import { INSPECT_UNREAD_NOTICE } from '../../drawing-index/inspect-related'
import type { ColourIconId } from '../../../ui/colour-icons/action-icon'
import { EyeDashed, EyeOff, GitCompare, Pencil, Plus, Scan } from 'lucide-react'
import { AnchoredCardFooter } from '../../../ui/components/anchored-card'
import { Button } from '../../../ui/components/button'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '../../../ui/components/dropdown-menu'
import { IconButton } from '../../../ui/components/icon-button'
import { Input } from '../../../ui/components/input'
import {
  InspectCard as InspectCardFrame,
  InspectCardBody,
  InspectCardFooter,
  InspectCardHeader,
  InspectChips,
  InspectCopyButton,
  InspectFactRow,
  InspectFacts,
  InspectFactValue,
  InspectItemRow,
  InspectItems,
  InspectNoticeAction,
  InspectNotices,
  InspectPlaceLine,
  InspectPopoverHeader,
  InspectRail,
  InspectUpdatingBar,
  inspectChipLabel,
  inspectCountLabel,
  type InspectCardAction,
} from '../../../ui/components/inspect-card'
import { Notice } from '../../../ui/components/notice'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../ui/components/select'
import { DisabledReasonIcon } from '../../../ui/disabled-reason-icon'
import { FieldPanel, FieldPanelRow } from '../../../ui/field-panel'
import { TypeIcon } from '../../../ui/icons/type-icons'
import type {
  InspectEvidence,
  InspectItem,
  InspectKind,
  InspectResult,
} from '../../drawing-index/inspect-types'
import { compareInspectItems, inspectionReport } from '../../drawing-index/inspect'
import type { QuickConditionFormHandle } from '../../takeoff/quick-condition-form'
import {
  inspectAlerts,
  inspectBuilding,
  inspectFacts,
  inspectItemKey,
  type InspectFact,
  type InspectFactEntry,
} from './inspect-facts'
import { INSPECT_CARD_WIDTH } from './inspect-overlay-model'

/** The kit's keys, limit and grip, under the names the PDF's other cards use. */
export {
  cardKeyDown,
  INSPECT_CARD_MAX_HEIGHT,
  InspectCardGrip as CardGrip,
} from '../../../ui/components/inspect-card'

export type InspectAction = 'dimension' | 'takeoff' | 'note' | 'issue' | 'correct'
export interface InspectCardProps {
  result: InspectResult
  pinned?: boolean
  loading?: boolean
  error?: string | null
  history?: readonly { id: string; label: string }[]
  currentHistoryId?: string
  compare?: readonly InspectItem[]
  viewOptions?: readonly { id: string; label: string }[]
  selectedViewId?: string
  scale?: number | null
  formatLength?(mm: number): string
  formatArea?(mm2: number): string
  onAnalyze?(): void
  /** Runs the shapes pass on the sheets `result.unreadPages` names. */
  onReadLevels?(): void
  onCalibrate?(): void
  onClose(): void
  onPin(): void
  onCopy(text: string): void
  onEvidence(evidence: InspectEvidence | null): void
  onOpen(evidence: InspectEvidence): void
  onExclude(id: string): void
  onCompare(id: string): void
  onHistory?(id: string): void
  onRefine(mode: 'outline' | 'tag' | 'cycle', itemId?: string): void
  onView?(id: string): void
  onScale?(realMmPerPaperMm: number | null): void
  onChooseTag?(itemId: string, tagId: string): void
  /** True when the action is done, for the button's tick; a dialog it opens says nothing. */
  onAction(action: InspectAction, item: InspectItem): void | boolean | Promise<void | boolean>
  actionState?(action: InspectAction, item: InspectItem): { disabled?: boolean; reason?: string }
  /**
   * Takeoff on the card. `existing`: a condition of this mark at this size, so the button counts
   * here at once; otherwise it opens `form` on the card.
   */
  takeoff?: {
    existing(item: InspectItem): { name: string; label: string } | null
    form(
      item: InspectItem,
      close: () => void,
      handle: RefObject<QuickConditionFormHandle | null>,
    ): ReactNode
    /** What follows a Create & count on this item: the rest of its mark. */
    next?: { text: string; label?: string; run?(): void } | null
  }
  /** Opens Hide similar on the item; with `hideSimilarReason` the menu says why it cannot. */
  onHideSimilar?(item: InspectItem): void
  hideSimilarReason?: string | null
}

/** The card's commands with their colour icon ids. */
const MAIN_ACTIONS: readonly { id: InspectAction; label: string; icon: ColourIconId }[] = [
  { id: 'dimension', label: 'Dimension', icon: 'dimension' },
  { id: 'takeoff', label: 'Takeoff', icon: 'takeoff' },
  { id: 'note', label: 'Note', icon: 'note' },
]
const MORE_ACTIONS: readonly { id: InspectAction; label: string; icon: ColourIconId }[] = [
  { id: 'issue', label: 'Add issue', icon: 'check-rfi' },
  { id: 'correct', label: 'Correct reading', icon: 'edit-text' },
]
const SOURCE = {
  drawn: 'Drawn',
  schedule: 'Schedule',
  callout: 'Callout',
  model: 'Model',
  takeoff: 'Takeoff',
  context: 'Context',
}
const KIND_ICON: Partial<Record<InspectKind, ComponentProps<typeof TypeIcon>['id']>> = {
  column: 'column',
  wall: 'wall',
  slab: 'floor',
  opening: 'cut-opening',
  beam: 'beam',
  tag: 'tag',
}
const ALL = 'all'
const READ_ROW = '[&_[data-slot=field-row-content]]:ps-0'

/** The place line of the card: where this is, shortest first. */
function placeLine(result: InspectResult) {
  const { sheet, view, level, grid, scale } = result.place
  return [
    sheet ?? 'PDF page',
    level ?? view,
    grid && !grid.startsWith('View grid') ? `Grid ${grid}` : grid,
    scale,
  ]
    .filter(Boolean)
    .join(' · ')
}

function KindIcon({ kind }: { kind: InspectKind }) {
  const id = KIND_ICON[kind]
  return id ? (
    <TypeIcon id={id} className="size-3.5 shrink-0" />
  ) : (
    <Scan aria-hidden className="size-3.5 shrink-0" />
  )
}

/** An evidence card. All writes and navigation go through the app's canonical commands. */
export function InspectCard(props: InspectCardProps) {
  const { result } = props
  const [openId, setOpenId] = useState<string | null>(null)
  const [kind, setKind] = useState(ALL)
  const many = result.items.length > 1
  const item = many
    ? (result.items.find((candidate) => candidate.id === openId) ?? null)
    : (result.items[0] ?? null)
  const pairs = props.compare ?? []
  const comparing = pairs.length === 2
  // A value's row fills the form while it is open, instead of opening its source.
  const formHandle = useRef<QuickConditionFormHandle>(null)
  const [creatingId, setCreatingId] = useState<string | null>(null)
  const creating = !comparing && item && creatingId === item.id
  return (
    <InspectCardFrame
      label="Inspect results"
      data-pdf-inspect-card=""
      width={INSPECT_CARD_WIDTH}
      steadyKey={comparing ? 'comparison' : (item?.id ?? 'list')}
      onClose={props.onClose}
      onPointerLeave={() => props.onEvidence(null)}
    >
      <CardHeader
        {...props}
        item={comparing ? null : item}
        many={many}
        onBack={() => setOpenId(null)}
        comparing={comparing}
      />
      {!comparing && <PlaceLine {...props} />}
      <InspectUpdatingBar on={!!props.loading} />
      <InspectCardBody>
        <InspectNotices>
          <Status {...props} comparing={comparing} />
          {!comparing && item && <ItemAlerts item={item} />}
        </InspectNotices>
        {comparing ? (
          <Comparison pairs={pairs} />
        ) : item ? (
          <ItemBody {...props} item={item} creating={!!creating} formHandle={formHandle} />
        ) : (
          <ItemList {...props} kind={kind} onKind={setKind} onOpenItem={setOpenId} />
        )}
      </InspectCardBody>
      {!comparing && !creating && !!props.takeoff?.next && (
        <Notice
          tone="info"
          action={
            props.takeoff.next.label && (
              <InspectNoticeAction
                label={props.takeoff.next.label}
                onClick={() => props.takeoff?.next?.run?.()}
              />
            )
          }
        >
          {props.takeoff.next.text}
        </Notice>
      )}
      {creating
        ? props.takeoff?.form(item, () => setCreatingId(null), formHandle)
        : !comparing &&
          item && <CardFooter {...props} item={item} onCreate={() => setCreatingId(item.id)} />}
    </InspectCardFrame>
  )
}

function CardHeader(
  props: InspectCardProps & {
    item: InspectItem | null
    many: boolean
    comparing: boolean
    onBack(): void
  },
) {
  const { result, item, many, comparing } = props
  const pairs = props.compare ?? []
  const count = result.items.length
  const title = comparing
    ? 'Compare'
    : (item?.label ?? (count ? `${count} items` : 'Nothing read here'))
  const candidateTags = item?.candidateTags ?? []
  return (
    <InspectCardHeader
      title={title}
      icon={item && <KindIcon kind={item.kind} />}
      titleMenuLabel={item ? `${item.label}, change item` : undefined}
      titleMenu={
        item && (
          <>
            <DropdownMenuLabel>Not the right item?</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => props.onRefine('cycle')}>
              Next overlapping item
            </DropdownMenuItem>
            {candidateTags.length && props.onChooseTag ? (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>Choose tag</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  {candidateTags.map((tag) => (
                    <DropdownMenuItem
                      key={tag.id}
                      onFocus={() => props.onEvidence(tag.evidence)}
                      onSelect={() => props.onChooseTag?.(item.id, tag.id)}
                    >
                      {tag.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : (
              <DropdownMenuItem disabled>
                Choose tag
                <DisabledReasonIcon
                  className="ml-auto"
                  reason="No nearby indexed tags. Analyze this sheet or inspect a larger window."
                />
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => props.onRefine('outline')}>
              Pick outline
            </DropdownMenuItem>
          </>
        )
      }
      backLabel={comparing ? 'Leave the comparison' : 'Back to the list'}
      onBack={
        comparing
          ? () => pairs.forEach((pair) => props.onCompare(pair.id))
          : item && many
            ? props.onBack
            : undefined
      }
      history={
        props.history?.length && props.onHistory
          ? { entries: props.history, currentId: props.currentHistoryId, onSelect: props.onHistory }
          : undefined
      }
      copy={{
        label: 'Copy inspection report',
        text: () => inspectionReport(result),
        onCopy: props.onCopy,
      }}
      pin={{
        pinned: !!props.pinned,
        onToggle: props.onPin,
        label: props.pinned ? 'Unpin inspection' : 'Pin inspection',
      }}
      onClose={props.onClose}
      closeLabel="Close inspection"
    />
  )
}

/** The place, which opens how it is read: the view and the scale for this inspection. */
function PlaceLine(props: InspectCardProps) {
  const { result } = props
  const scaleInput = useRef<HTMLInputElement>(null)
  const effectiveScale = props.scale ?? result.scale?.ratio
  const [scaleText, setScaleText] = useState('')
  const [scaleError, setScaleError] = useState('')
  const views = props.viewOptions ?? []
  const place = placeLine(result)
  const apply = () => {
    const value = Number(scaleText)
    if (!Number.isFinite(value) || value <= 0) {
      setScaleError('Enter a positive scale ratio.')
      return
    }
    setScaleError('')
    props.onScale?.(value)
  }
  return (
    <InspectPlaceLine
      label={`${place}, how this is read`}
      menuLabel="How this is read"
      // Radix would focus Close, the first control, and show its tooltip.
      onMenuOpenAutoFocus={(event) => {
        event.preventDefault()
        scaleInput.current?.focus()
      }}
      menu={
        <>
          <InspectPopoverHeader title="How this is read" />
          <form
            onSubmit={(event) => {
              event.preventDefault()
              apply()
            }}
          >
            {scaleError && <Notice tone="error">{scaleError}</Notice>}
            <FieldPanel
              appearance="plain"
              density="compact"
              orientation="horizontal"
              defaultLabelWidth={64}
              className="border-t py-1 pr-1.5"
            >
              {!!views.length && props.onView && (
                <FieldPanelRow title="View" className={READ_ROW}>
                  <Select
                    value={props.selectedViewId || ALL}
                    onValueChange={(view) => props.onView?.(view === ALL ? '' : view)}
                  >
                    <SelectTrigger
                      size="xs"
                      aria-label="Inspection view"
                      className="w-full min-w-0 rounded-md"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper">
                      <SelectItem value={ALL}>Automatic</SelectItem>
                      {views.map((view) => (
                        <SelectItem key={view.id} value={view.id}>
                          {view.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FieldPanelRow>
              )}
              {props.onScale && (
                <FieldPanelRow title="Scale 1:" className={READ_ROW}>
                  <Input
                    ref={scaleInput}
                    aria-label="Inspection scale ratio"
                    size="sm"
                    className="h-6 min-w-0 rounded-md"
                    type="number"
                    min="0.000001"
                    step="any"
                    value={scaleText}
                    placeholder={effectiveScale ? String(effectiveScale) : 'ratio'}
                    onChange={(event) => setScaleText(event.target.value)}
                  />
                </FieldPanelRow>
              )}
            </FieldPanel>
            {props.onScale && (
              <AnchoredCardFooter className="justify-end">
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setScaleText('')
                    setScaleError('')
                    props.onScale?.(null)
                  }}
                >
                  Automatic
                </Button>
                <Button type="submit" size="xs">
                  Apply
                </Button>
              </AnchoredCardFooter>
            )}
          </form>
        </>
      }
    >
      {place}
    </InspectPlaceLine>
  )
}

/** The read as a whole: progress, what is missing with the way to get it, and a limit reached. */
function Status(props: InspectCardProps & { comparing: boolean }) {
  const { result } = props
  const scaleMissing = !(props.scale ?? result.scale?.ratio)
  const pairs = props.compare ?? []
  const notices = result.notices.map((text) => {
    if (text.startsWith('This sheet is not indexed'))
      return {
        text: 'This sheet is not indexed.',
        action: props.onAnalyze && { label: 'Analyze this sheet', run: props.onAnalyze },
      }
    if (text.startsWith(INSPECT_UNREAD_NOTICE))
      return {
        text,
        action: props.onReadLevels && { label: 'Read them', run: props.onReadLevels },
      }
    if (text.startsWith('Scale missing'))
      return {
        text: 'No scale here. Sizes are paper measurements.',
        action: props.onCalibrate && { label: 'Calibrate page', run: props.onCalibrate },
      }
    return { text, action: undefined }
  })
  const calibrate =
    scaleMissing && !notices.some((notice) => notice.action?.run === props.onCalibrate)
  return (
    <>
      {props.error && <Notice tone="error">{props.error} The previous reading is shown.</Notice>}
      {notices.map((notice) => (
        <Notice
          key={notice.text}
          tone="neutral"
          action={
            notice.action && (
              <InspectNoticeAction label={notice.action.label} onClick={notice.action.run} />
            )
          }
        >
          {notice.text}
        </Notice>
      ))}
      {calibrate && props.onCalibrate && (
        <Notice
          tone="neutral"
          action={<InspectNoticeAction label="Calibrate page" onClick={props.onCalibrate} />}
        >
          No scale here.
        </Notice>
      )}
      {result.truncated && (
        <Notice>Results limited. Draw a smaller window to inspect the rest.</Notice>
      )}
      {pairs.length === 1 && !props.comparing && (
        <Notice
          tone="info"
          action={
            <InspectNoticeAction label="Remove" onClick={() => props.onCompare(pairs[0].id)} />
          }
        >
          Comparing {pairs[0].label}. Choose a second item.
        </Notice>
      )}
    </>
  )
}

function ItemAlerts({ item }: { item: InspectItem }) {
  const { attention, quiet } = inspectAlerts(item)
  return (
    <>
      {attention.map((text) => (
        <Notice key={text}>{text}</Notice>
      ))}
      {quiet.map((text) => (
        <Notice key={text} tone="neutral">
          {text}
        </Notice>
      ))}
    </>
  )
}

function ItemBody(
  props: InspectCardProps & {
    item: InspectItem
    creating: boolean
    formHandle: RefObject<QuickConditionFormHandle | null>
  },
) {
  const { item } = props
  const facts = inspectFacts(item)
  // While a condition is made the facts it reads stay; the levels make way for the form.
  const building = props.creating ? null : inspectBuilding(item)
  return (
    <>
      {!!facts.length && (
        <InspectFacts>
          {facts.map((fact, index) => (
            <InspectFactRow
              key={fact.id}
              label={fact.label}
              tone={fact.conflict ? 'warning' : undefined}
            >
              {fact.entries.map((entry) => (
                <FactValue
                  key={entry.id}
                  {...props}
                  fact={fact}
                  entry={entry}
                  first={index === 0}
                />
              ))}
            </InspectFactRow>
          ))}
        </InspectFacts>
      )}
      {building && (
        <InspectRail
          title="Up the building"
          stateId="inspect-building"
          warned={building.warned}
          warnedLabel="Some levels disagree"
          summary={building.summary}
          rows={building.rows.map((row) => ({
            id: row.id,
            lead: row.lead,
            value: row.value,
            detail: row.detail,
            note: row.note,
            end: row.end,
            current: row.current,
            onOpen: row.evidence && (() => row.evidence && props.onOpen(row.evidence)),
            // The card's pointer leave clears the evidence; a row only shows its own.
            onPreview: (active) => active && props.onEvidence(row.evidence ?? null),
          }))}
        />
      )}
    </>
  )
}

/** A value, its source, and its evidence: hover shows it on the sheet, a click opens it. */
function FactValue(
  props: InspectCardProps & {
    item: InspectItem
    fact: InspectFact
    entry: InspectFactEntry
    first: boolean
    creating: boolean
    formHandle: RefObject<QuickConditionFormHandle | null>
  },
) {
  const { item, fact, entry, first } = props
  const sources = entry.sources.map((source) => SOURCE[source])
  const sourceText =
    sources.length > 1
      ? `${sources.join(' · ')} agree`
      : sources[0] === fact.label
        ? ''
        : sources[0]
  const shown: InspectEvidence = {
    ...entry.evidence,
    label: `${entry.evidence.label} · ${entry.certainty}`,
  }
  const correction = item.correction?.field === 'thicknessMm' && entry.id === 'thickness'
  const correctState = props.actionState?.('correct', item)
  return (
    <InspectFactValue
      value={entry.text}
      source={sourceText}
      emphasis={first || fact.conflict}
      inferred={entry.certainty === 'inferred'}
      label={`${fact.label}: ${entry.text}, open source ${entry.evidence.label}`}
      data={{ 'data-inspect-source': entry.evidence.label }}
      onPreview={(active) => active && props.onEvidence(shown)}
      onOpen={() => {
        if (!(props.creating && props.formHandle.current?.fill(entry.text)))
          props.onOpen(entry.evidence)
      }}
      actions={
        <>
          <InspectCopyButton
            label={`Copy ${fact.label}`}
            text={() =>
              entry.rows
                .map(
                  (row) => `${row.label}: ${row.value} (${row.certainty}; ${row.evidence.label})`,
                )
                .join('\n')
            }
            onCopy={props.onCopy}
          />
          {correction && (
            <IconButton
              size="icon-2xs"
              label={`Correct ${fact.label}`}
              disabledReason={correctState?.disabled ? correctState.reason : undefined}
              wrap
              onClick={() => props.onAction('correct', item)}
            >
              <Pencil />
            </IconButton>
          )}
        </>
      }
    />
  )
}

function ItemList(
  props: InspectCardProps & {
    kind: string
    onKind(kind: string): void
    onOpenItem(id: string): void
  },
) {
  const { result, kind } = props
  const pairs = props.compare ?? []
  const options = [
    { value: ALL, label: `All ${result.items.length}` },
    ...result.summary.map((group) => ({
      value: group.kind as string,
      label: inspectChipLabel(
        inspectCountLabel(group.count, group.kind),
        group.lengthMm !== undefined &&
          (props.formatLength?.(group.lengthMm) ?? `${group.lengthMm / 1000} m`),
        group.areaMm2 !== undefined &&
          `${props.formatArea?.(group.areaMm2) ?? `${group.areaMm2 / 1e6} m²`} gross`,
      ),
    })),
  ]
  const shown = result.items.filter((item) => kind === ALL || item.kind === kind)
  return (
    <>
      {result.summary.length > 1 && (
        <InspectChips
          label="Filter by kind"
          options={options}
          value={options.some((option) => option.value === kind) ? kind : ALL}
          onValueChange={props.onKind}
        />
      )}
      <InspectItems>
        {shown.map((item) => (
          <InspectItemRow
            key={item.id}
            icon={<KindIcon kind={item.kind} />}
            title={item.label}
            warnings={inspectAlerts(item).attention.length}
            meta={inspectItemKey(item)}
            selection={{
              label: `Compare ${item.label}`,
              selected: pairs.some((pair) => pair.id === item.id),
              selecting: !!pairs.length,
              onToggle: () => props.onCompare(item.id),
            }}
            onOpen={() => props.onOpenItem(item.id)}
            onPreview={(active) => props.onEvidence(active ? item.evidence : null)}
          />
        ))}
      </InspectItems>
    </>
  )
}

function Comparison({ pairs }: { pairs: readonly InspectItem[] }) {
  const rows = compareInspectItems(pairs[0], pairs[1])
  return (
    <section aria-label="Inspection comparison" className="text-xs">
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b text-left text-[11px] text-muted-foreground">
            <th className="px-2.5 py-1 font-medium">Property</th>
            <th className="px-2 py-1 font-medium">{pairs[0].label}</th>
            <th className="px-2 py-1 font-medium">{pairs[1].label}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const conflict = row.different && row.left != null && row.right != null
            return (
              <tr key={`${row.label}:${index}`} className="border-b last:border-b-0">
                <td className="px-2.5 py-1 text-[11px] text-muted-foreground">{row.label}</td>
                {[row.left, row.right].map((value, side) => (
                  <td
                    key={side}
                    className={
                      conflict
                        ? 'bg-(--severity-warning-bg) px-2 py-1 font-semibold text-(--severity-warning-fg)'
                        : 'px-2 py-1 tabular-nums'
                    }
                  >
                    {value ?? <span className="text-muted-foreground">Unavailable</span>}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}

function CardFooter(props: InspectCardProps & { item: InspectItem; onCreate(): void }) {
  const { item } = props
  const pairs = props.compare ?? []
  const comparing = pairs.some((pair) => pair.id === item.id)
  const existing = props.takeoff?.existing(item) ?? null
  const actions = MAIN_ACTIONS.map((action): InspectCardAction => {
    const state = props.actionState?.(action.id, item)
    const takeoffButton = action.id === 'takeoff' && !!existing
    return {
      id: action.id,
      colourIcon: action.icon,
      label: takeoffButton ? existing.label : action.label,
      tooltip: takeoffButton ? `Adds to ${existing.name}` : action.label,
      disabledReason: state?.disabled ? (state.reason ?? '') : undefined,
      onClick: () =>
        action.id === 'takeoff' && !existing && props.takeoff
          ? props.onCreate()
          : props.onAction(action.id, item),
    }
  })
  const more: InspectCardAction[] = [
    ...MORE_ACTIONS.map((action): InspectCardAction => {
      const state = props.actionState?.(action.id, item)
      return {
        id: action.id,
        colourIcon: action.icon,
        label: action.label,
        disabled: !!state?.disabled,
        disabledReason: state?.reason,
        onClick: () => props.onAction(action.id, item),
      }
    }),
    ...(existing
      ? [{ id: 'new-condition', icon: <Plus />, label: 'New condition', onClick: props.onCreate }]
      : []),
    {
      id: 'compare',
      icon: <GitCompare />,
      label: comparing ? 'Remove from comparison' : 'Compare',
      separated: true,
      onClick: () => props.onCompare(item.id),
    },
    {
      id: 'exclude',
      icon: <EyeOff />,
      label: 'Leave out of this window',
      onClick: () => props.onExclude(item.id),
    },
    ...(props.onHideSimilar
      ? [
          {
            id: 'hide-similar',
            icon: <EyeDashed />,
            label: 'Hide similar',
            disabledReason: props.hideSimilarReason ?? undefined,
            onClick: () => props.onHideSimilar?.(item),
          },
        ]
      : []),
  ]
  return <InspectCardFooter actions={actions} more={more} />
}
