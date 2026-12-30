/**
 * What the Agent panel draws (in-app agent plan, "The Agent panel"), as plain components over
 * props: the header, the setup screen (IA25), the conversation list (IA20), the conversation
 * (bubbles, tool cards, "Needs your OK" and pause cards; IA12, IA14) and the composer (chips, mode,
 * model picker, "@", 📷, 📎, send; IA8, IA10). `agent-panel-content.tsx` connects them to the
 * store and the host. The look follows the `auxxai` chat widget (pill bubbles, the agent's ✦ on
 * the left, the person's messages on the right, typing dots, an autosizing composer), drawn with
 * this app's components and tokens.
 */
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  AtSign,
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Copy,
  Download,
  Ellipsis,
  Loader2,
  LocateFixed,
  MessageSquare,
  Paperclip,
  Pause,
  Plus,
  RotateCcw,
  Settings,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import {
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Button } from '../../ui/components/button'
import { ChatBubble, ChatComposer } from '../../ui/components/chat'
import { AnimatedCollapsibleContent } from '../../ui/components/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import type { FloatingGripProps } from '../../ui/floating/use-floating-surface'
import { IconButton } from '../../ui/components/icon-button'
import { ICON_PANEL_HEADER_CLASS, PANEL_HEADER_TITLE_CLASS } from '../../ui/components/panel-header'
import { RowEndSwap } from '../../ui/components/row-end-swap'
import { RowSelectionBar } from '../../ui/components/row-selection-bar'
import { ScrollArea } from '../../ui/components/scroll-area'
import { toast } from '../../ui/components/sonner'
import { SimpleTooltip } from '../../ui/components/tooltip'
import { TreeRow } from '../../ui/components/tree-row'
import { useConfirm } from '../../ui/hooks/use-confirm'
import { cn } from '../../ui/lib/utils'
import { RowMenu } from '../../ui/row-menu'
import { useRowSelection } from '../../ui/row-selection'
import { EMPTY_ROW_SELECTION } from '../../ui/row-selection-model'
import type {
  AgentAvailability,
  AgentChecklistRef,
  AgentContextChip,
  AgentConversationState,
  AgentConversationSummary,
  AgentGuideEntryRef,
  AgentGuideRef,
  AgentMessage,
  AgentMode,
  AgentModelGroup,
  AgentPart,
} from './types'
import type { AgentGuideTarget } from './guide-open'
import {
  type AgentGuidesFollowed,
  agentGuidesFollowed,
  checklistStatusWords,
  guideBlockLine,
  guideChipLabel,
  guidesFollowedLine,
} from './guide-reads'
import { disciplineWords, toolLabel } from './tool-summary'
import { agentToolDetailsText } from './transcript'

/** "~$0.42": costs are approximate (IA14). */
export function formatAgentCost(dollars: number): string {
  return `~$${dollars < 10 ? dollars.toFixed(2) : Math.round(dollars).toString()}`
}

const QUALITY: Readonly<Record<string, string>> = {
  recommended: 'Recommended',
  works: 'Works',
  untested: 'Untested',
}

// ── Header ───────────────────────────────────────────────────────────────────────────────────

export function AgentHeader({
  title,
  placement,
  cost,
  month,
  onBack,
  onNew,
  creating = false,
  onPopOut,
  onDock,
  onClose,
  menu,
  headerRef,
  grip,
}: {
  title: string
  placement: 'docked' | 'floating'
  /** The open conversation's running cost; null: none shown. */
  cost: number | null
  month?: { spent: number; cap: number | null }
  onBack?: () => void
  /** New conversation; absent: not offered (the setup and off states). */
  onNew?: () => void
  creating?: boolean
  onPopOut: () => void
  onDock: () => void
  onClose: () => void
  /** The ⋯ menu left of Close; absent: no menu (the list, setup and off states). */
  menu?: AgentHeaderMenu
  headerRef?: Ref<HTMLElement>
  /** The floating window is dragged by its header. */
  grip?: FloatingGripProps
}) {
  const floating = placement === 'floating'
  const monthText = month
    ? `This month ${formatAgentCost(month.spent)}${month.cap !== null ? ` of $${month.cap}` : ''}`
    : null
  return (
    <header
      ref={headerRef}
      data-agent-header=""
      // `panel-header`: the global `h2` margin is cleared for panel headers (`styles.css`).
      data-slot="panel-header"
      className={cn(ICON_PANEL_HEADER_CLASS, floating && 'agent-panel-drag-handle floating-grip')}
      {...grip}
    >
      {onBack ? (
        <IconButton size="icon-xs" label="All conversations" onClick={onBack}>
          <ArrowLeft />
        </IconButton>
      ) : (
        <Sparkles aria-hidden className="mx-1 size-3.5 shrink-0 text-info" />
      )}
      <h2 className={cn(PANEL_HEADER_TITLE_CLASS, 'flex-1')}>{title}</h2>
      {cost !== null && (
        <SimpleTooltip
          content={`Approximate cost of this conversation${monthText ? `. ${monthText}` : ''}`}
        >
          <span
            className="shrink-0 px-1 text-xs text-muted-foreground tabular-nums"
            data-agent-cost=""
            tabIndex={0}
          >
            {formatAgentCost(cost)}
          </span>
        </SimpleTooltip>
      )}
      {onNew && (
        <IconButton size="icon-xs" label="New conversation" onClick={onNew} disabled={creating}>
          <Plus />
        </IconButton>
      )}
      {floating ? (
        <IconButton size="icon-xs" label="Dock" onClick={onDock}>
          <ArrowDownLeft />
        </IconButton>
      ) : (
        <IconButton size="icon-xs" label="Pop out" onClick={onPopOut}>
          <ArrowUpRight />
        </IconButton>
      )}
      {menu && <AgentHeaderMenuButton menu={menu} />}
      <IconButton size="icon-xs" label="Close Agent" onClick={onClose}>
        <X />
      </IconButton>
    </header>
  )
}

/** What the header's ⋯ menu offers for the open conversation. */
export interface AgentHeaderMenu {
  onCopy: () => void
  onDownloadMarkdown: () => void
  onDownloadJson: () => void
  onOpenSettings: () => void
  onDelete: () => void
}

function AgentHeaderMenuButton({ menu }: { menu: AgentHeaderMenu }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton size="icon-xs" label="Conversation actions" data-agent-menu="">
          <Ellipsis />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuItem onSelect={menu.onCopy}>
          <Copy /> Copy conversation
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={menu.onDownloadMarkdown}>
          <Download /> Download as Markdown
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={menu.onDownloadJson}>
          <Download /> Download as JSON
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={menu.onOpenSettings}>
          <Settings /> AI settings
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={menu.onDelete}>
          <Trash2 /> Delete conversation
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Writes `text` to the clipboard; a toast says when it could not. */
export async function copyAgentText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    toast.error("Couldn't copy. Select the text and copy it manually.")
    return false
  }
}

const COPIED_MS = 1500

/**
 * A copy button over the lower right corner of a bubble or a tool call's details, shown on hover
 * of `group/agent-copy` (always on touch screens). It is sticky: while the bubble runs past the
 * bottom of the conversation it rides at the lowest visible point, never above `top` (px from the
 * owner's top, so a card's title row stays clear). The owner must be `relative`.
 */
function StickyCopyButton({
  text,
  label,
  top = 0,
  className,
}: {
  text: () => string
  label: string
  top?: number
  /** Classes for the sticky holder (`mr-2`: clear of a scroll bar on the right). */
  className?: string
}) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS)
    return () => window.clearTimeout(timer)
  }, [copied])
  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col justify-end"
      style={{ top }}
    >
      <div className={cn('sticky bottom-1 mr-0.5 mb-0.5 self-end', className)}>
        <IconButton
          size="icon-xs"
          label={copied ? 'Copied' : label}
          className={cn(
            'agent-panel-copy pointer-events-auto size-5 opacity-0 [&_svg]:size-3 transition-opacity group-hover/agent-copy:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
            copied && 'opacity-100',
          )}
          data-agent-copy=""
          onClick={() => void copyAgentText(text()).then((ok) => ok && setCopied(true))}
        >
          {copied ? <Check /> : <Copy />}
        </IconButton>
      </div>
    </div>
  )
}

// ── Setup ────────────────────────────────────────────────────────────────────────────────────

/** IA25: on, but no usable key. */
export function AgentSetupScreen({
  availability,
  onOpenSettings,
}: {
  availability: Extract<AgentAvailability, { state: 'setup' }>
  onOpenSettings: (page: 'organization' | 'you') => void
}) {
  return (
    <div
      className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
      data-agent-setup=""
    >
      <Sparkles aria-hidden className="size-6 text-info" />
      <p className="font-medium">The agent needs a provider key</p>
      {availability.admin ? (
        <>
          <p className="text-muted-foreground">
            Add an Anthropic, OpenAI, Google or OpenRouter key for {availability.organization}.
            Members use it with nothing to set up.
          </p>
          <Button variant="outline" onClick={() => onOpenSettings('organization')}>
            Add a key
          </Button>
        </>
      ) : (
        <>
          <p className="text-muted-foreground">
            Ask an admin of {availability.organization} to add one.
          </p>
          {availability.ownKeysAllowed && (
            <Button variant="outline" onClick={() => onOpenSettings('you')}>
              Add your own key
            </Button>
          )}
        </>
      )}
    </div>
  )
}

// ── Conversation list ────────────────────────────────────────────────────────────────────────

const STATE_LABELS: Readonly<Record<AgentConversationSummary['state'], string>> = {
  running: 'Running',
  waiting: 'Needs your OK',
  paused: 'Paused',
  done: 'Done',
}

function StateChip({ state }: { state: AgentConversationSummary['state'] }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded px-1 text-[11px]',
        state === 'running' && 'bg-info/15 text-info',
        (state === 'waiting' || state === 'paused') &&
          'bg-[var(--severity-warning-bg)] text-[var(--severity-warning-fg)]',
        state === 'done' && 'text-muted-foreground',
      )}
      data-agent-state={state}
    >
      {state === 'running' && <span className="agent-panel-pulse size-1.5 rounded-full bg-info" />}
      {STATE_LABELS[state]}
    </span>
  )
}

function timeText(iso: string, now: number): string {
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return ''
  const minutes = Math.round((now - then) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h`
  return new Date(then).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function AgentConversationList({
  rows,
  inProject,
  all,
  onOpen,
  onShowAll,
  onDelete,
  onOpenSettings,
  now = Date.now(),
}: {
  /** Null while loading. */
  rows: readonly AgentConversationSummary[] | null
  inProject: boolean
  all: boolean
  onOpen: (id: string) => void
  onShowAll: (all: boolean) => void
  /** Deletes conversations (⋯ › Delete on a row, Delete on the bar of the checked rows). */
  onDelete: (ids: readonly string[]) => Promise<void>
  /** AI settings in the footer: the organization's AI agents page for admins, else the person's. */
  onOpenSettings: () => void
  now?: number
}) {
  const selection = useRowSelection(rows?.map((row) => row.id) ?? NO_IDS)
  const checked = rows?.filter((row) => selection.ids.has(row.id)) ?? []
  const selecting = checked.length > 0
  const [confirm, ConfirmDialog] = useConfirm()
  const remove = async (doomed: readonly AgentConversationSummary[]) => {
    const several = doomed.length > 1
    const accepted = await confirm({
      title: `Delete ${several ? `${doomed.length} conversations` : `“${doomed[0]!.title}”`}?`,
      description: `This deletes the ${several ? 'conversations and their' : 'conversation and its'} messages, and cannot be undone. A run still going stops.`,
      confirmText: 'Delete',
      destructive: true,
    })
    if (accepted !== true) return
    selection.set(EMPTY_ROW_SELECTION)
    await onDelete(doomed.map((row) => row.id)).catch(() => {
      /* the rows stay; the list shows what is left */
    })
  }
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" data-agent-list={all ? 'all' : 'here'}>
      {/* The right padding keeps the ⋯ clear of the overlay scrollbar (8px, 6px from the edge). */}
      <ScrollArea
        className="min-h-0 flex-1"
        viewportClassName={cn('py-1 pr-4 pl-1', selecting && 'pb-16')}
      >
        {rows === null ? (
          <p className="px-3 py-2 text-muted-foreground">Loading conversations…</p>
        ) : rows.length === 0 ? (
          <p className="px-3 py-2 text-muted-foreground" data-agent-list-empty="">
            {all
              ? 'You have no conversations yet.'
              : inProject
                ? 'No conversations in this project yet.'
                : 'No conversations outside a project yet.'}
          </p>
        ) : (
          rows.map((row) => (
            <TreeRow
              key={row.id}
              connector={false}
              compact
              rowProps={{ 'data-agent-conversation': row.id }}
              icon={<MessageSquare aria-hidden />}
              ariaLabel={row.title}
              selectionLabel={`Select ${row.title}`}
              title={
                <span className="flex min-w-0 flex-col leading-tight">
                  <span className="truncate">{row.title}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {row.documentName ?? 'No document'}
                  </span>
                </span>
              }
              secondary={<StateChip state={row.state} />}
              onRowClick={() => onOpen(row.id)}
              selectable
              selecting={selecting}
              selected={selection.ids.has(row.id)}
              active={false}
              onSelectChange={(on, modifiers) => selection.check(row.id, on, modifiers)}
              toggleSelectionOnRowClick={selecting}
              endActions={
                <RowEndSwap
                  className="min-w-12"
                  text={<span className="tabular-nums">{timeText(row.updatedAt, now)}</span>}
                  action={
                    <RowMenu
                      label={`More actions for ${row.title}`}
                      entries={[
                        {
                          label: 'Delete',
                          icon: <Trash2 />,
                          destructive: true,
                          onSelect: () => void remove([row]),
                        },
                      ]}
                    />
                  }
                />
              }
            />
          ))
        )}
      </ScrollArea>
      {selecting && (
        <RowSelectionBar
          label="Selected conversations"
          count={checked.length}
          onClear={() => selection.set(EMPTY_ROW_SELECTION)}
        >
          <Button variant="destructive-ghost" onClick={() => void remove(checked)}>
            <Trash2 /> Delete
          </Button>
        </RowSelectionBar>
      )}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-1.5">
        <Button variant="ghost" size="xs" onClick={() => onShowAll(!all)}>
          {all
            ? inProject
              ? 'Show this project’s conversations'
              : 'Show conversations outside a project'
            : 'Show all my conversations'}
        </Button>
        <Button variant="ghost" size="xs" onClick={onOpenSettings}>
          <Settings /> AI settings
        </Button>
      </div>
      {ConfirmDialog()}
    </div>
  )
}

const NO_IDS: readonly string[] = []

// ── Conversation ─────────────────────────────────────────────────────────────────────────────

/**
 * The agent's avatar, as the `auxxai` Kopilot's `SparkleIcon`: ✦ over a blurred conic glow whose
 * hue turns, the sparkle floating while the agent works. It sits at the bottom of the message,
 * sticky, so it rides at the lowest visible point while a long message runs past the bottom.
 */
function Avatar({ working = false }: { working?: boolean }) {
  return (
    <span aria-hidden className="flex shrink-0 flex-col justify-end self-stretch">
      <span
        className="agent-panel-sparkle sticky bottom-0.5 flex size-6 items-center justify-center"
        data-working={working ? '' : undefined}
        data-agent-avatar=""
      >
        <span className="agent-panel-sparkle-glow absolute size-4.5 rounded-full" />
        <Sparkles className="relative size-3.5" />
      </span>
    </span>
  )
}

/**
 * The agent's typing bubble's dots (the `auxxai` chat widget's `TypingDots`): three bouncing dots,
 * still under reduced motion.
 */
export function TypingDots() {
  return (
    <span
      className="inline-flex items-center gap-1 py-1"
      role="status"
      aria-label="The agent is working"
    >
      {['[animation-delay:-0.2s]', '[animation-delay:-0.1s]', ''].map((delay) => (
        <span
          key={delay}
          className={cn(
            'size-1.5 animate-bounce rounded-full bg-muted-foreground/60 motion-reduce:animate-none',
            delay,
          )}
        />
      ))}
    </span>
  )
}

/**
 * Whether the typing bubble shows under the last message: a run is going (sent, answering, a tool
 * or a sub-agent working, waiting on the model after a tool's result) and no text is streaming
 * now. A run waiting on "Needs your OK", paused at a budget, or ended shows none.
 */
export function agentIsThinking(conversation: AgentConversationState): boolean {
  if (conversation.status === 'submitted') return true
  if (conversation.status !== 'streaming') return false
  const last = conversation.messages.at(-1)
  if (!last || last.role !== 'assistant') return true
  const part = last.parts.at(-1)
  return !(part?.type === 'text' && part.text.length > 0)
}

export interface AgentCardActions {
  onUndo: (toolCallId: string) => void
  onAnswer: (approvalId: string, run: boolean) => void
  onResume: (pauseId: string, go: boolean) => void
  /** Absent: no app can show items now (the button is left out). */
  onShow?: (part: Extract<AgentPart, { type: 'tool' }>) => void
  /** PG15: opens a guide or one of its entries, read only; absent: entries are plain text. */
  guides?: AgentGuideOpener
}

/** How the panel opens the guides it names (`./guide-open.ts`, through the content). */
export interface AgentGuideOpener {
  /** Whether a guide of `discipline` opens here (a workspace guide the conversation read). */
  canOpen(discipline: string): boolean
  open(target: AgentGuideTarget): void
}

/**
 * The Using guides strip under the conversation's header (PG15): one chip per guide the
 * conversation read, "Concrete – high-rise · v12 · 3 project changes", opening the guide read only.
 */
export function AgentGuidesStrip({
  guides,
  opener,
}: {
  guides: readonly AgentGuideRef[]
  opener?: AgentGuideOpener
}) {
  if (!guides.length) return null
  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-3 py-1 text-xs [&_svg]:size-3"
      data-agent-guides=""
    >
      <span className="text-muted-foreground">Using guides:</span>
      {guides.map((guide) => {
        const label = guideChipLabel(guide)
        const openable = !!guide.guideId && !!opener?.canOpen(guide.discipline)
        return openable ? (
          <SimpleTooltip key={guide.discipline} content="Open the guide (read only)">
            <button
              type="button"
              className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md border border-border bg-muted/50 px-1.5 py-0.5 hover:bg-muted"
              data-agent-guide={guide.discipline}
              onClick={() => opener?.open({ guideId: guide.guideId, discipline: guide.discipline })}
            >
              <BookOpen className="shrink-0 text-muted-foreground" />
              <span className="truncate">{label}</span>
            </button>
          </SimpleTooltip>
        ) : (
          <span
            key={guide.discipline}
            className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md border border-border bg-muted/50 px-1.5 py-0.5"
            data-agent-guide={guide.discipline}
            title={guide.guideId ? label : `${label} (Auxx starter)`}
          >
            <BookOpen className="shrink-0 text-muted-foreground" />
            <span className="truncate">{label}</span>
          </span>
        )
      })}
    </div>
  )
}

/** At most this many entries named on a card before "+n more". */
const GUIDE_ENTRIES_SHOWN = 6

/** Guide entries as a wrapped row of links (plain text where the guide cannot open). */
function GuideEntryLinks({
  entries,
  more = 0,
  opener,
  max = GUIDE_ENTRIES_SHOWN,
}: {
  entries: readonly AgentGuideEntryRef[]
  more?: number
  opener?: AgentGuideOpener
  max?: number
}) {
  const shown = entries.slice(0, max)
  const rest = entries.length - shown.length + more
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
      {shown.map((entry) =>
        opener?.canOpen(entry.discipline) ? (
          <button
            key={entry.id}
            type="button"
            className="truncate text-left text-foreground/80 underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-current"
            data-agent-guide-entry={entry.id}
            onClick={() => opener.open({ discipline: entry.discipline, entryId: entry.id })}
          >
            {entry.title}
          </button>
        ) : (
          <span key={entry.id} className="truncate" data-agent-guide-entry={entry.id}>
            {entry.title}
          </span>
        ),
      )}
      {rest > 0 && <span className="text-muted-foreground">+{rest} more</span>}
    </span>
  )
}

/** The chevron that opens a tool call's raw input and answer, at the right end of its pill. */
function ToolDetailsToggle({
  open,
  bodyId,
  onToggle,
}: {
  open: boolean
  bodyId: string
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      aria-label="Details"
      aria-expanded={open}
      aria-controls={bodyId}
      data-agent-tool-details={open ? 'open' : 'closed'}
      className="flex shrink-0 items-center rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
      onClick={onToggle}
    >
      <ChevronDown className={cn('size-3 transition-transform', open && 'rotate-180')} />
    </button>
  )
}

/** A tool call's raw input and answer, folded under the title row's Details (pretty-printed, cut short). */
function ToolDetails({
  open,
  bodyId,
  details,
}: {
  open: boolean
  bodyId: string
  details: NonNullable<Extract<AgentPart, { type: 'tool' }>['details']>
}) {
  const block = (title: string, text: string | undefined) =>
    text ? (
      <div className="flex flex-col gap-0.5">
        <span className="text-[11px] text-muted-foreground">{title}</span>
        <pre className="font-mono text-[11px] leading-snug whitespace-pre-wrap break-all text-muted-foreground">
          {text}
        </pre>
      </div>
    ) : null
  // One scroll area for the input and the answer, with a thin bar.
  return (
    <AnimatedCollapsibleContent open={open}>
      <div id={bodyId} className="relative border-t border-border">
        <ScrollArea viewportClassName="max-h-48" scrollbarClassName="my-1 mr-0.5 w-1">
          <div className="flex flex-col gap-1 py-1.5 pr-3 pl-2">
            {block('Input', details.input)}
            {block('Result', details.output)}
          </div>
        </ScrollArea>
        <StickyCopyButton
          label="Copy details"
          className="mr-2"
          text={() => agentToolDetailsText(details)}
        />
      </div>
    </AnimatedCollapsibleContent>
  )
}

/**
 * A tool call as a pill, after the `auxxai` Kopilot's `ToolStatusPill`: the state, the humanized
 * name and one plain line on one row; Undo or Revert while the edit can be taken back, Show on
 * canvas on hover, and a chevron opening the raw input and answer.
 */
function ToolCard({
  part,
  actions,
}: {
  part: Extract<AgentPart, { type: 'tool' }>
  actions: AgentCardActions
}) {
  const icon =
    part.state === 'running' ? (
      <Loader2 className="animate-spin text-muted-foreground" />
    ) : part.state === 'failed' ? (
      <X className="text-destructive" />
    ) : part.state === 'undone' ? (
      <Undo2 className="text-muted-foreground" />
    ) : (
      <Check className="text-[rgb(var(--good-600))]" />
    )
  const [detailsOpen, setDetailsOpen] = useState(false)
  const detailsId = `agent-tool-details-${part.id}`
  const undo = part.state === 'done' && part.undo
  const show = part.state === 'done' && part.target && actions.onShow
  // PG15: the entries a guide read or a result's `guide` block named, each opening.
  const guideRead =
    part.state === 'done' && (part.guide?.kind === 'entries' || part.guide?.kind === 'block')
      ? part.guide
      : undefined
  return (
    <div
      className="group/agent-copy inline-flex max-w-full min-w-0 flex-col rounded-lg border border-border bg-muted/50 text-xs [&_svg]:size-3"
      data-agent-tool={part.tool}
      data-state={part.state}
    >
      {/* The whole row opens the details; its buttons keep their own clicks. */}
      <div
        className={cn(
          'flex min-w-0 items-center gap-1.5 px-2 py-1',
          part.details && 'cursor-pointer',
        )}
        data-agent-tool-row=""
        onClick={(event) => {
          if (!part.details || (event.target as HTMLElement).closest('button')) return
          setDetailsOpen(!detailsOpen)
        }}
      >
        <span className="flex shrink-0 items-center">{icon}</span>
        <span className="shrink-0 font-medium text-foreground/80">{toolLabel(part.tool)}</span>
        {part.summary && (
          <span
            className={cn(
              'min-w-0 truncate text-muted-foreground',
              part.state === 'failed' && 'text-destructive',
              part.state === 'undone' && 'line-through',
            )}
            title={part.summary}
            data-agent-tool-summary=""
          >
            {part.summary}
          </span>
        )}
        {part.state === 'undone' && <span className="shrink-0 text-muted-foreground">undone</span>}
        {(undo || show || part.details) && (
          <span className="ml-auto flex shrink-0 items-center gap-0.5 pl-1">
            {show && (
              <IconButton
                size="icon-xs"
                label="Show on canvas"
                className="size-5 opacity-0 transition-opacity group-hover/agent-copy:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                onClick={() => actions.onShow?.(part)}
              >
                <LocateFixed />
              </IconButton>
            )}
            {undo && (
              <IconButton
                size="icon-xs"
                label={undo === 'undo' ? 'Undo this edit' : 'Revert this edit'}
                className="size-5"
                onClick={() => actions.onUndo(part.id)}
              >
                {undo === 'undo' ? <Undo2 /> : <RotateCcw />}
              </IconButton>
            )}
            {part.details && (
              <ToolDetailsToggle
                open={detailsOpen}
                bodyId={detailsId}
                onToggle={() => setDetailsOpen(!detailsOpen)}
              />
            )}
          </span>
        )}
      </div>
      {guideRead && (
        <div
          className="flex min-w-0 gap-1 border-t border-border px-2 py-1 text-muted-foreground"
          data-agent-guide-read={guideRead.kind}
        >
          {guideRead.kind === 'block' && (
            <span className="shrink-0">{guideBlockLine(guideRead)}:</span>
          )}
          <GuideEntryLinks
            entries={guideRead.entries}
            more={guideRead.kind === 'block' ? guideRead.more : 0}
            opener={actions.guides}
          />
        </div>
      )}
      {part.details && <ToolDetails open={detailsOpen} bodyId={detailsId} details={part.details} />}
    </div>
  )
}

/** "Working… (1/3)" while a step runs, then "3 steps completed" (and how many failed). */
export function toolStepsLabel(steps: readonly Extract<AgentPart, { type: 'tool' }>[]): string {
  const finished = steps.filter((step) => step.state !== 'running').length
  if (finished < steps.length) return `Working… (${finished}/${steps.length})`
  const failed = steps.filter((step) => step.state === 'failed').length
  const done = steps.length === 1 ? '1 step completed' : `${steps.length} steps completed`
  return failed ? `${done}, ${failed} failed` : done
}

/**
 * Tool calls made one after another, folded under one toggle as the `auxxai` Kopilot's
 * `ThinkingSteps`: open while a step runs; steps that ran while shown stay open (their Undo at
 * hand), a conversation opened later shows them folded.
 */
function ToolSteps({
  steps,
  actions,
}: {
  steps: readonly Extract<AgentPart, { type: 'tool' }>[]
  actions: AgentCardActions
}) {
  const running = steps.some((step) => step.state === 'running')
  const [open, setOpen] = useState(running)
  const shown = running || open
  const bodyId = `agent-tool-steps-${steps[0]!.id}`
  return (
    <div
      className="flex w-full flex-col items-start"
      data-agent-tool-steps={shown ? 'open' : 'closed'}
    >
      <button
        type="button"
        className="flex items-center gap-1 rounded-md px-1 py-0.5 text-xs text-muted-foreground hover:bg-muted [&_svg]:size-3"
        aria-expanded={shown}
        aria-controls={bodyId}
        onClick={() => setOpen(!shown)}
      >
        {running && <Loader2 className="animate-spin" />}
        <span>{toolStepsLabel(steps)}</span>
        <ChevronRight className={cn('transition-transform', shown && 'rotate-90')} />
      </button>
      <AnimatedCollapsibleContent open={shown} className="w-full">
        <div id={bodyId} className="flex flex-col items-start gap-1 py-1">
          {steps.map((step) => (
            <ToolCard key={step.id} part={step} actions={actions} />
          ))}
        </div>
      </AnimatedCollapsibleContent>
    </div>
  )
}

/** A message's parts with tool calls in a row gathered into one group (`ToolSteps`). */
type PartRun =
  | { kind: 'part'; part: AgentPart; index: number }
  | { kind: 'tools'; steps: Extract<AgentPart, { type: 'tool' }>[] }

export function groupAgentParts(parts: readonly AgentPart[]): PartRun[] {
  const runs: PartRun[] = []
  parts.forEach((part, index) => {
    if (part.type === 'text' && !part.text) return
    const last = runs.at(-1)
    if (part.type === 'tool' && last?.kind === 'tools') last.steps.push(part)
    else if (part.type === 'tool') runs.push({ kind: 'tools', steps: [part] })
    else runs.push({ kind: 'part', part, index })
  })
  return runs
}

function ApprovalCard({
  part,
  actions,
}: {
  part: Extract<AgentPart, { type: 'approval' }>
  actions: AgentCardActions
}) {
  return (
    <div
      className="flex flex-col gap-1.5 rounded-md border border-[var(--severity-warning-border)] bg-[var(--severity-warning-bg)] px-2 py-1.5 text-xs"
      data-agent-approval={part.state}
    >
      <p className="font-semibold text-[var(--severity-warning-fg)]">Needs your OK</p>
      <p>{part.title}</p>
      {part.preview.length > 0 && (
        <ul className="flex flex-col gap-0.5 font-mono text-[11px] text-muted-foreground">
          {part.preview.map((line) => (
            <li key={line} className="truncate">
              {line}
            </li>
          ))}
        </ul>
      )}
      {part.state === 'pending' ? (
        <div className="flex justify-end gap-1">
          <Button variant="ghost" size="xs" onClick={() => actions.onAnswer(part.id, false)}>
            Cancel
          </Button>
          <Button variant="outline" size="xs" onClick={() => actions.onAnswer(part.id, true)}>
            Run
          </Button>
        </div>
      ) : (
        <p className="text-muted-foreground">{part.state === 'approved' ? 'Run' : 'Canceled'}</p>
      )}
    </div>
  )
}

function PauseCard({
  part,
  actions,
}: {
  part: Extract<AgentPart, { type: 'pause' }>
  actions: AgentCardActions
}) {
  return (
    <div
      className="flex flex-col gap-1.5 rounded-md border border-border bg-muted px-2 py-1.5 text-xs [&_svg]:size-3.5"
      data-agent-pause={part.state}
    >
      <p className="flex items-center gap-1.5">
        <Pause />
        {part.reason === 'spend' ? (
          <>
            Paused at this run's ${(part.limit ?? 0).toFixed(2)} spending cap ·{' '}
            {formatAgentCost(part.spent ?? part.cost)} spent
          </>
        ) : (
          <>
            Paused at {part.reason === 'steps' ? `${part.steps} steps` : 'the token limit'} ·{' '}
            {formatAgentCost(part.cost)} so far
          </>
        )}
      </p>
      {part.state === 'pending' ? (
        <div className="flex justify-end gap-1">
          <Button variant="ghost" size="xs" onClick={() => actions.onResume(part.id, false)}>
            Stop
          </Button>
          <Button variant="outline" size="xs" onClick={() => actions.onResume(part.id, true)}>
            Continue
          </Button>
        </div>
      ) : (
        <p className="text-muted-foreground">
          {part.state === 'continued' ? 'Continued' : 'Stopped'}
        </p>
      )}
    </div>
  )
}

/**
 * A hand-off's sub-agent (IA16): its name, state, steps and cost, and its own stream (text and tool
 * cards) folded under a toggle, open while it runs.
 */
function SubAgentCard({
  part,
  actions,
}: {
  part: Extract<AgentPart, { type: 'subagent' }>
  actions: AgentCardActions
}) {
  const [open, setOpen] = useState<boolean | null>(null)
  const shown = open ?? part.state === 'running'
  const icon =
    part.state === 'running' ? (
      <span className="agent-panel-spin size-3 rounded-full border-2 border-info border-r-transparent" />
    ) : part.state === 'failed' ? (
      <CircleAlert className="text-destructive" />
    ) : (
      <Check className="text-[rgb(var(--good-600))]" />
    )
  const used = [
    part.steps !== undefined && `${part.steps} step${part.steps === 1 ? '' : 's'}`,
    part.cost !== undefined && part.cost > 0 && formatAgentCost(part.cost),
  ].filter(Boolean)
  const bodyId = `agent-subagent-${part.id}`
  return (
    <div
      className="flex flex-col gap-1 rounded-md border border-border bg-background px-2 py-1.5 text-xs [&_svg]:size-3.5"
      data-agent-subagent={part.state}
    >
      <button
        type="button"
        className="flex min-w-0 items-center gap-1.5 text-left"
        aria-expanded={shown}
        aria-controls={bodyId}
        onClick={() => setOpen(!shown)}
      >
        {shown ? <ChevronDown /> : <ChevronRight />}
        {icon}
        <Sparkles className="text-info" />
        <span className="truncate font-medium">{part.label}</span>
        <span className="ml-auto shrink-0 text-muted-foreground">
          {part.state === 'running' ? 'working' : used.join(' · ')}
        </span>
      </button>
      {part.summary && !shown && <p className="truncate">{part.summary}</p>}
      {shown && (
        <div
          id={bodyId}
          className="flex flex-col gap-1 border-l-2 border-border pl-2"
          data-agent-subagent-body
        >
          {part.parts.length === 0 && <p className="text-muted-foreground">Starting…</p>}
          {part.parts.map((inner, index) =>
            inner.type === 'text' ? (
              inner.text ? (
                <p key={index} className="whitespace-pre-wrap break-words">
                  {inner.text}
                </p>
              ) : null
            ) : inner.type === 'tool' ? (
              <ToolCard key={inner.id} part={inner} actions={actions} />
            ) : null,
          )}
        </div>
      )}
    </div>
  )
}

/** One agent's part of Guides followed: the entries it read and the checklist items it resolved. */
function GuidesFollowedGroup({
  entries,
  checklist,
  opener,
}: {
  entries: readonly AgentGuideEntryRef[]
  checklist: readonly AgentChecklistRef[]
  opener?: AgentGuideOpener
}) {
  const byDiscipline = new Map<string, AgentGuideEntryRef[]>()
  for (const entry of entries)
    byDiscipline.set(entry.discipline, [...(byDiscipline.get(entry.discipline) ?? []), entry])
  return (
    <>
      {[...byDiscipline].map(([discipline, read]) => (
        <div key={discipline} className="flex min-w-0 gap-1" data-agent-guides-read={discipline}>
          <span className="shrink-0 text-muted-foreground">
            {discipline ? disciplineWords(discipline) : 'Guide'}:
          </span>
          <GuideEntryLinks entries={read} opener={opener} max={Number.POSITIVE_INFINITY} />
        </div>
      ))}
      {checklist.length > 0 && (
        <ul className="flex flex-col gap-0.5" data-agent-checklist-resolved="">
          {checklist.map((item) => (
            <li key={item.itemId} className="flex min-w-0 gap-1">
              <Check className="mt-0.5 shrink-0 text-[rgb(var(--good-600))]" />
              <span className="truncate">{item.title}</span>
              <span className="shrink-0 text-muted-foreground">
                {checklistStatusWords(item.status)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/**
 * Guides followed at the end of a run (PG15): entries read and checklist items resolved, folded to
 * one line; a sub-agent's nested under its name (IA16).
 */
export function GuidesFollowedCard({
  summary,
  opener,
}: {
  summary: AgentGuidesFollowed
  opener?: AgentGuideOpener
}) {
  const [open, setOpen] = useState(false)
  const bodyId = `agent-guides-followed-${useId()}`
  return (
    <div
      className="flex w-full flex-col gap-1 rounded-md border border-border bg-background px-2 py-1.5 text-xs [&_svg]:size-3"
      data-agent-guides-followed={open ? 'open' : 'closed'}
    >
      <button
        type="button"
        className="flex min-w-0 items-center gap-1.5 text-left"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(!open)}
      >
        {open ? <ChevronDown /> : <ChevronRight />}
        <BookOpen className="text-muted-foreground" />
        <span className="shrink-0 font-medium">Guides followed</span>
        <span className="truncate text-muted-foreground">{guidesFollowedLine(summary)}</span>
      </button>
      <AnimatedCollapsibleContent open={open}>
        <div id={bodyId} className="flex flex-col gap-1 pl-4">
          <GuidesFollowedGroup
            entries={summary.entries}
            checklist={summary.checklist}
            opener={opener}
          />
          {summary.subagents.map((sub) => (
            <div
              key={sub.id}
              className="flex flex-col gap-1 border-l-2 border-border pl-2"
              data-agent-guides-subagent={sub.id}
            >
              <span className="flex items-center gap-1 font-medium">
                <Sparkles className="text-info" />
                {sub.label}
              </span>
              <GuidesFollowedGroup
                entries={sub.entries}
                checklist={sub.checklist}
                opener={opener}
              />
            </div>
          ))}
        </div>
      </AnimatedCollapsibleContent>
    </div>
  )
}

/** A message's bubble; with `copyText`, its text is selectable and a hover copy button sits over it. */
function Bubble({
  user,
  copyText,
  children,
}: {
  user: boolean
  copyText?: string
  children: ReactNode
}) {
  return (
    <ChatBubble mine={user} className="group/agent-copy" data-agent-bubble="">
      {copyText === undefined ? (
        children
      ) : (
        <>
          <span className="cursor-text select-text">{children}</span>
          <StickyCopyButton label="Copy message" text={() => copyText} />
        </>
      )}
    </ChatBubble>
  )
}

function Message({
  message,
  actions,
  working = false,
  followed,
}: {
  message: AgentMessage
  actions: AgentCardActions
  /** The agent is answering in this message (its ✦ floats). */
  working?: boolean
  /** PG15: the run this message ends followed these guides. */
  followed?: AgentGuidesFollowed
}) {
  const user = message.role === 'user'
  return (
    <div
      className={cn('flex items-end gap-2', user ? 'flex-row-reverse' : 'flex-row')}
      data-agent-message={message.role}
    >
      {!user && <Avatar working={working} />}
      <div
        className={cn(
          'flex w-full min-w-0 max-w-[85%] flex-col gap-1',
          user ? 'items-end' : 'items-start',
        )}
      >
        {groupAgentParts(message.parts).map((run) =>
          run.kind === 'tools' ? (
            <ToolSteps key={run.steps[0]!.id} steps={run.steps} actions={actions} />
          ) : run.part.type === 'text' ? (
            <Bubble key={run.index} user={user} copyText={run.part.text}>
              {run.part.text}
            </Bubble>
          ) : (
            <div key={run.part.id} className="w-full">
              {run.part.type === 'approval' ? (
                <ApprovalCard part={run.part} actions={actions} />
              ) : run.part.type === 'subagent' ? (
                <SubAgentCard part={run.part} actions={actions} />
              ) : run.part.type === 'pause' ? (
                <PauseCard part={run.part} actions={actions} />
              ) : null}
            </div>
          ),
        )}
        {followed && <GuidesFollowedCard summary={followed} opener={actions.guides} />}
      </div>
    </div>
  )
}

/** The messages, kept scrolled to the end while the agent answers (unless scrolled up). */
export function AgentMessages({
  conversation,
  actions,
}: {
  conversation: AgentConversationState
  actions: AgentCardActions
}) {
  const scroller = useRef<HTMLDivElement | null>(null)
  const pinned = useRef(true)
  useLayoutEffect(() => {
    const element = scroller.current
    if (element && pinned.current) element.scrollTop = element.scrollHeight
  })
  // `ScrollArea` takes no `onScroll`: the pin follows its viewport's own scroll events.
  useEffect(() => {
    const element = scroller.current
    if (!element) return
    const scrolled = () => {
      pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24
    }
    element.addEventListener('scroll', scrolled, { passive: true })
    return () => element.removeEventListener('scroll', scrolled)
  }, [])
  const thinking = agentIsThinking(conversation)
  const followed = useMemo(
    () => agentGuidesFollowed(conversation.messages, conversation.status),
    [conversation.messages, conversation.status],
  )
  return (
    <ScrollArea className="min-h-0 flex-1" viewportRef={scroller}>
      <div
        // Only the bubbles' text is selectable (`Bubble`).
        // The right padding keeps the person's bubbles clear of the overlay scrollbar.
        className="flex flex-1 select-none flex-col gap-3 py-3 pr-5 pl-3"
        data-agent-messages={conversation.status}
      >
        {conversation.messages.length === 0 && (
          <p className="m-auto max-w-64 text-center text-muted-foreground">
            Ask about what you see, or ask for an edit. Edits show here with Undo.
          </p>
        )}
        {conversation.messages.map((message, index) => (
          <Message
            key={message.id}
            message={message}
            actions={actions}
            followed={followed.get(message.id)}
            working={
              !thinking &&
              conversation.status === 'streaming' &&
              index === conversation.messages.length - 1
            }
          />
        ))}
        {thinking && (
          <div className="flex items-end gap-2" data-agent-typing="">
            <Avatar working />
            <Bubble user={false}>
              <TypingDots />
            </Bubble>
          </div>
        )}
        {conversation.status === 'error' && (
          <p
            className="flex items-center gap-1 text-xs text-destructive [&_svg]:size-3.5"
            role="alert"
          >
            <CircleAlert />
            {conversation.error ?? 'The agent stopped with an error.'}
          </p>
        )}
      </div>
    </ScrollArea>
  )
}

// ── Composer ─────────────────────────────────────────────────────────────────────────────────

const MODE_LABELS: Readonly<Record<AgentMode, string>> = { ask: 'Ask', edit: 'Edit', full: 'Full' }

export interface AgentComposerProps {
  text: string
  onTextChange: (text: string) => void
  chips: readonly AgentContextChip[]
  onRemoveChip: (id: string) => void
  mode: AgentMode
  onModeChange: (mode: AgentMode) => void
  models: readonly AgentModelGroup[]
  modelId: string
  onModelChange: (id: string) => void
  /** A run is going: send becomes Stop. */
  running: boolean
  /** Why sending is refused now (waiting on a card), or null. */
  blocked: string | null
  onSend: () => void
  onStop: () => void
  onMention: () => void
  onPicture: () => void
  onAttach: () => void
  textareaRef?: Ref<HTMLTextAreaElement>
}

export function AgentComposer({
  text,
  onTextChange,
  chips,
  onRemoveChip,
  mode,
  onModeChange,
  models,
  modelId,
  onModelChange,
  running,
  blocked,
  onSend,
  onStop,
  onMention,
  onPicture,
  onAttach,
  textareaRef,
}: AgentComposerProps) {
  const model = models.flatMap((group) => group.models).find((entry) => entry.id === modelId)
  const canSend = !running && !blocked && text.trim().length > 0
  return (
    <div className="shrink-0 border-t border-border p-2" data-agent-composer="">
      <ChatComposer
        value={text}
        onValueChange={onTextChange}
        onSend={onSend}
        canSend={canSend}
        label="Message the agent"
        placeholder={mode === 'ask' ? 'Ask… (reads only)' : 'Ask, or ask for an edit…'}
        textareaRef={textareaRef}
        textareaClassName="agent-panel-textarea"
        top={
          chips.length > 0 && (
            <div className="flex flex-wrap gap-1" data-agent-chips="">
              {chips.map((chip) => (
                <span
                  key={chip.id}
                  className="inline-flex max-w-full items-center gap-0.5 rounded bg-background py-0.5 pr-0.5 pl-1.5 text-xs shadow-xs"
                  data-agent-chip={chip.kind}
                >
                  <span className="truncate">{chip.label}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${chip.label}`}
                    className="rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-3"
                    onClick={() => onRemoveChip(chip.id)}
                  >
                    <X />
                  </button>
                </span>
              ))}
            </div>
          )
        }
        toolbar={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="xs" aria-label={`Mode: ${MODE_LABELS[mode]}`}>
                  {MODE_LABELS[mode]}
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuRadioGroup
                  value={mode}
                  onValueChange={(value) => onModeChange(value as AgentMode)}
                >
                  <DropdownMenuRadioItem value="ask">
                    <span className="flex flex-col">
                      Ask
                      <span className="text-xs text-muted-foreground">Only reads</span>
                    </span>
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="edit">
                    <span className="flex flex-col">
                      Edit
                      <span className="text-xs text-muted-foreground">
                        Edits this document; asks before deleting
                      </span>
                    </span>
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="full">
                    <span className="flex flex-col">
                      Full
                      <span className="text-xs text-muted-foreground">
                        Deletes and edits other documents without asking; asks before exports
                      </span>
                    </span>
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  className="min-w-0"
                  aria-label={`Model: ${model?.label ?? 'Default'}`}
                >
                  <span className="truncate">{model?.label ?? 'Default model'}</span>
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-56">
                <DropdownMenuRadioGroup value={modelId} onValueChange={onModelChange}>
                  {models.map((group, index) => (
                    <div key={group.source} role="group" aria-label={group.label}>
                      {index > 0 && <DropdownMenuSeparator />}
                      <DropdownMenuLabel className="text-xs text-muted-foreground">
                        {group.label}
                      </DropdownMenuLabel>
                      {group.models.map((entry) => (
                        <DropdownMenuRadioItem key={entry.id} value={entry.id}>
                          <span className="flex-1">{entry.label}</span>
                          <span className="text-xs text-muted-foreground">
                            {QUALITY[entry.quality]}
                          </span>
                        </DropdownMenuRadioItem>
                      ))}
                    </div>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <span className="flex-1" />
            <IconButton
              size="icon-xs"
              label="Mention a document, sheet or item"
              onClick={onMention}
            >
              <AtSign />
            </IconButton>
            <IconButton size="icon-xs" label="Attach a picture of the view" onClick={onPicture}>
              <Camera />
            </IconButton>
            <IconButton size="icon-xs" label="Attach files" onClick={onAttach}>
              <Paperclip />
            </IconButton>
            {running ? (
              <IconButton
                size="icon-xs"
                variant="outline"
                label="Stop"
                className="agent-panel-stop"
                onClick={onStop}
              >
                <Square />
              </IconButton>
            ) : (
              <IconButton
                size="icon-xs"
                variant="info"
                label="Send"
                {...(blocked ? { disabledReason: blocked } : { disabled: !canSend })}
                wrap
                onClick={onSend}
              >
                <ArrowUp />
              </IconButton>
            )}
          </>
        }
      />
    </div>
  )
}
